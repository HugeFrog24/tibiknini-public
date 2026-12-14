// Staff moderation clickthrough on the disposable dev stack.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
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

let created = false;
let browser;
try {
  assert.equal(db("SELECT current_database()"), "tibiknini_dev");
  const seed = fixture("create", { users: Object.values(users), tag });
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

  await page.goto(`${base}/reports/reasons`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Report reasons" }).waitFor();
  const managedName = `Browser reason ${tag}`;
  await page.getByRole("textbox", { name: "Reason name" }).fill(managedName);
  await page.getByRole("textbox", { name: "Description", exact: true }).fill("Browser fixture");
  await page.getByRole("button", { name: "Add reason" }).click();
  await page.getByText("Reason created.").waitFor({ timeout: 10000 });
  const reasonId = Number(db(`SELECT id FROM moderation_reportreason WHERE name = '${managedName}'`));
  assert.ok(reasonId);
  const row = page.locator(".MuiCard-root").filter({ hasText: `Reason #${reasonId}` });
  await row.getByRole("textbox", { name: `Description for reason ${reasonId}` }).fill("Edited in browser");
  await row.getByRole("checkbox", { name: "Active" }).uncheck();
  await row.getByRole("button", { name: "Save reason" }).click();
  await page.getByText("Reason saved.").waitFor({ timeout: 10000 });
  assert.equal(db(`SELECT description || '|' || is_active FROM moderation_reportreason WHERE id = ${reasonId}`),
    "Edited in browser|false");
  await row.getByRole("checkbox", { name: "Active" }).check();
  const reactivated = page.waitForResponse((response) => response.url().includes(`/content/moderation/reasons/${reasonId}`) &&
    response.request().method() === "PATCH");
  await row.getByRole("button", { name: "Save reason" }).click();
  assert.equal((await reactivated).status(), 200);
  assert.equal(db(`SELECT is_active FROM moderation_reportreason WHERE id = ${reasonId}`), "t");

  const submitted = await context.request.post(`${base}/content/reports`, {
    data: { target_type: "post", target_id: seed.post_id, reason_id: seed.reason_id,
      description: `Browser review ${tag}`, idempotency_key: randomUUID() },
    headers: { origin: base },
  });
  assert.equal(submitted.status(), 200, `submit report: ${(await submitted.text()).slice(0, 160)}`);
  const reportId = (await submitted.json()).result.report_id;

  await page.getByRole("link", { name: "Back to reports" }).click();
  await page.getByRole("heading", { name: "Content Reports" }).waitFor();
  const reportCard = page.locator(".MuiCard-root").filter({ hasText: `Report #${reportId}` });
  await reportCard.getByRole("button", { name: "Review Report" }).click();
  const dialog = page.getByRole("dialog", { name: `Review Report #${reportId}` });
  await dialog.getByRole("combobox", { name: "Verdict" }).click();
  await page.getByRole("option", { name: "Rejected - Content Follows Rules" }).click();
  await dialog.getByRole("textbox", { name: "Review Note (Optional)" }).fill("Reviewed through browser");
  await dialog.getByRole("button", { name: "Submit Review" }).click();
  await dialog.waitFor({ state: "hidden", timeout: 10000 });
  await reportCard.getByText("Rejected - Content Follows Rules").waitFor({ timeout: 10000 });
  assert.equal(db(`SELECT verdict || '|' || verdict_note FROM moderation_contentreport WHERE id = ${reportId}`),
    "rejected|Reviewed through browser");
  assert.deepEqual(errors, []);
  console.log("PASS: browser reason create/edit/deactivate/reactivate, queue, and review");
} finally {
  if (browser) await browser.close();
  if (created) {
    db(`DELETE FROM moderation_moderationaction WHERE report_reason_id IN
      (SELECT id FROM moderation_reportreason WHERE name = 'Browser reason ${tag}')`);
    db(`DELETE FROM moderation_reportreason WHERE name = 'Browser reason ${tag}'`);
    fixture("cleanup", { tag, usernames: Object.values(users).map((user) => user.username) });
  }
}
