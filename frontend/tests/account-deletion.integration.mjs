import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";
import sharp from "sharp";

if (process.env.ACCOUNT_DELETE_TEST !== "1" || !process.env.POSTGRES_DB?.endsWith("_dev")) {
  throw new Error("Run only against the disposable development database with ACCOUNT_DELETE_TEST=1");
}

const origin = "http://127.0.0.1:5173";
const tag = randomUUID().replaceAll("-", "").slice(0, 10);
const testIp = `198.18.${parseInt(tag.slice(0, 2), 16)}.${parseInt(tag.slice(2, 4), 16)}`;
const password = "CedarRiver#2026";
const pool = new pg.Pool({
  host: process.env.POSTGRES_HOST,
  port: Number(process.env.POSTGRES_PORT || 5432),
  database: process.env.POSTGRES_DB,
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
});

async function write(path, method, body, cookie = "") {
  return fetch(`${origin}${path}`, {
    method,
    headers: {
      origin,
      "content-type": "application/json",
      "x-real-ip": testIp,
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function register(role) {
  const username = `del${role}${tag}`;
  const response = await write("/account/register", "POST", {
    username, email: `${username}@example.test`, first_name: role,
    last_name: "Fixture", password, password2: password, recaptcha: "",
  });
  assert.equal(response.status, 201, await response.text());
  const user = (await pool.query("SELECT id, uuid FROM users_customuser WHERE username = $1", [username])).rows[0];
  assert.ok(user);
  const login = await write("/api/better-auth/sign-in/username", "POST", { username, password, recaptcha: "" });
  assert.equal(login.status, 200, await login.text());
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  return { id: Number(user.id), uuid: user.uuid, username, cookie };
}

async function count(sql, values) {
  return Number((await pool.query(sql, values)).rows[0].count);
}

let victim;
let survivor;
let fixture;
try {
  victim = await register("victim");
  survivor = await register("survivor");
  const publicUser = await fetch(`${origin}/content/users/id/${survivor.id}`);
  assert.equal(publicUser.status, 200);
  const details = await publicUser.json();
  assert.equal(details.username, survivor.username);
  assert.ok(!("email" in details));

  const image = await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).jpeg().toBuffer();
  const form = new FormData();
  form.append("image", new Blob([image], { type: "image/jpeg" }), "fixture.jpg");
  const uploaded = await fetch(`${origin}/account/me/image`, {
    method: "POST", headers: { origin, cookie: victim.cookie }, body: form,
  });
  assert.equal(uploaded.status, 200, await uploaded.text());
  const imagePath = (await pool.query("SELECT image FROM users_profile WHERE user_id = $1", [victim.id])).rows[0].image;
  assert.ok(imagePath);
  await access(join(process.env.MEDIA_PATH, imagePath));

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const addPost = (author, title) => client.query(`
      INSERT INTO blog_blogpost (author_id, title, content, pub_date, image, is_draft, hidden, accent_color)
      VALUES ($1, $2, 'Fixture content', now(), '', false, false, '#FFFFFF') RETURNING id
    `, [author, title]);
    const victimPost = Number((await addPost(victim.id, `victim-${tag}`)).rows[0].id);
    const survivorPost = Number((await addPost(survivor.id, `survivor-${tag}`)).rows[0].id);
    const addComment = (author, post) => client.query(`
      INSERT INTO blog_comment (author_id, blog_post_id, content, pub_date, pinned, hidden)
      VALUES ($1, $2, 'Fixture comment', now(), false, false) RETURNING id
    `, [author, post]);
    const victimComment = Number((await addComment(victim.id, survivorPost)).rows[0].id);
    const survivorComment = Number((await addComment(survivor.id, victimPost)).rows[0].id);
    const tagId = Number((await client.query("INSERT INTO blog_tag (name, color) VALUES ($1, '#000000') RETURNING id", [`del-${tag}`])).rows[0].id);
    await client.query("INSERT INTO blog_blogpost_tags (blogpost_id, tag_id) VALUES ($1, $2)", [victimPost, tagId]);
    await client.query("INSERT INTO blog_like (user_id, post_id, created) VALUES ($1, $2, now()), ($3, $4, now())",
      [victim.id, survivorPost, survivor.id, victimPost]);
    await client.query("INSERT INTO users_follow (follower_id, following_id, created_at) VALUES ($1, $2, now()), ($2, $1, now())",
      [victim.id, survivor.id]);
    await client.query("INSERT INTO presence_userpresence (user_id, last_seen, is_online, channel_name) VALUES ($1, now(), false, '')", [victim.id]);
    const groupId = Number((await client.query("INSERT INTO auth_group (name) VALUES ($1) RETURNING id", [`del-${tag}`])).rows[0].id);
    await client.query("INSERT INTO users_customuser_groups (customuser_id, group_id) VALUES ($1, $2)", [victim.id, groupId]);
    await client.query("INSERT INTO users_customuser_user_permissions (customuser_id, permission_id) VALUES ($1, (SELECT id FROM auth_permission LIMIT 1))", [victim.id]);
    await client.query(`
      INSERT INTO django_admin_log
      (action_time, object_id, object_repr, action_flag, change_message, user_id)
      VALUES (now(), $1, 'fixture', 1, '', $2)
    `, [String(victim.id), victim.id]);

    const type = (await client.query("SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'blogpost'")).rows[0].id;
    const commentType = (await client.query("SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'comment'")).rows[0].id;
    await client.query(`
      INSERT INTO moderation_contentanalysisresult
      (content_type_id, object_id, flagged_words, severity_score, analyzed_at, content_length,
       language_detected, action_required, action_taken, auto_hidden)
      VALUES ($1, $2, '[]', 0, now(), 0, '', false, false, false),
             ($3, $4, '[]', 0, now(), 0, '', false, false, false)
    `, [type, victimPost, commentType, victimComment]);
    const badword = Number((await client.query(`
      INSERT INTO moderation_badword
      (word, severity, is_active, is_regex, description, created_at, last_modified_at,
       created_by_id, last_modified_by_id)
      VALUES ($1, 'low', true, false, '', now(), now(), $2, $2) RETURNING id
    `, [`fixture-${tag}`, victim.id])).rows[0].id);
    const reason = Number((await client.query(`
      INSERT INTO moderation_reportreason
      (name, description, is_active, created_at, last_modified_at, created_by_id, last_modified_by_id)
      VALUES ($1, '', true, now(), now(), $2, $2) RETURNING id
    `, [`fixture-${tag}`, victim.id])).rows[0].id);
    const report = Number((await client.query(`
      INSERT INTO moderation_contentreport
      (reporter_id, content_type_id, object_id, reason_id, description, reported_at,
       reviewed_by_id, reviewed_at, verdict, verdict_note, action_taken)
      VALUES ($1, $2, $3, $4, '', now(), $1, now(), 'rejected', '', false) RETURNING id
    `, [victim.id, type, survivorPost, reason])).rows[0].id);
    const warning = Number((await client.query(`
      INSERT INTO moderation_userwarning (user_id, issued_by_id, reason, report_id, issued_at, acknowledged)
      VALUES ($1, $2, 'fixture', $3, now(), false) RETURNING id
    `, [survivor.id, victim.id, report])).rows[0].id);
    const action = Number((await client.query(`
      INSERT INTO moderation_moderationaction
      (action_type, performed_by_id, performed_at, report_id, report_reason_id,
       previous_state, new_state, notes)
      VALUES ('report_reviewed', $1, now(), $2, $3, '{}', '{}', 'fixture') RETURNING id
    `, [victim.id, report, reason])).rows[0].id);
    await client.query(`
      INSERT INTO notifications_notification
      (recipient_id, actor_id, notification_type, title, message, created_at, extra_data,
       is_read, email_sent, push_sent)
      VALUES ($1, $2, 'new_follower', 'fixture', 'fixture', now(), '{}', false, false, false)
    `, [survivor.id, victim.id]);
    await client.query(`
      INSERT INTO notifications_notification
      (recipient_id, actor_id, notification_type, title, message, created_at, extra_data,
       content_type_id, object_id, is_read, email_sent, push_sent)
      VALUES ($1, $1, 'post_shared', 'fixture', 'fixture', now(), '{}', $2, $3, false, false, false)
    `, [survivor.id, type, victimPost]);
    await client.query(`
      INSERT INTO verification (id, identifier, value, "expiresAt", "createdAt", "updatedAt")
      VALUES ($1, $2, $3, now() + interval '1 hour', now(), now())
    `, [randomUUID(), `reset-password:${tag}`, victim.uuid]);
    await client.query("COMMIT");
    fixture = { victimPost, survivorPost, victimComment, survivorComment, reason, report, warning, action,
      badword, tagId, groupId, imagePath };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  const wrong = await write("/account/me", "DELETE", { password: "wrong" }, victim.cookie);
  assert.equal(wrong.status, 403, await wrong.text());
  const missing = await write("/account/me", "DELETE", {}, victim.cookie);
  assert.equal(missing.status, 400, await missing.text());
  const anonymous = await write("/account/me", "DELETE", { password });
  assert.equal(anonymous.status, 401, await anonymous.text());
  assert.equal(await count("SELECT count(*) FROM users_customuser WHERE id = $1", [victim.id]), 1);
  const secondLogin = await write("/api/better-auth/sign-in/username", "POST",
    { username: victim.username, password, recaptcha: "" });
  assert.equal(secondLogin.status, 200, await secondLogin.text());
  const secondCookie = secondLogin.headers.get("set-cookie")?.split(";")[0];
  assert.ok(secondCookie);
  const raceForm = new FormData();
  raceForm.append("image", new Blob([image], { type: "image/jpeg" }), "race.jpg");
  const [deleted, racedImage] = await Promise.all([
    write("/account/me", "DELETE", { password }, victim.cookie),
    fetch(`${origin}/account/me/image`, {
      method: "POST", headers: { origin, cookie: secondCookie }, body: raceForm,
    }),
  ]);
  assert.equal(deleted.status, 204, await deleted.text());
  if (![200, 401].includes(racedImage.status)) {
    throw new Error(`Concurrent image upload returned ${racedImage.status}: ${await racedImage.text()}`);
  }
  if (racedImage.status === 200) {
    const imageName = (await racedImage.json()).image.replace(/^\/media\//, "");
    await assert.rejects(access(join(process.env.MEDIA_PATH, imageName)));
  }
  assert.equal(await count("SELECT count(*) FROM users_customuser WHERE id = $1", [victim.id]), 0);
  assert.equal(await count('SELECT count(*) FROM "user" WHERE id = $1', [victim.uuid]), 0);
  assert.equal(await count('SELECT count(*) FROM "session" WHERE "userId" = $1', [victim.uuid]), 0);
  assert.equal(await count("SELECT count(*) FROM verification WHERE value = $1", [victim.uuid]), 0);
  assert.equal(await count("SELECT count(*) FROM blog_blogpost WHERE id = $1", [fixture.victimPost]), 0);
  assert.equal(await count("SELECT count(*) FROM blog_blogpost WHERE id = $1", [fixture.survivorPost]), 1);
  assert.equal(await count("SELECT count(*) FROM blog_comment WHERE id IN ($1, $2)", [fixture.victimComment, fixture.survivorComment]), 0);
  assert.equal(await count("SELECT count(*) FROM blog_like WHERE user_id = $1 OR post_id = $2", [victim.id, fixture.victimPost]), 0);
  assert.equal(await count("SELECT count(*) FROM users_follow WHERE follower_id = $1 OR following_id = $1", [victim.id]), 0);
  assert.equal(await count("SELECT count(*) FROM presence_userpresence WHERE user_id = $1", [victim.id]), 0);
  assert.equal(await count("SELECT count(*) FROM users_customuser_groups WHERE customuser_id = $1", [victim.id]), 0);
  assert.equal(await count("SELECT count(*) FROM users_customuser_user_permissions WHERE customuser_id = $1", [victim.id]), 0);
  assert.equal(await count("SELECT count(*) FROM django_admin_log WHERE user_id = $1", [victim.id]), 0);
  assert.equal(await count("SELECT count(*) FROM blog_blogpost_tags WHERE blogpost_id = $1", [fixture.victimPost]), 0);
  assert.equal(await count("SELECT count(*) FROM notifications_notification WHERE actor_id = $1 OR recipient_id = $1", [victim.id]), 0);
  assert.equal(await count(`SELECT count(*) FROM moderation_contentanalysisresult
    WHERE object_id = $1 AND content_type_id IN
      (SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'blogpost')`, [fixture.victimPost]), 0);
  assert.equal(await count(`SELECT count(*) FROM moderation_contentanalysisresult
    WHERE object_id = $1 AND content_type_id IN
      (SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'comment')`, [fixture.victimComment]), 0);
  assert.equal(await count(`SELECT count(*) FROM notifications_notification
    WHERE object_id = $1 AND content_type_id IN
      (SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'blogpost')`, [fixture.victimPost]), 0);
  const report = (await pool.query("SELECT reporter_id, reviewed_by_id FROM moderation_contentreport WHERE id = $1", [fixture.report])).rows[0];
  assert.equal(report.reporter_id, null);
  assert.equal(report.reviewed_by_id, null);
  const reason = (await pool.query("SELECT created_by_id, last_modified_by_id FROM moderation_reportreason WHERE id = $1", [fixture.reason])).rows[0];
  assert.equal(reason.created_by_id, null);
  assert.equal(reason.last_modified_by_id, null);
  assert.equal((await pool.query("SELECT issued_by_id FROM moderation_userwarning WHERE id = $1", [fixture.warning])).rows[0].issued_by_id, null);
  assert.equal((await pool.query("SELECT performed_by_id FROM moderation_moderationaction WHERE id = $1", [fixture.action])).rows[0].performed_by_id, null);
  const badword = (await pool.query("SELECT created_by_id, last_modified_by_id FROM moderation_badword WHERE id = $1", [fixture.badword])).rows[0];
  assert.equal(badword.created_by_id, null);
  assert.equal(badword.last_modified_by_id, null);
  await assert.rejects(access(join(process.env.MEDIA_PATH, fixture.imagePath)));
  assert.equal((await fetch(`${origin}/account/me`, { headers: { cookie: secondCookie } })).status, 401);
  assert.equal((await fetch(`${origin}/content/users/id/${victim.id}`)).status, 404);
  console.log("Account deletion integration passed", tag);
} finally {
  if (fixture) {
    await pool.query("DELETE FROM moderation_moderationaction WHERE id = $1", [fixture.action]);
    await pool.query("DELETE FROM moderation_userwarning WHERE id = $1", [fixture.warning]);
    await pool.query("DELETE FROM moderation_contentreport WHERE id = $1", [fixture.report]);
    await pool.query("DELETE FROM moderation_reportreason WHERE id = $1", [fixture.reason]);
    await pool.query("DELETE FROM moderation_badword WHERE id = $1", [fixture.badword]);
    await pool.query("DELETE FROM blog_tag WHERE id = $1", [fixture.tagId]);
    await pool.query("DELETE FROM auth_group WHERE id = $1", [fixture.groupId]);
  }
  if (survivor) await write("/account/me", "DELETE", { password }, survivor.cookie);
  if (victim) await write("/account/me", "DELETE", { password }, victim.cookie);
  await pool.end();
}
