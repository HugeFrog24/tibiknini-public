import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const base = process.env.E2E_ARCHIVE_BASE_URL;
const mailpit = process.env.E2E_ARCHIVE_MAILPIT_URL;
const root = process.env.E2E_ARCHIVE_DATA_DIR;
const prefix = process.env.E2E_ARCHIVE_PREFIX;
const dbName = process.env.E2E_ARCHIVE_DB_NAME;
const dbPassword = process.env.E2E_ARCHIVE_DB_PASSWORD;
const adminUsername = process.env.E2E_ARCHIVE_ADMIN_USERNAME;
const adminEmail = process.env.E2E_ARCHIVE_ADMIN_EMAIL;
const readerUsername = process.env.E2E_ARCHIVE_READER_USERNAME;
const readerEmail = process.env.E2E_ARCHIVE_READER_EMAIL;
const siteTitle = process.env.E2E_ARCHIVE_SITE_TITLE;
const siteDescription = process.env.E2E_ARCHIVE_SITE_DESCRIPTION;
const postId = process.env.E2E_ARCHIVE_POST_ID;
const postTitle = process.env.E2E_ARCHIVE_POST_TITLE;
const image = process.env.E2E_ARCHIVE_IMAGE;
assert.match(prefix || '', /^tibiknini-archive-[a-f0-9]{8}$/);
assert.ok(root && dbName === 'replay_repo' && dbPassword && adminUsername && adminEmail && readerUsername && readerEmail);
assert.ok(siteTitle && postId && postTitle && image);
assert.equal(new URL(base).protocol, 'https:');
assert.equal(new URL(base).hostname, 'localhost');
assert.equal(new URL(mailpit).hostname, '127.0.0.1');
assert.equal(readFileSync(join(root, '.allow-local-archive-replay'), 'utf8').trim(),
  'tibiknini-local-archive-replay-v1');

function inspect(name, mounts) {
  const data = JSON.parse(execFileSync('docker', ['inspect', name], { encoding: 'utf8' }))[0];
  assert.equal(data.Config.Labels['tibiknini.audit'], 'archive-replay');
  assert.ok(data.State.Running, `${name} is not running`);
  for (const [destination, local] of mounts) {
    const mount = data.Mounts.find(item => item.Destination === destination);
    assert.equal(mount?.Type, 'bind', `${name} ${destination} is not a bind mount`);
    assert.equal(resolve(mount.Source).toLowerCase(), resolve(root, local).toLowerCase());
  }
}
const suffix = prefix.slice('tibiknini-archive-'.length);
inspect(`tibiknini-archive-postgres-${suffix}`, [['/var/lib/postgresql/data', 'postgres']]);
inspect(`${prefix}-frontend`, [['/config', 'config'], ['/var/www/media', 'media']]);
inspect(`${prefix}-nginx`, [['/etc/nginx/tls', 'tls'], ['/var/www/media', 'media']]);
inspect(`${prefix}-mailpit`, [['/data', 'mailpit']]);

