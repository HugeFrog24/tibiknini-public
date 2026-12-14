import { requireFinishedSetup, requireSameOrigin } from "./account.server";
import { getReadyAuth, getSetupConfig, importLegacyUser } from "./auth.server";
import { verifyCompatiblePassword } from "./password.server";
import { publishConfig, SETUP_LOCK } from "../setup/setup-config.server";

export async function captchaRecoveryAvailable(): Promise<boolean> {
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query("SELECT captcha_mode, recaptcha_site_key FROM core_siteinfo LIMIT 1");
  const site = rows[0];
  return site?.captcha_mode === "recaptcha" &&
    (!site.recaptcha_site_key || !getSetupConfig().RECAPTCHA_SECRET_KEY);
}

async function reserveRecoveryAttempt(request: Request, username: string) {
  const { pool } = await getReadyAuth();
  const ip = (request.headers.get("x-real-ip") || "unknown").slice(0, 64);
  for (const key of [`captcha-recovery-ip:${ip}`, `captcha-recovery-user:${username}`].sort()) {
    const { rowCount } = await pool.query(`
      INSERT INTO auth_registration_limit (ip, window_start, attempts)
      VALUES ($1, now(), 1)
      ON CONFLICT (ip) DO UPDATE SET
        window_start = CASE WHEN auth_registration_limit.window_start < now() - interval '1 hour'
          THEN now() ELSE auth_registration_limit.window_start END,
        attempts = CASE WHEN auth_registration_limit.window_start < now() - interval '1 hour'
          THEN 1 ELSE auth_registration_limit.attempts + 1 END
      WHERE auth_registration_limit.window_start < now() - interval '1 hour'
         OR auth_registration_limit.attempts < 5
      RETURNING attempts
    `, [key]);
    if (!rowCount) throw new Response("Too many recovery attempts. Try again later.", { status: 429 });
  }
}

export async function recoverCaptcha(request: Request) {
  requireSameOrigin(request);
  await requireFinishedSetup();
  if (!await captchaRecoveryAvailable()) {
    throw new Response("Bot protection is already configured.", { status: 409 });
  }
  if (Number(request.headers.get("content-length") || 0) > 8192) {
    throw new Response("Recovery form is too large.", { status: 413 });
  }
  const form = await request.formData();
  const username = String(form.get("admin_username") || "").trim().toLowerCase();
  const password = String(form.get("admin_password") || "");
  const mode = form.get("captcha_mode");
  const siteKey = String(form.get("recaptcha_site_key") || "").trim();
  const secretKey = String(form.get("recaptcha_secret_key") || "").trim();
  if (!/^[a-z0-9._-]{1,30}$/.test(username) || !password || password.length > 1024) {
    throw new Response("Enter a valid admin username and password.", { status: 400 });
  }
  if (mode !== "none" && mode !== "recaptcha") {
    throw new Response("Choose bot protection explicitly.", { status: 400 });
  }
  if (mode === "recaptcha" && ![siteKey, secretKey].every((key) => /^[A-Za-z0-9_-]{1,255}$/.test(key))) {
    throw new Response("Enter valid reCAPTCHA site and secret keys.", { status: 400 });
  }

  await reserveRecoveryAttempt(request, username);
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query(`
    SELECT legacy.uuid::text AS uuid, legacy.is_active, legacy.is_superuser,
           legacy.password_change_required, legacy.password AS legacy_password,
           mapping.auth_user_id, credential.password AS auth_password
    FROM users_customuser legacy
    LEFT JOIN auth_legacy_user_map mapping ON mapping.legacy_user_id = legacy.id
    LEFT JOIN account credential ON credential."userId" = mapping.auth_user_id
      AND credential."providerId" = 'credential'
    WHERE lower(legacy.username) = $1 LIMIT 1
  `, [username]);
  const admin = rows[0];
  const hash = admin?.auth_user_id ? admin.auth_password : admin?.legacy_password;
  if (!admin?.is_active || !admin.is_superuser ||
      (admin.auth_user_id && admin.auth_user_id !== admin.uuid) || typeof hash !== "string") {
    throw new Response("Admin credentials were not accepted.", { status: 401 });
  }
  let valid = false;
  try {
    valid = await verifyCompatiblePassword({ hash, password });
  } catch {
    // A malformed or unavailable credential must fail closed.
  }
  if (!valid) throw new Response("Admin credentials were not accepted.", { status: 401 });

  const imported = await importLegacyUser("username", username);
  if (!imported.canSignIn || imported.userId !== admin.uuid) {
    throw new Response("Admin credentials were not accepted.", { status: 401 });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1, $2)", SETUP_LOCK);
    const lockedAdmin = await client.query(`
      SELECT id, uuid::text AS uuid, is_active, is_superuser, password_change_required
      FROM users_customuser WHERE lower(username) = $1 FOR UPDATE
    `, [username]);
    const current = lockedAdmin.rows[0];
    if (!current?.is_active || !current.is_superuser || current.password_change_required ||
        current.uuid !== admin.uuid) {
      throw new Response("Admin credentials were not accepted.", { status: 401 });
    }
    const credential = await client.query(`
      SELECT account.password FROM auth_legacy_user_map mapping
      JOIN account ON account."userId" = mapping.auth_user_id
        AND account."providerId" = 'credential'
      WHERE mapping.legacy_user_id = $1 AND mapping.auth_user_id = $2
      FOR UPDATE OF account
    `, [current.id, current.uuid]);
    if (credential.rows[0]?.password !== hash) {
      throw new Response("Admin credentials changed. Reload this page.", { status: 409 });
    }
    const site = await client.query(`
      SELECT id, captcha_mode, recaptcha_site_key
      FROM core_siteinfo ORDER BY id LIMIT 1 FOR UPDATE
    `);
    if (!site.rows[0] || site.rows[0].captcha_mode !== "recaptcha" ||
        (site.rows[0].recaptcha_site_key && getSetupConfig().RECAPTCHA_SECRET_KEY)) {
      throw new Response("Bot protection changed. Reload this page.", { status: 409 });
    }
    await client.query(`
      UPDATE core_siteinfo SET captcha_mode = $1, recaptcha_site_key = $2,
        last_updated = now() WHERE id = $3
    `, [mode, mode === "recaptcha" ? siteKey : "", site.rows[0].id]);
    publishConfig({ RECAPTCHA_SECRET_KEY: mode === "recaptcha" ? secretKey : null });
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
