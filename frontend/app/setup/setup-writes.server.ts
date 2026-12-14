import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import nodemailer from "nodemailer";
import { Client, type PoolClient } from "pg";
import legacySchema from "./schema.sql?raw";
import schemaSeed from "./schema-seed.sql?raw";
import privacyPolicy from "./fixtures/privacy_policy.md?raw";
import termsOfService from "./fixtures/terms_of_service.md?raw";
import reasonsSource from "./fixtures/default_report_reasons.json?raw";
import { getReadyAuth, getSetupConfig } from "../auth/auth.server";
import { hashCompatiblePassword } from "../auth/password.server";
import { validateNewPassword } from "../auth/password-policy";
import {
  configPath, getSetupStatus, publishConfig, SETUP_LOCK, type DbConfig,
} from "./setup-config.server";

type SmtpConfig = {
  host: string; port: number; username: string; password: string;
  from_email: string; use_tls: boolean;
};
const reasons = JSON.parse(reasonsSource) as { fields: {
  name: string; description: string; is_active: boolean;
  created_at: string; last_modified_at: string;
} }[];

function requiredText(input: Record<string, unknown>, key: string, maximum: number) {
  const value = typeof input[key] === "string" ? input[key].trim() : "";
  if (!value || value.length > maximum || /[\r\n]/.test(value)) {
    throw new Response("Enter a valid " + key, { status: 400 });
  }
  return value;
}

function databaseInput(input: Record<string, unknown>): DbConfig {
  const host = requiredText(input, "db_host", 255);
  const port = Number(input.db_port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Response("Enter a valid database port", { status: 400 });
  }
  const name = requiredText(input, "db_name", 63);
  const user = requiredText(input, "db_user", 63);
  const password = input.db_password;
  if (typeof password !== "string" || !password || password.length > 1024 ||
      /[\r\n]/.test(password)) {
    throw new Response("Enter a valid database password", { status: 400 });
  }
  return { POSTGRES_HOST: host, POSTGRES_PORT: String(port), POSTGRES_DB: name,
    POSTGRES_USER: user, POSTGRES_PASSWORD: password };
}

