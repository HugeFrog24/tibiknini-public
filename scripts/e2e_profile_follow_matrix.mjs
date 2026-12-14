// Disposable dev-stack checks for the profile and follow graph cutover.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const base = process.env.E2E_BASE_URL ?? "http://127.0.0.1:8080";
const mailpit = process.env.E2E_MAILPIT_URL ?? "http://127.0.0.1:8025";
const django = process.env.E2E_DJANGO_CONTAINER ?? "tibiknini-dev-django-dev-1";
const postgres = process.env.E2E_POSTGRES_CONTAINER ?? "tibiknini-dev-postgres-dev-1";
const tag = randomBytes(5).toString("hex");
const password = `${randomBytes(18).toString("base64url")}A9!`;
const users = Object.fromEntries(["reader", "author"].map((role) => [role, {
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
  assert.equal(response.status, 200, `${role} sign-in: ${response.text.slice(0, 180)}`);
  return jar;
}

function expectStatus(label, response, expected) {
  assert.equal(response.status, expected, `${label}: ${response.status} ${response.text.slice(0, 220)}`);
}

let created = false;
try {
  assert.equal(db("SELECT current_database()"), "tibiknini_dev");
  fixture("create", { users: Object.values(users), tag });
  created = true;
  const readerId = Number(db(`SELECT id FROM users_customuser WHERE username = '${users.reader.username}'`));
  const authorId = Number(db(`SELECT id FROM users_customuser WHERE username = '${users.author.username}'`));
  const followPath = `/content/users/${users.author.username}/follow`;
  const reader = await login("reader");
  const author = await login("author");
  const followCount = () => Number(db(`SELECT count(*) FROM users_follow WHERE follower_id = ${readerId} AND following_id = ${authorId}`));
  const notificationCount = () => Number(db(`SELECT count(*) FROM notifications_notification WHERE recipient_id = ${authorId} AND actor_id = ${readerId} AND notification_type = 'new_follower'`));

  expectStatus("public profile", await request(`/users/${users.author.username}`), 200);
  expectStatus("missing profile", await request("/users/doesnotexist987654"), 404);
  expectStatus("follow GET", await request(followPath), 405);
  expectStatus("anonymous follow", await request(followPath, { method: "PUT" }), 401);
  expectStatus("foreign origin", await request(followPath, { jar: reader, method: "PUT", origin: "https://evil.example" }), 403);
  expectStatus("self follow", await request(`/content/users/${users.reader.username}/follow`, { jar: reader, method: "PUT" }), 400);
  expectStatus("missing followee", await request("/content/users/doesnotexist987654/follow", { jar: reader, method: "PUT" }), 404);
  assert.equal(followCount(), 0);

  expectStatus("disable follow email", await request("/account/notification-preferences", {
    jar: author, method: "PATCH", body: { email_follows: false },
  }), 200);
  const first = await request(followPath, { jar: reader, method: "PUT" });
  expectStatus("follow", first, 200);
  assert.equal(first.json.is_following, true);
  assert.equal(followCount(), 1);
  assert.equal(notificationCount(), 1);
  expectStatus("duplicate follow", await request(followPath, { jar: reader, method: "PUT" }), 200);
  assert.equal(notificationCount(), 1);
  const inbox = await request("/account/notifications", { jar: author });
  expectStatus("new follower inbox", inbox, 200);
  assert.equal(inbox.json.results.find((item) => item.notification_type === "new_follower")?.content_url,
    `/users/${users.reader.username}`);

  const profileAfter = await request(`/users/${users.author.username}`, { jar: reader });
  expectStatus("followed profile", profileAfter, 200);
  assert.match(profileAfter.text, new RegExp(users.reader.username));
  const concurrent = await Promise.all(Array.from({ length: 8 }, () => request(followPath, { jar: reader, method: "PUT" })));
  concurrent.forEach((result) => expectStatus("concurrent follow", result, 200));
  assert.equal(followCount(), 1);
  assert.equal(notificationCount(), 1);

  const reverse = `/content/users/${users.reader.username}/follow`;
  expectStatus("mutual follow", await request(reverse, { jar: author, method: "PUT" }), 200);
  assert.equal(Number(db(`SELECT count(*) FROM users_follow WHERE follower_id = ${authorId} AND following_id = ${readerId}`)), 1);
  const deletes = await Promise.all(Array.from({ length: 8 }, () => request(followPath, { jar: reader, method: "DELETE" })));
  deletes.forEach((result) => expectStatus("concurrent unfollow", result, 200));
  assert.equal(followCount(), 0);
  assert.equal(notificationCount(), 1);

  expectStatus("disable in-app follows", await request("/account/notification-preferences", {
    jar: author, method: "PATCH", body: { inapp_follows: false },
  }), 200);
  expectStatus("follow with in-app disabled", await request(followPath, { jar: reader, method: "PUT" }), 200);
  assert.equal(followCount(), 1);
  assert.equal(notificationCount(), 1);
  expectStatus("unfollow", await request(followPath, { jar: reader, method: "DELETE" }), 200);
  expectStatus("enable email only", await request("/account/notification-preferences", {
    jar: author, method: "PATCH", body: { email_follows: true },
  }), 200);
  expectStatus("follow with email only", await request(followPath, { jar: reader, method: "PUT" }), 200);
  assert.equal(notificationCount(), 1);
  let emailOnlyMessage;
  for (let attempt = 0; attempt < 20 && !emailOnlyMessage; attempt++) {
    const inboxResponse = await fetch(`${mailpit}/api/v1/messages?limit=100`);
    assert.equal(inboxResponse.status, 200);
    const messages = (await inboxResponse.json()).messages || [];
    emailOnlyMessage = messages.find((item) => item.To?.some((person) => person.Address === users.author.email) &&
      item.Subject?.includes(users.reader.username));
    if (!emailOnlyMessage) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(emailOnlyMessage, "email-only follow should reach the local mail sink");
  expectStatus("unfollow email-only", await request(followPath, { jar: reader, method: "DELETE" }), 200);
  fixture("deactivate", { username: users.author.username });
  expectStatus("inactive profile", await request(`/users/${users.author.username}`), 404);
  expectStatus("inactive followee", await request(followPath, { jar: reader, method: "PUT" }), 404);
  assert.equal(followCount(), 0);
  console.log("PASS: profile reads, follow graph, notification preferences, access controls, and concurrent requests");
} finally {
  if (created) fixture("cleanup", { tag, usernames: Object.values(users).map((user) => user.username) });
}
