// Disposable dev-stack matrix for React Router report reasons and submission.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const base = process.env.E2E_BASE_URL ?? "http://127.0.0.1:5182";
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
  try { json = JSON.parse(text); } catch { /* HTML and plain errors are valid outcomes. */ }
  return { status: response.status, text, json };
}

async function login(role) {
  const jar = new CookieJar();
  const response = await request("/api/better-auth/sign-in/username", {
    jar, method: "POST", body: { username: users[role].username, password },
  });
  assert.equal(response.status, 200, `${role} sign-in: ${response.text.slice(0, 160)}`);
  assert.match(jar.header(), /better-auth\.session_token=/);
  return jar;
}

function status(label, response, expected) {
  assert.equal(response.status, expected, `${label}: ${response.status} ${response.text.slice(0, 180)}`);
}

function report(jar, target_type, target_id, reason_id, options = {}) {
  return request("/content/reports", { jar, method: "POST", body: {
    target_type, target_id, reason_id,
    description: options.description ?? "Fixture report",
    idempotency_key: options.key ?? randomUUID(),
    ...(options.extra ?? {}),
  }, origin: options.origin ?? base });
}

async function lockedChange(table, id, updateSql, work) {
  const sql = `BEGIN; SELECT id FROM ${table} WHERE id = ${id} FOR UPDATE; ` +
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
  } finally {
    await done;
  }
}

