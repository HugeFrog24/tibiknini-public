// Disposable dev-stack matrix for notification inbox and preferences.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const base = process.env.E2E_BASE_URL ?? "http://127.0.0.1:5183";
const django = process.env.E2E_DJANGO_CONTAINER ?? "tibiknini-dev-django-dev-1";
const postgres = process.env.E2E_POSTGRES_CONTAINER ?? "tibiknini-dev-postgres-dev-1";
const tag = randomBytes(5).toString("hex");
const password = `${randomBytes(18).toString("base64url")}A9!`;
const users = Object.fromEntries(["reader", "author", "staff", "superuser"].map((role) => [role, {
  role, username: `e2e${role.slice(0, 3)}${tag}`,
  email: `e2e-${role}-${tag}@example.test`, password,
}]));

execFileSync("docker", ["cp", join(root, "scripts", "e2e_auth_fixture.py"), `${django}:/tmp/e2e_auth_fixture.py`]);

function fixture(action, options = {}) {
  const output = execFileSync("docker", ["exec", "-i", django, "python", "manage.py", "shell", "-c",
    "exec(open('/tmp/e2e_auth_fixture.py').read())"], {
    input: JSON.stringify({ action, ...options }), encoding: "utf8", timeout: 30000,
  });
  const marker = output.split(/\r?\n/).find((line) => line.startsWith("E2E_JSON="));
  if (!marker) throw new Error(output);
  return JSON.parse(marker.slice(9));
}

function db(sql) {
  return execFileSync("docker", ["exec", postgres, "psql", "-X", "-v", "ON_ERROR_STOP=1",
    "-U", "tibiknini_dev", "-d", "tibiknini_dev", "-Atc", sql], {
    encoding: "utf8", timeout: 30000,
  }).trim();
}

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

async function request(path, { jar, method = "GET", body, origin = base } = {}) {
  const headers = { origin };
  if (jar?.header()) headers.Cookie = jar.header();
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(new URL(path, base), {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual", signal: AbortSignal.timeout(10000),
  });
  jar?.capture(response);
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { /* HTML errors are valid outcomes. */ }
  return { status: response.status, text, json };
}

async function login(role) {
  const jar = new CookieJar();
  const response = await request("/api/better-auth/sign-in/username", {
    jar, method: "POST", body: { username: users[role].username, password },
  });
  assert.equal(response.status, 200, `${role} sign-in: ${response.text.slice(0, 160)}`);
  return jar;
}

function status(label, response, expected) {
  assert.equal(response.status, expected, `${label}: ${response.status} ${response.text.slice(0, 240)}`);
}

async function lockedUserChange(id, updateSql, work) {
  const sql = `BEGIN; SELECT id FROM users_customuser WHERE id = ${id} FOR UPDATE; ` +
    `SELECT pg_sleep(2); ${updateSql}; COMMIT;`;
  const child = spawn("docker", ["exec", postgres, "psql", "-X", "-v", "ON_ERROR_STOP=1",
    "-U", "tibiknini_dev", "-d", "tibiknini_dev", "-Atc", sql]);
  let output = "";
  const done = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`Lock process exited ${code}: ${output}`)));
  });
  const locked = new Promise((resolve, reject) => {
    child.stdout.on("data", (part) => {
      output += part.toString();
      if (output.includes(`${id}\n`)) resolve();
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (!output.includes(`${id}\n`)) reject(new Error(`Lock process exited ${code}: ${output}`));
    });
  });
  try {
    await locked;
    return await work();
  } finally { await done; }
}

