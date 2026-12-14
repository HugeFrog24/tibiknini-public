// Headless report-dialog clickthrough on the disposable dev stack.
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

async function submitDialog(page, title, reasonName, beforeSuccess) {
  const dialog = page.getByRole("dialog", { name: title });
  await dialog.getByRole("combobox").click();
  await page.getByRole("option", { name: reasonName }).click();
  await dialog.getByLabel("Additional Details (Optional)").fill(`Browser report ${tag}`);
  if (beforeSuccess) await beforeSuccess(dialog);
  await dialog.getByRole("button", { name: "Submit Report" }).click();
  await page.getByText("Report submitted for review.").waitFor({ timeout: 10000 });
  await dialog.waitFor({ state: "hidden", timeout: 10000 });
}

let created = false;
let browser;
try {
  assert.equal(db("SELECT current_database()"), "tibiknini_dev");
  const seed = fixture("create", { users: Object.values(users), tag, comment_read_fixture: true });
  created = true;
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.E2E_CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  });
  const context = await browser.newContext();
  const signIn = await context.request.post(`${base}/api/better-auth/sign-in/username`, {
    data: { username: users.staff.username, password }, headers: { origin: base },
  });
  assert.equal(signIn.status(), 200, `sign-in: ${(await signIn.text()).slice(0, 160)}`);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const reasonName = `E2E reason ${tag}`;

  await page.goto(`${base}/blog/posts/${seed.post_id}/e2e-permission-post-${tag}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Report post" }).click();
  await submitDialog(page, "Report Post", reasonName, async (dialog) => {
    db(`UPDATE moderation_reportreason SET is_active = false WHERE id = ${seed.reason_id}`);
    await dialog.getByRole("button", { name: "Submit Report" }).click();
    await dialog.getByText("Choose an active reason").waitFor({ timeout: 10000 });
    db(`UPDATE moderation_reportreason SET is_active = true WHERE id = ${seed.reason_id}`);
  });

  await page.getByRole("button", { name: "Report comment" }).first().click();
  await submitDialog(page, "Report Comment", reasonName);

  await page.goto(`${base}/users/${users.author.username}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Report user" }).click();
  await submitDialog(page, "Report User", reasonName);

  assert.equal(db(`SELECT count(*) FROM moderation_contentreport WHERE reason_id = ${seed.reason_id}`), "3");
  await page.goto(`${base}/reports`, { waitUntil: "networkidle" });
  await page.getByText(`Browser report ${tag}`).first().waitFor({ timeout: 10000 });
  assert.deepEqual(errors, []);
  console.log("PASS: browser post/comment/user report dialogs and staff queue visibility");
} finally {
  if (browser) await browser.close();
  if (created) fixture("cleanup", { tag, usernames: Object.values(users).map((user) => user.username) });
}
