import { createFixtureRunner } from "./fixture-client.mjs";
// Headless clickthrough on the disposable dev stack; sign-in uses the API.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { join } from "node:path";

const requireGlobal = createRequire(join(process.env.APPDATA, "npm", "package.json"));
const { chromium } = requireGlobal("playwright");
const base = process.env.E2E_BASE_URL ?? "http://127.0.0.1:8080";
const tag = randomBytes(5).toString("hex");
const password = `${randomBytes(18).toString("base64url")}A9!`;
const users = Object.fromEntries(["reader", "author", "staff", "superuser"].map((role) => [role, {
  role, username: `e2e${role.slice(0, 3)}${tag}`,
  email: `e2e-${role}-${tag}@example.test`, password,
}]));

const fixture = createFixtureRunner();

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
  const failedRequests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("requestfailed", (request) => failedRequests.push(`${request.method()} ${request.url()}: ${request.failure()?.errorText}`));
  page.on("response", (response) => {
    if (response.status() >= 400 && /\/(?:app|node_modules)\//.test(response.url())) {
      failedRequests.push(`${response.status()} ${response.url()}`);
    }
  });
  await page.goto(`${base}/blog/posts/${seed.post_id}/e2e-permission-post-${tag}`, {
    waitUntil: "networkidle",
  });
  const input = page.getByPlaceholder("Write a comment...");
  await input.waitFor();
  const original = `Browser comment ${tag}`;
  const postButton = page.getByRole("button", { name: "Post Comment" });
  // The SSR textarea can be filled before React attaches its change handler.
  // Refill after hydration if the controlled button has not become enabled.
  for (let attempt = 0; attempt < 6; attempt++) {
    await input.fill("");
    await input.fill(original);
    await page.waitForTimeout(250);
    if (await postButton.isEnabled()) break;
  }
  assert.equal(await postButton.isEnabled(), true,
    `Comment form never hydrated: ${JSON.stringify({ value: await input.inputValue(), errors, failedRequests })}`);
  await postButton.click();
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
