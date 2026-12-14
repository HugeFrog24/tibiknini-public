// Disposable notification bell, inbox, and preferences clickthrough.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const requireGlobal = createRequire(join(process.env.APPDATA, "npm", "package.json"));
const { chromium } = requireGlobal("playwright");
const base = process.env.E2E_BASE_URL ?? "http://127.0.0.1:5183";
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
  const readerId = Number(db(`SELECT id FROM users_customuser WHERE username = '${users.reader.username}'`));
  db(`INSERT INTO notifications_notification
    (recipient_id, actor_id, notification_type, title, message, content_type_id, object_id,
     is_read, created_at, read_at, email_sent, push_sent, extra_data)
    VALUES (${readerId}, NULL, 'comment_on_post', 'Browser inbox ${tag}', 'Browser fixture',
      (SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'blogpost'),
      ${seed.post_id}, false, now(), NULL, false, false, '{}'::jsonb)`);
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.E2E_CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  });
  const context = await browser.newContext();
  const signIn = await context.request.post(`${base}/api/better-auth/sign-in/username`, {
    data: { username: users.reader.username, password }, headers: { origin: base },
  });
  assert.equal(signIn.status(), 200, `sign-in: ${(await signIn.text()).slice(0, 160)}`);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "notifications" }).click();
  await page.getByText(`Browser inbox ${tag}`).waitFor({ timeout: 10000 });
  await page.getByRole("button", { name: "View All Notifications" }).click();
  await page.getByRole("heading", { name: "Notifications" }).waitFor({ timeout: 10000 });
  const card = page.locator(".MuiCard-root").filter({ hasText: `Browser inbox ${tag}` });
  await card.getByRole("button", { name: "Mark read" }).click();
  await card.getByRole("button", { name: "Mark unread" }).waitFor({ timeout: 10000 });
  await page.getByText("0 unread of 1").waitFor({ timeout: 10000 });
  await page.getByRole("link", { name: "Preferences" }).click();
  await page.getByRole("heading", { name: "Notification preferences" }).waitFor();
  const emailCard = page.locator(".MuiCard-root").filter({ has: page.getByRole("heading", { name: "Email" }) });
  await emailCard.getByRole("checkbox", { name: "Comments" }).uncheck();
  await page.getByRole("button", { name: "Save preferences" }).click();
  await page.getByText("Notification preferences saved.").waitFor({ timeout: 10000 });
  assert.equal(db(`SELECT email_comments FROM notifications_notificationpreference WHERE user_id = ${readerId}`), "f");
  await page.getByRole("link", { name: "Back to notifications" }).click();
  await page.getByRole("heading", { name: "Notifications" }).waitFor();
  await page.getByRole("button", { name: "Clear read" }).click();
  await page.getByText("No notifications found.").waitFor({ timeout: 10000 });
  assert.deepEqual(errors, []);
  console.log("PASS: browser notification bell, inbox, read state, preferences, and clear-read");
} finally {
  if (browser) await browser.close();
  if (created) fixture("cleanup", { tag, usernames: Object.values(users).map((user) => user.username) });
}