const localRequire = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = localRequire('playwright'));
} catch {
  if (!process.env.APPDATA) throw new Error('Install Playwright beside the repo or globally before the browser smoke');
  const globalRequire = createRequire(join(process.env.APPDATA, 'npm', 'package.json'));
  ({ chromium } = globalRequire('playwright'));
}
const chromePath = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({
  ...(existsSync(chromePath) ? { executablePath: chromePath } : {}), headless: true,
});
const context = await browser.newContext({ ignoreHTTPSErrors: true });
const page = await context.newPage();
page.setDefaultTimeout(20000);
const shell = async () => {
  assert.ok(await page.locator('header').count(), 'missing header');
  assert.ok(await page.locator('footer').count(), 'missing footer');
};
const postOn = async (target, path, button) => {
  const response = target.waitForResponse(item => item.url().endsWith(path) &&
    item.request().method() === 'POST');
  await target.getByRole('main').getByRole('button', { name: button, exact: true }).click();
  return (await response).status();
};
const post = (path, button) => postOn(page, path, button);
async function resetMessage(recipient) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const response = await fetch(`${mailpit}/api/v1/messages`);
    assert.equal(response.status, 200);
    const list = await response.json();
    const message = (list.messages || []).find(item => item.Subject === 'Reset your password' &&
      item.To?.some(to => to.Address?.toLowerCase() === recipient.toLowerCase()));
    if (message) {
      const detail = await fetch(`${mailpit}/api/v1/message/${encodeURIComponent(message.ID)}`);
      assert.equal(detail.status, 200);
      return (await detail.json()).Text;
    }
    await new Promise(done => setTimeout(done, 1000));
  }
  throw new Error(`Mailpit did not receive the password reset for ${recipient}`);
}
function resetLink(message) {
  const link = (message.match(/https?:\/\/[^\s<>]+/g) || [])
    .map(value => new URL(value)).find(url => url.pathname.startsWith('/api/better-auth/reset-password/'));
  assert.ok(link, 'reset email has no reset link');
  assert.equal(link.origin, base, 'reset link points outside the isolated gateway');
  assert.equal(link.searchParams.get('callbackURL'), `${base}/reset-password`);
  return link;
}
async function profileOn(target) {
  return target.evaluate(async () => {
    const response = await fetch('/account/me');
    return { status: response.status, data: await response.json() };
  });
}
let readerPage;
try {
  for (const path of ['/blog', '/login']) {
    await page.goto(`${base}${path}`);
    await page.waitForURL('**/setup');
    await page.getByRole('heading', { name: 'Database Configuration' }).waitFor();
    await shell();
  }
  await page.getByLabel('Database Host').fill('archive-db');
  await page.getByLabel('Database Port').fill('5432');
  await page.getByLabel('Database Name').fill(dbName);
  await page.getByLabel('Database User').fill('postgres');
  await page.getByLabel('Database Password').fill(dbPassword);
  assert.equal(await post('/setup/database', 'Next'), 200);
  await page.getByRole('heading', { name: 'Email Configuration' }).waitFor();
  await page.reload();
  await page.getByRole('heading', { name: 'Email Configuration' }).waitFor();
  assert.equal(await page.title(), siteTitle);
  assert.equal(await page.locator('meta[name="description"]').getAttribute('content'), siteDescription);
  await page.getByLabel('SMTP Host').fill('mailpit');
  await page.getByLabel('SMTP Port').fill('1025');
  await page.getByLabel('From Email').fill('restore-browser@example.test');
  assert.equal(await post('/setup/test-email', 'Send Test Email'), 200);
  assert.equal(await post('/setup/email', 'Finish'), 200);
  await page.waitForURL('**/login');
  const status = await page.evaluate(async () => (await fetch('/setup/status')).json());
  assert.equal(status.status, 'complete');
  console.log('Restored web setup and local SMTP: passed');

  for (const path of ['/', '/blog', '/contact', '/terms-of-service', '/privacy-policy']) {
    const response = await page.goto(`${base}${path}`);
    assert.equal(response.status(), 200, `${path} did not load`);
    await shell();
    if (path === '/' || path === '/blog') assert.ok((await page.title()).includes(siteTitle));
  }
  const postResponse = await page.goto(`${base}/blog/posts/${postId}/incorrect-archive-slug`);
  assert.equal(postResponse.status(), 200);
  assert.ok(new URL(page.url()).pathname.startsWith(`/blog/posts/${postId}/`));
  assert.ok((await page.title()).includes(postTitle));
  const mediaResponse = await page.goto(`${base}/media/${image.replace(/^\/+/, '')}`);
  assert.equal(mediaResponse.status(), 200);
  assert.match(mediaResponse.headers()['content-type'], /^image\//);
  console.log('Archived public pages, post and image: passed');

  await page.goto(`${base}/manage`);
  await page.waitForURL('**/login');
  await page.goto(`${base}/forgot-password`);
  await page.getByLabel('Email').fill(adminEmail);
  assert.equal(await post('/api/better-auth/request-password-reset', 'Send Reset Instructions'), 200);
  await page.getByRole('heading', { name: 'Check Your Email' }).waitFor();
  const link = resetLink(await resetMessage(adminEmail));
  const newPassword = `Archive!${randomBytes(18).toString('base64url')}9aA`;
  await page.goto(link.href);
  await page.waitForURL(url => url.pathname === '/reset-password' && url.searchParams.has('token'));
  await page.getByLabel('Password', { exact: true }).fill(newPassword);
  await page.getByLabel('Confirm Password').fill(newPassword);
  assert.equal(await post('/api/better-auth/reset-password', 'Reset Password'), 200);
  await page.waitForURL('**/login');

  await page.goto(`${base}/setup/captcha-recovery`);
  await page.getByRole('heading', { name: 'Restore bot protection' }).waitFor();
  await page.getByLabel('Admin username').fill(adminUsername);
  await page.getByLabel('Admin password').fill(newPassword);
  await page.getByLabel('Bot protection').click();
  await page.getByRole('option', { name: 'Turn off external CAPTCHA' }).click();
  await page.getByRole('button', { name: 'Save choice' }).click();
  await page.waitForURL('**/login?captcha_recovered=1');
  await page.getByLabel('Username').fill(adminUsername);
  await page.getByLabel('Password').fill(newPassword);
  assert.equal(await post('/api/better-auth/sign-in/username', 'Login'), 200);
  await page.waitForURL(base + '/');
  const profile = await profileOn(page);
  assert.equal(profile.status, 200);
  assert.equal(profile.data.is_staff, true);
  assert.equal(profile.data.is_superuser, true);
  const manage = await page.goto(`${base}/manage`);
  assert.equal(manage.status(), 200);
  await page.getByRole('heading', { name: 'Administration' }).waitFor();
  assert.equal((await page.goto(`${base}/manage/users`)).status(), 200);
  console.log('Archived admin reset, CAPTCHA recovery and staff access: passed');

  const readerContext = await browser.newContext({ ignoreHTTPSErrors: true });
  readerPage = await readerContext.newPage();
  readerPage.setDefaultTimeout(20000);
  await readerPage.goto(`${base}/forgot-password`);
  await readerPage.getByLabel('Email').fill(readerEmail);
  assert.equal(await postOn(readerPage, '/api/better-auth/request-password-reset', 'Send Reset Instructions'), 200);
  await readerPage.getByRole('heading', { name: 'Check Your Email' }).waitFor();
  const readerLink = resetLink(await resetMessage(readerEmail));
  const readerPassword = `Archive!${randomBytes(18).toString('base64url')}9aA`;
  await readerPage.goto(readerLink.href);
  await readerPage.waitForURL(url => url.pathname === '/reset-password' && url.searchParams.has('token'));
  await readerPage.getByLabel('Password', { exact: true }).fill(readerPassword);
  await readerPage.getByLabel('Confirm Password').fill(readerPassword);
  assert.equal(await postOn(readerPage, '/api/better-auth/reset-password', 'Reset Password'), 200);
  await readerPage.waitForURL('**/login');
  await readerPage.getByLabel('Username').fill(readerUsername);
  await readerPage.getByLabel('Password').fill(readerPassword);
  assert.equal(await postOn(readerPage, '/api/better-auth/sign-in/username', 'Login'), 200);
  await readerPage.waitForURL(base + '/');
  const readerProfile = await profileOn(readerPage);
  assert.equal(readerProfile.status, 200);
  assert.equal(readerProfile.data.username, readerUsername);
  assert.equal(readerProfile.data.is_staff, false);
  assert.equal(readerProfile.data.is_superuser, false);
  assert.equal((await readerPage.goto(`${base}/blog`)).status(), 200);
  assert.equal((await readerPage.goto(`${base}/manage`)).status(), 403);
  console.log('Archived reader reset, public access and staff denial: passed');

  execFileSync('docker', ['restart', '--time', '120', `tibiknini-archive-postgres-${suffix}`]);
  execFileSync('docker', ['restart', '--time', '30', `${prefix}-frontend`]);
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const state = await page.evaluate(async () => {
        const response = await fetch('/setup/status');
        return response.ok ? (await response.json()).status : null;
      });
      if (state === 'complete') break;
    } catch { /* Wait for PostgreSQL and frontend to reconnect. */ }
    if (attempt === 59) throw new Error('Restored app did not recover after restart');
    await new Promise(done => setTimeout(done, 1000));
  }
  assert.equal((await profileOn(page)).status, 200);
  assert.equal((await profileOn(readerPage)).status, 200);
  assert.equal((await readerPage.goto(`${base}/blog/posts/${postId}/incorrect-archive-slug`)).status(), 200);
  assert.equal((await readerPage.goto(`${base}/media/${image.replace(/^\/+/, '')}`)).status(), 200);
  console.log('Archived sessions, post and media after PostgreSQL and frontend restart: passed');
} catch (error) {
  await page.screenshot({ path: join(root, 'logs', 'browser-failure.png'), fullPage: true }).catch(() => undefined);
  await readerPage?.screenshot({ path: join(root, 'logs', 'reader-browser-failure.png'), fullPage: true }).catch(() => undefined);
  throw error;
} finally {
  await browser.close();
}
