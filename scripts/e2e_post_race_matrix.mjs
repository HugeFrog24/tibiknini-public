import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const requireFrontend = createRequire(new URL('../frontend/package.json', import.meta.url));
const { Pool } = requireFrontend('pg');
const base = process.env.E2E_BASE_URL ?? 'https://boger.dev';
const django = process.env.E2E_DJANGO_CONTAINER ?? 'tibiknini-restore-deploy-django-1';
const tag = randomBytes(5).toString('hex');
const password = `${randomBytes(18).toString('base64url')}A9!`;
const users = Object.fromEntries(['reader', 'author', 'staff', 'superuser'].map((role) => [role, {
  role, username: `e2e${role.slice(0, 3)}${tag}`,
  email: `e2e-${role}-${tag}@example.test`, password,
}]));
const pool = new Pool({ host: process.env.E2E_DB_HOST ?? '127.0.0.1',
  port: Number(process.env.E2E_DB_PORT ?? 15443), database: 'restored_site',
  user: process.env.E2E_DB_USER ?? 'rehearsal', password: process.env.E2E_DB_PASSWORD ?? 'rehearsal-only-password' });
execFileSync('docker', ['cp', new URL('./e2e_auth_fixture.py', import.meta.url).pathname.replace(/^\/(?:[A-Za-z]:)/, (s) => s.slice(1)), `${django}:/tmp/e2e_auth_fixture.py`]);
function fixture(action, options = {}) {
  const output = execFileSync('docker', ['exec', '-i', django, 'python', 'manage.py', 'shell', '-c',
    "exec(open('/tmp/e2e_auth_fixture.py').read())"], {
    input: JSON.stringify({ action, ...options }), encoding: 'utf8', timeout: 30000,
  });
  const marker = output.split(/\r?\n/).find((line) => line.startsWith('E2E_JSON='));
  if (!marker) throw new Error(output);
  return JSON.parse(marker.slice(9));
}
class CookieJar {
  cookies = new Map();
  capture(response) {
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(';');
      const i = pair.indexOf('=');
      if (i > 0) this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
  }
  header() { return [...this.cookies].map(([key, value]) => `${key}=${value}`).join('; '); }
}
async function request(jar, path, method = 'GET', body, key = randomUUID()) {
  const headers = { Origin: base };
  if (jar?.header()) headers.Cookie = jar.header();
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method === 'POST' && path === '/content/posts' && key) headers['Idempotency-Key'] = key;
  const response = await fetch(new URL(path, base), { method, headers,
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  jar?.capture(response);
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch {}
  return { status: response.status, json, text };
}
let created = false;
let ruleId;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function post(jar, title, content = 'Draft body') {
  const response = await request(jar, '/content/posts', 'POST', { title, content, is_draft: true });
  assert.equal(response.status, 201, response.text);
  return response.json.result.post_id;
}
try {
  const db = await pool.query('SELECT current_database() AS name');
  assert.equal(db.rows[0].name, 'restored_site', 'Only run against the disposable restored_site database');
  fixture('create', { tag, users: Object.values(users) });
  created = true;
  const jar = new CookieJar();
  const login = await request(jar, '/api/better-auth/sign-in/username', 'POST', {
    username: users.author.username, password,
  });
  assert.equal(login.status, 200, login.text);
  const body = { title: `Race duplicate ${tag}`, content: 'Same payload', is_draft: true };
  const duplicateKey = randomUUID();
  const duplicate = await Promise.all([
    request(jar, '/content/posts', 'POST', body, duplicateKey),
    request(jar, '/content/posts', 'POST', body, duplicateKey),
  ]);
  console.log('Concurrent create:', duplicate.map((result) =>
    ({ status: result.status, id: result.json?.result?.post_id })));
  assert.deepEqual(duplicate.map((response) => response.status), [201, 201]);
  assert.equal(duplicate[0].json.result.post_id, duplicate[1].json.result.post_id);
  const sameKeyCount = await pool.query(`SELECT count(*)::int AS n FROM blog_blogpost
    WHERE title = $1`, [body.title]);
  assert.equal(sameKeyCount.rows[0].n, 1);
  const conflict = await request(jar, '/content/posts', 'POST',
    { ...body, content: 'Different body' }, duplicateKey);
  assert.equal(conflict.status, 409, conflict.text);
  const intentional = await request(jar, '/content/posts', 'POST', body);
  assert.equal(intentional.status, 201, intentional.text);
  assert.notEqual(intentional.json.result.post_id, duplicate[0].json.result.post_id);
  const missing = await request(jar, '/content/posts', 'POST', body, null);
  assert.equal(missing.status, 400, missing.text);
  console.log('PASS: replay, conflict, deliberate second create, and missing key');
  const ruleWord = `racecritical${tag}`;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(`INSERT INTO moderation_badword
      (word, severity, is_active, is_regex, description, created_at, last_modified_at)
      VALUES ($1, 'critical', true, false, 'Race rule', now(), now()) RETURNING id`, [ruleWord]);
    ruleId = inserted.rows[0].id;
    const pending = request(jar, '/content/posts', 'POST', {
      title: `Race moderation ${tag}`, content: `Contains ${ruleWord} today`, is_draft: false,
    });
    const early = await Promise.race([pending, new Promise((resolve) => setTimeout(() => resolve('blocked'), 500))]);
    assert.equal(early, 'blocked', 'Publish escaped an uncommitted critical rule');
    await client.query('COMMIT');
    const result = await pending;
    assert.equal(result.status, 201, result.text);
    assert.equal(result.json.result.hidden, true);
    console.log('PASS: publish waits for a concurrent rule edit and applies it');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
  await pool.query('DELETE FROM moderation_badword WHERE id = $1', [ruleId]);
  ruleId = undefined;
  const invalid = await pool.query(`INSERT INTO moderation_badword
    (word, severity, is_active, is_regex, description, created_at, last_modified_at)
    VALUES ('[', 'critical', true, true, 'Invalid race rule', now(), now()) RETURNING id`);
  ruleId = invalid.rows[0].id;
  const retryKey = randomUUID();
  const retryBody = { title: `Rollback retry ${tag}`, content: 'Safe text', is_draft: false };
  const rejected = await request(jar, '/content/posts', 'POST', retryBody, retryKey);
  assert.equal(rejected.status, 503, rejected.text);
  const rolledBack = await pool.query('SELECT count(*)::int AS n FROM blog_blogpost WHERE title = $1', [retryBody.title]);
  assert.equal(rolledBack.rows[0].n, 0);
  await pool.query('DELETE FROM moderation_badword WHERE id = $1', [ruleId]);
  ruleId = undefined;
  const retried = await request(jar, '/content/posts', 'POST', retryBody, retryKey);
  assert.equal(retried.status, 201, retried.text);
  console.log('PASS: failed publish rolls back its receipt and same-key retry succeeds');
  const legacy = await request(jar, '/content/posts', 'POST', {
    title: `Legacy before ${tag}`, content: 'Draft body', is_draft: true,
  });
  const legacyId = legacy.json.result.post_id;
  const owner = await pool.query('SELECT id FROM users_customuser WHERE username = $1', [users.author.username]);
  const legacyCreate = execFileSync('docker', ['exec', '-i', django, 'python', 'manage.py', 'shell', '-c',
    "import json,sys; from blog.tasks import process_blog_post_creation; d=json.load(sys.stdin); t=process_blog_post_creation; p=d['post_data']; k=d['key']; print('RACE_RESULT='+json.dumps([t.run(d['author_id'],p),t.run(d['author_id'],p,k),t.run(d['author_id'],p,k),t.run(d['author_id'],dict(p,title='Changed'),k)]))"], {
    input: JSON.stringify({ author_id: Number(owner.rows[0].id), key: randomUUID(),
      post_data: { title: `Legacy replay ${tag}`, content: 'Draft body', is_draft: true } }),
    encoding: 'utf8', timeout: 30000,
  });
  const createLine = legacyCreate.split(/\r?\n/).find((line) => line.startsWith('RACE_RESULT='));
  const createResults = JSON.parse(createLine.slice(12));
  assert.deepEqual(createResults.map((item) => item.success), [false, true, true, false]);
  assert.equal(createResults[1].post_id, createResults[2].post_id);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM blog_blogpost WHERE title = $1',
    [`Legacy replay ${tag}`])).rows[0].n, 1);
  console.log('PASS: old queued create fails closed; keyed legacy task replays once');
  const before = await pool.query('SELECT xmin::text AS version FROM blog_blogpost WHERE id = $1', [legacyId]);
  await request(jar, `/content/posts/${legacyId}`, 'PATCH', { title: `Direct after ${tag}` });
  const legacyTask = execFileSync('docker', ['exec', '-i', django, 'python', 'manage.py', 'shell', '-c',
    "import json,sys; from blog.tasks import process_blog_post_update; d=json.load(sys.stdin); print('RACE_RESULT='+json.dumps(process_blog_post_update.run(d['id'],d['author_id'],d['post_data'],d['version'])))"], {
    input: JSON.stringify({ id: legacyId, author_id: Number(owner.rows[0].id),
      version: before.rows[0].version, post_data: { title: `Legacy before ${tag}` } }), encoding: 'utf8', timeout: 30000,
  });
  const finalPost = await request(jar, `/content/posts/${legacyId}`);
  const taskLine = legacyTask.split(/\r?\n/).find((line) => line.startsWith('RACE_RESULT='));
  assert.equal(JSON.parse(taskLine.slice(12)).success, false);
  assert.equal(finalPost.json?.title, `Direct after ${tag}`);
  console.log('PASS: queued legacy edit rejects a newer direct edit');

  const delayedDelete = execFileSync('docker', ['exec', '-i', django, 'python', 'manage.py', 'shell', '-c',
    "import json,sys; from blog.tasks import process_blog_post_deletion; d=json.load(sys.stdin); print('RACE_RESULT='+json.dumps(process_blog_post_deletion.run(d['id'],d['author_id'],d['version'])))"], {
    input: JSON.stringify({ id: legacyId, author_id: Number(owner.rows[0].id), version: before.rows[0].version }),
    encoding: 'utf8', timeout: 30000,
  });
  const deleteLine = delayedDelete.split(/\r?\n/).find((line) => line.startsWith('RACE_RESULT='));
  assert.equal(JSON.parse(deleteLine.slice(12)).success, false);
  assert.equal((await request(jar, `/content/posts/${legacyId}`)).status, 200);
  console.log('PASS: queued legacy delete rejects a newer direct edit');

  const oldTask = execFileSync('docker', ['exec', '-i', django, 'python', 'manage.py', 'shell', '-c',
    "import json,sys; from blog.tasks import process_blog_post_update,process_blog_post_deletion; d=json.load(sys.stdin); print('RACE_RESULT='+json.dumps([process_blog_post_update.run(d['id'],d['author_id'],{'title':'Old queue'}),process_blog_post_deletion.run(d['id'],d['author_id'])]))"], {
    input: JSON.stringify({ id: legacyId, author_id: Number(owner.rows[0].id) }),
    encoding: 'utf8', timeout: 30000,
  });
  const oldLine = oldTask.split(/\r?\n/).find((line) => line.startsWith('RACE_RESULT='));
  assert.deepEqual(JSON.parse(oldLine.slice(12)).map((item) => item.success), [false, false]);
  console.log('PASS: pre-cutover queued edit and delete fail closed');

  const deleteId = await post(jar, `Delete race ${tag}`);
  const lock = await pool.connect();
  try {
    await lock.query('BEGIN');
    await lock.query('SELECT id FROM blog_blogpost WHERE id = $1 FOR UPDATE', [deleteId]);
    const editPending = request(jar, `/content/posts/${deleteId}`, 'PATCH', { title: `Edit race ${tag}` });
    await pause(100);
    const deletePending = request(jar, `/content/posts/${deleteId}`, 'DELETE');
    const early = await Promise.race([Promise.all([editPending, deletePending]), pause(300).then(() => 'blocked')]);
    assert.equal(early, 'blocked');
    await lock.query('COMMIT');
    const [edit, deletion] = await Promise.all([editPending, deletePending]);
    assert.equal(deletion.status, 200, deletion.text);
    assert.ok([200, 404].includes(edit.status), edit.text);
    const remaining = await pool.query('SELECT count(*)::int AS n FROM blog_blogpost WHERE id = $1', [deleteId]);
    assert.equal(remaining.rows[0].n, 0);
    console.log('PASS: edit and delete serialize on the post row');
  } catch (error) {
    await lock.query('ROLLBACK');
    throw error;
  } finally { lock.release(); }

  const staffJar = new CookieJar();
  const staffLogin = await request(staffJar, '/api/better-auth/sign-in/username', 'POST', {
    username: users.staff.username, password,
  });
  assert.equal(staffLogin.status, 200, staffLogin.text);
  const staffId = await post(jar, `Staff race ${tag}`);
  const staffRow = await pool.query('SELECT id FROM users_customuser WHERE username = $1', [users.staff.username]);
  const roleLock = await pool.connect();
  try {
    await roleLock.query('BEGIN');
    await roleLock.query('UPDATE users_customuser SET is_staff = false WHERE id = $1', [staffRow.rows[0].id]);
    const pending = request(staffJar, `/content/posts/${staffId}`, 'PATCH', { title: 'Forbidden staff edit' });
    const early = await Promise.race([pending, pause(300).then(() => 'blocked')]);
    assert.equal(early, 'blocked');
    await roleLock.query('COMMIT');
    const response = await pending;
    assert.equal(response.status, 403, response.text);
    const unchanged = await pool.query('SELECT title FROM blog_blogpost WHERE id = $1', [staffId]);
    assert.equal(unchanged.rows[0].title, `Staff race ${tag}`);
    console.log('PASS: staff demotion wins before a pending write');
  } catch (error) {
    await roleLock.query('ROLLBACK');
    throw error;
  } finally { roleLock.release(); }
} finally {
  if (ruleId) await pool.query('DELETE FROM moderation_badword WHERE id = $1', [ruleId]);
  if (created) fixture('cleanup', { tag, usernames: Object.values(users).map((user) => user.username) });
  await pool.end();
}
