// Administration smoke test against the isolated September archive clone.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const requireGlobal = createRequire(join(process.env.APPDATA, "npm", "package.json"));
const { chromium } = requireGlobal("playwright");
const base = "http://127.0.0.1:5186";
const django = "tibiknini-dev-django-dev-1";
const postgres = "tibiknini-dev-postgres-dev-1";
const frontend = "tibiknini-setup-restore-entry";
const tag = randomBytes(5).toString("hex");
const username = `e2ereplay${tag}`;
const password = `${randomBytes(18).toString("base64url")}A9!`;
const tagName = `clone${tag}`;

function db(sql) {
  return execFileSync("docker", ["exec", postgres, "psql", "-X", "-v", "ON_ERROR_STOP=1",
    "-U", "tibiknini_dev", "-d", "tibiknini_setup_restore_scratch", "-Atc", sql],
  { encoding: "utf8", timeout: 30000 }).trim();
}
function fixture(action) {
  const output = execFileSync("docker", ["exec", "-i", "-e", "SETUP_CONFIG_DIR=",
    "-e", "POSTGRES_DB=tibiknini_setup_restore_scratch", "-e", "E2E_ADMIN_REPLAY=1",
    django, "python", "manage.py", "shell", "-c", "exec(open('/tmp/e2e_admin_replay_fixture.py').read())"],
  { input: JSON.stringify({ action, username, password }), encoding: "utf8", timeout: 30000 });
  const marker = output.split(/\r?\n/).find((line) => line.startsWith("E2E_JSON="));
  if (!marker) throw new Error(output);
  return JSON.parse(marker.slice(9));
}
async function visit(page, path) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return await page.goto(`${base}${path}`, { waitUntil: "networkidle" }); }
    catch (error) {
      if (!String(error).includes("net::ERR_ABORTED") || attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

assert.equal(db("SELECT count(*) FROM users_customuser"), "3");
assert.equal(db("SELECT count(*) FROM blog_blogpost"), "10");
assert.equal(db("SELECT captcha_mode FROM core_siteinfo ORDER BY id LIMIT 1"), "recaptcha");
execFileSync("docker", ["cp", join(root, "scripts", "e2e_admin_replay_fixture.py"),
  `${django}:/tmp/e2e_admin_replay_fixture.py`]);
if (process.env.E2E_SYNC_REPLAY === "1") {
  execFileSync("docker", ["cp", `${join(root, "frontend", "app")}\\.`, `${frontend}:/app/app`]);
  execFileSync("docker", ["restart", frontend]);
  await new Promise((resolve) => setTimeout(resolve, 5000));
}

let created = false;
let browser;
try {
  fixture("create");
  created = true;
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.E2E_CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const recoveryPage = await context.request.get(`${base}/setup/captcha-recovery`);
  assert.equal(recoveryPage.status(), 200);
  const recovery = await context.request.post(`${base}/setup/captcha-recovery`, {
    form: { admin_username: username, admin_password: password, captcha_mode: "none" },
    headers: { origin: base, "x-real-ip": `e2e-replay-${tag}` }, maxRedirects: 0,
  });
  assert.equal(recovery.status(), 302, `recovery: ${(await recovery.text()).slice(0, 180)}`);
  assert.equal(db("SELECT captcha_mode FROM core_siteinfo ORDER BY id LIMIT 1"), "none");
  const signedIn = await context.request.post(`${base}/api/better-auth/sign-in/username`, {
    data: { username, password }, headers: { origin: base },
  });
  assert.equal(signedIn.status(), 200, (await signedIn.text()).slice(0, 180));
  const me = await context.request.get(`${base}/account/me`);
  assert.equal(me.status(), 200, `session after sign-in: ${me.status()}`);
  const manage = await visit(page, "/manage");
  if (!await page.getByRole("heading", { name: "Administration" }).count()) {
    throw new Error(`Admin page: ${manage?.status()} ${page.url()} ${(await page.locator("body").innerText()).slice(0, 300)}`);
  }
  await visit(page, "/manage/users");
  await page.getByText("4 users in this view").waitFor();
  await visit(page, "/manage/records/posts");
  await page.getByText("10 records in this view").waitFor();
  await page.getByRole("link", { name: "Inspect record" }).first().click();
  await page.getByRole("heading", { name: /^Posts #/ }).waitFor();
  for (const route of ["tags", "comments", "moderation", "maintenance", "records/audit",
    "records/notifications", "records/profiles", "records/warnings", "records/groups",
    "records/periodic-tasks", "records/crontabs", "records/intervals", "records/clocked",
    "records/solar"]) {
    const response = await context.request.get(`${base}/manage/${route}`);
    assert.equal(response.status(), 200, `${route}: ${response.status()}`);
  }
  await visit(page, "/manage/tags");
  await page.getByRole("textbox", { name: "New tag name" }).fill(tagName);
  await page.getByRole("textbox", { name: "New tag color" }).fill("#123456");
  const tagWrite = page.waitForResponse((response) => response.url().includes("/manage/tags") &&
    response.request().method() === "POST");
  await page.getByRole("button", { name: "Add tag" }).click();
  const tagResponse = await tagWrite;
  assert.equal(tagResponse.status(), 200, `tag create: ${(await tagResponse.text()).slice(0, 250)}`);
  assert.equal(db(`SELECT color FROM blog_tag WHERE name = '${tagName}'`), "#123456");
  const tagId = Number(db(`SELECT id FROM blog_tag WHERE name = '${tagName}'`));
  assert.ok(tagId);
  await page.evaluate(() => { window.confirm = () => true; });
  await page.locator(".MuiCard-root").filter({ hasText: `Tag #${tagId} ·` })
    .getByRole("button", { name: "Delete tag" }).click();
  await page.getByText("Tag deleted.").waitFor();
  assert.equal(db(`SELECT count(*) FROM blog_tag WHERE name = '${tagName}'`), "0");
  assert.deepEqual(errors, []);
  console.log("PASS: September clone admin import, CAPTCHA recovery, archive views, tag write");
} finally {
  if (browser) await browser.close();
  if (created) fixture("cleanup");
  db(`DELETE FROM blog_tag WHERE name = '${tagName}'`);
  db(`DELETE FROM auth_registration_limit WHERE ip IN
    ('captcha-recovery-ip:e2e-replay-${tag}', 'captcha-recovery-user:${username}')`);
  assert.equal(db("SELECT count(*) FROM users_customuser"), "3");
  assert.equal(db("SELECT count(*) FROM blog_blogpost"), "10");
  assert.equal(db("SELECT captcha_mode FROM core_siteinfo ORDER BY id LIMIT 1"), "recaptcha");
}
