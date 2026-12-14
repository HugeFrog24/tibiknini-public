import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const project = process.env.E2E_OOBE_PROJECT;
const root = process.env.E2E_OOBE_DATA_DIR;
const base = process.env.E2E_BASE_URL;
const mailpit = process.env.E2E_MAILPIT_URL;
const dbPassword = process.env.E2E_OOBE_DB_PASSWORD;
const adminPassword = process.env.E2E_OOBE_ADMIN_PASSWORD;
assert.equal(project, 'tibiknini-oobe-release');
assert.ok(root && base === 'https://localhost:18447' && mailpit === 'http://127.0.0.1:18207');
assert.ok(dbPassword && adminPassword);
assert.equal(readFileSync(join(root, 'config', '.allow-e2e-oobe'), 'utf8').trim(), project);
assert.equal(readFileSync(join(root, '.tibiknini-prod-data'), 'utf8').trim(), 'tibiknini-prod-data-v1');
const resume = process.env.E2E_OOBE_RESUME || '';
if (!resume) assert.ok(!existsSync(join(root, 'config', 'backend.env')));
for (const [service, destination, local] of [
  ['postgres', '/var/lib/postgresql/data', 'postgres'],
  ['frontend', '/config', 'config'],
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
if (!resume) {
  const psql = (database, statement) => execFileSync('docker', [
    'exec', `${project}-postgres-1`, 'psql', '-U', 'postgres', '-d', database,
    '-tAc', statement,
  ], { encoding: 'utf8' }).trim();
  if (!psql('postgres', "SELECT 1 FROM pg_database WHERE datname = 'mixed_oobe'")) {
    psql('postgres', 'CREATE DATABASE mixed_oobe');
  }
  psql('mixed_oobe', 'CREATE TABLE IF NOT EXISTS public.users_customuser(id integer)');
}
const require = createRequire(join(process.env.APPDATA, 'npm', 'package.json'));
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const context = await browser.newContext({ ignoreHTTPSErrors: true });
const page = await context.newPage();
const log = (label, detail='') => console.log(`${label}: ${detail}`);
const shell = async () => {
  assert.ok(await page.locator('header').count(), 'missing header');
  assert.ok(await page.locator('footer').count(), 'missing footer');
};
const step = async name => {
  await page.getByRole('heading', { name, exact: true }).waitFor({ timeout: 20000 });
  await shell();
  log('step', name);
};
const post = async (path, button) => {
  const response = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST');
  try { await page.getByRole('main').getByRole('button', { name: button, exact: true }).click(); }
  catch (error) { console.error('Click failed:', button, error); throw error; }
  return (await response).status();
};
try {
  if (resume !== 'login') {
  if (!resume) {
  await page.goto(`${base}/setup`);
  await step('Database Configuration');
  for (const route of ['/blog', '/contact', '/terms-of-service', '/privacy-policy', '/login', '/no-such-route']) {
    await page.goto(`${base}${route}`);
    await page.waitForURL('**/setup');
    await step('Database Configuration');
    log('setup redirect', route);
  }
  await page.getByLabel('Database Host').fill('postgres');
  await page.getByLabel('Database Port').fill('5432');
  await page.getByLabel('Database Name').fill('tibiknini');
  await page.getByLabel('Database User').fill('postgres');
  await page.getByLabel('Database Password').fill('bad-password');
  assert.equal(await post('/setup/database', 'Next'), 400);
  await step('Database Configuration');
  assert.ok(!existsSync(join(root, 'config', 'backend.env')));
  log('invalid database password', 'rejected');
  await page.getByLabel('Database Name').fill('mixed_oobe');
  await page.getByLabel('Database Password').fill(dbPassword);
  assert.equal(await post('/setup/database', 'Next'), 409);
  await step('Database Configuration');
  assert.ok(!existsSync(join(root, 'config', 'backend.env')));
  log('mixed schema', 'rejected');
  await page.reload();
  await step('Database Configuration');
  await page.getByLabel('Database Host').fill('postgres');
  await page.getByLabel('Database Port').fill('5432');
  await page.getByLabel('Database Name').fill('tibiknini');
  await page.getByLabel('Database User').fill('postgres');
  await page.getByLabel('Database Password').fill(dbPassword);
  assert.equal(await post('/setup/database', 'Next'), 200);
  await step('Admin User');
  assert.ok(existsSync(join(root, 'config', 'backend.env')));
  await page.reload();
  await step('Admin User');
  await page.goto(`${base}/blog`);
  await page.waitForURL('**/setup');
  await step('Admin User');
  } else if (resume === 'admin') {
    await page.goto(`${base}/setup`);
    await step('Admin User');
  }
  if (resume !== 'email') {
  await page.getByLabel('Admin Username').fill('oobeadmin');
  await page.getByLabel('Admin Email').fill('oobe-admin@example.test');
  await page.locator('#admin_password').fill(adminPassword);
  await page.locator('#admin_password2').fill(adminPassword);
  assert.equal(await post('/setup/admin', 'Next'), 200);
  await step('Site Information');
  await page.reload();
  await step('Site Information');
  await page.getByLabel('Site Title').fill('OOBE Production Test');
  await page.getByLabel('Site Description (optional)').fill('Local production image setup audit');
  await page.getByLabel('Bot Protection').click();
  await page.getByRole('option', { name: 'Google reCAPTCHA' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByText('Required', { exact: true }).first().waitFor();
  await step('Site Information');
  await page.getByLabel('Bot Protection').click();
  await page.getByRole('option', { name: /No external CAPTCHA/ }).click();
  assert.equal(await post('/setup/site', 'Next'), 200);
  await step('Email Configuration');
  await page.reload();
  await step('Email Configuration');
  assert.equal(await page.title(), 'OOBE Production Test');
  assert.equal(await page.locator('meta[name="description"]').getAttribute('content'),
    'Local production image setup audit');
  } else {
    await page.goto(`${base}/setup`);
    await step('Email Configuration');
  }
  await page.getByLabel('SMTP Host').fill('unreachable.invalid');
  await page.getByLabel('SMTP Port').fill('1025');
  await page.getByLabel('From Email').fill('oobe@example.test');
  assert.equal(await post('/setup/test-email', 'Send Test Email'), 400);
  await page.getByLabel('SMTP Host').fill('mailpit');
  assert.equal(await post('/setup/test-email', 'Send Test Email'), 200);
  const messages = await (await fetch(`${mailpit}/api/v1/messages`)).json();
  assert.ok(messages.total >= 1, 'Mailpit did not receive test email');
  log('Mailpit messages', messages.total);
  assert.equal(await post('/setup/email', 'Finish'), 200);
  await page.waitForURL('**/login');
  await shell();
  log('setup', 'complete');
  }
  await page.goto(`${base}/setup`);
  await page.waitForURL(`${base}/`);
  await shell();
  await page.goto(`${base}/login`);
  await page.getByLabel('Username').fill('oobeadmin');
  await page.getByLabel('Password').fill(adminPassword);
  assert.equal(await post('/api/better-auth/sign-in/username', 'Login'), 200);
  await page.waitForURL(`${base}/`);
  await shell();
  log('admin login', 'passed');
  await page.goto(`${base}/settings`);
  await page.getByRole('heading', { name: 'System Settings' }).waitFor();
  await page.getByLabel('Site title').fill('OOBE Updated Site');
  await page.getByLabel('Site description').fill('Updated during the local browser audit');
  const identity = page.waitForResponse(r => r.url().endsWith('/site/info') && r.request().method() === 'PUT');
  await page.getByRole('button', { name: 'Save site identity' }).click();
  assert.equal((await identity).status(), 200);
  await page.getByText('Site identity saved.').waitFor();
  await page.goto(`${base}/`);
  assert.equal(await page.title(), 'OOBE Updated Site');
  assert.equal(await page.locator('meta[name="description"]').getAttribute('content'),
    'Updated during the local browser audit');
  assert.equal(await page.locator('meta[property="og:description"]').getAttribute('content'),
    'Updated during the local browser audit');
  await page.goto(`${base}/blog`);
  await shell();
  assert.match(await page.title(), /OOBE Updated Site/);
  assert.ok(await page.getByRole('banner').getByText('OOBE Updated Site').count());
  log('site identity', await page.title());

  const anonymous = await context.newPage();
  await anonymous.goto(`${base}/blog`);
  const reads = await anonymous.evaluate(async () => Promise.all(Array.from({ length: 110 },
    () => fetch('/site/info').then(r => r.status))));
  assert.deepEqual([...new Set(reads)], [200]);
  await anonymous.close();
  log('anonymous site metadata reads', reads.length);

  const missing = await page.goto(`${base}/oobe-no-such-route`);
  assert.equal(missing.status(), 404);
  await shell();
  await page.getByRole('heading', { name: 'Error 404' }).waitFor();
  log('app 404 shell', 'passed');

  const db = `${project}-postgres-1`;
  const sql = command => execFileSync('docker', ['exec', db, 'psql', '-U', 'postgres', '-d', 'tibiknini', '-tAc', command], { encoding: 'utf8' });
  sql('ALTER TABLE public.blog_blogpost RENAME TO blog_blogpost_oobe_fault');
  try {
    const broken = await page.goto(`${base}/blog`);
    assert.equal(broken.status(), 500);
    await shell();
    await page.getByRole('heading', { name: 'Error 500' }).waitFor();
    log('app 500 shell', 'passed');
  } finally {
    sql('ALTER TABLE public.blog_blogpost_oobe_fault RENAME TO blog_blogpost');
  }

  assert.equal(sql('SELECT site_title FROM public.core_siteinfo WHERE id = 1').trim(), 'OOBE Updated Site');
  sql("UPDATE public.core_siteinfo SET site_title = '' WHERE id = 1");
  try {
    await page.goto(`${base}/blog`);
    await page.waitForURL('**/setup');
    await step('Site Information');
    await page.goBack();
    await page.waitForURL('**/setup');
    await step('Site Information');
    await page.reload();
    await step('Site Information');
    execFileSync('docker', ['restart', `${project}-frontend-1`]);
    for (let attempt = 0; attempt < 30; attempt++) {
      const state = JSON.parse(execFileSync('docker', ['inspect', `${project}-frontend-1`, '--format', '{{json .State}}'], { encoding: 'utf8' }));
      if (state.Health?.Status === 'healthy') break;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    await page.reload();
    await step('Site Information');
    log('interrupted site step and browser back', 'passed');
  } finally {
    sql("UPDATE public.core_siteinfo SET site_title = 'OOBE Updated Site' WHERE id = 1");
  }

  const frontend = `${project}-frontend-1`;
  execFileSync('docker', ['stop', frontend]);
  try {
    const gateway = await page.goto(`${base}/blog`, { waitUntil: 'domcontentloaded' });
    assert.ok([502, 504].includes(gateway.status()));
    await shell();
    log(`gateway ${gateway.status()} shell`, 'passed');
  } finally {
    execFileSync('docker', ['start', frontend]);
  }
} finally {
  await browser.close();
}
