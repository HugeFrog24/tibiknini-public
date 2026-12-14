import { randomUUID } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { getSetupConfig } from "../auth/auth.server";

export type SetupStatus = {
  database_configured: boolean;
  superuser_exists: boolean;
  site_title_set: boolean;
  email_configured: boolean;
  status: "complete" | "incomplete";
};
export type DbConfig = {
  POSTGRES_HOST: string; POSTGRES_PORT: string; POSTGRES_DB: string;
  POSTGRES_USER: string; POSTGRES_PASSWORD: string;
};

const configDir = process.env.SETUP_CONFIG_DIR || join(process.cwd(), "auth-data");
export const configPath = join(configDir, "backend.env");
export const SETUP_LOCK = [1414087241, 1397051472];
const DB_KEYS = ["POSTGRES_HOST", "POSTGRES_PORT", "POSTGRES_DB", "POSTGRES_USER", "POSTGRES_PASSWORD"] as const;
let statusPool: Pool | undefined;
let statusPoolKey = "";

export function dbConfigFromFile(): DbConfig | null {
  const config = getSetupConfig();
  if (!DB_KEYS.every((key) => config[key])) return null;
  return Object.fromEntries(DB_KEYS.map((key) => [key, config[key]])) as DbConfig;
}

export function poolForStatus(config: DbConfig) {
  const key = JSON.stringify(DB_KEYS.map((field) => config[field]));
  if (statusPool && key === statusPoolKey) return statusPool;
  const old = statusPool;
  statusPoolKey = key;
  statusPool = new Pool({
    host: config.POSTGRES_HOST, port: Number(config.POSTGRES_PORT),
    database: config.POSTGRES_DB, user: config.POSTGRES_USER,
    password: config.POSTGRES_PASSWORD, max: 3, connectionTimeoutMillis: 3000,
  });
  statusPool.on("error", (error) => console.error("Setup status pool error:", error.message));
  if (old) void old.end().catch((error) => console.error("Old setup pool close failed:", error));
  return statusPool;
}

export function publishConfig(values: Record<string, string | null>, initial = false) {
  mkdirSync(configDir, { recursive: true });
  const lines = existsSync(configPath) ? readFileSync(configPath, "utf8").split(/\r?\n/) : [];
  const updated = lines.filter((line) => !Object.prototype.hasOwnProperty.call(values, line.split("=", 1)[0]));
  for (const [key, value] of Object.entries(values)) {
    if (!/^[A-Z_]+$/.test(key)) throw new Error("Invalid setup config key");
    if (value !== null) {
      if (/[\r\n]/.test(value)) throw new Response("Invalid setup value", { status: 400 });
      updated.push(key + "=" + JSON.stringify(value));
    }
  }
  const temporary = join(configDir, ".backend-env-" + randomUUID() + ".tmp");
  writeFileSync(temporary, updated.filter(Boolean).join("\n") + "\n", { flag: "wx", mode: 0o600 });
  try {
    if (initial) linkSync(temporary, configPath);
    else renameSync(temporary, configPath);
  } finally {
    // rename() consumes the temporary file; link() leaves it in place.
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

export async function getSetupStatus(): Promise<SetupStatus> {
  const status: SetupStatus = {
    database_configured: false, superuser_exists: false,
    site_title_set: false, email_configured: false, status: "incomplete",
  };
  const config = dbConfigFromFile();
  if (!config) return status;
  try {
    const pool = poolForStatus(config);
    const tables = await pool.query<{
      users: string | null; site: string | null; smtp: string | null; auth_user: string | null;
    }>("SELECT to_regclass('public.users_customuser')::text AS users, " +
      "to_regclass('public.core_siteinfo')::text AS site, " +
      "to_regclass('public.core_smtpsettings')::text AS smtp, " +
      "to_regclass('public.user')::text AS auth_user");
    if (!Object.values(tables.rows[0]).every(Boolean)) return status;
    status.database_configured = true;
    const state = await pool.query<{
      superuser_exists: boolean; site_title_set: boolean; smtp_configured: boolean;
    }>("SELECT EXISTS (SELECT 1 FROM users_customuser WHERE is_superuser = true) AS superuser_exists, " +
      "EXISTS (SELECT 1 FROM core_siteinfo WHERE nullif(btrim(site_title), '') IS NOT NULL) AS site_title_set, " +
      "EXISTS (SELECT 1 FROM core_smtpsettings WHERE host <> '' AND port BETWEEN 1 AND 65535 " +
      "AND from_email <> '' AND (username = '') = (password = '')) AS smtp_configured");
    status.superuser_exists = state.rows[0].superuser_exists;
    status.site_title_set = state.rows[0].site_title_set;
    status.email_configured = state.rows[0].smtp_configured ||
      getSetupConfig().EMAIL_SETUP_SKIPPED === "true";
    if (status.database_configured && status.superuser_exists &&
        status.site_title_set && status.email_configured) status.status = "complete";
  } catch {
    // The setup page remains reachable if the database is down or half-created.
  }
  return status;
}

export async function requireFinishedSetup() {
  if ((await getSetupStatus()).status !== "complete") {
    throw new Response("Setup required", { status: 503 });
  }
}

export async function getPublicSiteInfo() {
  const config = dbConfigFromFile();
  if (!config) return { site_name: "Tibiknini", site_description: "" };
  try {
    const { rows } = await poolForStatus(config).query<{
      site_title: string; site_description: string;
    }>("SELECT site_title, site_description FROM core_siteinfo ORDER BY id LIMIT 1");
    return { site_name: rows[0]?.site_title || "Tibiknini",
      site_description: rows[0]?.site_description || "" };
  } catch {
    return { site_name: "Tibiknini", site_description: "" };
  }
}