export async function configureDatabase(input: Record<string, unknown>) {
  if ((await getSetupStatus()).database_configured) {
    throw new Response("Database setup is already complete", { status: 409 });
  }
  const config = databaseInput(input);
  const client = new Client({
    host: config.POSTGRES_HOST, port: Number(config.POSTGRES_PORT),
    database: config.POSTGRES_DB, user: config.POSTGRES_USER,
    password: config.POSTGRES_PASSWORD, connectionTimeoutMillis: 3000,
  });
  try {
    await client.connect();
  } catch {
    throw new Response("Could not connect to the database", { status: 400 });
  }
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1, $2)", SETUP_LOCK);
    const { rows } = await client.query<{
      users: string | null; site: string | null; smtp: string | null; auth_user: string | null;
    }>("SELECT to_regclass('public.users_customuser')::text AS users, " +
      "to_regclass('public.core_siteinfo')::text AS site, " +
      "to_regclass('public.core_smtpsettings')::text AS smtp, " +
      "to_regclass('public.user')::text AS auth_user");
    if (Object.values(rows[0]).every((value) => !value)) {
      await client.query(legacySchema);
      await client.query(schemaSeed);
    } else if (!Object.values(rows[0]).every(Boolean)) {
      throw new Response("Database schema is mixed; complete its migration before setup", { status: 409 });
    }
    await client.query("COMMIT");
    try {
      // The config is visible only after the database can serve it.
      publishConfig(config, !existsSync(configPath));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        throw new Response("Another database setup completed first; reload", { status: 409 });
      }
      throw error;
    }
    return getSetupStatus();
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function createInitialAdmin(input: Record<string, unknown>) {
  const status = await getSetupStatus();
  if (!status.database_configured || status.superuser_exists) {
    throw new Response("Admin setup is unavailable at this step", { status: 409 });
  }
  const username = requiredText(input, "admin_username", 30).toLowerCase();
  const email = requiredText(input, "admin_email", 254).toLowerCase();
  const password = input.admin_password;
  if (!/^[a-z0-9._-]{1,30}$/.test(username) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== "string" || password !== input.admin_password2 ||
      validateNewPassword(password, username, email)) {
    throw new Response("Enter a valid admin name, email and matching password", { status: 400 });
  }
  const hash = await hashCompatiblePassword(password);
  const authId = randomUUID();
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1, $2)", SETUP_LOCK);
    const prior = await client.query("SELECT id FROM users_customuser WHERE is_superuser = true LIMIT 1");
    if (prior.rowCount) throw new Response("Admin already exists", { status: 409 });
    const collision = await client.query(
      "SELECT id FROM users_customuser WHERE lower(username) = $1 OR lower(email) = $2 LIMIT 1",
      [username, email],
    );
    if (collision.rowCount) throw new Response("Admin name or email is already used", { status: 409 });
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO users_customuser " +
      "(password, is_superuser, username, first_name, last_name, email, " +
      "is_staff, is_active, date_joined, agreed_tos_version, " +
      "password_change_required, password_changed_date, uuid) " +
      "VALUES ('!', true, $1, '', '', $2, true, true, now(), 0, false, now(), $3) RETURNING id",
      [username, email, authId]);
    const legacyId = inserted.rows[0].id;
    await client.query("INSERT INTO users_profile (user_id, bio) VALUES ($1, '')", [legacyId]);
    await client.query('INSERT INTO "user" ' +
      '(id, name, email, "emailVerified", "createdAt", "updatedAt", username) ' +
      'VALUES ($1, $2, $3, false, now(), now(), $2)', [authId, username, email]);
    await client.query('INSERT INTO account ' +
      '(id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt") ' +
      "VALUES ($1, $2, 'credential', $2, $3, now(), now())", [randomUUID(), authId, hash]);
    await client.query("INSERT INTO auth_legacy_user_map (legacy_user_id, auth_user_id) VALUES ($1, $2)",
      [legacyId, authId]);
    await client.query("COMMIT");
    return getSetupStatus();
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export function captchaChoice(input: Record<string, unknown>) {
  const mode = input.captcha_mode;
  const siteKey = typeof input.recaptcha_site_key === "string" ? input.recaptcha_site_key.trim() : "";
  const secretKey = typeof input.recaptcha_secret_key === "string" ? input.recaptcha_secret_key.trim() : "";
  if (mode !== "none" && mode !== "recaptcha") {
    throw new Response("Choose bot protection explicitly", { status: 400 });
  }
  if (mode === "recaptcha" && ![siteKey, secretKey].every((key) => /^[A-Za-z0-9_-]{1,255}$/.test(key))) {
    throw new Response("Valid reCAPTCHA keys are required", { status: 400 });
  }
  return { mode, siteKey, secretKey };
}

async function seedSiteContent(client: PoolClient) {
  await client.query("INSERT INTO core_privacypolicy " +
    "(id, content, version, title, last_updated) VALUES (1, $1, 1, 'Privacy Policy', now()) " +
    "ON CONFLICT (id) DO NOTHING", [privacyPolicy]);
  await client.query("INSERT INTO core_termsofservice " +
    "(id, content, version, title, last_updated) VALUES (1, $1, 1, 'Terms of Service', now()) " +
    "ON CONFLICT (id) DO NOTHING", [termsOfService]);
  const count = await client.query<{ count: number }>("SELECT count(*)::int AS count FROM moderation_reportreason");
  if (count.rows[0].count === 0) {
    for (const reason of reasons) {
      await client.query("INSERT INTO moderation_reportreason " +
        "(name, description, is_active, created_at, last_modified_at) " +
        "VALUES ($1, $2, $3, $4, $5)", [
        reason.fields.name, reason.fields.description, reason.fields.is_active,
        reason.fields.created_at, reason.fields.last_modified_at,
      ]);
    }
  }
  await client.query("SELECT setval('core_privacypolicy_id_seq', GREATEST((SELECT max(id) FROM core_privacypolicy), 1))");
  await client.query("SELECT setval('core_termsofservice_id_seq', GREATEST((SELECT max(id) FROM core_termsofservice), 1))");
}

