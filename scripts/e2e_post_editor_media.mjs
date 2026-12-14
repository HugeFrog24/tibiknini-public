// Post editor and media clickthrough on the disposable dev stack.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const requireGlobal = createRequire(join(process.env.APPDATA, "npm", "package.json"));
const { chromium } = requireGlobal("playwright");
const base = process.env.E2E_BASE_URL ?? "http://127.0.0.1:8080";
const django = process.env.E2E_DJANGO_CONTAINER ?? "tibiknini-dev-django-dev-1";
const postgres = process.env.E2E_POSTGRES_CONTAINER ?? "tibiknini-dev-postgres-dev-1";
const tag = randomBytes(5).toString("hex");
const password = `${randomBytes(18).toString("base64url")}A9!`;
const users = Object.fromEntries(["reader", "author", "staff", "superuser"].map((role) => [role, {
  role, username: `e2e${role.slice(0, 3)}${tag}`,
  email: `e2e-${role}-${tag}@example.test`, password,
}]));
const jpeg = readFileSync(join(root, "scripts", "fixtures", "editor-cover.jpg"));

execFileSync("docker", ["cp", join(root, "scripts", "e2e_auth_fixture.py"), `${django}:/tmp/e2e_auth_fixture.py`]);
function fixture(action) {
  const output = execFileSync("docker", ["exec", "-i", django, "python", "manage.py", "shell", "-c",
    "exec(open('/tmp/e2e_auth_fixture.py').read())"], {
    input: JSON.stringify({ action, tag, users: Object.values(users),
      usernames: Object.values(users).map((user) => user.username) }),
    encoding: "utf8", timeout: 30000,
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

let created = false;
let browser;
let context;
let postId;
const recipeExisted = db("SELECT EXISTS(SELECT 1 FROM blog_tag WHERE name = 'recipe')") === "t";
try {
  fixture("create");
  created = true;
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.E2E_CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  });
  context = await browser.newContext();
  const signIn = await context.request.post(`${base}/api/better-auth/sign-in/username`, {
    data: { username: users.author.username, password }, headers: { origin: base },
  });
  assert.equal(signIn.status(), 200, `sign-in: ${(await signIn.text()).slice(0, 160)}`);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(`${base}/blog/posts/new`, { waitUntil: "networkidle" });
  await page.getByRole("textbox", { name: "Title" }).fill(`Browser image post ${tag}`);
  await page.getByRole("textbox", { name: "Content" }).fill("Editor image and tag clickthrough");
  await page.getByRole("textbox", { name: "Tags" }).fill(`Cherry, photo${tag}, cherry`);
  await page.getByRole("textbox", { name: "Accent color" }).fill("#123456");
  await page.getByLabel("Cover image").setInputFiles({ name: "cover.jpg", mimeType: "image/jpeg", buffer: jpeg });
  await page.getByRole("img", { name: "Cover preview" }).waitFor();
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/blog\/posts\/\d+\/browser-image-post-/);
  postId = Number(new URL(page.url()).pathname.split("/")[3]);
  assert.ok(postId);
  const cover = page.getByRole("img", { name: `Browser image post ${tag}` });
  await cover.waitFor();
  const imageUrl = await cover.getAttribute("src");
  assert.match(imageUrl, new RegExp(`^/media/blog_images/${postId}/`));
  assert.equal((await context.request.get(new URL(imageUrl, base).href)).status(), 200);
  await page.getByText(`photo${tag}`, { exact: true }).waitFor();

  const readerContext = await browser.newContext();
  try {
    const readerSignIn = await readerContext.request.post(`${base}/api/better-auth/sign-in/username`, {
      data: { username: users.reader.username, password }, headers: { origin: base },
    });
    assert.equal(readerSignIn.status(), 200);
    const denied = await readerContext.request.put(`${base}/content/posts/${postId}`, {
      headers: { origin: base }, multipart: {
        title: `Browser image post ${tag}`, content: "Attempted cross-user edit", is_draft: "false",
        image: { name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not an image") },
      },
    });
    assert.equal(denied.status(), 403, "permission check must precede image decoding");
  } finally { await readerContext.close(); }

  await page.goto(`${base}/blog/edit/${postId}`, { waitUntil: "networkidle" });
  await page.getByRole("textbox", { name: "Tags" }).fill(`Recipe, photo${tag}`);
  await page.getByRole("button", { name: "Remove image" }).click();
  await page.getByRole("textbox", { name: "Accent color" }).fill("#654321");
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(new RegExp(`/blog/posts/${postId}/`));
  await page.getByText("recipe", { exact: true }).waitFor();
  assert.equal((await context.request.get(new URL(imageUrl, base).href)).status(), 404);
  const detail = await context.request.get(`${base}/content/posts/${postId}`);
  const saved = await detail.json();
  assert.equal(saved.image, null);
  assert.deepEqual(saved.tags.map((item) => item.name).sort(), [`photo${tag}`, "recipe"].sort());
  assert.equal(saved.accent_color, "#654321");
  assert.deepEqual(errors, []);
  console.log("PASS: browser editor creates and removes a cover, saves tags and accent color");
} finally {
  if (postId && context) {
    const response = await context.request.delete(`${base}/content/posts/${postId}`, { headers: { origin: base } });
    if (response.status() !== 200) console.error(`Could not remove browser post ${postId}: ${response.status()}`);
  }
  if (browser) await browser.close();
  if (created) fixture("cleanup");
  db(`DELETE FROM blog_tag t WHERE t.name = 'photo${tag}' AND NOT EXISTS
    (SELECT 1 FROM blog_blogpost_tags j WHERE j.tag_id = t.id)`);
  if (!recipeExisted) db(`DELETE FROM blog_tag t WHERE t.name = 'recipe' AND NOT EXISTS
    (SELECT 1 FROM blog_blogpost_tags j WHERE j.tag_id = t.id)`);
}
