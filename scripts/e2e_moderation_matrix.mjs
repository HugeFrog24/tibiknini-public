// Disposable dev-stack matrix for staff review and reason management.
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
const users = Object.fromEntries(["reader", "author", "staff", "superuser", "subject", "target"].map((role) => [role, {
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
  return jar;
}

function status(label, response, expected) {
  assert.equal(response.status, expected, `${label}: ${response.status} ${response.text.slice(0, 240)}`);
}

function report(jar, target_type, target_id, reason_id, description = "Moderation fixture") {
  return request("/content/reports", { jar, method: "POST", body: {
    target_type, target_id, reason_id, description, idempotency_key: randomUUID(),
  } });
}

function review(jar, reportId, verdict, options = {}) {
  return request(`/content/moderation/reports/${reportId}/review`, { jar, method: "POST", body: {
    verdict, note: options.note ?? "Fixture review", idempotency_key: options.key ?? randomUUID(),
    ...(options.extra ?? {}),
  }, origin: options.origin ?? base });
}

function reasonCreate(jar, name, description = "Fixture reason", active = true) {
  return request("/content/moderation/reasons", { jar, method: "POST",
    body: { name, description, is_active: active } });
}

function reasonUpdate(jar, id, name, description, active) {
  return request(`/content/moderation/reasons/${id}`, { jar, method: "PATCH",
    body: { name, description, is_active: active } });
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
  const publicPosts = db(`SELECT id FROM blog_blogpost WHERE title LIKE 'E2E public post % ${tag}' ORDER BY id`)
    .split("\n").map(Number);
  const reader = await login("reader");
  const author = await login("author");
  const staff = await login("staff");

  status("reader queue", await request("/reports", { jar: reader }), 403);
  status("anonymous queue", await request("/reports"), 401);
  status("staff queue", await request("/reports", { jar: staff }), 200);
  db(`INSERT INTO moderation_contentreport
    (reporter_id, content_type_id, object_id, reason_id, description, reported_at,
     reviewed_at, reviewed_by_id, verdict, verdict_note, action_taken)
    SELECT ${ids.reader}, (SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'blogpost'),
           999000 + n, ${seed.reason_id}, 'Pagination ${tag}', now(),
           NULL, NULL, 'pending', '', false FROM generate_series(1, 21) AS n`);
  const queuePages = Math.ceil(Number(db("SELECT count(*) FROM moderation_contentreport")) / 20);
  status("queue second page", await request("/reports?page=2", { jar: staff }), 200);
  status("queue final page", await request(`/reports?page=${queuePages}`, { jar: staff }), 200);
  status("queue page beyond end", await request(`/reports?page=${queuePages + 1}`, { jar: staff }), 404);
  status("queue invalid page", await request("/reports?page=0", { jar: staff }), 404);
  status("reader reasons", await request("/content/moderation/reasons", { jar: reader }), 403);
  status("anonymous reason create", await reasonCreate(null, `Unauth ${tag}`), 401);
  status("reader reason create", await reasonCreate(reader, `Reader ${tag}`), 403);
  status("cross-origin reason create", await request("/content/moderation/reasons", {
    jar: staff, method: "POST", origin: "https://attacker.example",
    body: { name: `Forged ${tag}`, description: "", is_active: true },
  }), 403);

  const managedName = `Managed ${tag}`;
  const creations = await Promise.all([
    reasonCreate(staff, managedName), reasonCreate(staff, managedName),
  ]);
  creations.forEach((result) => status("concurrent reason create", result, 200));
  const managedId = creations[0].json.result.reason_id;
  assert.equal(creations[1].json.result.reason_id, managedId);
  assert.deepEqual(creations.map((result) => result.json.result.duplicate).sort(), [false, true]);
  status("reason conflict", await reasonCreate(staff, managedName, "Different"), 409);
  const disabled = await reasonUpdate(staff, managedId, managedName, "Updated", false);
  status("reason deactivate", disabled, 200);
  assert.equal(db(`SELECT is_active FROM moderation_reportreason WHERE id = ${managedId}`), "f");
  assert.ok(!(await request("/content/report-reasons", { jar: reader })).json.results
    .some((item) => item.id === managedId));
  status("reason reactivate", await reasonUpdate(staff, managedId, managedName, "Updated", true), 200);
  assert.ok((await request("/content/report-reasons", { jar: reader })).json.results
    .some((item) => item.id === managedId));

  status("anonymous review", await review(null, 999999, "rejected"), 401);
  status("reader review", await review(reader, 999999, "rejected"), 403);
  status("cross-origin review", await review(staff, 999999, "rejected", {
    origin: "https://attacker.example",
  }), 403);

  async function make(jar, type, target) {
    const response = await report(jar, type, target, seed.reason_id);
    status(`${type} report`, response, 200);
    return response.json.result.report_id;
  }

  const demotedReviewId = await make(staff, "post", publicPosts[9]);
  const demoted = await lockedChange("users_customuser", ids.staff,
    `UPDATE users_customuser SET is_staff = false WHERE id = ${ids.staff}`,
    () => review(staff, demotedReviewId, "rejected"));
  status("demotion while review waits", demoted, 403);
  assert.equal(db(`SELECT verdict FROM moderation_contentreport WHERE id = ${demotedReviewId}`), "pending");
  db(`UPDATE users_customuser SET is_staff = true WHERE id = ${ids.staff}`);

  const sameKeyId = await make(staff, "post", publicPosts[8]);
  const sameKey = randomUUID();
  const sameKeyReviews = await Promise.all([
    review(staff, sameKeyId, "rejected", { key: sameKey }),
    review(staff, sameKeyId, "rejected", { key: sameKey }),
  ]);
  assert.deepEqual(sameKeyReviews.map((response) => response.status), [200, 200]);
  assert.deepEqual(sameKeyReviews[0].json, sameKeyReviews[1].json);
  assert.equal(db(`SELECT count(*) FROM moderation_moderationaction WHERE report_id = ${sameKeyId}`), "1");

  const competingId = await make(reader, "post", publicPosts[7]);
  const competing = await Promise.all([
    review(staff, competingId, "rejected"),
    review(staff, competingId, "upheld_hidden"),
  ]);
  assert.deepEqual(competing.map((response) => response.status).sort(), [200, 409]);
  assert.equal(db(`SELECT count(*) FROM moderation_moderationaction WHERE report_id = ${competingId}
    AND action_type = 'report_reviewed'`), "1");

  const rejectedId = await make(reader, "post", seed.post_id);
  const retryKey = randomUUID();
  const rejected = await review(staff, rejectedId, "rejected", { key: retryKey });
  status("reject post", rejected, 200);
  assert.equal(rejected.json.result.action_taken, false);
  status("same-key review retry", await review(staff, rejectedId, "rejected", { key: retryKey }), 200);
  status("same-key changed body", await review(staff, rejectedId, "upheld_hidden", { key: retryKey }), 409);
  status("different-key second review", await review(staff, rejectedId, "rejected"), 409);
  assert.equal(db(`SELECT hidden FROM blog_blogpost WHERE id = ${seed.post_id}`), "f");

  const hiddenPostId = await make(reader, "post", publicPosts[0]);
  status("hide post", await review(staff, hiddenPostId, "upheld_hidden"), 200);
  assert.equal(db(`SELECT hidden FROM blog_blogpost WHERE id = ${publicPosts[0]}`), "t");

  const hiddenCommentId = await make(author, "comment", seed.comment_ids[0]);
  status("hide comment", await review(staff, hiddenCommentId, "upheld_hidden"), 200);
  assert.equal(db(`SELECT hidden FROM blog_comment WHERE id = ${seed.comment_ids[0]}`), "t");

  const warnedPostId = await make(reader, "post", publicPosts[1]);
  status("warn post author", await review(staff, warnedPostId, "upheld_warning"), 200);
  const warnedCommentId = await make(author, "comment", seed.comment_ids[1]);
  status("warn comment author", await review(staff, warnedCommentId, "upheld_warning"), 200);
  const warnedUserId = await make(reader, "user", ids.subject);
  status("warn user", await review(staff, warnedUserId, "upheld_warning"), 200);
  assert.equal(db(`SELECT count(*) FROM moderation_userwarning WHERE report_id IN
    (${warnedPostId}, ${warnedCommentId}, ${warnedUserId})`), "3");
  assert.equal(db(`SELECT user_id FROM moderation_userwarning WHERE report_id = ${warnedUserId}`), String(ids.subject));

  const invalidHiddenUserId = await make(reader, "user", ids.target);
  status("user cannot be hidden", await review(staff, invalidHiddenUserId, "upheld_hidden"), 400);
  assert.equal(db(`SELECT verdict FROM moderation_contentreport WHERE id = ${invalidHiddenUserId}`), "pending");
  status("ban user", await review(staff, invalidHiddenUserId, "upheld_banned"), 200);
  assert.equal(db(`SELECT is_active FROM users_customuser WHERE id = ${ids.target}`), "f");

  const bannedPostId = await make(reader, "post", publicPosts[2]);
  status("ban post author", await review(staff, bannedPostId, "upheld_banned"), 200);
  assert.equal(db(`SELECT is_active FROM users_customuser WHERE id = ${ids.author}`), "f");
  const bannedCommentId = await make(staff, "comment", seed.comment_ids[2]);
  status("ban comment author", await review(staff, bannedCommentId, "upheld_banned"), 200);
  assert.equal(db(`SELECT is_active FROM users_customuser WHERE id = ${ids.reader}`), "f");
  const revoked = await request("/api/better-auth/get-session", { jar: reader });
  status("banned session revoked", revoked, 200);
  assert.equal(revoked.json, null);
  assert.equal(db(`SELECT count(*) FROM "session" WHERE "userId" =
    (SELECT uuid::text FROM users_customuser WHERE id = ${ids.reader})`), "0");

  assert.equal(db(`SELECT count(*) FROM moderation_moderationaction WHERE report_id = ${rejectedId}
    AND action_type = 'report_reviewed'`), "1");
  assert.equal(db(`SELECT count(*) FROM moderation_moderationaction WHERE report_id = ${warnedUserId}
    AND action_type IN ('report_reviewed', 'content_warned')`), "2");
  console.log("PASS: staff queue, reason management, verdict effects, retries, and session revocation");
} finally {
  if (created) {
    // The fixture only removes its seed reason; clear reasons created by this matrix first.
    db(`DELETE FROM moderation_moderationaction WHERE report_reason_id IN
      (SELECT id FROM moderation_reportreason WHERE name = 'Managed ${tag}')`);
    db(`DELETE FROM moderation_reportreason WHERE name = 'Managed ${tag}'`);
    fixture("cleanup", { tag, usernames: Object.values(users).map((user) => user.username) });
  }
}
