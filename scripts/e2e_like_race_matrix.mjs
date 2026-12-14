// Run against a marked restored-site clone or a marked disposable local-release stack.
import { createFixtureRunner } from "./fixture-client.mjs";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const requireFrontend = createRequire(join(root, "frontend", "package.json"));
const { Pool } = requireFrontend("pg");
const base = process.env.E2E_BASE_URL ?? "https://boger.dev";
const database = process.env.E2E_DB_NAME ?? "restored_site";
const local = database === "tibiknini_dev";
if (local) {
  const project = process.env.E2E_RELEASE_PROJECT;
  const dataDir = process.env.E2E_RELEASE_DATA_DIR;
  assert.ok(project && dataDir, "Local race probes require a disposable project and data directory");
  assert.equal(readFileSync(join(dataDir, "config", ".allow-local-release"), "utf8").trim(), project);
  assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
}
const tag = randomBytes(5).toString("hex");
const password = `${randomBytes(18).toString("base64url")}A9!`;
const users = Object.fromEntries(["reader", "author", "staff", "superuser"].map((role) => [role, {
  role, username: `e2e${role.slice(0, 3)}${tag}`,
  email: `e2e-${role}-${tag}@example.test`, password,
}]));
const pool = new Pool({ host: process.env.E2E_DB_HOST ?? "127.0.0.1",
  port: Number(process.env.E2E_DB_PORT ?? 15443), database,
  user: process.env.E2E_DB_USER ?? (local ? "tibiknini_dev" : "rehearsal"),
  password: process.env.E2E_DB_PASSWORD ?? (local ? "dev-only-password" : "rehearsal-only-password") });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const fixture = createFixtureRunner({
  container: process.env.E2E_FIXTURE_CONTAINER ?? (local ? `${process.env.E2E_RELEASE_PROJECT}-frontend-dev-1` : "tibiknini-restore-deploy-frontend-1"),
  env: local ? {} : { E2E_ISOLATED_STACK: "tibiknini-restore-deploy" },
});

class CookieJar {
  cookies = new Map();
  capture(response) {
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(";");
      const i = pair.indexOf("=");
      if (i > 0) this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
  }
  header() { return [...this.cookies].map(([key, value]) => `${key}=${value}`).join("; "); }
}

