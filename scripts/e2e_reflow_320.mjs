// Browser reflow regression for a marked, bind-mounted disposable dev stack.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, join, resolve } from "node:path";
import { createFixtureRunner } from "./fixture-client.mjs";

const project = process.env.E2E_REFLOW_PROJECT;
const dataDir = process.env.E2E_REFLOW_DATA_DIR;
const base = process.env.E2E_BASE_URL;
const fixtureContainer = process.env.E2E_FIXTURE_CONTAINER;
const setupOnly = process.argv[2] === "--setup";
assert.match(project || "", /^tibiknini-(?:local-release(?:-[a-z0-9]+)?|reflow-[a-z0-9-]+)$/);
assert.ok(dataDir && isAbsolute(dataDir) && base?.startsWith("http://127.0.0.1:"));
assert.equal(fixtureContainer, `${project}-frontend-dev-1`);
const marker = [".allow-local-release", ".allow-e2e-reflow"]
  .map((name) => join(dataDir, "config", name))
  .find((path) => existsSync(path) && readFileSync(path, "utf8").trim() === project);
assert.ok(marker, "Missing matching disposable bind-root marker");
for (const [service, destination, local] of [
  ["frontend-dev", "/config", "config"],
  ["postgres-dev", "/var/lib/postgresql/data", "postgres"],
]) {
  const inspected = JSON.parse(execFileSync("docker", ["inspect", `${project}-${service}-1`], { encoding: "utf8" }))[0];
  assert.equal(inspected.Config.Labels["com.docker.compose.project"], project);
  assert.equal(inspected.Config.Labels["com.docker.compose.service"], service);
  assert.ok(inspected.State.Running);
  const mount = inspected.Mounts.find((entry) => entry.Destination === destination);
  assert.equal(mount?.Type, "bind");
  assert.equal(resolve(mount.Source).toLowerCase(), resolve(dataDir, local).toLowerCase());
}

const requireGlobal = createRequire(join(process.env.APPDATA, "npm", "package.json"));
const { chromium } = requireGlobal("playwright");
const browser = await chromium.launch({
  executablePath: process.env.E2E_CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});

async function check(page, label) {
  await page.locator("main").first().waitFor();
  await page.waitForLoadState("networkidle");
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  assert.equal(dimensions.viewport, 320, `${label}: wrong CSS viewport`);
  assert.ok(dimensions.document <= 320 && dimensions.body <= 320,
    `${label}: horizontal overflow ${JSON.stringify(dimensions)}`);
  assert.ok(await page.locator("header").count(), `${label}: missing header`);
  assert.ok(await page.locator("footer").count(), `${label}: missing footer`);
  console.log(`320px ${label}: ${new URL(page.url()).pathname}`);
}

async function visit(page, path, label) {
  await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
  assert.equal(new URL(page.url()).pathname, path, `${label}: unexpected redirect`);
  await check(page, label);
}

const tag = randomBytes(5).toString("hex");
const password = `${randomBytes(18).toString("base64url")}A9!`;
const users = Object.fromEntries(["reader", "author", "superuser"].map((role) => [role, {
  role, username: `e2e${role.slice(0, 3)}${tag}`,
  email: `e2e-reflow-${role}-${tag}@example.test`, password,
}]));
let created = false;
const runFixture = setupOnly ? null : createFixtureRunner();
const fixture = (action) => runFixture(action, {
  tag, users: Object.values(users), usernames: Object.values(users).map((user) => user.username),
});

