import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { getApiUrl } from "../env.server";
import { bridgeSecret, getReadyAuth } from "./auth.server";
import { hashCompatiblePassword } from "./password.server";
import { validateNewPassword } from "./password-policy";

export class AccountInputError extends Error {
  constructor(public fields: Record<string, string>, public status = 400) {
    super("Invalid account input");
  }
}

export function requireSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  // The public request is HTTPS even though Nginx forwards it to the app over
  // HTTP. Nginx replaces this header, so the browser cannot choose its value.
  const forwardedProto = request.headers.get("x-forwarded-proto");
  const protocol = forwardedProto || new URL(request.url).protocol.slice(0, -1);
  const host = request.headers.get("host") || new URL(request.url).host;
  if ((protocol !== "http" && protocol !== "https") ||
      !origin || origin !== `${protocol}://${host}`) {
    throw new Response("Invalid request origin", { status: 403 });
  }
}

export function requireSameOriginJson(request: Request) {
  requireSameOrigin(request);
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new Response("Expected JSON", { status: 415 });
  }
}

export async function readAccountJson(request: Request): Promise<Record<string, unknown>> {
  const body = await request.text();
  if (body.length > 16_384) throw new Response("Request too large", { status: 413 });
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Return the same response for malformed JSON and other invalid shapes.
  }
  throw new Response("Invalid JSON", { status: 400 });
}

export async function requireFinishedSetup() {
  try {
    const response = await fetch(`${getApiUrl()}/api/setup/status/`, {
      signal: AbortSignal.timeout(3000),
    });
    if (response.status === 200) return;
  } catch {
    // A missing setup status must fail closed.
  }
  throw new Response("Setup required", { status: 503 });
}