async function request(jar, path, method = "GET", body) {
  const headers = { Origin: base };
  if (jar?.header()) headers.Cookie = jar.header();
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(new URL(path, base), { method, headers,
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  jar?.capture(response);
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { /* HTML errors are valid test outcomes. */ }
  return { status: response.status, json, text };
}

async function login(role) {
  const jar = new CookieJar();
  const result = await request(jar, "/api/better-auth/sign-in/username", "POST", {
    username: users[role].username, password,
  });
  assert.equal(result.status, 200, result.text);
  return jar;
}

async function count(postId) {
  const result = await pool.query("SELECT count(*)::int AS n FROM blog_like WHERE post_id = $1", [postId]);
  return result.rows[0].n;
}

let created = false;
try {
  const db = await pool.query("SELECT current_database() AS name");
  assert.equal(db.rows[0].name, database, "Race probe connected to a different database");
  const ids = fixture("create", { tag, users: Object.values(users) });
  created = true;
  const reader = await login("reader");
  const staff = await login("staff");
  const author = await login("author");
  const postId = ids.post_id;
  const path = `/content/posts/${postId}/like`;
  assert.equal((await request(reader, path, "DELETE")).status, 200);
  assert.equal(await count(postId), 0);

  const duplicate = await Promise.all(Array.from({ length: 6 }, () => request(reader, path, "PUT")));
  assert.ok(duplicate.every((result) => result.status === 200), JSON.stringify(duplicate));
  assert.ok(duplicate.every((result) => result.json.is_liked && result.json.likes_count === 1));
  assert.equal(await count(postId), 1);
  console.log("PASS: six simultaneous likes create one row and one count");

  const unlikes = await Promise.all(Array.from({ length: 6 }, () => request(reader, path, "DELETE")));
  assert.ok(unlikes.every((result) => result.status === 200), JSON.stringify(unlikes));
  assert.ok(unlikes.every((result) => !result.json.is_liked && result.json.likes_count === 0));
  assert.equal(await count(postId), 0);
  console.log("PASS: six simultaneous unlike retries remain at zero");

  const differentUsers = await Promise.all([request(reader, path, "PUT"), request(staff, path, "PUT")]);
  assert.ok(differentUsers.every((result) => result.status === 200), JSON.stringify(differentUsers));
  assert.deepEqual(differentUsers.map((result) => result.json.likes_count).sort(), [1, 2]);
  assert.equal(await count(postId), 2);
  console.log("PASS: two concurrent users receive committed counts in order");

  const publicPost = await pool.query("SELECT id FROM blog_blogpost WHERE title = $1", [`E2E public post 0 ${tag}`]);
  const visibilityId = Number(publicPost.rows[0].id);
  const visibilityLock = await pool.connect();
  try {
    await visibilityLock.query("BEGIN");
    await visibilityLock.query("UPDATE blog_blogpost SET hidden = true WHERE id = $1", [visibilityId]);
    const pending = request(reader, `/content/posts/${visibilityId}/like`, "PUT");
    assert.equal(await Promise.race([pending, pause(300).then(() => "blocked")]), "blocked");
    await visibilityLock.query("COMMIT");
    assert.equal((await pending).status, 403);
    assert.equal(await count(visibilityId), 0);
    console.log("PASS: a hidden-post change wins before a waiting like");
  } catch (error) {
    await visibilityLock.query("ROLLBACK");
    throw error;
  } finally { visibilityLock.release(); }

  const staffRow = await pool.query("SELECT id FROM users_customuser WHERE username = $1", [users.staff.username]);
  const roleLock = await pool.connect();
  try {
    await roleLock.query("BEGIN");
    await roleLock.query("UPDATE users_customuser SET is_staff = false WHERE id = $1", [staffRow.rows[0].id]);
    const pending = request(staff, `/content/posts/${ids.hidden_id}/like`, "PUT");
    assert.equal(await Promise.race([pending, pause(300).then(() => "blocked")]), "blocked");
    await roleLock.query("COMMIT");
    assert.equal((await pending).status, 403);
    assert.equal(await count(ids.hidden_id), 0);
    console.log("PASS: staff demotion wins before a hidden-post like");
  } catch (error) {
    await roleLock.query("ROLLBACK");
    throw error;
  } finally { roleLock.release(); }

  const userLock = await pool.connect();
  try {
    await userLock.query("BEGIN");
    await userLock.query("UPDATE users_customuser SET is_active = false WHERE id = $1", [staffRow.rows[0].id]);
    const pending = request(staff, `/content/posts/${ids.draft_id}/like`, "PUT");
    assert.equal(await Promise.race([pending, pause(300).then(() => "blocked")]), "blocked");
    await userLock.query("COMMIT");
    assert.equal((await pending).status, 401);
    assert.equal(await count(ids.draft_id), 0);
    console.log("PASS: deactivation wins before a waiting like");
  } catch (error) {
    await userLock.query("ROLLBACK");
    throw error;
  } finally { userLock.release(); }

  const authorRow = await pool.query("SELECT id FROM users_customuser WHERE username = $1", [users.author.username]);
  const comment = await pool.query(`INSERT INTO blog_comment
    (blog_post_id, author_id, content, pub_date, pinned, hidden)
    VALUES ($1, $2, 'Disposable delete check', now(), false, false) RETURNING id`,
  [postId, authorRow.rows[0].id]);
  const tagRow = await pool.query("INSERT INTO blog_tag (name, color) VALUES ($1, '#000000') RETURNING id",
    [`e2e_like_${tag}`]);
  await pool.query("INSERT INTO blog_blogpost_tags (blogpost_id, tag_id) VALUES ($1, $2)",
    [postId, tagRow.rows[0].id]);
  const deleted = await request(author, `/content/posts/${postId}`, "DELETE");
  assert.equal(deleted.status, 200, deleted.text);
  assert.equal(await count(postId), 0);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM blog_blogpost WHERE id = $1", [postId])).rows[0].n, 0);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM blog_comment WHERE id = $1", [comment.rows[0].id])).rows[0].n, 0);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM blog_blogpost_tags WHERE blogpost_id = $1", [postId])).rows[0].n, 0);
  console.log("PASS: deleting a liked post removes dependent likes, comments, and tags");
} finally {
  if (created) fixture("cleanup", { tag, usernames: Object.values(users).map((user) => user.username) });
  await pool.query("DELETE FROM blog_tag WHERE name = $1", [`e2e_like_${tag}`]);
  await pool.end();
}
