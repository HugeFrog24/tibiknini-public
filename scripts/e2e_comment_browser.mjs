// Headless clickthrough on the disposable dev stack; sign-in uses the API.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const requireGlobal = createRequire(join(process.env.APPDATA, "npm", "package.json"));
const { chromium } = requireGlobal("playwright");
const base = process.env.E2E_BASE_URL ?? "http://127.0.0.1:5182";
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

let created = false;
let browser;
try {
  const seed = fixture("create", { users: Object.values(users), tag });
  created = true;
  browser = await chromium.launch({
    headless: true,
    executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  });
  const context = await browser.newContext();
  const signIn = await context.request.post(`${base}/api/better-auth/sign-in/username`, {
    data: { username: users.reader.username, password },
    headers: { origin: base },
  });
  assert.equal(signIn.status(), 200, `sign-in: ${(await signIn.text()).slice(0, 160)}`);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/blog/posts/${seed.post_id}/e2e-permission-post-${tag}`, {
    waitUntil: "networkidle",
  });
  const input = page.getByPlaceholder("Write a comment...");
  await input.waitFor();
  const original = `Browser comment ${tag}`;
  await input.fill(original);
  await page.getByRole("button", { name: "Post Comment" }).click();
  await page.getByText(original, { exact: true }).waitFor({ timeout: 10000 });
  await page.waitForFunction(() => {
    const field = document.querySelector('textarea[placeholder="Write a comment..."]');
    return field instanceof HTMLTextAreaElement && field.value === "";
  }, undefined, { timeout: 10000 });
  assert.equal(await input.inputValue(), "");

  await page.getByRole("button", { name: "Edit comment" }).click();
  const edited = `Edited browser comment ${tag}`;
  await page.locator("textarea:not([readonly])").last().fill(edited);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText(edited, { exact: true }).waitFor({ timeout: 10000 });

  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete comment" }).click();
  await page.getByText(edited, { exact: true }).waitFor({ state: "detached", timeout: 10000 });

  await input.fill(`Hidden browser comment ${seed.critical_word}`);
  await page.getByRole("button", { name: "Post Comment" }).click();
  await page.getByText("Your comment was hidden for moderation.").waitFor({ timeout: 10000 });
  assert.ok(!(await page.locator("body").innerText()).includes(`Hidden browser comment ${seed.critical_word}`));
  assert.deepEqual(errors, []);
  console.log("PASS: browser create, edit, delete, revalidation, and hidden-comment feedback");
} finally {
  if (browser) await browser.close();
  if (created) fixture("cleanup", { tag, usernames: Object.values(users).map((user) => user.username) });
}