let created = false;
try {
  assert.equal(db("SELECT current_database()"), "tibiknini_dev");
  const seed = fixture("create", { users: Object.values(users), tag, comment_read_fixture: true });
  created = true;
  const ids = Object.fromEntries(Object.values(users).map((user) => [user.role, Number(db(
    `SELECT id FROM users_customuser WHERE username = '${user.username}'`,
  ))]));
  const reader = await login("reader");
  const author = await login("author");
  const staff = await login("staff");

  const anonymousReasons = await request("/content/report-reasons");
  status("anonymous reasons", anonymousReasons, 200);
  assert.deepEqual(anonymousReasons.json.results, []);
  const signedReasons = await request("/content/report-reasons", { jar: reader });
  status("signed-in reasons", signedReasons, 200);
  assert.ok(signedReasons.json.results.some((item) => item.id === seed.reason_id));

  status("anonymous report", await report(null, "post", seed.post_id, seed.reason_id), 401);
  status("cross-origin report", await report(reader, "post", seed.post_id, seed.reason_id,
    { origin: "https://attacker.example" }), 403);
  status("unknown target", await report(reader, "post", 2147483647, seed.reason_id), 404);
  status("bad reason", await report(reader, "post", seed.post_id, 2147483647), 400);
  status("unsupported field", await report(reader, "post", seed.post_id, seed.reason_id,
    { extra: { verdict: "upheld_hidden" } }), 400);
  status("own post", await report(author, "post", seed.post_id, seed.reason_id), 403);
  status("draft post", await report(reader, "post", seed.draft_id, seed.reason_id), 404);
  status("hidden post", await report(reader, "post", seed.hidden_id, seed.reason_id), 404);
  status("own comment", await report(reader, "comment", seed.comment_ids[0], seed.reason_id), 403);
  status("hidden comment", await report(author, "comment", seed.hidden_comment_id, seed.reason_id), 404);
  status("self user", await report(reader, "user", ids.reader, seed.reason_id), 403);

  const key = randomUUID();
  const first = await report(reader, "post", seed.post_id, seed.reason_id, { key });
  status("post report", first, 200);
  assert.equal(first.json.result.duplicate, false);
  const reportId = first.json.result.report_id;
  const retry = await report(reader, "post", seed.post_id, seed.reason_id, { key });
  status("same-key retry", retry, 200);
  assert.equal(retry.json.result.report_id, reportId);
  status("key reused for another body", await report(reader, "post", seed.post_id, seed.reason_id,
    { key, description: "Different" }), 409);
  const otherKey = await report(reader, "post", seed.post_id, seed.reason_id);
  status("duplicate target", otherKey, 200);
  assert.equal(otherKey.json.result.duplicate, true);
  assert.equal(otherKey.json.result.report_id, reportId);
  assert.equal(db(`SELECT count(*) FROM moderation_contentreport WHERE id = ${reportId}`), "1");

  const comment = await report(author, "comment", seed.comment_ids[0], seed.reason_id);
  status("comment report", comment, 200);
  const user = await report(reader, "user", ids.author, seed.reason_id);
  status("user report", user, 200);
  assert.equal(db(`SELECT count(*) FROM moderation_contentreport WHERE reason_id = ${seed.reason_id}`), "3");

  const parallelKey = randomUUID();
  const parallel = await Promise.all([
    report(staff, "comment", seed.comment_ids[1], seed.reason_id, { key: parallelKey }),
    report(staff, "comment", seed.comment_ids[1], seed.reason_id, { key: parallelKey }),
  ]);
  parallel.forEach((value) => status("parallel same-key report", value, 200));
  assert.equal(parallel[0].json.result.report_id, parallel[1].json.result.report_id);
  assert.equal(db(`SELECT count(*) FROM moderation_contentreport WHERE reporter_id = ${ids.staff}
    AND object_id = ${seed.comment_ids[1]} AND content_type_id IN
    (SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'comment')`), "1");

  const differentKeys = await Promise.all([
    report(staff, "comment", seed.comment_ids[2], seed.reason_id),
    report(staff, "comment", seed.comment_ids[2], seed.reason_id),
  ]);
  differentKeys.forEach((value) => status("parallel different-key report", value, 200));
  assert.equal(differentKeys[0].json.result.report_id, differentKeys[1].json.result.report_id);
  assert.deepEqual(differentKeys.map((value) => value.json.result.duplicate).sort(), [false, true]);

  const anotherPost = Number(db(`SELECT id FROM blog_blogpost WHERE title = 'E2E public post 0 ${tag}'`));
  const blocked = await lockedChange("blog_blogpost", anotherPost,
    `UPDATE blog_blogpost SET hidden = true WHERE id = ${anotherPost}`,
    () => report(reader, "post", anotherPost, seed.reason_id));
  status("post hidden during report", blocked, 404);
  db(`UPDATE blog_blogpost SET hidden = false WHERE id = ${anotherPost}`);

  const commentPostHidden = await lockedChange("blog_blogpost", seed.post_id,
    `UPDATE blog_blogpost SET hidden = true WHERE id = ${seed.post_id}`,
    () => report(staff, "comment", seed.comment_ids[3], seed.reason_id));
  status("comment post hidden during report", commentPostHidden, 404);
  db(`UPDATE blog_blogpost SET hidden = false WHERE id = ${seed.post_id}`);

  const removedComment = await lockedChange("blog_comment", seed.comment_ids[4],
    `DELETE FROM blog_comment WHERE id = ${seed.comment_ids[4]}`,
    () => report(staff, "comment", seed.comment_ids[4], seed.reason_id));
  status("comment deleted during report", removedComment, 404);

  const inactiveReason = await lockedChange("moderation_reportreason", seed.reason_id,
    `UPDATE moderation_reportreason SET is_active = false WHERE id = ${seed.reason_id}`,
    () => report(reader, "post", anotherPost, seed.reason_id));
  status("reason disabled during report", inactiveReason, 400);
  db(`UPDATE moderation_reportreason SET is_active = true WHERE id = ${seed.reason_id}`);

  db(`UPDATE content_report_write_limit SET attempts = 20 WHERE user_id = ${ids.reader}`);
  status("report rate limit", await report(reader, "post", anotherPost, seed.reason_id), 429);
  status("retry bypasses rate charge", await report(reader, "post", seed.post_id, seed.reason_id, { key }), 200);
  db(`UPDATE users_customuser SET is_active = false WHERE id = ${ids.author}`);
  status("inactive user", await report(staff, "user", ids.author, seed.reason_id), 404);
  console.log("PASS: report reasons, post/comment/user actions, retries, rate limit, and races");
} finally {
  if (created) fixture("cleanup", { tag, usernames: Object.values(users).map((user) => user.username) });
}
