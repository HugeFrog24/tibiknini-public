// Superuser account maintenance on the disposable dev stack.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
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
const newPassword = `${randomBytes(18).toString("base64url")}B8!`;
const users = Object.fromEntries(["reader", "author", "staff", "superuser"].map((role) => [role, {
  role, username: `e2e${role.slice(0, 3)}${tag}`,
  email: `e2e-${role}-${tag}@example.test`, password,
}]));
const renamed = `renamed${tag}`;
const createdName = `created${tag}`;

execFileSync("docker", ["cp", join(root, "scripts", "e2e_auth_fixture.py"), `${django}:/tmp/e2e_auth_fixture.py`]);
function fixture(action) {
  const output = execFileSync("docker", ["exec", "-i", django, "python", "manage.py", "shell", "-c",
    "exec(open('/tmp/e2e_auth_fixture.py').read())"], {
    input: JSON.stringify({ action, tag, users: Object.values(users),
      usernames: [...Object.values(users).map((user) => user.username), renamed, createdName] }),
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
async function signIn(context, username, pass = password) {
  return context.request.post(`${base}/api/better-auth/sign-in/username`, {
    data: { username, password: pass }, headers: { origin: base },
  });
}
async function actionResponse(page, button) {
  const pending = page.waitForResponse((response) => response.url().includes("/manage/users/") &&
    response.request().method() === "POST");
  await button.click();
  return pending;
}

let created = false;
let browser;
try {
  fixture("create");
  created = true;
  const readerId = Number(db(`SELECT id FROM users_customuser WHERE username = '${users.reader.username}'`));
  const superId = Number(db(`SELECT id FROM users_customuser WHERE username = '${users.superuser.username}'`));
  assert.ok(readerId && superId);
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.E2E_CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  });
  const context = await browser.newContext();
  assert.equal((await signIn(context, users.superuser.username)).status(), 200);
  const readerContext = await browser.newContext();
  assert.equal((await signIn(readerContext, users.reader.username)).status(), 200);
  assert.equal((await readerContext.request.get(`${base}/account/me`)).status(), 200);

  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/manage/users`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Users" }).waitFor();
  await page.goto(`${base}/manage/users/${readerId}`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: `Manage ${users.reader.username}` }).waitFor();
  await page.getByRole("textbox", { name: "Username" }).fill(renamed);
  await page.getByRole("textbox", { name: "Email" }).fill(`${renamed}@example.test`);
  await page.getByRole("textbox", { name: "First name" }).fill("Managed");
  await page.getByRole("textbox", { name: "Last name" }).fill("Reader");
  await page.getByRole("textbox", { name: "Bio" }).fill("Updated by admin");
  await page.getByRole("checkbox", { name: "Staff" }).check();
  assert.equal((await actionResponse(page, page.getByRole("button", { name: "Save user" }))).status(), 200);
  assert.equal(db(`SELECT username || '|' || email || '|' || is_staff FROM users_customuser WHERE id = ${readerId}`),
    `${renamed}|${renamed}@example.test|true`);
  assert.equal(db(`SELECT username || '|' || email FROM "user" WHERE id =
    (SELECT uuid::text FROM users_customuser WHERE id = ${readerId})`), `${renamed}|${renamed}@example.test`);
  assert.equal(db(`SELECT bio FROM users_profile WHERE user_id = ${readerId}`), "Updated by admin");
  assert.equal((await readerContext.request.get(`${base}/account/me`)).status(), 401);
  assert.equal(db(`SELECT is_staff FROM users_customuser WHERE id = ${readerId}`), "t");

  await page.goto(`${base}/manage/users/${readerId}`, { waitUntil: "networkidle" });
  await page.getByRole("checkbox", { name: "Active" }).uncheck();
  await page.getByRole("checkbox", { name: "Staff" }).uncheck();
  assert.equal((await actionResponse(page, page.getByRole("button", { name: "Save user" }))).status(), 200);
  assert.equal((await readerContext.request.get(`${base}/account/me`)).status(), 401);
  await page.goto(`${base}/manage/users/${readerId}`, { waitUntil: "networkidle" });
  await page.getByRole("checkbox", { name: "Active" }).check();
  assert.equal((await actionResponse(page, page.getByRole("button", { name: "Save user" }))).status(), 200);

  await page.goto(`${base}/manage/users/${readerId}`, { waitUntil: "networkidle" });
  await page.getByRole("textbox", { name: "New password", exact: true }).fill(newPassword);
  await page.getByRole("textbox", { name: "Confirm new password" }).fill(newPassword);
  assert.equal((await actionResponse(page, page.getByRole("button", { name: "Set password" }))).status(), 200);
  assert.equal((await readerContext.request.get(`${base}/account/me`)).status(), 401);
  assert.equal((await signIn(readerContext, renamed, newPassword)).status(), 200);

  await page.goto(`${base}/manage/users/${superId}`, { waitUntil: "networkidle" });
  const selfDemote = await context.request.post(`${base}/manage/users/${superId}`, {
    form: { intent: "save", username: users.superuser.username, email: users.superuser.email,
      first_name: "", last_name: "", bio: "" }, headers: { origin: base },
  });
  assert.equal(selfDemote.status(), 400);
  assert.equal(db(`SELECT is_superuser FROM users_customuser WHERE id = ${superId}`), "t");

  await page.goto(`${base}/manage/users/new`, { waitUntil: "networkidle" });
  await page.getByRole("textbox", { name: "Username" }).fill(createdName);
  await page.getByRole("textbox", { name: "Email" }).fill(`${createdName}@example.test`);
  await page.getByRole("textbox", { name: "First name" }).fill("Created");
  await page.getByRole("textbox", { name: "Last name" }).fill("Member");
  await page.getByRole("textbox", { name: "Initial password" }).fill(newPassword);
  await page.getByRole("textbox", { name: "Confirm password" }).fill(newPassword);
  await page.getByRole("button", { name: "Create user" }).click();
  await page.waitForURL(/\/manage\/users\/\d+$/);
  assert.equal(db(`SELECT count(*) FROM users_customuser WHERE username = '${createdName}'`), "1");
  assert.equal(db(`SELECT count(*) FROM "user" WHERE username = '${createdName}'`), "1");
  assert.deepEqual(errors, []);
  console.log("PASS: user create, identity sync, role changes, session revocation, password, self-lockout guard");
} finally {
  if (browser) await browser.close();
  if (created) fixture("cleanup");
}