export async function configureSite(input: Record<string, unknown>) {
  const status = await getSetupStatus();
  if (!status.database_configured || !status.superuser_exists || status.site_title_set) {
    throw new Response("Site setup is unavailable at this step", { status: 409 });
  }
  const title = requiredText(input, "site_title", 255);
  const description = typeof input.site_description === "string" ? input.site_description.trim() : "";
  if (description.length > 5000) {
    throw new Response("Site description is too long", { status: 400 });
  }
  const { mode, siteKey, secretKey } = captchaChoice(input);
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1, $2)", SETUP_LOCK);
    const prior = await client.query(
      "SELECT id FROM core_siteinfo WHERE nullif(btrim(site_title), '') IS NOT NULL LIMIT 1");
    if (prior.rowCount) throw new Response("Site information is already configured", { status: 409 });
    await client.query("INSERT INTO core_siteinfo " +
      "(id, site_title, site_description, last_updated, captcha_mode, recaptcha_site_key) " +
      "VALUES (1, $1, $2, now(), $3, $4) " +
      "ON CONFLICT (id) DO UPDATE SET site_title = EXCLUDED.site_title, " +
      "site_description = EXCLUDED.site_description, " +
      "captcha_mode = EXCLUDED.captcha_mode, recaptcha_site_key = EXCLUDED.recaptcha_site_key, " +
      "last_updated = now()", [title, description, mode, mode === "recaptcha" ? siteKey : ""]);
    await seedSiteContent(client);
    publishConfig({ RECAPTCHA_SECRET_KEY: mode === "recaptcha" ? secretKey : null });
    await client.query("COMMIT");
    return getSetupStatus();
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export function smtpInput(input: Record<string, unknown>): SmtpConfig {
  const host = requiredText(input, "host", 255);
  const port = Number(input.port);
  const username = typeof input.username === "string" ? input.username : "";
  const password = typeof input.password === "string" ? input.password : "";
  const fromEmail = requiredText(input, "from_email", 254);
  if (!Number.isInteger(port) || port < 1 || port > 65535 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromEmail) ||
      username.length > 255 || password.length > 255 || Boolean(username) !== Boolean(password) ||
      typeof input.use_tls !== "boolean") {
    throw new Response("Enter valid SMTP settings", { status: 400 });
  }
  return { host, port, username, password, from_email: fromEmail, use_tls: input.use_tls };
}

export async function testSmtp(config: SmtpConfig) {
  const transport = nodemailer.createTransport({
    host: config.host, port: config.port, secure: config.port === 465,
    requireTLS: config.use_tls && config.port !== 465, ignoreTLS: !config.use_tls,
    auth: config.username ? { user: config.username, pass: config.password } : undefined,
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 5000,
  });
  try {
    await transport.verify();
    await transport.sendMail({
      from: config.from_email, to: config.from_email,
      subject: "Test Email", text: "This is a test email from your application setup.",
    });
  } catch {
    throw new Response("Could not send a test email with these SMTP settings", { status: 400 });
  } finally {
    transport.close();
  }
}

export async function testSetupEmail(input: Record<string, unknown>) {
  const status = await getSetupStatus();
  if (!status.database_configured || !status.superuser_exists || !status.site_title_set ||
      status.email_configured) {
    throw new Response("Email test is unavailable at this step", { status: 409 });
  }
  await testSmtp(smtpInput(input));
}

export async function configureEmail(input: Record<string, unknown>) {
  const status = await getSetupStatus();
  if (!status.database_configured || !status.superuser_exists || !status.site_title_set ||
      status.email_configured) {
    throw new Response("Email setup is unavailable at this step", { status: 409 });
  }
  const skip = input.skip === true;
  const smtp = skip ? null : smtpInput(input);
  if (smtp) await testSmtp(smtp);
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1, $2)", SETUP_LOCK);
    const existing = await client.query("SELECT id FROM core_smtpsettings LIMIT 1 FOR UPDATE");
    if (existing.rowCount || getSetupConfig().EMAIL_SETUP_SKIPPED === "true") {
      throw new Response("Email setup is already complete", { status: 409 });
    }
    if (smtp) {
      await client.query("INSERT INTO core_smtpsettings " +
        "(host, port, username, password, use_tls, from_email) " +
        "VALUES ($1, $2, $3, $4, $5, $6)", [
        smtp.host, smtp.port, smtp.username, smtp.password, smtp.use_tls, smtp.from_email,
      ]);
    } else {
      publishConfig({ EMAIL_SETUP_SKIPPED: "true" });
    }
    await client.query("COMMIT");
    return getSetupStatus();
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