let created = false;
try {
  assert.equal(db("SELECT current_database()"), "tibiknini_dev");
  const seed = fixture("create", { users: Object.values(users), tag, comment_read_fixture: true });
  created = true;
  const readerId = Number(db(`SELECT id FROM users_customuser WHERE username = '${users.reader.username}'`));
  const authorId = Number(db(`SELECT id FROM users_customuser WHERE username = '${users.author.username}'`));
  db(`INSERT INTO notifications_notification
    (recipient_id, actor_id, notification_type, title, message, content_type_id, object_id,
     is_read, created_at, read_at, email_sent, push_sent, extra_data)
    SELECT ${readerId}, ${authorId}, 'comment_on_post', 'E2E notification ' || n || ' ${tag}',
           'Inbox fixture', (SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'blogpost'),
           ${seed.post_id}, n % 3 = 0, now() - (n || ' minutes')::interval,
           CASE WHEN n % 3 = 0 THEN now() ELSE NULL END, false, false, '{}'::jsonb
    FROM generate_series(1, 23) AS n`);
  db(`INSERT INTO notifications_notification
    (recipient_id, actor_id, notification_type, title, message, content_type_id, object_id,
     is_read, created_at, read_at, email_sent, push_sent, extra_data)
    VALUES (${authorId}, ${readerId}, 'security_alert', 'Private author ${tag}', 'Other account',
            NULL, NULL, false, now(), NULL, false, false, '{}'::jsonb)`);
  const firstId = Number(db(`SELECT id FROM notifications_notification
    WHERE title = 'E2E notification 1 ${tag}'`));
  const secondId = Number(db(`SELECT id FROM notifications_notification
    WHERE title = 'E2E notification 2 ${tag}'`));
  const reader = await login("reader");
  const author = await login("author");

  status("anonymous list", await request("/account/notifications"), 401);
  status("anonymous unread count", await request("/account/notifications/unread-count"), 401);
  status("anonymous preferences", await request("/account/notification-preferences"), 401);
  const list = await request("/account/notifications", { jar: reader });
  status("inbox list", list, 200);
  assert.equal(list.json.count, 23);
  assert.equal(list.json.results.length, 20);
  assert.equal(list.json.next, 2);
  assert.ok(list.json.results.every((item) => item.title.includes(tag)));
  assert.ok(list.json.results[0].content_url?.startsWith(`/blog/posts/${seed.post_id}/`));
  const secondPage = await request("/account/notifications?page=2", { jar: reader });
  status("second page", secondPage, 200);
  assert.equal(secondPage.json.results.length, 3);
  status("beyond page", await request("/account/notifications?page=3", { jar: reader }), 404);
  const unread = await request("/account/notifications?unread_only=true&page_size=100", { jar: reader });
  status("unread filter", unread, 200);
  assert.equal(unread.json.count, 16);
  assert.ok(unread.json.results.every((item) => !item.is_read));
  status("invalid page size", await request("/account/notifications?page_size=1000", { jar: reader }), 400);
  const stats = await request("/account/notifications/stats", { jar: reader });
  status("stats", stats, 200);
  assert.equal(stats.json.unread_count, 16);
  assert.equal(stats.json.by_type.comment_on_post, 23);
  const badge = await request("/account/notifications/unread-count", { jar: reader });
  status("unread badge count", badge, 200);
  assert.deepEqual(badge.json, { unread_count: 16 });
  status("inbox page", await request("/notifications", { jar: reader }), 200);
  status("preferences page", await request("/notifications/preferences", { jar: reader }), 200);

  status("cross-account detail update", await request(`/account/notifications/${firstId}`, {
    jar: author, method: "PATCH", body: { is_read: true },
  }), 404);
  status("cross-account detail delete", await request(`/account/notifications/${firstId}`, {
    jar: author, method: "DELETE", body: {},
  }), 404);
  const foreignBulk = await request("/account/notifications/bulk", {
    jar: author, method: "POST", body: { notification_ids: [firstId] },
  });
  status("cross-account bulk mark", foreignBulk, 200);
  assert.equal(foreignBulk.json.updated_count, 0);
  assert.equal(db(`SELECT is_read FROM notifications_notification WHERE id = ${firstId}`), "f");
  status("cross-origin update", await request(`/account/notifications/${firstId}`, {
    jar: reader, method: "PATCH", body: { is_read: true }, origin: "https://attacker.example",
  }), 403);
  status("invalid detail body", await request(`/account/notifications/${firstId}`, {
    jar: reader, method: "PATCH", body: { is_read: true, recipient_id: authorId },
  }), 400);
  const deactivated = await lockedUserChange(readerId,
    `UPDATE users_customuser SET is_active = false WHERE id = ${readerId}`,
    () => request(`/account/notifications/${firstId}`, {
      jar: reader, method: "PATCH", body: { is_read: true },
    }));
  status("deactivation while mark read waits", deactivated, 401);
  assert.equal(db(`SELECT is_read FROM notifications_notification WHERE id = ${firstId}`), "f");
  db(`UPDATE users_customuser SET is_active = true WHERE id = ${readerId}`);
  const marked = await Promise.all([
    request(`/account/notifications/${firstId}`, { jar: reader, method: "PATCH", body: { is_read: true } }),
    request(`/account/notifications/${firstId}`, { jar: reader, method: "PATCH", body: { is_read: true } }),
  ]);
  marked.forEach((result) => status("concurrent mark read", result, 200));
  assert.equal(db(`SELECT is_read FROM notifications_notification WHERE id = ${firstId}`), "t");
  assert.equal((await request("/account/notifications/stats", { jar: reader })).json.unread_count, 15);
  status("mark unread", await request(`/account/notifications/${firstId}`, {
    jar: reader, method: "PATCH", body: { is_read: false },
  }), 200);
  assert.equal(db(`SELECT read_at IS NULL FROM notifications_notification WHERE id = ${firstId}`), "t");
  const bulk = await request("/account/notifications/bulk", {
    jar: reader, method: "POST", body: { notification_ids: [firstId, secondId] },
  });
  status("selected mark read", bulk, 200);
  assert.equal(bulk.json.updated_count, 2);
  status("delete one", await request(`/account/notifications/${secondId}`, {
    jar: reader, method: "DELETE", body: {},
  }), 200);
  status("deleted item gone", await request(`/account/notifications/${secondId}`, {
    jar: reader, method: "DELETE", body: {},
  }), 404);

  db(`DELETE FROM notifications_notificationpreference WHERE user_id = ${readerId}`);
  const prefs = await request("/account/notification-preferences", { jar: reader });
  status("preferences", prefs, 200);
  assert.equal(db(`SELECT count(*) FROM notifications_notificationpreference WHERE user_id = ${readerId}`), "1");
  assert.equal(prefs.json.email_comments, true);
  assert.equal(prefs.json.push_comments, false);
  status("cross-origin preferences", await request("/account/notification-preferences", {
    jar: reader, method: "PATCH", body: { email_comments: false }, origin: "https://attacker.example",
  }), 403);
  status("invalid preferences", await request("/account/notification-preferences", {
    jar: reader, method: "PATCH", body: { email_comments: "false", user_id: authorId },
  }), 400);
  const changedPrefs = await request("/account/notification-preferences", { jar: reader,
    method: "PATCH", body: { email_comments: false, inapp_comments: false, digest_frequency: "never" } });
  status("save preferences", changedPrefs, 200);
  assert.equal(changedPrefs.json.email_comments, false);
  assert.equal((await request("/account/notification-preferences", { jar: author })).json.email_comments, true);
  assert.equal(db(`SELECT email_comments || '|' || digest_frequency
    FROM notifications_notificationpreference WHERE user_id = ${readerId}`), "false|never");
  const parallelPrefs = await Promise.all([
    request("/account/notification-preferences", { jar: reader, method: "PATCH",
      body: { push_comments: true } }),
    request("/account/notification-preferences", { jar: reader, method: "PATCH",
      body: { email_digest: false } }),
  ]);
  parallelPrefs.forEach((result) => status("parallel preference edit", result, 200));
  const mergedPrefs = (await request("/account/notification-preferences", { jar: reader })).json;
  assert.equal(mergedPrefs.push_comments, true);
  assert.equal(mergedPrefs.email_digest, false);

  status("clear read", await request("/account/notifications/bulk", {
    jar: reader, method: "DELETE", body: { scope: "read" },
  }), 200);
  const afterClearRead = await request("/account/notifications", { jar: reader });
  assert.ok(afterClearRead.json.results.every((item) => !item.is_read));
  status("mark all read", await request("/account/notifications/bulk", {
    jar: reader, method: "POST", body: {},
  }), 200);
  assert.equal((await request("/account/notifications/stats", { jar: reader })).json.unread_count, 0);
  status("clear all", await request("/account/notifications/bulk", {
    jar: reader, method: "DELETE", body: { scope: "all" },
  }), 200);
  assert.equal((await request("/account/notifications", { jar: reader })).json.count, 0);
  assert.equal((await request("/account/notifications", { jar: author })).json.count, 1);
  status("stale inbox page redirects", await request("/notifications?page=2", { jar: reader }), 302);
  console.log("PASS: notification inbox, isolation, pagination, races, bulk actions, and preferences");
} finally {
  if (created) fixture("cleanup", { tag, usernames: Object.values(users).map((user) => user.username) });
}