try {
  const context = await browser.newContext({ viewport: { width: 320, height: 768 } });
  const page = await context.newPage();
  if (setupOnly) {
    await visit(page, "/setup", "fresh setup");
    await page.getByRole("heading", { name: "Database Configuration" }).waitFor();
    await page.getByText("Step 1 of 4").waitFor();
    for (const name of ["Database Host", "Database Port", "Database Name", "Database User", "Database Password"]) {
      assert.ok(await page.getByLabel(name).isVisible(), `${name} is hidden`);
    }
    assert.ok(await page.getByRole("main").getByRole("button", { name: "Next" }).isVisible());
  } else {
    for (const [path, label] of [
      ["/", "anonymous home"], ["/blog", "anonymous blog"], ["/contact", "contact"],
      ["/privacy-policy", "privacy"], ["/terms-of-service", "terms"],
      ["/forgot-password", "forgot password"], ["/login", "login"],
    ]) await visit(page, path, label);

    await visit(page, "/register", "registration step 1");
    await page.getByLabel("First Name").fill("Reflow");
    await page.getByLabel("Last Name").fill("Fixture");
    await page.locator("main").first().getByRole("button", { name: "Next" }).click();
    await page.getByText("Step 2 of 4").waitFor();
    await check(page, "registration step 2");
    await page.getByLabel("Email Address").fill(`reflow-${tag}@example.test`);
    await page.locator("main").first().getByRole("button", { name: "Next" }).click();
    await page.getByText("Step 3 of 4").waitFor();
    await check(page, "registration step 3");
    for (const name of ["Username", "Password", "Confirm Password"]) {
      assert.ok(await page.getByLabel(name, { exact: true }).isVisible(), `${name} is hidden`);
    }

    fixture("create");
    created = true;
    const signedIn = await context.request.post(`${base}/api/better-auth/sign-in/username`, {
      data: { username: users.superuser.username, password }, headers: { origin: base },
    });
    assert.equal(signedIn.status(), 200, "fixture sign-in failed");
    for (const [path, label] of [
      ["/", "home"], ["/blog", "blog"], ["/blog/posts/new", "post editor"],
      ["/settings", "settings"], ["/notifications", "notifications"],
      ["/notifications/preferences", "notification preferences"],
      ["/online-users", "online users"], ["/contact/inbox", "contact inbox"],
      ["/manage", "admin"], ["/manage/users", "admin users"],
      ["/manage/moderation", "admin moderation"], ["/no-such-route", "404"],
    ]) await visit(page, path, label);
    await page.getByRole("heading", { name: "Error 404" }).waitFor();

    await visit(page, "/blog/posts/new", "editor controls");
    for (const name of ["Draft", "Title", "Content", "Tags", "Accent color", "Cover image"]) {
      assert.ok(await page.getByLabel(name).isVisible(), `${name} is hidden`);
    }
    for (const name of ["Save", "Cancel"]) {
      assert.ok(await page.getByRole("button", { name }).isVisible(), `${name} is hidden`);
    }

    await visit(page, "/", "home before panels");
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    await check(page, "navigation drawer");
    await page.getByRole("link", { name: /Contact Inbox/i }).scrollIntoViewIfNeeded();
    await page.getByRole("link", { name: /Admin/i }).scrollIntoViewIfNeeded();
    await page.keyboard.press("Escape");

    await page.setViewportSize({ width: 320, height: 256 });
    await page.getByRole("button", { name: /Notifications/i }).click();
    await page.getByRole("dialog").waitFor();
    await check(page, "notification dialog at short height");
    await page.keyboard.press("Escape");

    await visit(page, "/settings", "settings at short height");
    await page.getByRole("button", { name: "Change Password" }).click();
    await page.getByRole("dialog").getByLabel("New Password", { exact: true }).click();
    await page.getByRole("dialog").getByLabel("Confirm New Password").click();
    await check(page, "password dialog at short height");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Delete Account" }).click();
    await page.getByRole("dialog").getByText("I understand the consequences of this action").click();
    await page.getByRole("dialog").getByLabel("Current password").click();
    await check(page, "delete dialog at short height");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  }
  await context.close();
  console.log(`PASS: 320 CSS pixel ${setupOnly ? "fresh setup" : "configured route"} reflow`);
} finally {
  await browser.close();
  if (created) fixture("cleanup");
}
