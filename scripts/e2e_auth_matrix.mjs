// Run against an explicitly marked disposable stack: node scripts/e2e_auth_matrix.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const base = process.env.E2E_BASE_URL || "http://127.0.0.1:8080";
const mailpit = process.env.E2E_MAILPIT_URL || "http://127.0.0.1:8025";
const django = process.env.E2E_DJANGO_CONTAINER || "tibiknini-dev-django-dev-1";
const tag = randomBytes(5).toString("hex");
const password = `${randomBytes(18).toString("base64url")}A9!`;
const users = Object.fromEntries(["reader", "author", "staff", "superuser"].map((role) => [role, {
  role, username: `e2e${role.slice(0, 3)}${tag}`,
  email: `e2e-${role}-${tag}@example.test`, password,
}]));
const deletee = { username: `e2edel${tag}`, email: `e2e-delete-${tag}@example.test`, password };
const heldSockets = [];

execFileSync("docker", ["cp", join(root, "scripts", "e2e_auth_fixture.py"), `${django}:/tmp/e2e_auth_fixture.py`]);

function fixture(action, options = {}) {
  const output = execFileSync("docker", ["exec", "-i", django, "python", "manage.py", "shell", "-c",
    "exec(open('/tmp/e2e_auth_fixture.py').read())"], {
    input: JSON.stringify({ action, ...options }), encoding: "utf8", timeout: 30000,
  });
  const marker = output.split(/\r?\n/).find((line) => line.startsWith("E2E_JSON="));
  if (!marker) throw new Error(`Fixture ${action} returned no result: ${output.slice(-500)}`);
  return JSON.parse(marker.slice("E2E_JSON=".length));
}

class CookieJar {
  cookies = new Map();
  capture(response) {
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(";");
      const separator = pair.indexOf("=");
      if (separator < 0) continue;
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      if (!value || /max-age=0/i.test(header)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  header() {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }
  get(name) { return this.cookies.get(name); }
}

async function request(jar, path, { method = "GET", body, csrf = false, origin = base, headers = {} } = {}) {
  const outgoing = { ...headers };
  if (jar?.header()) outgoing.Cookie = jar.header();
  if (body !== undefined) outgoing["Content-Type"] = "application/json";
  if (origin) outgoing.Origin = origin;
  if (csrf) outgoing["X-CSRFToken"] = jar.get("csrftoken") || "";
  const response = await fetch(new URL(path, base), {
    method, headers: outgoing, body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual", signal: AbortSignal.timeout(10000),
  });
  jar?.capture(response);
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { /* HTML and redirect responses are expected. */ }
  return { status: response.status, headers: response.headers, text, json };
}

function postCreate(jar, body, options = {}) {
  return request(jar, "/content/posts", {
    ...options, method: "POST", body,
    headers: { "Idempotency-Key": randomUUID(), ...options.headers },
  });
}

function status(label, response, expected) {
  assert.equal(response.status, expected, `${label}: ${response.status} ${response.text.slice(0, 180)}`);
}

async function authRequest(jar, path, options) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await request(jar, path, options);
    if (response.status !== 429) return response;
    const retryAfter = Number(response.headers.get("retry-after") || 10);
    await new Promise((resolve) => setTimeout(resolve, (retryAfter + 1) * 1000));
  }
  throw new Error(`Authentication rate limit did not clear for ${path}`);
}

async function csrf(jar) {
  status("CSRF cookie", await request(jar, "/api/set-csrf-token/"), 200);
  assert.ok(jar.get("csrftoken"), "Django CSRF cookie missing");
}

async function login(user) {
  const jar = new CookieJar();
  const response = await authRequest(jar, "/api/better-auth/sign-in/username", {
    method: "POST", body: { username: user.username, password: user.password },
  });
  status(`${user.username} sign-in`, response, 200);
  assert.ok(jar.get("better-auth.session_token") || jar.get("__Secure-better-auth.session_token"),
    "Better Auth session cookie missing");
  const profile = await request(jar, "/api/users/me/");
  status(`${user.username} bridged profile`, profile, 200);
  assert.equal(profile.json.username, user.username);
  await csrf(jar);
  return jar;
}

