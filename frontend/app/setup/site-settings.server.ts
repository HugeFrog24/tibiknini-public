import { getReadyAuth, getSetupConfig } from "../auth/auth.server";
import { requireCurrentAccount } from "../auth/account.server";
import { getPublicSiteInfo, publishConfig, requireFinishedSetup, SETUP_LOCK } from "./setup-config.server";
import { captchaChoice, smtpInput, testSmtp } from "./setup-writes.server";

async function requireSiteAdmin(request: Request) {
  await requireFinishedSetup();
  const account = await requireCurrentAccount(request);
  if (!account.is_superuser) throw new Response("Forbidden", { status: 403 });
  return account;
}

export async function readSiteInfo() {
  await requireFinishedSetup();
  return getPublicSiteInfo();
}

export async function updateSiteInfo(request: Request, input: Record<string, unknown>) {
  await requireSiteAdmin(request);
  if (Object.keys(input).some((key) => !["site_name", "site_description"].includes(key))) {
    throw new Response("Unknown site setting", { status: 400 });
  }
  const name = input.site_name === undefined ? null : input.site_name;
  const description = input.site_description === undefined ? null : input.site_description;
  if (name !== null && (typeof name !== "string" || !name.trim() || name.trim().length > 255)) {
    throw new Response("Enter a site title of at most 255 characters", { status: 400 });
  }
  if (description !== null && (typeof description !== "string" || description.length > 5000)) {
    throw new Response("Enter a valid site description", { status: 400 });
  }
  if (name === null && description === null) throw new Response("No site setting supplied", { status: 400 });
  const { pool } = await getReadyAuth();
  const changed = await pool.query<{
    site_title: string; site_description: string; last_updated: Date;
  }>("UPDATE core_siteinfo SET site_title = COALESCE($1, site_title), " +
    "site_description = COALESCE($2, site_description), last_updated = now() " +
    "WHERE id = (SELECT id FROM core_siteinfo ORDER BY id LIMIT 1) " +
    "RETURNING site_title, site_description, last_updated", [
      typeof name === "string" ? name.trim() : null, description,
    ]);
  if (!changed.rows[0]) throw new Response("Site information is missing", { status: 503 });
  return { site_name: changed.rows[0].site_title,
    site_description: changed.rows[0].site_description,
    last_updated: changed.rows[0].last_updated.toISOString() };
}

export async function readEmailSettings(request: Request) {
  await requireSiteAdmin(request);
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query<{
    host: string; port: number; username: string; from_email: string; use_tls: boolean;
  }>("SELECT host, port, username, from_email, use_tls FROM core_smtpsettings ORDER BY id LIMIT 1");
  return { configured: !!rows[0], skipped: getSetupConfig().EMAIL_SETUP_SKIPPED === "true",
    host: rows[0]?.host || "", port: rows[0]?.port || 0,
    username: rows[0]?.username || "", from_email: rows[0]?.from_email || "",
    use_tls: rows[0]?.use_tls ?? true };
}

export async function updateEmailSettings(request: Request, input: Record<string, unknown>) {
  await requireSiteAdmin(request);
  const { pool } = await getReadyAuth();
  const prior = await pool.query<{ username: string; password: string }>(
    "SELECT username, password FROM core_smtpsettings ORDER BY id LIMIT 1");
  const merged = { ...input };
  if (!merged.password && merged.username === prior.rows[0]?.username) {
    merged.password = prior.rows[0].password;
  }
  const smtp = smtpInput(merged);
  await testSmtp(smtp);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1, $2)", SETUP_LOCK);
    const changed = await client.query("UPDATE core_smtpsettings SET " +
      "host = $1, port = $2, username = $3, password = $4, use_tls = $5, from_email = $6 " +
      "WHERE id = (SELECT id FROM core_smtpsettings ORDER BY id LIMIT 1) RETURNING id",
      [smtp.host, smtp.port, smtp.username, smtp.password, smtp.use_tls, smtp.from_email]);
    if (!changed.rowCount) {
      await client.query("INSERT INTO core_smtpsettings " +
        "(host, port, username, password, use_tls, from_email) VALUES ($1, $2, $3, $4, $5, $6)",
        [smtp.host, smtp.port, smtp.username, smtp.password, smtp.use_tls, smtp.from_email]);
    }
    publishConfig({ EMAIL_SETUP_SKIPPED: null });
    await client.query("COMMIT");
    return { configured: true };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export async function readCaptchaSettings(request: Request) {
  await requireSiteAdmin(request);
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query<{ captcha_mode: string; recaptcha_site_key: string }>(
    "SELECT captcha_mode, recaptcha_site_key FROM core_siteinfo ORDER BY id LIMIT 1");
  return { captcha_mode: rows[0]?.captcha_mode || "none",
    recaptcha_site_key: rows[0]?.recaptcha_site_key || "",
    has_secret: !!getSetupConfig().RECAPTCHA_SECRET_KEY };
}

export async function updateCaptchaSettings(request: Request, input: Record<string, unknown>) {
  await requireSiteAdmin(request);
  const { pool } = await getReadyAuth();
  const prior = await pool.query<{ recaptcha_site_key: string }>(
    "SELECT recaptcha_site_key FROM core_siteinfo ORDER BY id LIMIT 1");
  const merged = { ...input };
  if (merged.captcha_mode === "recaptcha" && !merged.recaptcha_secret_key &&
      merged.recaptcha_site_key === prior.rows[0]?.recaptcha_site_key) {
    merged.recaptcha_secret_key = getSetupConfig().RECAPTCHA_SECRET_KEY || "";
  }
  const { mode, siteKey, secretKey } = captchaChoice(merged);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1, $2)", SETUP_LOCK);
    const changed = await client.query("UPDATE core_siteinfo SET " +
      "captcha_mode = $1, recaptcha_site_key = $2, last_updated = now() " +
      "WHERE id = (SELECT id FROM core_siteinfo ORDER BY id LIMIT 1) RETURNING id",
      [mode, mode === "recaptcha" ? siteKey : ""]);
    if (!changed.rowCount) throw new Response("Site information is missing", { status: 503 });
    publishConfig({ RECAPTCHA_SECRET_KEY: mode === "recaptcha" ? secretKey : null });
    await client.query("COMMIT");
    return { captcha_mode: mode, recaptcha_site_key: mode === "recaptcha" ? siteKey : "",
      has_secret: mode === "recaptcha" };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}
