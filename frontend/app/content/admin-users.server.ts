import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { registerAccount } from "../auth/account.server";
import { deleteLegacyRelations } from "../auth/account-deletion.server";
import { removeDeletedAccountImage } from "../auth/account-image.server";
import { getReadyAuth } from "../auth/auth.server";
import { hashCompatiblePassword } from "../auth/password.server";
import { validateNewPassword } from "../auth/password-policy";
import { enqueuePasswordChanged } from "../mail/system-notifications.server";
import { adminTransaction, logAdminChange, superuserAccount } from "./admin-access.server";
import { dbId, mediaUrl } from "./posts.server";

const PAGE_SIZE = 25;

export class AdminUserInputError extends Error {
  constructor(public fields: Record<string, string>, public status = 400) {
    super("Invalid user input");
  }
}

function parseId(raw: string) {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Response("User not found", { status: 404 });
  }
  return Number(raw);
}

function validPage(page: number) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) {
    throw new Response("Page not found", { status: 404 });
  }
  return page;
}

export async function listAdminUsers(request: Request, page: number, search: string, state: string) {
  const account = await superuserAccount(request);
  validPage(page);
  if ([...search].length > 100) throw new Response("Search is too long", { status: 400 });
  if (!["all", "active", "inactive", "staff", "superusers"].includes(state)) {
    throw new Response("Invalid filter", { status: 400 });
  }
  return adminTransaction(async (client) => {
    const actor = await client.query<{ is_superuser: boolean; is_active: boolean }>(
      "SELECT is_superuser, is_active FROM users_customuser WHERE id = $1 FOR SHARE", [account.id]);
    if (!actor.rows[0]?.is_active || !actor.rows[0].is_superuser) throw new Response("Forbidden", { status: 403 });
    const condition = `($1 = 'all' OR ($1 = 'active' AND u.is_active) OR
      ($1 = 'inactive' AND NOT u.is_active) OR ($1 = 'staff' AND u.is_staff) OR
      ($1 = 'superusers' AND u.is_superuser)) AND
      ($2 = '' OR u.username ILIKE '%' || $2 || '%' OR u.email ILIKE '%' || $2 || '%'
        OR u.first_name ILIKE '%' || $2 || '%' OR u.last_name ILIKE '%' || $2 || '%')`;
    const counted = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM users_customuser u WHERE ${condition}`, [state, search]);
    const count = counted.rows[0].count;
    const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));
    if (page > pageCount) throw new Response("Page not found", { status: 404 });
    const { rows } = await client.query<{
      id: string; uuid: string; username: string; email: string; first_name: string; last_name: string;
      is_active: boolean; is_staff: boolean; is_superuser: boolean; date_joined: Date;
      bio: string | null; image: string | null; auth_user_id: string | null; session_count: number;
    }>(`SELECT u.id, u.uuid::text AS uuid, u.username, u.email, u.first_name, u.last_name,
        u.is_active, u.is_staff, u.is_superuser, u.date_joined, profile.bio, profile.image,
        map.auth_user_id,
        (SELECT count(*)::int FROM "session" s WHERE s."userId" = u.uuid::text AND s."expiresAt" > now()) AS session_count
      FROM users_customuser u
      LEFT JOIN users_profile profile ON profile.user_id = u.id
      LEFT JOIN auth_legacy_user_map map ON map.legacy_user_id = u.id
      WHERE ${condition} ORDER BY u.id DESC LIMIT $3 OFFSET $4`,
    [state, search, PAGE_SIZE, (page - 1) * PAGE_SIZE]);
    return { count, page, page_count: pageCount, state, search, actor_id: account.id,
      users: rows.map((row) => ({ ...row, id: dbId(row.id), image: mediaUrl(row.image),
        date_joined: row.date_joined.toISOString(), auth_imported: Boolean(row.auth_user_id) })) };
  });
}

export async function getAdminUser(request: Request, rawId: string) {
  const account = await superuserAccount(request);
  const id = parseId(rawId);
  return adminTransaction(async (client) => {
    const actor = await client.query<{ is_superuser: boolean; is_active: boolean }>(
      "SELECT is_superuser, is_active FROM users_customuser WHERE id = $1 FOR SHARE", [account.id]);
    if (!actor.rows[0]?.is_active || !actor.rows[0].is_superuser) throw new Response("Forbidden", { status: 403 });
    const { rows } = await client.query<{
      id: string; uuid: string; username: string; email: string; first_name: string; last_name: string;
      is_active: boolean; is_staff: boolean; is_superuser: boolean; date_joined: Date;
      bio: string | null; image: string | null; auth_user_id: string | null; session_count: number;
      last_login: Date | null; agreed_tos_version: number; password_change_required: boolean;
      password_changed_date: Date | null; legacy_groups: string[] | null; direct_permissions: string[] | null;
    }>(`SELECT u.id, u.uuid::text AS uuid, u.username, u.email, u.first_name, u.last_name,
        u.is_active, u.is_staff, u.is_superuser, u.date_joined, profile.bio, profile.image,
        map.auth_user_id, u.last_login, u.agreed_tos_version, u.password_change_required,
        u.password_changed_date,
        (SELECT array_agg(g.name ORDER BY g.name) FROM users_customuser_groups ug
         JOIN auth_group g ON g.id = ug.group_id WHERE ug.customuser_id = u.id) AS legacy_groups,
        (SELECT array_agg(ct.app_label || '.' || p.codename ORDER BY ct.app_label, p.codename)
         FROM users_customuser_user_permissions up JOIN auth_permission p ON p.id = up.permission_id
         JOIN django_content_type ct ON ct.id = p.content_type_id
         WHERE up.customuser_id = u.id) AS direct_permissions,
        (SELECT count(*)::int FROM "session" s WHERE s."userId" = u.uuid::text AND s."expiresAt" > now()) AS session_count
      FROM users_customuser u
      LEFT JOIN users_profile profile ON profile.user_id = u.id
      LEFT JOIN auth_legacy_user_map map ON map.legacy_user_id = u.id
      WHERE u.id = $1`, [id]);
    if (!rows[0]) throw new Response("User not found", { status: 404 });
    const row = rows[0];
    return { ...row, id: dbId(row.id), image: mediaUrl(row.image), bio: row.bio || "",
      date_joined: row.date_joined.toISOString(), auth_imported: Boolean(row.auth_user_id),
      last_login: row.last_login?.toISOString() || null,
      password_changed_date: row.password_changed_date?.toISOString() || null,
      legacy_groups: row.legacy_groups || [], direct_permissions: row.direct_permissions || [],
      editing_self: id === account.id };
  });
}

function normalizeUser(input: Record<string, unknown>) {
  const fields: Record<string, string> = {};
  for (const key of Object.keys(input)) {
    if (!["username", "email", "first_name", "last_name", "bio", "is_active", "is_staff", "is_superuser"].includes(key)) {
      fields[key] = "Field is not allowed";
    }
  }
  const username = typeof input.username === "string" ? input.username.trim().toLowerCase() : "";
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const firstName = typeof input.first_name === "string" ? input.first_name.trim() : "";
  const lastName = typeof input.last_name === "string" ? input.last_name.trim() : "";
  const bio = typeof input.bio === "string" ? input.bio.trim() : "";
  if (!/^[a-z0-9._-]{1,30}$/.test(username) ||
      ["me", "none", "null", "undefined", "bot", "root", "support", "system"].includes(username)) {
    fields.username = "Use 1–30 lowercase letters, digits, dots, dashes or underscores; avoid reserved names";
  }
  if (email.length > 254 || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email)) {
    fields.email = "Enter a valid email address";
  }
  if (firstName.length > 150) fields.first_name = "First name cannot exceed 150 characters";
  if (lastName.length > 150) fields.last_name = "Last name cannot exceed 150 characters";
  if (bio.length > 256) fields.bio = "Bio cannot exceed 256 characters";
  for (const key of ["is_active", "is_staff", "is_superuser"] as const) {
    if (typeof input[key] !== "boolean") fields[key] = "Choose yes or no";
  }
  if (input.is_superuser === true && input.is_staff !== true) {
    fields.is_staff = "Superusers must also be staff";
  }
  if (Object.keys(fields).length) throw new AdminUserInputError(fields);
  return { username, email, firstName, lastName, bio,
    active: input.is_active as boolean, staff: input.is_staff as boolean,
    superuser: input.is_superuser as boolean };
}

type LockedUser = {
  id: string; uuid: string; username: string; email: string; first_name: string;
  last_name: string; is_active: boolean; is_staff: boolean; is_superuser: boolean;
};

async function lockActorAndTarget(client: PoolClient, actorId: number, targetId: number) {
  const locked = new Map<number, LockedUser>();
  for (const id of [...new Set([actorId, targetId])].sort((a, b) => a - b)) {
    const { rows } = await client.query<LockedUser>(`SELECT id, uuid::text AS uuid, username, email,
      first_name, last_name, is_active, is_staff, is_superuser
      FROM users_customuser WHERE id = $1 FOR UPDATE`, [id]);
    if (rows[0]) locked.set(id, rows[0]);
  }
  const actor = locked.get(actorId);
  if (!actor?.is_active || !actor.is_superuser) throw new Response("Superuser access required", { status: 403 });
  const target = locked.get(targetId);
  if (!target) throw new Response("User not found", { status: 404 });
  return target;
}

export async function saveAdminUser(request: Request, rawId: string, input: Record<string, unknown>) {
  const account = await superuserAccount(request);
  const id = parseId(rawId);
  const values = normalizeUser(input);
  return adminTransaction(async (client) => {
    const old = await lockActorAndTarget(client, account.id, id);
    if (id === account.id &&
        (old.is_active !== values.active || old.is_staff !== values.staff || old.is_superuser !== values.superuser)) {
      throw new AdminUserInputError({ is_active: "You cannot change your own account access here" });
    }
    for (const key of [`email:${values.email}`, `username:${values.username}`].sort()) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [key]);
    }
    const duplicate = await client.query<{ id: string; username: string; email: string }>(`
      SELECT id, username, email FROM users_customuser
      WHERE id <> $1 AND (lower(username) = $2 OR lower(email) = $3) LIMIT 1
    `, [id, values.username, values.email]);
    if (duplicate.rows[0]) {
      const fields: Record<string, string> = {};
      if (duplicate.rows[0].username.toLowerCase() === values.username) fields.username = "Username already taken";
      if (duplicate.rows[0].email.toLowerCase() === values.email) fields.email = "Email already registered";
      throw new AdminUserInputError(fields, 409);
    }
    const profile = await client.query<{ bio: string }>("SELECT bio FROM users_profile WHERE user_id = $1", [id]);
    const unchanged = old.username === values.username && old.email === values.email &&
      old.first_name === values.firstName && old.last_name === values.lastName &&
      old.is_active === values.active && old.is_staff === values.staff &&
      old.is_superuser === values.superuser && (profile.rows[0]?.bio || "") === values.bio;
    if (unchanged) return { id, unchanged: true };
    await client.query(`UPDATE users_customuser SET username = $2, email = $3,
      first_name = $4, last_name = $5, is_active = $6, is_staff = $7, is_superuser = $8
      WHERE id = $1`, [id, values.username, values.email, values.firstName, values.lastName,
      values.active, values.staff, values.superuser]);
    await client.query(`INSERT INTO users_profile (user_id, bio) VALUES ($1, $2)
      ON CONFLICT (user_id) DO UPDATE SET bio = EXCLUDED.bio`, [id, values.bio]);
    const mapped = await client.query<{ auth_user_id: string }>(
      "SELECT auth_user_id FROM auth_legacy_user_map WHERE legacy_user_id = $1", [id]);
    if (mapped.rows[0]) {
      const name = [values.firstName, values.lastName].filter(Boolean).join(" ") || values.username;
      const updated = await client.query(`UPDATE "user" SET username = $2, email = $3,
        name = $4, "emailVerified" = CASE WHEN email = $3 THEN "emailVerified" ELSE false END,
        "updatedAt" = now() WHERE id = $1`,
      [mapped.rows[0].auth_user_id, values.username, values.email, name]);
      if (updated.rowCount !== 1) throw new Error("Better Auth user mapping is missing");
    }
    if (!values.active || (old.is_staff && !values.staff) || (old.is_superuser && !values.superuser) ||
        old.email !== values.email || old.username !== values.username) {
      await client.query('DELETE FROM "session" WHERE "userId" = $1', [old.uuid]);
    }
    if (!values.active || old.email !== values.email) {
      await client.query("DELETE FROM verification WHERE value = $1 AND identifier LIKE 'reset-password:%'", [old.uuid]);
    }
    await logAdminChange(client, account.id, "users", "customuser", id, values.username, 2,
      `Updated identity, profile and access; active=${values.active}, staff=${values.staff}, superuser=${values.superuser}`);
    return { id, unchanged: false };
  });
}

export async function createAdminUser(request: Request, input: Record<string, unknown>) {
  const account = await superuserAccount(request);
  return registerAccount(input, account.id);
}

export async function setAdminUserPassword(request: Request, rawId: string, password: unknown) {
  const account = await superuserAccount(request);
  const id = parseId(rawId);
  if (typeof password !== "string") throw new AdminUserInputError({ password: "Enter a password" });
  const { pool } = await getReadyAuth();
  const preview = await pool.query<{ username: string; email: string }>(
    "SELECT username, email FROM users_customuser WHERE id = $1", [id]);
  if (!preview.rows[0]) throw new Response("User not found", { status: 404 });
  const error = validateNewPassword(password, preview.rows[0].username, preview.rows[0].email);
  if (error) throw new AdminUserInputError({ password: error });
  const hash = await hashCompatiblePassword(password);
  return adminTransaction(async (client) => {
    const user = await lockActorAndTarget(client, account.id, id);
    const changedPolicy = validateNewPassword(password, user.username, user.email);
    if (changedPolicy) throw new AdminUserInputError({ password: changedPolicy });
    const mapped = await client.query<{ auth_user_id: string }>(
      "SELECT auth_user_id FROM auth_legacy_user_map WHERE legacy_user_id = $1", [id]);
    const authId = mapped.rows[0]?.auth_user_id || user.uuid;
    if (!mapped.rows[0]) {
      const name = [user.first_name, user.last_name].filter(Boolean).join(" ") || user.username;
      const joined = await client.query<{ date_joined: Date }>(
        "SELECT date_joined FROM users_customuser WHERE id = $1", [id]);
      await client.query(`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt", username)
        VALUES ($1, $2, $3, false, $4, now(), $5)`,
      [authId, name, user.email.toLowerCase(), joined.rows[0].date_joined, user.username]);
      await client.query("INSERT INTO auth_legacy_user_map (legacy_user_id, auth_user_id) VALUES ($1, $2)",
        [id, authId]);
    }
    const credential = await client.query<{ id: string }>(
      'SELECT id FROM account WHERE "userId" = $1 AND "providerId" = \'credential\' LIMIT 1 FOR UPDATE', [authId]);
    if (credential.rows[0]) await client.query('UPDATE account SET password = $2, "updatedAt" = now() WHERE id = $1',
      [credential.rows[0].id, hash]);
    else await client.query(`INSERT INTO account
      (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
      VALUES ($1, $2, 'credential', $2, $3, now(), now())`, [randomUUID(), authId, hash]);
    await client.query(`UPDATE users_customuser SET password = '!', password_change_required = false,
      password_changed_date = now() WHERE id = $1`, [id]);
    await client.query('DELETE FROM "session" WHERE "userId" = $1', [authId]);
    await client.query("DELETE FROM verification WHERE value = $1 AND identifier LIKE 'reset-password:%'", [authId]);
    await logAdminChange(client, account.id, "users", "customuser", id, user.username, 2, "Set account password and revoked sessions");
    await enqueuePasswordChanged(client, authId);
    return { id };
  });
}

export async function deleteAdminUser(request: Request, rawId: string, confirmation: unknown) {
  const account = await superuserAccount(request);
  const id = parseId(rawId);
  if (account.id === id) throw new AdminUserInputError({ confirm_username: "You cannot delete your own account here" });
  if (typeof confirmation !== "string" || !confirmation || confirmation.length > 30) {
    throw new AdminUserInputError({ confirm_username: "Type the username to confirm deletion" });
  }
  let image: string | null = null;
  let userUuid = "";
  await adminTransaction(async (client) => {
    const user = await lockActorAndTarget(client, account.id, id);
    if (confirmation !== user.username) {
      throw new AdminUserInputError({ confirm_username: "Username does not match" });
    }
    userUuid = user.uuid;
    const profile = await client.query<{ image: string | null }>(
      "SELECT image FROM users_profile WHERE user_id = $1 FOR UPDATE", [id]);
    image = profile.rows[0]?.image || null;
    const mapped = await client.query<{ auth_user_id: string }>(
      "SELECT auth_user_id FROM auth_legacy_user_map WHERE legacy_user_id = $1", [id]);
    await deleteLegacyRelations(client, id);
    await client.query("DELETE FROM verification WHERE value = $1 AND identifier LIKE 'reset-password:%'", [user.uuid]);
    await client.query("DELETE FROM users_customuser WHERE id = $1", [id]);
    if (mapped.rows[0]) {
      const deleted = await client.query('DELETE FROM "user" WHERE id = $1', [mapped.rows[0].auth_user_id]);
      if (deleted.rowCount !== 1) throw new Error("Better Auth user mapping is missing");
    }
    await logAdminChange(client, account.id, "users", "customuser", id, user.username, 3, "Deleted user and related content");
  });
  if (image) await removeDeletedAccountImage(userUuid, image).catch((error) =>
    console.error("Deleted user image cleanup failed:", error));
  return { id };
}
