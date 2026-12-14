// Run against the disposable dev stack and a frontend build with the comment loader.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const base = process.env.E2E_BASE_URL ?? "http://127.0.0.1:5182";
const djangoBase = process.env.E2E_DJANGO_BASE_URL ?? "http://127.0.0.1:8080";
const django = process.env.E2E_DJANGO_CONTAINER ?? "tibiknini-dev-django-dev-1";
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

async function request(path, jar, origin = base) {
  const headers = {};
  if (jar?.header()) headers.Cookie = jar.header();
  const response = await fetch(new URL(path, origin), {
    headers, redirect: "manual", signal: AbortSignal.timeout(10000),
  });
  jar?.capture(response);
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { /* HTML errors are valid outcomes. */ }
  return { status: response.status, headers: response.headers, text, json };
}

async function login(role) {
  const jar = new CookieJar();
  const response = await fetch(new URL("/api/better-auth/sign-in/username", base), {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ username: users[role].username, password }),
    signal: AbortSignal.timeout(10000),
  });
  jar.capture(response);
  assert.equal(response.status, 200, `${role} sign-in: ${await response.text()}`);
  assert.match(jar.header(), /better-auth\.session_token=/);
  return jar;
}

function status(label, actual, expected) {
  assert.equal(actual.status, expected, `${label}: ${actual.status} ${actual.text.slice(0, 160)}`);
}

let created = false;
try {
  const seed = fixture("create", { users: Object.values(users), tag, comment_read_fixture: true });
  created = true;
  const path = `/content/posts/${seed.post_id}/comments`;
  const publicPage = await request(path);
  status("public comments", publicPage, 200);
  assert.match(publicPage.headers.get("cache-control") || "", /no-store/);
  assert.equal(publicPage.json.count, 12);
  assert.equal(publicPage.json.results.length, 10);
  assert.deepEqual(publicPage.json.results.map((item) => item.id), [...seed.comment_ids].reverse().slice(0, 10));
  assert.ok(publicPage.json.results.every((item) => item.author.username === users.reader.username));
  assert.ok(publicPage.json.results.every((item) => item.id !== seed.hidden_comment_id));
  const secondPage = await request(`${path}?page=2`);
  status("second page", secondPage, 200);
  assert.deepEqual(secondPage.json.results.map((item) => item.id), [...seed.comment_ids].reverse().slice(10));
  assert.equal(secondPage.json.next, null);
  assert.equal(secondPage.json.previous, 1);
  status("out-of-range page", await request(`${path}?page=3`), 404);
  status("invalid page", await request(`${path}?page=abc`), 404);
  status("empty page", await request(`${path}?page=`), 404);
  status("hex page", await request(`${path}?page=0x1`), 404);
  status("missing post", await request("/content/posts/999999999/comments"), 404);

  const legacy = await request(`/api/blog/posts/id/${seed.post_id}/comments/`, null, djangoBase);
  status("Django comment comparison", legacy, 200);
  assert.equal(legacy.json.count, publicPage.json.count);
  for (const [index, item] of publicPage.json.results.entries()) {
    const old = legacy.json.results[index];
    for (const field of ["id", "blog_post", "content", "pub_date"]) {
      assert.deepEqual(item[field], old[field], `Django parity: ${field}`);
    }
    assert.equal(item.author.id, old.author.id);
    assert.equal(item.author.username, old.author.username);
  }

  const firstComment = `E2E visible comment 11 ${tag}`;
  const postPage = await request(`/blog/posts/${seed.post_id}/e2e-permission-post-${tag}`);
  status("post page", postPage, 200);
  assert.ok(postPage.text.includes(firstComment), "post page omitted comments");
  assert.ok(!postPage.text.includes(`E2E hidden comment ${tag}`), "post page exposed hidden comment");
  const seoPage = await request(`/blog/posts/${seed.post_id}/comments`);
  status("comments metadata page", seoPage, 200);
  assert.ok(seoPage.text.includes(firstComment), "metadata route omitted comments");
  assert.ok(!seoPage.text.includes(`E2E hidden comment ${tag}`), "metadata route exposed hidden comment");

  const draftPath = `/content/posts/${seed.draft_id}/comments`;
  const hiddenPath = `/content/posts/${seed.hidden_id}/comments`;
  status("anonymous draft", await request(draftPath), 401);
  status("anonymous hidden post", await request(hiddenPath), 401);
  const reader = await login("reader");
  status("reader draft", await request(draftPath, reader), 403);
  status("reader hidden post", await request(hiddenPath, reader), 403);
  const author = await login("author");
  const authorDraft = await request(draftPath, author);
  status("author draft", authorDraft, 200);
  assert.equal(authorDraft.json.count, 1);
  assert.equal(authorDraft.json.results[0].content, `E2E draft comment ${tag}`);
  const authorHidden = await request(hiddenPath, author);
  status("author hidden post", authorHidden, 200);
  assert.equal(authorHidden.json.results[0].content, `E2E private comment ${tag}`);
  const staff = await login("staff");
  const staffDraft = await request(draftPath, staff);
  status("staff draft", staffDraft, 200);
  assert.equal(staffDraft.json.results[0].content, `E2E draft comment ${tag}`);
  const staffHidden = await request(hiddenPath, staff);
  status("staff hidden post", staffHidden, 200);
  assert.equal(staffHidden.json.results[0].content, `E2E private comment ${tag}`);
  status("reader metadata draft", await request(`/blog/posts/${seed.draft_id}/comments`, reader), 403);
  const authorMetadata = await request(`/blog/posts/${seed.draft_id}/comments`, author);
  status("author metadata draft", authorMetadata, 200);
  assert.ok(authorMetadata.text.includes(`E2E draft comment ${tag}`));
  status("reader draft page", await request(`/blog/posts/${seed.draft_id}/e2e-draft-${tag}`, reader), 403);
  const authorDraftPage = await request(`/blog/posts/${seed.draft_id}/e2e-draft-${tag}`, author);
  status("author draft page", authorDraftPage, 200);
  assert.ok(authorDraftPage.text.includes(`E2E draft comment ${tag}`));
  console.log("PASS: comment read pagination, Django parity, page loaders, and visibility matrix");
} finally {
  if (created) fixture("cleanup", { tag, usernames: Object.values(users).map((user) => user.username) });
}
