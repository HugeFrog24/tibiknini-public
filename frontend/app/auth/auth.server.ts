import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { username } from "better-auth/plugins";
import { parse } from "dotenv";
import { ensureContentSchema } from "../content/schema.server";
import { enqueueMail, ensureMailOutbox } from "../mail/outbox.server";
import { Pool } from "pg";
import { hashCompatiblePassword, verifyCompatiblePassword } from "./password.server";

const configDir = process.env.SETUP_CONFIG_DIR || join(process.cwd(), "auth-data");

export function getSetupConfig(): Record<string, string> {
  const path = join(configDir, "backend.env");
  return existsSync(path) ? parse(readFileSync(path)) : {};
}

export function authSecret(): string {
  if (process.env.BETTER_AUTH_SECRET) return process.env.BETTER_AUTH_SECRET;
  return persistentSecret("better-auth-secret", 0o600);
}

function persistentSecret(name: string, mode: number): string {
  mkdirSync(configDir, { recursive: true });
  const path = join(configDir, name);
  if (!existsSync(path)) {
    const temporary = join(configDir, `.${name}.${randomUUID()}.tmp`);
    writeFileSync(temporary, randomBytes(48).toString("base64url"), { flag: "wx", mode });
    try {
      // Link only a fully written file, and never replace a winner's secret.
      linkSync(temporary, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    } finally {
      unlinkSync(temporary);
    }
  }
  const secret = readFileSync(path, "utf8").trim();
  if (secret.length < 32) throw new Error(`${name} is too short`);
  return secret;
}

function createAuth() {
  const config = getSetupConfig();
  const pool = new Pool({
    host: config.POSTGRES_HOST || process.env.POSTGRES_HOST,
    port: Number(config.POSTGRES_PORT || process.env.POSTGRES_PORT || 5432),
    database: config.POSTGRES_DB || process.env.POSTGRES_DB,
    user: config.POSTGRES_USER || process.env.POSTGRES_USER,
    password: config.POSTGRES_PASSWORD || process.env.POSTGRES_PASSWORD,
  });
  // Idle clients emit here when PostgreSQL restarts. pg removes those clients;
  // keep the web process alive so subsequent requests can reconnect.
  pool.on("error", (error) => console.error("Authentication database pool error:", error.message));
  const domain = process.env.DOMAIN_NAME || "localhost";
  const loopback = domain === "localhost" || domain === "127.0.0.1";
  const allowedHosts = [domain, "localhost", "localhost:*", "127.0.0.1", "127.0.0.1:*", "frontend:3000"];

  const auth = betterAuth({
    database: pool,
    secret: authSecret(),
    basePath: "/api/better-auth",
    baseURL: { allowedHosts, protocol: "auto" },
    advanced: {
      trustedProxyHeaders: true,
      useSecureCookies: process.env.AUTH_SECURE_COOKIES === "false" ? false : !loopback,
      ipAddress: { ipAddressHeaders: ["x-real-ip"] },
    },
    rateLimit: { enabled: true, storage: "database" },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      revokeSessionsOnPasswordReset: true,
      password: { hash: hashCompatiblePassword, verify: verifyCompatiblePassword },
      sendResetPassword: async ({ user, url, token }) => {
        // Better Auth creates the token before this callback. Persist the mail
        // before responding; SMTP delivery happens in the separate worker.
        const client = await pool.connect();
        try {
          const legacy = await client.query<{ id: string }>(
            "SELECT id FROM users_customuser WHERE uuid::text = $1", [user.id]);
          if (!legacy.rows[0]) throw new Error("Legacy user mapping is missing");
          await enqueueMail(client, {
            key: `password-reset:${createHash("sha256").update(token).digest("hex")}`,
            to: user.email, subject: "Reset your password",
            recipientUserId: Number(legacy.rows[0].id), requireActive: true,
            body: `Use this link to reset your password:\n\n${url}\n\nIf you did not request this, ignore this email.`,
            expiresAt: new Date(Date.now() + 60 * 60 * 1000),
          });
        } finally { client.release(); }
      },
    },
    plugins: [
      username({
        displayUsername: false,
        minUsernameLength: 1,
        maxUsernameLength: 30,
        usernameNormalization: (value) => value.toLowerCase(),
        usernameValidator: (value) => /^[a-z0-9._-]+$/.test(value),
      }),
    ],
  });
  return { auth, pool };
}

let instance: ReturnType<typeof createAuth> | undefined;
let ready: Promise<void> | undefined;

export function getAuth() {
  instance ??= createAuth();
  return instance;
}