async function socket(jar, expectCode = null, keepOpen = false) {
  const url = `${base.replace(/^http/, "ws")}/ws/presence/`;
  const ws = new WebSocket(url, { headers: { Cookie: jar?.header() || "", Origin: base } });
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("WebSocket timed out")), 5000);
    ws.addEventListener("open", () => {
      if (expectCode === null) { clearTimeout(timer); resolve({ ws, code: null }); }
    });
    ws.addEventListener("close", (event) => {
      clearTimeout(timer); resolve({ ws, code: event.code });
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer); reject(new Error("WebSocket handshake failed"));
    });
  });
  if (expectCode !== null) assert.equal(result.code, expectCode);
  if (keepOpen) heldSockets.push(ws);
  if (!keepOpen && ws.readyState === WebSocket.OPEN) ws.close();
  return result.ws;
}

async function socketRejected(jar, origin) {
  const url = `${base.replace(/^http/, "ws")}/ws/presence/`;
  const ws = new WebSocket(url, { headers: { Cookie: jar.header(), Origin: origin } });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Cross-origin socket timed out")), 5000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      ws.close();
      reject(new Error("Cross-origin WebSocket was accepted"));
    });
    ws.addEventListener("error", () => { clearTimeout(timer); resolve(); });
    ws.addEventListener("close", () => { clearTimeout(timer); resolve(); });
  });
}

async function socketCloseCode(ws, timeoutMs = 12000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    ws.addEventListener("close", (event) => {
      clearTimeout(timer);
      resolve(event.code);
    }, { once: true });
  });
}

