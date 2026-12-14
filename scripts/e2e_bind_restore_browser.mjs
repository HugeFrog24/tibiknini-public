import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';

const project = process.env.E2E_RESTORE_PROJECT;
const root = process.env.E2E_RESTORE_DATA_DIR;
const base = process.env.E2E_RESTORE_BASE_URL;
const mailpit = process.env.E2E_RESTORE_MAILPIT_URL;
const password = process.env.E2E_RESTORE_ADMIN_PASSWORD;
assert.equal(project, 'tibiknini-oobe-restore');
assert.ok(root && base === 'https://localhost:18448' &&
  mailpit === 'http://127.0.0.1:18208' && password);
assert.equal(readFileSync(join(root, 'config', '.allow-restore-rehearsal'), 'utf8').trim(), project);
assert.equal(readFileSync(join(root, '.tibiknini-prod-data'), 'utf8').trim(),
  'tibiknini-prod-data-v1');

for (const [service, destination, local] of [
  ['postgres', '/var/lib/postgresql/data', 'postgres'],
  ['frontend', '/config', 'config'],
  ['frontend', '/var/www/media', 'media'],
  ['nginx', '/etc/nginx/tls', 'tls'],
  ['nginx', '/var/www/media', 'media'],
  ['mailpit', '/data', 'mailpit'],
]) {
  const name = `${project}-${service}-1`;
  const inspect = JSON.parse(execFileSync('docker', ['inspect', name], { encoding: 'utf8' }))[0];
  assert.equal(inspect.Config.Labels['com.docker.compose.project'], project);
  assert.ok(inspect.State.Running);
  const mount = inspect.Mounts.find(m => m.Destination === destination);
  assert.equal(mount?.Type, 'bind');
  assert.equal(resolve(mount.Source).toLowerCase(), resolve(root, local).toLowerCase());
}

const require = createRequire(join(process.env.APPDATA, 'npm', 'package.json'));
const { chromium } = require('playwright');
async function waitForHealthy(service) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const state = JSON.parse(execFileSync('docker', ['inspect', `${project}-${service}-1`,
      '--format', '{{json .State}}'], { encoding: 'utf8' }));
    if (state.Health?.Status === 'healthy') return;
    await new Promise(done => setTimeout(done, 1000));
  }
  throw new Error(`${service} did not become healthy after restart`);
}
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
});
const context = await browser.newContext({ ignoreHTTPSErrors: true });
const page = await context.newPage();
try {
  const home = await page.goto(`${base}/`);
  assert.equal(home.status(), 200);
  assert.equal(await page.title(), 'OOBE Updated Site');
  assert.equal(await page.locator('meta[name="description"]').getAttribute('content'),
    'Updated during the local browser audit');
  const media = await page.goto(`${base}/media/restore-probe-20261214.txt`);
  assert.equal(media.status(), 200);
  assert.equal(await page.locator('body').textContent(), 'Bind media restore probe 2026-12-14\n');
  console.log('Restored home metadata and media: passed');

  const guest = await context.newPage();
  await guest.goto(`${base}/manage`);
  await guest.waitForURL('**/login');
  await guest.close();

  await page.goto(`${base}/login`);
  await page.locator('#username').fill('oobeadmin');
  await page.locator('#password').fill(password);
  const signedIn = page.waitForResponse(r => r.url().endsWith('/api/better-auth/sign-in/username') &&
    r.request().method() === 'POST');
  await page.getByRole('main').getByRole('button', { name: 'Login', exact: true }).click();
  assert.equal((await signedIn).status(), 200);
  await page.waitForURL(`${base}/`);
  const profile = await page.evaluate(async () => {
    const response = await fetch('/account/me');
    return { status: response.status, data: await response.json() };
  });
  assert.equal(profile.status, 200);
  assert.equal(profile.data.is_staff, true);
  assert.equal(profile.data.is_superuser, true);
  const manage = await page.goto(`${base}/manage`);
  assert.equal(manage.status(), 200);
  await page.getByRole('heading', { name: 'Administration' }).waitFor();
  console.log('Restored Better Auth login and superuser access: passed');

  await page.goto(`${base}/settings`);
  await page.getByRole('heading', { name: 'System Settings' }).waitFor();
  assert.equal(await page.getByLabel('Site title').inputValue(), 'OOBE Updated Site');
  assert.equal(await page.getByLabel('Site description').inputValue(),
    'Updated during the local browser audit');
  assert.equal(await page.getByLabel('SMTP host').inputValue(), 'mailpit');
  assert.equal(await page.getByLabel('SMTP port').inputValue(), '1025');
  assert.equal(await page.getByLabel('From email').inputValue(), 'oobe@example.test');
  assert.equal(await page.getByLabel('Use TLS').isChecked(), false);
  const emailSaved = page.waitForResponse(r => r.url().endsWith('/site/email') &&
    r.request().method() === 'PUT');
  await page.getByRole('button', { name: 'Test and save email delivery' }).click();
  assert.equal((await emailSaved).status(), 200);
  const before = await (await fetch(`${mailpit}/api/v1/messages`)).json();
  assert.ok(before.total >= 1, 'Mailpit did not receive the restored SMTP test');
  console.log('Restored site and SMTP settings: passed');

  execFileSync('docker', ['restart', `${project}-mailpit-1`]);
  await waitForHealthy('mailpit');
  const after = await (await fetch(`${mailpit}/api/v1/messages`)).json();
  assert.ok(after.total >= before.total, 'Mailpit message did not survive restart');
  console.log('Mailpit bind persistence: passed');

  execFileSync('docker', ['restart', `${project}-frontend-1`]);
  await waitForHealthy('frontend');
  const stillAdmin = await page.goto(`${base}/manage`);
  assert.equal(stillAdmin.status(), 200);
  await page.getByRole('heading', { name: 'Administration' }).waitFor();
  console.log('Restored session after frontend restart: passed');
} finally {
  await browser.close();
}
