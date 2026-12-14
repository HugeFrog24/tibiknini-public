// Run only on the disposable dev stack with the comment-write frontend build.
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
  assert.equal(response.status, expected, `${label}: ${response.status} ${response.text.slice(0, 160)}`);
}

async function create(path, jar, content, key = randomUUID()) {
  return request(path, { jar, method: "POST", body: { content, idempotency_key: key } });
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
  const seed = fixture("create", { users: Object.values(users), tag });
  created = true;
  const path = `/content/posts/${seed.post_id}/comments`;
  const reader = await login("reader");
  const author = await login("author");
  const staff = await login("staff");

  status("anonymous create", await create(path, null, "anonymous"), 401);
  status("cross-origin create", await request(path, { jar: reader, method: "POST",
    origin: "https://attacker.example", body: { content: "forged", idempotency_key: randomUUID() } }), 403);
  status("blank create", await create(path, reader, "  "), 400);
  status("unsupported fields", await request(path, { jar: reader, method: "POST",
    body: { content: "text", idempotency_key: randomUUID(), hidden: false } }), 400);
  status("missing post", await create("/content/posts/999999999/comments", reader, "missing"), 404);
  status("reader draft", await create(`/content/posts/${seed.draft_id}/comments`, reader, "private"), 403);
  status("author draft", await create(`/content/posts/${seed.draft_id}/comments`, author, "allowed"), 200);
  status("staff hidden post", await create(`/content/posts/${seed.hidden_id}/comments`, staff, "allowed"), 200);

  const key = randomUUID();
  const first = await create(path, reader, `first ${tag}`, key);
  status("create", first, 200);
  const firstId = first.json.result.comment_id;
  status("same-key retry", await create(path, reader, `first ${tag}`, key), 200);
  assert.equal((await create(path, reader, `first ${tag}`, key)).json.result.comment_id, firstId);
  status("key reused for another body", await create(path, reader, `changed ${tag}`, key), 409);
  assert.equal(db(`SELECT count(*) FROM blog_comment WHERE id = ${firstId}`), "1");
  assert.equal(db(`SELECT count(*) FROM notifications_notification WHERE object_id = ${firstId} AND notification_type = 'comment_on_post'`), "1");

  const duplicateKey = randomUUID();
  const duplicate = await Promise.all([
    create(path, reader, `parallel ${tag}`, duplicateKey),
    create(path, reader, `parallel ${tag}`, duplicateKey),
  ]);
  duplicate.forEach((result) => status("parallel same-key create", result, 200));
  assert.equal(duplicate[0].json.result.comment_id, duplicate[1].json.result.comment_id);
  assert.equal(db(`SELECT count(*) FROM blog_comment WHERE id = ${duplicate[0].json.result.comment_id}`), "1");

  status("author cannot edit reader comment", await request(`${path}/${firstId}`, {
    jar: author, method: "PATCH", body: { content: "unauthorized" },
  }), 403);
  const edited = await request(`${path}/${firstId}`, {
    jar: staff, method: "PATCH", body: { content: `staff edit ${tag}` },
  });
  status("staff edit", edited, 200);
  assert.equal(edited.json.result.content, `staff edit ${tag}`);
  assert.equal((await request(path)).json.results.find((item) => item.id === firstId)?.content, `staff edit ${tag}`);
  status("author cannot delete reader comment", await request(`${path}/${firstId}`, {
    jar: author, method: "DELETE",
  }), 403);

  const critical = await create(path, reader, `critical ${seed.critical_word}`);
  status("critical create", critical, 200);
  assert.equal(critical.json.result.hidden, true);
  const criticalId = critical.json.result.comment_id;
  assert.equal(db(`SELECT hidden FROM blog_comment WHERE id = ${criticalId}`), "t");
  assert.equal(db(`SELECT auto_hidden FROM moderation_contentanalysisresult WHERE object_id = ${criticalId} AND content_type_id IN (SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'comment')`), "t");
  assert.equal(db(`SELECT count(*) FROM notifications_notification WHERE object_id = ${criticalId} AND notification_type = 'comment_on_post'`), "0");
  assert.ok(!(await request(path)).json.results.some((item) => item.id === criticalId));

  const hiddenByEdit = await request(`${path}/${firstId}`, { jar: reader, method: "PATCH",
    body: { content: `edited ${seed.critical_word}` },
  });
  status("critical edit", hiddenByEdit, 200);
  assert.equal(hiddenByEdit.json.result.hidden, true);
  assert.equal(db(`SELECT count(*) FROM notifications_notification WHERE object_id = ${firstId} AND notification_type = 'comment_on_post'`), "0");
  status("hidden comment edit", await request(`${path}/${firstId}`, { jar: reader, method: "PATCH",
    body: { content: "unhide" } }), 404);

  const deleteId = duplicate[0].json.result.comment_id;
  status("reader delete", await request(`${path}/${deleteId}`, { jar: reader, method: "DELETE" }), 200);
  assert.equal(db(`SELECT count(*) FROM blog_comment WHERE id = ${deleteId}`), "0");
  assert.equal(db(`SELECT count(*) FROM moderation_contentanalysisresult WHERE object_id = ${deleteId} AND content_type_id IN (SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'comment')`), "0");

  const raceComment = await create(path, reader, `race ${tag}`);
  status("race fixture", raceComment, 200);
  const raceId = raceComment.json.result.comment_id;
  const race = await Promise.all([
    request(`${path}/${raceId}`, { jar: reader, method: "PATCH", body: { content: `race edit ${tag}` } }),
    request(`${path}/${raceId}`, { jar: staff, method: "DELETE" }),
  ]);
  status("concurrent delete", race[1], 200);
  assert.ok([200, 404].includes(race[0].status), `concurrent edit returned ${race[0].status}`);
  assert.equal(db(`SELECT count(*) FROM blog_comment WHERE id = ${raceId}`), "0");

  const blocked = await lockedChange("blog_blogpost", seed.post_id,
    `UPDATE blog_blogpost SET hidden = true WHERE id = ${seed.post_id}`,
    () => create(path, reader, `after hide ${tag}`));
  status("post hidden during create", blocked, 403);
  db(`UPDATE blog_blogpost SET hidden = false WHERE id = ${seed.post_id}`);

  const staffId = Number(db(`SELECT id FROM users_customuser WHERE username = '${users.staff.username}'`));
  const demoted = await lockedChange("users_customuser", staffId,
    `UPDATE users_customuser SET is_staff = false WHERE id = ${staffId}`,
    () => create(`/content/posts/${seed.hidden_id}/comments`, staff, `after demotion ${tag}`));
  status("staff demoted during create", demoted, 403);
  db(`UPDATE users_customuser SET is_staff = true WHERE id = ${staffId}`);

  const readerId = Number(db(`SELECT id FROM users_customuser WHERE username = '${users.reader.username}'`));
  db(`UPDATE content_comment_write_limit SET attempts = 60 WHERE user_id = ${readerId}`);
  status("rate limit", await create(path, reader, `rate limited ${tag}`), 429);
  const replay = await create(path, reader, `first ${tag}`, key);
  status("retry bypasses rate charge", replay, 200);
  assert.equal(replay.json.result.comment_id, firstId);
  console.log("PASS: comment actions, moderation, permissions, retries, rate limit, and races");
} finally {
  if (created) fixture("cleanup", { tag, usernames: Object.values(users).map((user) => user.username) });
}