async function resetToken(email) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await fetch(`${mailpit}/api/v1/messages`, { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    const listing = await response.json();
    const message = listing.messages.find((item) => item.To.some((to) => to.Address === email)
      && item.Subject === "Reset your password");
    if (message) {
      const full = await fetch(`${mailpit}/api/v1/message/${message.ID}`);
      const mail = await full.json();
      const match = mail.Text.match(/\/reset-password\/([^?\s]+)/);
      assert.ok(match, "Reset link missing from Mailpit message");
      return match[1];
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Reset email did not reach Mailpit for ${email}`);
}

let created = false;
try {
  const { post_id: postId, draft_id: draftId, hidden_id: hiddenId, reason_id: reasonId,
    critical_word: criticalWord } =
    fixture("create", { tag, users: Object.values(users) });
  created = true;
  const anonymous = new CookieJar();
  status("anonymous profile", await request(anonymous, "/api/users/me/"), 401);
  for (const path of ["/settings", "/reports", "/blog/posts/new", `/blog/edit/${postId}`]) {
    const response = await request(anonymous, path);
    status(`anonymous ${path}`, response, 302);
    assert.equal(response.headers.get("location"), "/login");
  }
  const anonymousData = await request(anonymous, "/reports.data");
  status("anonymous reports data", anonymousData, 202);
  assert.match(anonymousData.text, /SingleFetchRedirect/);
  assert.match(anonymousData.text, /\/login/);
  await socket(anonymous, 4001);

  const jars = {};
  for (const role of Object.keys(users)) jars[role] = await login(users[role]);
  for (const [role, jar] of Object.entries(jars)) {
    status(`${role} settings`, await request(jar, "/settings"), 200);
    status(`${role} new post`, await request(jar, "/blog/posts/new"), 200);
    status(`${role} post detail`, await request(jar, `/api/blog/posts/id/${postId}/`), 200);
    status(`${role} reports page`, await request(jar, "/reports"), ["staff", "superuser"].includes(role) ? 200 : 403);
    status(`${role} edit page`, await request(jar, `/blog/edit/${postId}`), role === "reader" ? 403 : 200);
  }
  status("reader reports data", await request(jars.reader, "/reports.data"), 403);
  await socketRejected(jars.author, "http://attacker.invalid");
  console.log("PASS: real-session page and API read matrix");

  const published = await request(anonymous, `/content/posts?author=${users.author.username}`);
  status("published author posts", published, 200);
  assert.equal(published.json.count, 11);
  assert.equal(published.json.page_count, 2);
  assert.equal(published.json.results.length, 10);
  assert.ok(published.json.results.every((post) => !post.is_draft && post.id !== hiddenId));
  const secondPage = await request(anonymous, `/content/posts?author=${users.author.username}&page=2`);
  status("published author posts page two", secondPage, 200);
  assert.equal(secondPage.json.results.length, 1);
  assert.equal(secondPage.json.results[0].id, postId);
  status("missing author", await request(anonymous, "/content/posts?author=missing-e2e-author"), 404);
  status("out-of-range page", await request(anonymous,
    `/content/posts?author=${users.author.username}&page=3`), 404);
  const anonymousPost = await request(anonymous, `/content/posts/${postId}`);
  status("public post resource", anonymousPost, 200);
  assert.equal(anonymousPost.json.id, postId);
  assert.equal(typeof anonymousPost.json.author.id, "number");
  assert.equal(anonymousPost.json.is_liked, false);
  const readerPost = await request(jars.reader, `/content/posts/${postId}`);
  status("liked post resource", readerPost, 200);
  assert.equal(readerPost.json.is_liked, true);
  for (const id of [draftId, hiddenId]) {
    status("anonymous private post", await request(anonymous, `/content/posts/${id}`), 401);
    status("reader private post", await request(jars.reader, `/content/posts/${id}`), 403);
    for (const role of ["author", "staff", "superuser"]) {
      status(`${role} private post`, await request(jars[role], `/content/posts/${id}`), 200);
    }
  }
  status("published blog page", await request(anonymous, "/blog"), 200);
  status("published post page", await request(anonymous,
    `/blog/posts/${postId}/e2e-permission-post-${tag}`), 200);
  console.log("PASS: React Router post reads, pagination, likes, and visibility");

  const likePath = `/content/posts/${postId}/like`;
  status("anonymous like denied", await request(anonymous, likePath, { method: "PUT" }), 401);
  status("cross-origin like denied", await request(jars.reader, likePath, {
    method: "PUT", origin: "https://attacker.invalid",
  }), 403);
  const repeatedLike = await request(jars.reader, likePath, { method: "PUT" });
  status("existing like is idempotent", repeatedLike, 200);
  assert.deepEqual(repeatedLike.json, { likes_count: 1, is_liked: true });
  const unlike = await request(jars.reader, likePath, { method: "DELETE" });
  status("unlike", unlike, 200);
  assert.deepEqual(unlike.json, { likes_count: 0, is_liked: false });
  const repeatedUnlike = await request(jars.reader, likePath, { method: "DELETE" });
  status("unlike retry", repeatedUnlike, 200);
  assert.deepEqual(repeatedUnlike.json, unlike.json);
  status("restore like", await request(jars.reader, likePath, { method: "PUT" }), 200);
  for (const id of [draftId, hiddenId]) {
    status("reader cannot like private post", await request(jars.reader,
      `/content/posts/${id}/like`, { method: "PUT" }), 403);
  }
  status("author likes draft", await request(jars.author,
    `/content/posts/${draftId}/like`, { method: "PUT" }), 200);
  status("staff likes hidden post", await request(jars.staff,
    `/content/posts/${hiddenId}/like`, { method: "PUT" }), 200);
  status("retired Django like URL", await request(jars.reader,
    `/api/blog/posts/id/${postId}/like/`, { method: "POST", csrf: true }), 404);
  console.log("PASS: Better Auth like actions, retries, visibility, and retired Django route");

  const postBody = { title: `New route post ${tag}`, content: "Disposable content", is_draft: true };
  status("anonymous post creation", await postCreate(anonymous, postBody), 401);
  status("cross-origin post creation", await postCreate(jars.author, postBody,
    { origin: "https://attacker.invalid" }), 403);
  status("missing create key", await request(jars.author, "/content/posts", {
    method: "POST", body: postBody,
  }), 400);
  status("blank post rejected", await postCreate(jars.author,
    { ...postBody, title: "   " }), 400);
  status("overlong title rejected", await postCreate(jars.author,
    { ...postBody, title: "X".repeat(201) }), 400);
  const createdPost = await postCreate(jars.author, postBody);
  status("synchronous draft creation", createdPost, 201);
  assert.equal(createdPost.json.status, "completed");
  const createdId = createdPost.json.result.post_id;
  assert.equal(createdPost.json.result.is_draft, true);
  status("draft exists when creation returns", await request(jars.author, `/content/posts/${createdId}`), 200);
  status("draft hidden from anonymous", await request(anonymous, `/content/posts/${createdId}`), 401);
  status("reader cannot update", await request(jars.reader, `/content/posts/${createdId}`, {
    method: "PUT", body: postBody,
  }), 403);
  status("reader cannot delete", await request(jars.reader, `/content/posts/${createdId}`, {
    method: "DELETE",
  }), 403);
  status("invalid color rejected", await request(jars.author, `/content/posts/${createdId}`, {
    method: "PATCH", body: { accent_color: "not-a-color" },
  }), 400);
  const publishedWrite = await request(jars.author, `/content/posts/${createdId}`, {
    method: "PUT", body: { ...postBody, is_draft: false },
  });
  status("synchronous publish", publishedWrite, 200);
  assert.equal(publishedWrite.json.status, "completed");
  assert.equal(publishedWrite.json.result.hidden, false);
  status("published when response returns", await request(anonymous, `/content/posts/${createdId}`), 200);
  assert.equal(fixture("analysis", { post_id: createdId }).exists, true);
  const flagged = await postCreate(jars.author, {
      title: `Flagged ${tag}`, content: `This contains ${criticalWord} today.`, is_draft: false,
  });
  status("flagged post creation", flagged, 201);
  const flaggedId = flagged.json.result.post_id;
  assert.equal(flagged.json.result.hidden, true);
  status("auto-hidden before response", await request(anonymous, `/content/posts/${flaggedId}`), 401);
  status("owner reads auto-hidden post", await request(jars.author, `/content/posts/${flaggedId}`), 200);
  const analysis = fixture("analysis", { post_id: flaggedId });
  assert.equal(analysis.severity_score, 100);
  assert.equal(analysis.auto_hidden, true);
  assert.equal(analysis.action_taken, true);
  let moderationMail = false;
  for (let attempt = 0; attempt < 20 && !moderationMail; attempt++) {
    const listing = await (await fetch(`${mailpit}/api/v1/messages`)).json();
    moderationMail = listing.messages.some((item) => item.Subject.startsWith("Content Automatically Hidden")
      && item.To.some((to) => to.Address === users.author.email));
    if (!moderationMail) await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.ok(moderationMail, "Auto-hidden post notice did not reach Mailpit");
  status("author deletes auto-hidden post", await request(jars.author, `/content/posts/${flaggedId}`, {
    method: "DELETE",
  }), 200);
  status("deleted post gone when response returns", await request(jars.author, `/content/posts/${flaggedId}`), 404);
  assert.equal(fixture("analysis", { post_id: flaggedId }).exists, false);
  const flaggedUpdate = await request(jars.author, `/content/posts/${createdId}`, {
    method: "PATCH", body: { content: `Now contains ${criticalWord} today.` },
  });
  status("critical edit auto-hidden", flaggedUpdate, 200);
  assert.equal(flaggedUpdate.json.result.hidden, true);
  status("edited post hidden before response", await request(anonymous, `/content/posts/${createdId}`), 401);
  assert.equal(fixture("analysis", { post_id: createdId }).auto_hidden, true);
  status("staff deletes another author's post", await request(jars.staff, `/content/posts/${createdId}`, {
    method: "DELETE",
  }), 200);
  status("staff-deleted post gone", await request(anonymous, `/content/posts/${createdId}`), 404);
  fixture("activate_python_regex", { tag });
  const countBeforeBlocked = (await request(anonymous,
    `/content/posts?author=${users.author.username}`)).json.count;
  status("unsupported active regex fails closed", await postCreate(jars.author,
    { ...postBody, title: `Blocked ${tag}`, is_draft: false }), 503);
  assert.equal((await request(anonymous,
    `/content/posts?author=${users.author.username}`)).json.count, countBeforeBlocked);
  fixture("deactivate_python_regex", { tag });
  console.log("PASS: React Router post writes, validation, permissions, and immediate moderation");

  const noCsrf = await request(jars.author, "/api/blog/posts/", {
    method: "POST", body: { title: `CSRF probe ${tag}`, content: "Body", is_draft: true },
  });
  status("authenticated write without CSRF", noCsrf, 403);
  status("retired Django post create", await request(jars.author, "/api/blog/posts/", {
    method: "POST", body: { title: `Retired ${tag}`, content: "Body", is_draft: true }, csrf: true,
  }), 405);
  const site = await request(jars.superuser, "/api/core/site-info/");
  status("site info", site, 200);
  const description = site.json.site_description;
  for (const [role, expected] of [["reader", 403], ["staff", 403], ["superuser", 200]]) {
    status(`${role} site PATCH`, await request(jars[role], "/api/core/site-info/", {
      method: "PATCH", body: { site_description: description }, csrf: true,
    }), expected);
  }
  status("reader post PATCH", await request(jars.reader, `/api/blog/posts/id/${postId}/`, {
    method: "PATCH", body: { title: "Denied" }, csrf: true,
  }), 405);
  status("author post PATCH", await request(jars.author, `/api/blog/posts/id/${postId}/`, {
    method: "PATCH", body: { title: `E2E permission post ${tag}` }, csrf: true,
  }), 405);
  status("retired Django post delete", await request(jars.author, `/api/blog/posts/id/${postId}/`, {
    method: "DELETE", csrf: true,
  }), 405);
  console.log("PASS: CSRF and retired Django post writes");

  const types = await request(jars.reader, "/api/moderation/reports/content_types/");
  status("report content types", types, 200);
  const report = await request(jars.reader, "/api/moderation/reports/", {
    method: "POST", csrf: true,
    body: { content_type: types.json.post, object_id: postId, reason_id: reasonId, description: "Disposable report" },
  });
  status("reader creates report", report, 201);
  const reportId = report.json.id;
  for (const [role, expectedCount] of [["reader", 1], ["author", 0], ["staff", 1], ["superuser", 1]]) {
    const response = await request(jars[role], "/api/moderation/reports/");
    status(`${role} report list`, response, 200);
    assert.equal(response.json.results.filter((item) => item.id === reportId).length, expectedCount);
  }
  status("reader review denied", await request(jars.reader, `/api/moderation/reports/${reportId}/review/`, {
    method: "POST", body: { verdict: "rejected" }, csrf: true,
  }), 403);
  status("staff review allowed", await request(jars.staff, `/api/moderation/reports/${reportId}/review/`, {
    method: "POST", body: { verdict: "rejected" }, csrf: true,
  }), 200);
  console.log("PASS: report visibility and staff review");

  fixture("set_staff", { username: users.reader.username, value: true });
  status("promoted reader reports", await request(jars.reader, "/reports"), 200);
  status("promoted reader private post", await request(jars.reader, `/content/posts/${draftId}`), 200);
  status("promoted reader edits another author's draft", await request(jars.reader,
    `/content/posts/${draftId}`, { method: "PATCH", body: { title: `Promoted edit ${tag}` } }), 200);
  assert.equal((await request(jars.reader, "/api/users/me/")).json.is_staff, true);
  fixture("set_staff", { username: users.reader.username, value: false });
  status("demoted reader reports", await request(jars.reader, "/reports"), 403);
  status("demoted reader private post", await request(jars.reader, `/content/posts/${draftId}`), 403);
  status("demoted reader cannot edit draft", await request(jars.reader, `/content/posts/${draftId}`, {
    method: "PATCH", body: { title: "Denied again" },
  }), 403);
  assert.equal((await request(jars.reader, "/api/users/me/")).json.is_staff, false);
  console.log("PASS: staff changes take effect on existing sessions");

  const heldSocket = await socket(jars.author, null, true);
  const heldSocketClosed = socketCloseCode(heldSocket);
  fixture("deactivate", { username: users.author.username });
  assert.equal(fixture("snapshot", { username: users.author.username }).session_count, 0);
  status("deactivated HTTP profile", await request(jars.author, "/api/users/me/"), 401);
  status("deactivated page", await request(jars.author, "/settings"), 302);
  status("deactivated private post", await request(jars.author, `/content/posts/${draftId}`), 401);
  status("deactivated post write", await request(jars.author, `/content/posts/${draftId}`, {
    method: "PATCH", body: { title: "Denied after deactivation" },
  }), 401);
  status("deactivated like", await request(jars.author, likePath, { method: "PUT" }), 401);
  await socket(jars.author, 4001);
  assert.equal(await heldSocketClosed, 4001, "an already-open socket must close after deactivation");
  status("deactivated sign-in", await authRequest(new CookieJar(), "/api/better-auth/sign-in/username", {
    method: "POST", body: { username: users.author.username, password },
  }), 401);
  console.log("PASS: ORM deactivation revokes session and blocks new HTTP/WS access");

  const resetSocket = await socket(jars.reader, null, true);
  const resetSocketClosed = socketCloseCode(resetSocket);
  const reset = await authRequest(new CookieJar(), "/api/better-auth/request-password-reset", {
    method: "POST", body: { email: users.reader.email },
  });
  status("request reset", reset, 200);
  const token = await resetToken(users.reader.email);
  const newPassword = `${randomBytes(18).toString("base64url")}B8!`;
  status("reset password", await request(new CookieJar(), "/api/better-auth/reset-password", {
    method: "POST", body: { token, newPassword },
  }), 200);
  status("old session after reset", await request(jars.reader, "/api/users/me/"), 401);
  assert.equal(await resetSocketClosed, 4001, "an already-open socket must close after reset");
  await socket(jars.reader, 4001);
  status("old password after reset", await authRequest(new CookieJar(), "/api/better-auth/sign-in/username", {
    method: "POST", body: { username: users.reader.username, password },
  }), 401);
  users.reader.password = newPassword;
  jars.reader = await login(users.reader);
  await socket(jars.reader);
  assert.equal(fixture("snapshot", { username: users.reader.username }).password_usable, false);
  console.log("PASS: reset mail, token, revocation, and new credential");

  status("register disposable account", await request(new CookieJar(), "/account/register", {
    method: "POST", body: {
      username: deletee.username, email: deletee.email, password: deletee.password,
      password2: deletee.password, first_name: "Disposable", last_name: "Account",
    },
  }), 201);
  const deleteJar = await login(deletee);
  const deleteSocket = await socket(deleteJar, null, true);
  const deleteSocketClosed = socketCloseCode(deleteSocket);
  status("account delete without origin denied", await request(deleteJar, "/account/me", {
    method: "DELETE", origin: "http://attacker.invalid",
  }), 403);
  status("account delete", await request(deleteJar, "/account/me", { method: "DELETE" }), 204);
  assert.equal(fixture("snapshot", { username: deletee.username }).django_exists, false);
  status("deleted session", await request(deleteJar, "/api/users/me/"), 401);
  assert.equal(await deleteSocketClosed, 4001, "an already-open socket must close after deletion");
  await socket(deleteJar, 4001);
  console.log("PASS: registration and account deletion across both stores");
} finally {
  for (const ws of heldSockets) if (ws.readyState === WebSocket.OPEN) ws.close();
  if (created) fixture("cleanup", { tag, usernames: [...Object.values(users).map((user) => user.username), deletee.username] });
}