function normalizedRegistration(input: Record<string, unknown>) {
  const username = typeof input.username === "string" ? input.username.trim().toLowerCase() : "";
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const firstName = typeof input.first_name === "string" ? input.first_name.trim() : "";
  const lastName = typeof input.last_name === "string" ? input.last_name.trim() : "";
  const password = typeof input.password === "string" ? input.password : "";
  const password2 = typeof input.password2 === "string" ? input.password2 : "";
  const errors: Record<string, string> = {};
  if (!/^[a-z0-9._-]{1,30}$/.test(username)) errors.username = "Use 1–30 lowercase letters, numbers, dots, dashes or underscores";
  if (["me", "none", "null", "undefined", "bot", "root", "support", "system"].includes(username)) {
    errors.username = "This username is reserved";
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "Enter a valid email address";
  if (!firstName || firstName.length > 150) errors.first_name = "Enter a first name of at most 150 characters";
  if (!lastName || lastName.length > 150) errors.last_name = "Enter a last name of at most 150 characters";
  const passwordError = validateNewPassword(password, username, email);
  if (passwordError) errors.password = passwordError;
  if (password !== password2) errors.password2 = "Passwords must match";
  if (Object.keys(errors).length) throw new AccountInputError(errors);
  return { username, email, firstName, lastName, password };
}

export async function reserveRegistrationAttempt(request: Request) {
  const { pool } = await getReadyAuth();
  const ip = (request.headers.get("x-real-ip") || "unknown").slice(0, 64);
  const { rowCount } = await pool.query(`
    INSERT INTO auth_registration_limit (ip, window_start, attempts)
    VALUES ($1, now(), 1)
    ON CONFLICT (ip) DO UPDATE SET
      window_start = CASE WHEN auth_registration_limit.window_start < now() - interval '1 hour'
        THEN now() ELSE auth_registration_limit.window_start END,
      attempts = CASE WHEN auth_registration_limit.window_start < now() - interval '1 hour'
        THEN 1 ELSE auth_registration_limit.attempts + 1 END
    WHERE auth_registration_limit.window_start < now() - interval '1 hour'
       OR auth_registration_limit.attempts < 10
    RETURNING attempts
  `, [ip]);
  if (!rowCount) throw new Response("Try registering again later", { status: 429 });
}

export async function registerAccount(input: Record<string, unknown>) {
  const values = normalizedRegistration(input);
  const { pool } = await getReadyAuth();
  const passwordHash = await hashCompatiblePassword(values.password);
  const authUserId = randomUUID();
  const name = `${values.firstName} ${values.lastName}`;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialize case-insensitive checks, including against replayed Django users.
    for (const key of [`email:${values.email}`, `username:${values.username}`].sort()) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [key]);
    }
    const existing = await client.query(`
      SELECT username, email FROM users_customuser
      WHERE lower(username) = $1 OR lower(email) = $2 LIMIT 1
    `, [values.username, values.email]);
    if (existing.rowCount) {
      const fields: Record<string, string> = {};
      if (existing.rows[0].username.toLowerCase() === values.username) fields.username = "Username already taken";
      if (existing.rows[0].email.toLowerCase() === values.email) fields.email = "Email already registered";
      throw new AccountInputError(fields, 409);
    }
    const user = await client.query(`
      INSERT INTO users_customuser
        (password, is_superuser, username, first_name, last_name, email,
         is_staff, is_active, date_joined, agreed_tos_version,
         password_change_required, password_changed_date, uuid)
      VALUES ('!', false, $1, $2, $3, $4, false, true, now(), 0, false, now(), $5)
      RETURNING id
    `, [values.username, values.firstName, values.lastName, values.email, authUserId]);
    const legacyUserId = user.rows[0].id;
    await client.query("INSERT INTO users_profile (user_id, bio) VALUES ($1, '')", [legacyUserId]);
    await client.query(`
      INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt", username)
      VALUES ($1, $2, $3, false, now(), now(), $4)
    `, [authUserId, name, values.email, values.username]);
    await client.query(`
      INSERT INTO account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
      VALUES ($1, $2, 'credential', $2, $3, now(), now())
    `, [randomUUID(), authUserId, passwordHash]);
    await client.query(
      "INSERT INTO auth_legacy_user_map (legacy_user_id, auth_user_id) VALUES ($1, $2)",
      [legacyUserId, authUserId],
    );
    await client.query("COMMIT");
    return { id: legacyUserId, username: values.username };
  } catch (error) {
    await client.query("ROLLBACK");
    if ((error as { code?: string }).code === "23505") {
      throw new AccountInputError({ username: "Username or email already registered" }, 409);
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function requireCurrentAccount(request: Request) {
  const cookie = request.headers.get("cookie") || "";
  if (!cookie) throw new Response("Unauthorized", { status: 401 });
  const { auth, pool } = await getReadyAuth();
  const headers = new Headers({ cookie, host: "frontend:3000" });
  const session = await auth.api.getSession({ headers });
  if (!session?.user?.id) throw new Response("Unauthorized", { status: 401 });
  const { rows } = await pool.query(`
    SELECT u.id, u.uuid, u.username, u.is_active, u.is_staff, u.is_superuser
    FROM users_customuser u
    JOIN auth_legacy_user_map m ON m.legacy_user_id = u.id AND m.auth_user_id = $1
    WHERE u.uuid::text = $1
  `, [session.user.id]);
  if (!rows[0]?.is_active) throw new Response("Unauthorized", { status: 401 });
  const account = rows[0] as {
    id: number; uuid: string; username: string; is_active: boolean;
    is_staff: boolean; is_superuser: boolean;
  };
  account.id = Number(account.id);
  if (!Number.isSafeInteger(account.id)) throw new Response("Invalid account ID", { status: 500 });
  return account;
}

async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function updateAccountName(accountId: string, input: Record<string, unknown>) {
  const firstName = typeof input.first_name === "string" ? input.first_name.trim() : "";
  const lastName = typeof input.last_name === "string" ? input.last_name.trim() : "";
  const fields: Record<string, string> = {};
  if (firstName.length > 150) fields.first_name = "First name cannot exceed 150 characters";
  if (lastName.length > 150) fields.last_name = "Last name cannot exceed 150 characters";
  if (Object.keys(fields).length) throw new AccountInputError(fields);
  return transaction(async (client) => {
    const changed = await client.query(`
      UPDATE users_customuser SET first_name = $2, last_name = $3
      WHERE uuid = $1 AND is_active = true RETURNING id, username
    `, [accountId, firstName, lastName]);
    if (!changed.rowCount) throw new Response("Unauthorized", { status: 401 });
    const name = [firstName, lastName].filter(Boolean).join(" ") || changed.rows[0].username;
    const authChanged = await client.query(
      'UPDATE "user" SET name = $2, "updatedAt" = now() WHERE id = $1',
      [accountId, name],
    );
    if (authChanged.rowCount !== 1) throw new Error("Better Auth user mapping is missing");
    return { first_name: firstName, last_name: lastName };
  });
}

export async function updateAccountBio(accountId: string, input: Record<string, unknown>) {
  const bio = typeof input.bio === "string" ? input.bio.trim() : "";
  if (bio.length > 256) throw new AccountInputError({ bio: "Bio cannot exceed 256 characters" });
  const { pool } = await getReadyAuth();
  const changed = await pool.query(`
    UPDATE users_profile p SET bio = $2
    FROM users_customuser u
    WHERE p.user_id = u.id AND u.uuid = $1 AND u.is_active = true
    RETURNING p.bio
  `, [accountId, bio]);
  if (!changed.rowCount) throw new Response("Unauthorized", { status: 401 });
  return { bio: changed.rows[0].bio as string };
}

export async function deleteAccount(request: Request) {
  // Django owns the content relations for now, including ORM-only CASCADE and
  // SET_NULL behavior. The account route is the sole public delete entry point.
  const apiUrl = getApiUrl();
  const cookie = request.headers.get("cookie") || "";
  const csrfResponse = await fetch(`${apiUrl}/api/set-csrf-token/`, {
    headers: { cookie },
    signal: AbortSignal.timeout(5000),
  });
  if (!csrfResponse.ok) throw new Error("Could not establish account deletion CSRF token");
  const csrf = csrfResponse.headers.get("set-cookie")?.match(/(?:^|;\s*)csrftoken=([^;]+)/)?.[1];
  if (!csrf) throw new Error("Account deletion CSRF token is missing");
  const response = await fetch(`${apiUrl}/api/users/me/delete/`, {
    method: "DELETE",
    headers: {
      cookie: `${cookie}; csrftoken=${csrf}`,
      "x-csrftoken": csrf,
      "x-account-delete-secret": bridgeSecret(),
      origin: new URL(apiUrl).origin,
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 401 || response.status === 403) {
    throw new Response("Unauthorized", { status: 401 });
  }
  if (response.status !== 204) throw new Error(`Account deletion failed: ${response.status}`);
}