export async function getReadyAuth() {
  const current = getAuth();
  ready ??= (async () => {
    const client = await current.pool.connect();
    try {
      await client.query("BEGIN");
      // One database-wide initializer, even with multiple frontend workers.
      await client.query("SELECT pg_advisory_xact_lock(1414087241, 1096111176)");
      const { rows } = await client.query("SELECT to_regclass('public.user') AS auth_user_table");
      const { toBeCreated, toBeAdded, toBeAddedIndexes, unsafeChanges, runMigrations } =
        await getMigrations(current.auth.options);
      if (!rows[0].auth_user_table) {
        // Fresh web setup: create the initial Better Auth tables on first use.
        await runMigrations();
      } else if (toBeCreated.length === 1 && toBeCreated[0].table === "rateLimit" &&
          !toBeAdded.length && !toBeAddedIndexes.length && !unsafeChanges.length) {
        // Existing restored sites need only this additive table. The advisory
        // lock serializes frontend processes before any auth request proceeds.
        await runMigrations();
      } else if (toBeCreated.length || toBeAdded.length || toBeAddedIndexes.length || unsafeChanges.length) {
        throw new Error("Better Auth schema upgrade requires an explicit migration");
      }
      await client.query(`
      CREATE TABLE IF NOT EXISTS auth_legacy_user_map (
        legacy_user_id bigint PRIMARY KEY REFERENCES users_customuser(id) ON DELETE CASCADE,
        auth_user_id text NOT NULL UNIQUE REFERENCES "user"(id) ON DELETE CASCADE
      )
    `);
      await client.query(`
      CREATE TABLE IF NOT EXISTS auth_registration_limit (
        ip text PRIMARY KEY,
        window_start timestamptz NOT NULL,
        attempts integer NOT NULL
      )
    `);
      await ensureContentSchema(client);
      await ensureMailOutbox(client);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  })().catch((error) => {
    ready = undefined;
    throw error;
  });
  await ready;
  return current;
}

export async function importLegacyUser(column: "username" | "email", value: string) {
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT id, uuid, username, email, first_name, last_name, password,
              is_active, password_change_required, date_joined
       FROM users_customuser WHERE lower(${column}) = lower($1) LIMIT 1 FOR UPDATE`,
      [value],
    );
    const user = rows[0];
    if (!user || !user.is_active) {
      await client.query("COMMIT");
      return { canSignIn: false, canReset: false };
    }
    const authUserId = String(user.uuid);
    const mapped = await client.query(
      "SELECT auth_user_id FROM auth_legacy_user_map WHERE legacy_user_id = $1",
      [user.id],
    );
    if (!mapped.rowCount) {
      if (!user.password?.startsWith("pbkdf2_sha256$")) {
        await client.query("COMMIT");
        return { canSignIn: false, canReset: false };
      }
      const name = [user.first_name, user.last_name].filter(Boolean).join(" ") || user.username;
      await client.query(
        `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt", username)
         VALUES ($1, $2, $3, false, $4, $4, $5)`,
        [authUserId, name, user.email.toLowerCase(), user.date_joined, user.username],
      );
      await client.query(
        `INSERT INTO account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
         VALUES ($1, $2, 'credential', $2, $3, $4, $4)`,
        [randomUUID(), authUserId, user.password, user.date_joined],
      );
      await client.query(
        "INSERT INTO auth_legacy_user_map (legacy_user_id, auth_user_id) VALUES ($1, $2)",
        [user.id, authUserId],
      );
    } else if (mapped.rows[0].auth_user_id !== authUserId) {
      throw new Error("Legacy user mapping mismatch");
    } else if (user.password_change_required) {
      // The earlier one-time import proof omitted credentials for users who
      // needed a reset. Add one so Better Auth can complete that reset.
      const credential = await client.query(
        "SELECT 1 FROM account WHERE \"userId\" = $1 AND \"providerId\" = 'credential' LIMIT 1",
        [authUserId],
      );
      if (!credential.rowCount) {
        await client.query(
          `INSERT INTO account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
           VALUES ($1, $2, 'credential', $2, $3, $4, $4)`,
          [randomUUID(), authUserId, user.password, user.date_joined],
        );
      }
    }
    let canSignIn = !user.password_change_required;
    if (!canSignIn) {
      const credential = await client.query(
        "SELECT password FROM account WHERE \"userId\" = $1 AND \"providerId\" = 'credential' LIMIT 1",
        [authUserId],
      );
      if (credential.rows[0]?.password && !credential.rows[0].password.startsWith("pbkdf2_sha256$")) {
        await client.query(
          "UPDATE users_customuser SET password_change_required = false WHERE id = $1",
          [user.id],
        );
        canSignIn = true;
      }
    }
    await client.query("COMMIT");
    return { canSignIn, canReset: true, userId: authUserId };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
