// Disposable browser clickthrough for the profile and follow cutover.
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
const mailpit = process.env.E2E_MAILPIT_URL ?? "http://127.0.0.1:8025";
const django = process.env.E2E_DJANGO_CONTAINER ?? "tibiknini-dev-django-dev-1";
const tag = randomBytes(5).toString("hex");
const password = `${randomBytes(18).toString("base64url")}A9!`;
const users = Object.fromEntries(["reader", "author"].map((role) => [role, {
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
  fixture("create", { users: Object.values(users), tag });
  created = true;
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.E2E_CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  });
  const guestContext = await browser.newContext();
  const guestPage = await guestContext.newPage();
  await guestPage.goto(`${base}/users/${users.author.username}`, { waitUntil: "networkidle" });
  await guestPage.getByRole("button", { name: "Sign in to follow" }).click();
  await guestPage.waitForURL(`${base}/login`);
  await guestContext.close();
  const context = await browser.newContext();
  const signIn = await context.request.post(`${base}/api/better-auth/sign-in/username`, {
    data: { username: users.reader.username, password }, headers: { origin: base },
  });
  assert.equal(signIn.status(), 200, `sign-in: ${(await signIn.text()).slice(0, 160)}`);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/users/${users.author.username}`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: users.author.username }).waitFor();
  await page.getByRole("tab", { name: "Followers (0)" }).waitFor();
  await page.getByRole("button", { name: "Follow", exact: true }).click();
  await page.getByRole("button", { name: "Unfollow", exact: true }).waitFor();
  await page.getByRole("tab", { name: "Followers (1)" }).waitFor();
  let followMail;
  for (let attempt = 0; attempt < 20 && !followMail; attempt++) {
    const inbox = await fetch(`${mailpit}/api/v1/messages?limit=100`);
    assert.equal(inbox.status, 200);
    const messages = (await inbox.json()).messages || [];
    followMail = messages.find((item) => item.To?.some((person) => person.Address === users.author.email) &&
      item.Subject?.includes(users.reader.username));
    if (!followMail) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(followMail, "follow email should arrive at the local mail sink");
  assert.ok(followMail.Snippet.includes(`${base}/users/${users.reader.username}`));
  await page.getByRole("tab", { name: "Followers (1)" }).click();
  await page.getByRole("link", { name: users.reader.username }).waitFor();
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Unfollow", exact: true }).waitFor();
  await page.getByRole("button", { name: "Unfollow", exact: true }).click();
  await page.getByRole("tab", { name: "Followers (0)" }).waitFor();
  await page.goto(`${base}/users/me`, { waitUntil: "networkidle" });
  assert.equal(new URL(page.url()).pathname, `/users/${users.reader.username}`);
  await page.getByRole("heading", { name: users.reader.username }).waitFor();
  await page.getByRole("button", { name: "Edit Bio" }).click();
  await page.locator("textarea").first().fill(`Profile bio ${tag}`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText(`Profile bio ${tag}`).waitFor();
  await page.reload({ waitUntil: "networkidle" });
  await page.getByText(`Profile bio ${tag}`).waitFor();
  assert.deepEqual(errors, []);
  console.log("PASS: browser profile, follow/unfollow, tabs, bio, reload, and /users/me redirect");
} finally {
  if (browser) await browser.close();
  if (created) fixture("cleanup", { tag, usernames: Object.values(users).map((user) => user.username) });
}
