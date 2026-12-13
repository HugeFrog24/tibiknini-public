import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { auth, pool } from "./auth.mjs";

const client = await pool.connect();
let imported = 0;
let credentialAccounts = 0;
let importError;

try {
  await client.query("BEGIN");
  await client.query(`
    CREATE TABLE IF NOT EXISTS auth_legacy_user_map (
      legacy_user_id bigint PRIMARY KEY REFERENCES users_customuser(id),
      auth_user_id text NOT NULL UNIQUE REFERENCES "user"(id)
    )
  `);

  const { rows } = await client.query(`
    SELECT id, uuid, username, email, first_name, last_name, password,
           is_active, password_change_required, date_joined
    FROM users_customuser ORDER BY id
  `);
  const emails = new Set();
  for (const row of rows) {
    const email = row.email?.toLowerCase();
    if (
      !email ||
      emails.has(email) ||
      !/^[a-z0-9._-]{1,30}$/.test(row.username) ||
      !row.password.startsWith("pbkdf2_sha256$")
    ) {
      throw new Error("Legacy user preflight failed; no users were imported");
    }
    emails.add(email);
  }

  for (const row of rows) {
    const authUserId = String(row.uuid);
    const existing = await client.query(
      "SELECT auth_user_id FROM auth_legacy_user_map WHERE legacy_user_id = $1",
      [row.id],
    );
    if (existing.rowCount) {
      assert.equal(existing.rows[0].auth_user_id, authUserId);
      continue;
    }

    const name = [row.first_name, row.last_name].filter(Boolean).join(" ") || row.username;
    await client.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt", username)
       VALUES ($1, $2, $3, false, $4, $4, $5)`,
      [authUserId, name, row.email.toLowerCase(), row.date_joined, row.username],
    );
    if (row.is_active && !row.password_change_required) {
      await client.query(
        `INSERT INTO account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
         VALUES ($1, $2, 'credential', $2, $3, $4, $4)`,
        [randomUUID(), authUserId, row.password, row.date_joined],
      );
      credentialAccounts += 1;
    }
    await client.query(
      "INSERT INTO auth_legacy_user_map (legacy_user_id, auth_user_id) VALUES ($1, $2)",
      [row.id, authUserId],
    );
    imported += 1;
  }
  await client.query("COMMIT");
  console.log(`legacy_users_imported=${imported}`);
  console.log(`credential_accounts_imported=${credentialAccounts}`);
  console.log(`legacy_users_total=${rows.length}`);
} catch (error) {
  await client.query("ROLLBACK");
  importError = error;
} finally {
  client.release();
}

if (importError) {
  await pool.end();
  throw importError;
}

try {
  const testUsername = process.env.MIGRATION_TEST_USERNAME;
  const testPassword = process.env.MIGRATION_TEST_PASSWORD;
  if (Boolean(testUsername) !== Boolean(testPassword)) {
    throw new Error("Provide both migration test credentials or neither");
  }
  if (testUsername && testPassword) {
    const signIn = async (password) => auth.handler(new Request(
      "http://localhost:3000/api/auth/sign-in/username",
      {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:3000" },
        body: JSON.stringify({ username: testUsername, password }),
      },
    ));

    const accepted = await signIn(testPassword);
    assert.equal(accepted.status, 200);
    const cookie = accepted.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    const session = await auth.handler(new Request(
      "http://localhost:3000/api/auth/get-session",
      { headers: { cookie, origin: "http://localhost:3000" } },
    ));
    assert.equal(session.status, 200);
    const sessionBody = await session.json();
    assert.equal(sessionBody?.user?.username, testUsername);

    const rejected = await signIn(`${testPassword}-wrong`);
    assert.notEqual(rejected.status, 200);
    console.log("fixture_sign_in=passed");
    console.log("fixture_session=passed");
    console.log("wrong_password_rejected=passed");
  }
} finally {
  await pool.end();
}
