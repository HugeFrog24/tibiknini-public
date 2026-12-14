// Superuser tag and comment administration on the disposable dev stack.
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
const users = Object.fromEntries(["reader", "author", "staff", "superuser"].map((role) => [role, {
  role, username: `e2e${role.slice(0, 3)}${tag}`,
  email: `e2e-${role}-${tag}@example.test`, password,
}]));
const firstName = `tag${tag}`;
const secondName = `new${tag}`;
const moderationToken = `flag${tag}`;

execFileSync("docker", ["cp", join(root, "scripts", "e2e_auth_fixture.py"), `${django}:/tmp/e2e_auth_fixture.py`]);
function fixture(action) {
  const output = execFileSync("docker", ["exec", "-i", django, "python", "manage.py", "shell", "-c",
    "exec(open('/tmp/e2e_auth_fixture.py').read())"], {
    input: JSON.stringify({ action, tag, users: Object.values(users), comment_read_fixture: true,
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
async function signIn(context, user) {
  const response = await context.request.post(`${base}/api/better-auth/sign-in/username`, {
    data: { username: user.username, password }, headers: { origin: base },
  });
  assert.equal(response.status(), 200, `sign-in: ${(await response.text()).slice(0, 160)}`);
}

let created = false;
let browser;
let importedRuleIds = [];
try {
  const seed = fixture("create");
  created = true;
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.E2E_CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  });
  const context = await browser.newContext();
  await signIn(context, users.superuser);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(`${base}/manage`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Administration" }).waitFor();
  await page.goto(`${base}/admin/`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Administration" }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/manage");
  await page.getByRole("link", { name: "Open tags" }).click();
  await page.getByRole("heading", { name: "Tags" }).waitFor();
  await page.getByRole("textbox", { name: "New tag name" }).fill(firstName);
  await page.getByRole("textbox", { name: "New tag color" }).fill("#123456");
  await page.getByRole("button", { name: "Add tag" }).click();
  await page.getByText("Tag saved.").waitFor();
  const tagId = Number(db(`SELECT id FROM blog_tag WHERE name = '${firstName}'`));
  assert.ok(tagId);
  const tagCard = page.locator(".MuiCard-root").filter({ hasText: `Tag #${tagId} ·` });
  await tagCard.getByRole("textbox", { name: `Name for tag ${tagId}` }).fill(secondName);
  await tagCard.getByRole("textbox", { name: `Color for tag ${tagId}` }).fill("#654321");
  await tagCard.getByRole("button", { name: "Save tag" }).click();
  await page.getByRole("textbox", { name: `Name for tag ${tagId}` }).waitFor();
  assert.equal(db(`SELECT name || '|' || color FROM blog_tag WHERE id = ${tagId}`), `${secondName}|#654321`);

  const authorContext = await browser.newContext();
  await signIn(authorContext, users.author);
  const attached = await authorContext.request.put(`${base}/content/posts/${seed.post_id}`, {
    data: { title: `E2E permission post ${tag}`, content: "Disposable public post", is_draft: false,
      tags: [secondName] }, headers: { origin: base },
  });
  assert.equal(attached.status(), 200, `attach tag: ${(await attached.text()).slice(0, 200)}`);
  const post = await authorContext.request.get(`${base}/content/posts/${seed.post_id}`);
  assert.deepEqual((await post.json()).tags, [{ name: secondName, color: "#654321" }]);
  await page.evaluate(() => { window.confirm = () => true; });
  await tagCard.getByRole("button", { name: "Delete tag" }).click();
  await page.getByText("Tag deleted.").waitFor();
  assert.equal(db(`SELECT count(*) FROM blog_tag WHERE id = ${tagId}`), "0");
  assert.equal(db(`SELECT count(*) FROM blog_blogpost_tags WHERE blogpost_id = ${seed.post_id}`), "0");

  const staffContext = await browser.newContext();
  await signIn(staffContext, users.staff);
  assert.equal((await staffContext.request.get(`${base}/manage/tags`)).status(), 403);
  const denied = await staffContext.request.post(`${base}/manage/tags`, {
    form: { intent: "create", name: `denied${tag}`, color: "#123456" }, headers: { origin: base },
  });
  assert.equal(denied.status(), 403);

  await page.goto(`${base}/manage/comments?q=${encodeURIComponent(`E2E visible comment 0 ${tag}`)}`,
    { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Comments" }).waitFor();
  await page.getByRole("checkbox", { name: "Pinned" }).check();
  const pinnedWrite = page.waitForResponse((response) => response.url().includes("/manage/comments") &&
    response.request().method() === "POST");
  await page.getByRole("button", { name: "Save comment" }).click();
  assert.equal((await pinnedWrite).status(), 200);
  await page.getByText("Comment saved.").waitFor();
  const listed = await context.request.get(`${base}/content/posts/${seed.post_id}/comments`);
  const comments = await listed.json();
  assert.equal(comments.results[0].id, seed.comment_ids[0]);
  assert.equal(comments.results[0].pinned, true);
  await page.getByRole("checkbox", { name: "Pinned" }).uncheck();
  await page.getByRole("checkbox", { name: "Hidden" }).check();
  const hiddenWrite = page.waitForResponse((response) => response.url().includes("/manage/comments") &&
    response.request().method() === "POST");
  await page.getByRole("button", { name: "Save comment" }).click();
  assert.equal((await hiddenWrite).status(), 200);
  await page.getByText("Comment saved.").waitFor();
  const afterHide = await context.request.get(`${base}/content/posts/${seed.post_id}/comments`);
  assert.equal((await afterHide.json()).results.some((item) => item.id === seed.comment_ids[0]), false);
  assert.equal(db(`SELECT hidden || '|' || pinned FROM blog_comment WHERE id = ${seed.comment_ids[0]}`), "true|false");
  const updated = await authorContext.request.put(`${base}/content/posts/${seed.post_id}`, {
    data: { title: `E2E permission post ${tag}`, content: `Disposable public post ${moderationToken}`,
      is_draft: false, tags: [] }, headers: { origin: base },
  });
  assert.equal(updated.status(), 200);
  await page.goto(`${base}/manage/moderation`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Moderation rules" }).waitFor();
  await page.getByRole("textbox", { name: "Word or pattern", exact: true }).fill(moderationToken);
  await page.locator('[role="combobox"]').first().click();
  await page.getByRole("option", { name: "critical" }).click();
  await page.getByRole("button", { name: "Add rule" }).click();
  await page.getByText("Rule saved.").waitFor();
  const ruleId = Number(db(`SELECT id FROM moderation_badword WHERE word = '${moderationToken}'`));
  assert.ok(ruleId);
  await page.getByRole("spinbutton", { name: "Post ID" }).fill(String(seed.post_id));
  await page.getByRole("button", { name: "Reanalyze post" }).click();
  await page.getByText(new RegExp(`Post #${seed.post_id} reanalyzed`)).waitFor();
  assert.equal(db(`SELECT hidden FROM blog_blogpost WHERE id = ${seed.post_id}`), "t");
  const ruleCard = page.locator(".MuiCard-root").filter({ hasText: `Rule #${ruleId}` });
  await ruleCard.getByRole("checkbox", { name: "Active" }).uncheck();
  await ruleCard.getByRole("button", { name: "Save rule" }).click();
  await page.getByText("Rule saved.").waitFor();
  assert.equal(db(`SELECT is_active FROM moderation_badword WHERE id = ${ruleId}`), "f");
  assert.equal((await staffContext.request.get(`${base}/manage/moderation`)).status(), 403);
  const beforeImport = new Set(db("SELECT id FROM moderation_badword ORDER BY id").split(/\r?\n/).filter(Boolean));
  await page.evaluate(() => { window.confirm = () => true; });
  await page.getByRole("button", { name: "Import default rules" }).click();
  await page.getByText(/default rules imported/).waitFor();
  importedRuleIds = db("SELECT id FROM moderation_badword ORDER BY id").split(/\r?\n/)
    .filter((id) => id && !beforeImport.has(id));
  assert.ok(importedRuleIds.length > 0);
  for (const [kind, title] of [
    ["posts", "Posts"], ["likes", "Likes"], ["follows", "Follows"], ["profiles", "Profiles"],
    ["notifications", "Notifications"], ["preferences", "Notification preferences"],
    ["warnings", "User warnings"], ["actions", "Moderation actions"],
    ["analyses", "Content analyses"], ["audit", "Admin audit trail"],
    ["groups", "Legacy groups"], ["periodic-tasks", "Legacy periodic tasks"],
    ["crontabs", "Legacy crontab schedules"], ["intervals", "Legacy interval schedules"],
    ["clocked", "Legacy clocked schedules"], ["solar", "Legacy solar schedules"],
  ]) {
    await page.goto(`${base}/manage/records/${kind}`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: title, exact: true }).waitFor();
    if (await page.getByRole("link", { name: "Inspect record" }).count()) {
      await page.getByRole("link", { name: "Inspect record" }).first().click();
      await page.getByRole("heading", { name: new RegExp(`^${title} #`) }).waitFor();
    }
    assert.equal((await staffContext.request.get(`${base}/manage/records/${kind}`)).status(), 403);
  }
  await page.goto(`${base}/manage/maintenance`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Maintenance" }).waitFor();
  await page.getByRole("heading", { name: "Mail outbox" }).waitFor();
  assert.equal((await staffContext.request.get(`${base}/manage/maintenance`)).status(), 403);
  assert.deepEqual(errors, []);
  console.log("PASS: tag CRUD, comment pin/hide, moderation, archive inspection, staff denial");
} finally {
  if (browser) await browser.close();
  if (created) fixture("cleanup");
  db(`DELETE FROM blog_tag WHERE name IN ('${firstName}', '${secondName}')`);
  db(`DELETE FROM moderation_badword WHERE word = '${moderationToken}'`);
  if (importedRuleIds.length) db(`DELETE FROM moderation_badword WHERE id IN (${importedRuleIds.join(",")})`);
}
