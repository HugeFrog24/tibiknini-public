// Runs inside a frontend container. It mutates only explicitly marked test databases.
import { pbkdf2Sync, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { resolve, sep } from "node:path";
import pg from "pg";

const input = JSON.parse(readFileSync(0, "utf8"));
const database = process.env.POSTGRES_DB;
const configDir = process.env.SETUP_CONFIG_DIR || "/config";
const releaseMarker = resolve(configDir, ".allow-e2e-auth-matrix");
const dev = database === "tibiknini_dev" && process.env.NODE_ENV === "development";
const release = database === "restored_site" &&
  process.env.E2E_ISOLATED_STACK === "tibiknini-restore-deploy" &&
  existsSync(releaseMarker) && readFileSync(releaseMarker, "utf8").trim() === "tibiknini-restore-deploy";
const moderationRelease = database === "tibiknini" &&
  process.env.E2E_ISOLATED_STACK === "tibiknini-moderation-release" &&
  existsSync(releaseMarker) && readFileSync(releaseMarker, "utf8").trim() === "tibiknini-moderation-release";
const adminReplay = database === "tibiknini_setup_restore_scratch" &&
  process.env.E2E_ADMIN_REPLAY === "1";
if (!(dev || release || moderationRelease || adminReplay)) {
  throw new Error("Fixtures require a marked disposable database");
}
if (input.mode === "admin_replay" && !adminReplay) throw new Error("Admin replay requires its isolated clone");
if (input.mode !== "admin_replay" && adminReplay) throw new Error("Use admin replay mode for this clone");

const pool = new pg.Pool({
  host: process.env.POSTGRES_HOST,
  port: Number(process.env.POSTGRES_PORT || 5432),
  database, user: process.env.POSTGRES_USER, password: process.env.POSTGRES_PASSWORD,
});

async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

function legacyHash(password) {
  const salt = randomBytes(16).toString("base64url");
  const iterations = 600000;
  const digest = pbkdf2Sync(password, salt, iterations, 32, "sha256").toString("base64");
  return `pbkdf2_sha256$${iterations}$${salt}$${digest}`;
}

async function insertUser(client, spec) {
  const { rows } = await client.query(`
    INSERT INTO users_customuser
      (password, is_superuser, username, first_name, last_name, email, is_staff,
       is_active, date_joined, agreed_tos_version, password_change_required,
       password_changed_date, uuid)
    VALUES ($1, $2, $3, '', '', $4, $5, true, now(), 0, false, now(), $6)
    RETURNING id, uuid
  `, [legacyHash(spec.password), spec.role === "superuser", spec.username.toLowerCase(),
    spec.email, spec.role === "staff" || spec.role === "superuser", randomUUID()]);
  await client.query("INSERT INTO users_profile (image, bio, user_id) VALUES (NULL, '', $1)", [rows[0].id]);
  return rows[0];
}

function validTag(tag) { return typeof tag === "string" && /^[a-f0-9]{10}$/.test(tag); }

async function create(client) {
  if (!validTag(input.tag) || !Array.isArray(input.users)) throw new Error("Invalid fixture tag or users");
  if (moderationRelease) {
    const { rows } = await client.query(`SELECT
      (SELECT count(*)::int FROM users_customuser) AS users,
      (SELECT count(*)::int FROM blog_blogpost) AS posts`);
    if (rows[0].users !== 3 || rows[0].posts !== 10) {
      throw new Error("Expected the untouched September 2024 clone before seeding fixtures");
    }
  }
  const users = {};
  for (const spec of input.users) {
    if (!spec.username.endsWith(input.tag) || !spec.username.startsWith("e2e") ||
        !["reader", "author", "staff", "superuser", "subject", "target"].includes(spec.role)) {
      throw new Error("Unexpected fixture user");
    }
    users[spec.role] = await insertUser(client, spec);
  }
  if (!users.author || !users.reader) throw new Error("Reader and author fixtures are required");
  const post = async (title, content, draft, hidden = false) => {
    const { rows } = await client.query(`
      INSERT INTO blog_blogpost
        (title, content, pub_date, image, is_draft, hidden, author_id, accent_color)
      VALUES ($1, $2, now(), '', $3, $4, $5, '#000000') RETURNING id
    `, [title, content, draft, hidden, users.author.id]);
    return Number(rows[0].id);
  };
  const postId = await post(`E2E permission post ${input.tag}`, "Disposable public post", false);
  for (let index = 0; index < 10; index++) {
    await post(`E2E public post ${index} ${input.tag}`, "Disposable pagination post", false);
  }
  const draftId = await post(`E2E draft ${input.tag}`, "Private draft", true);
  const hiddenId = await post(`E2E hidden ${input.tag}`, "Hidden post", false, true);
  const commentIds = [];
  let hiddenCommentId = null;
  if (input.comment_read_fixture) {
    const comment = async (blogPostId, content, hidden = false) => {
      const { rows } = await client.query(`
        INSERT INTO blog_comment (content, pub_date, blog_post_id, author_id, pinned, hidden)
        VALUES ($1, now(), $2, $3, false, $4) RETURNING id
      `, [content, blogPostId, users.reader.id, hidden]);
      return Number(rows[0].id);
    };
    for (let index = 0; index < 12; index++) {
      commentIds.push(await comment(postId, `E2E visible comment ${index} ${input.tag}`));
    }
    hiddenCommentId = await comment(postId, `E2E hidden comment ${input.tag}`, true);
    await comment(draftId, `E2E draft comment ${input.tag}`);
    await comment(hiddenId, `E2E private comment ${input.tag}`);
  }
  await client.query("INSERT INTO blog_like (created, post_id, user_id) VALUES (now(), $1, $2)",
    [postId, users.reader.id]);
  const reason = await client.query(`
    INSERT INTO moderation_reportreason
      (name, description, is_active, created_at, last_modified_at)
    VALUES ($1, '', true, now(), now()) RETURNING id
  `, [`E2E reason ${input.tag}`]);
  const criticalWord = `e2ecritical${input.tag}`;
  await client.query(`
    INSERT INTO moderation_badword
      (word, severity, is_active, is_regex, description, created_at, last_modified_at)
    VALUES ($1, 'critical', true, false, 'Disposable post moderation rule', now(), now())
  `, [criticalWord]);
  return { post_id: postId, draft_id: draftId, hidden_id: hiddenId,
    reason_id: Number(reason.rows[0].id), critical_word: criticalWord,
    comment_ids: commentIds, hidden_comment_id: hiddenCommentId };
}

async function cleanup(client) {
  if (!validTag(input.tag) || !Array.isArray(input.usernames) ||
      input.usernames.some((name) => typeof name !== "string" || !name.endsWith(input.tag) ||
        !/^(?:e2e|renamed|created)/.test(name))) {
    throw new Error("Unexpected cleanup scope");
  }
  const usernames = input.usernames;
  const users = await client.query("SELECT id, uuid FROM users_customuser WHERE username = ANY($1) FOR UPDATE", [usernames]);
  const ids = users.rows.map((row) => row.id);
  const uuids = users.rows.map((row) => row.uuid);
  const posts = await client.query("SELECT id, image FROM blog_blogpost WHERE author_id = ANY($1) FOR UPDATE", [ids]);
  const postIds = posts.rows.map((row) => row.id);
  const profiles = await client.query("SELECT image FROM users_profile WHERE user_id = ANY($1)", [ids]);
  const comments = await client.query("SELECT id FROM blog_comment WHERE author_id = ANY($1) OR blog_post_id = ANY($2)", [ids, postIds]);
  const commentIds = comments.rows.map((row) => row.id);
  const types = await client.query(`SELECT model, id FROM django_content_type
    WHERE app_label = 'blog' AND model IN ('blogpost', 'comment')`);
  const type = Object.fromEntries(types.rows.map((row) => [row.model, row.id]));
  const reason = await client.query("SELECT id FROM moderation_reportreason WHERE name = $1", [`E2E reason ${input.tag}`]);
  const reasonIds = reason.rows.map((row) => row.id);
  const reports = await client.query(`SELECT id FROM moderation_contentreport WHERE reason_id = ANY($1)
    OR reporter_id = ANY($2) OR reviewed_by_id = ANY($2)
    OR (content_type_id = $3 AND object_id = ANY($4))
    OR (content_type_id = $5 AND object_id = ANY($6))`,
  [reasonIds, ids, type.blogpost, postIds, type.comment, commentIds]);
  const reportIds = reports.rows.map((row) => row.id);
  await client.query("DELETE FROM moderation_userwarning WHERE report_id = ANY($1) OR user_id = ANY($2) OR issued_by_id = ANY($2)", [reportIds, ids]);
  await client.query("DELETE FROM moderation_moderationaction WHERE report_id = ANY($1) OR report_reason_id = ANY($2)", [reportIds, reasonIds]);
  await client.query("DELETE FROM moderation_contentreport WHERE id = ANY($1)", [reportIds]);
  for (const table of ["moderation_contentanalysisresult", "notifications_notification"]) {
    await client.query(`DELETE FROM ${table} WHERE
      (content_type_id = $1 AND object_id = ANY($2)) OR
      (content_type_id = $3 AND object_id = ANY($4))`,
    [type.blogpost, postIds, type.comment, commentIds]);
  }
  await client.query("DELETE FROM blog_like WHERE user_id = ANY($1) OR post_id = ANY($2)", [ids, postIds]);
  await client.query("DELETE FROM blog_comment WHERE id = ANY($1)", [commentIds]);
  await client.query("DELETE FROM blog_blogpost_tags WHERE blogpost_id = ANY($1)", [postIds]);
  await client.query("DELETE FROM blog_blogpost WHERE id = ANY($1)", [postIds]);
  await client.query("DELETE FROM users_follow WHERE follower_id = ANY($1) OR following_id = ANY($1)", [ids]);
  await client.query("DELETE FROM notifications_notification WHERE recipient_id = ANY($1) OR actor_id = ANY($1)", [ids]);
  for (const table of ["notifications_notificationpreference", "presence_userpresence",
    "users_profile", "users_customuser_groups", "users_customuser_user_permissions", "django_admin_log"]) {
    const column = table.startsWith("users_customuser_") ? "customuser_id" : "user_id";
    await client.query(`DELETE FROM ${table} WHERE ${column} = ANY($1)`, [ids]);
  }
  for (const [table, column] of [
    ["moderation_reportreason", "created_by_id"], ["moderation_reportreason", "last_modified_by_id"],
    ["moderation_badword", "created_by_id"], ["moderation_badword", "last_modified_by_id"],
    ["moderation_moderationaction", "performed_by_id"],
    ["moderation_contentreport", "reporter_id"], ["moderation_contentreport", "reviewed_by_id"],
  ]) await client.query(`UPDATE ${table} SET ${column} = NULL WHERE ${column} = ANY($1)`, [ids]);
  await client.query('DELETE FROM "user" WHERE id = ANY($1)', [uuids]);
  await client.query("DELETE FROM users_customuser WHERE id = ANY($1)", [ids]);
  await client.query("DELETE FROM moderation_reportreason WHERE id = ANY($1)", [reasonIds]);
  await client.query("DELETE FROM moderation_badword WHERE word = ANY($1)",
    [[`e2ecritical${input.tag}`, `(?P<legacy>${input.tag})`]]);
  return { cleaned: true, media_paths: [
    ...posts.rows.map((row) => row.image), ...profiles.rows.map((row) => row.image),
  ].filter(Boolean) };
}

function removeFixtureMedia(paths) {
  const mediaRoot = process.env.MEDIA_PATH;
  if (!mediaRoot) return;
  for (const image of paths || []) {
    const target = resolve(mediaRoot, image);
    if (!target.startsWith(resolve(mediaRoot) + sep)) continue;
    try { unlinkSync(target); } catch (error) { if (error.code !== "ENOENT") console.error(error); }
  }
}

async function adminReplayAction(client) {
  const { username, password, action } = input;
  if (typeof username !== "string" || !/^e2ereplay[a-f0-9]{10}$/.test(username)) {
    throw new Error("Unexpected replay user");
  }
  if (action === "create") {
    const counts = await client.query(`SELECT
      (SELECT count(*)::int FROM users_customuser) AS users,
      (SELECT count(*)::int FROM blog_blogpost) AS posts`);
    if (counts.rows[0].users !== 3 || counts.rows[0].posts !== 10) {
      throw new Error("Archived clone counts changed");
    }
    return { id: Number((await insertUser(client, { username, email: `${username}@example.test`,
      password, role: "superuser" })).id) };
  }
  if (action === "cleanup") {
    const cleaned = await cleanup(client);
    await client.query("UPDATE core_siteinfo SET captcha_mode = 'recaptcha', recaptcha_site_key = ''");
    return cleaned;
  }
  throw new Error(`Unknown replay action: ${action}`);
}

try {
  let result;
  if (input.mode === "admin_replay") {
    result = await transaction(adminReplayAction);
    if (input.action === "cleanup") {
      removeFixtureMedia(result.media_paths);
      result = { cleaned: true };
    }
  } else if (input.action === "create") {
    result = await transaction(create);
  } else if (input.action === "cleanup") {
    const cleaned = await transaction(cleanup);
    removeFixtureMedia(cleaned.media_paths);
    result = { cleaned: true };
  } else if (input.action === "analysis") {
    const { rows } = await pool.query(`SELECT severity_score, auto_hidden, action_taken
      FROM moderation_contentanalysisresult WHERE content_type_id =
        (SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'blogpost')
      AND object_id = $1 ORDER BY id DESC LIMIT 1`, [input.post_id]);
    result = { exists: rows.length > 0, severity_score: rows[0]?.severity_score ?? null,
      auto_hidden: rows[0]?.auto_hidden ?? null, action_taken: rows[0]?.action_taken ?? null };
  } else if (input.action === "activate_python_regex" || input.action === "deactivate_python_regex") {
    if (!validTag(input.tag)) throw new Error("Invalid fixture tag");
    if (input.action === "activate_python_regex") {
      await pool.query(`INSERT INTO moderation_badword
        (word, severity, is_active, is_regex, description, created_at, last_modified_at)
        VALUES ($1, 'high', true, true, 'Disposable Python-only regex', now(), now())`, [`(?P<legacy>${input.tag})`]);
    } else await pool.query("DELETE FROM moderation_badword WHERE word = $1", [`(?P<legacy>${input.tag})`]);
    result = { active: input.action === "activate_python_regex" };
  } else if (input.action === "set_staff" || input.action === "deactivate") {
    if (typeof input.username !== "string" || !/^e2e[a-z]{3}[a-f0-9]{10}$/.test(input.username)) {
      throw new Error("Unexpected fixture user");
    }
    const column = input.action === "set_staff" ? "is_staff" : "is_active";
    const value = input.action === "set_staff" ? input.value === true : false;
    const { rows } = await pool.query(`UPDATE users_customuser SET ${column} = $1 WHERE username = $2
      RETURNING ${column}`, [value, input.username]);
    if (!rows.length) throw new Error("Fixture user is missing");
    result = { [column]: rows[0][column] };
  } else if (input.action === "snapshot") {
    if (typeof input.username !== "string" || !/^e2e[a-z]{3}[a-f0-9]{10}$/.test(input.username)) {
      throw new Error("Unexpected fixture user");
    }
    const { rows } = await pool.query(`SELECT u.is_active, u.is_staff,
      left(u.password, 1) <> '!' AS password_usable,
      EXISTS (SELECT 1 FROM "user" a WHERE a.id = u.uuid::text) AS auth_exists,
      (SELECT count(*)::int FROM "session" s WHERE s."userId" = u.uuid::text) AS session_count
      FROM users_customuser u WHERE u.username = $1`, [input.username]);
    result = rows.length ? { django_exists: true, ...rows[0] } : { django_exists: false };
  } else throw new Error(`Unknown fixture action: ${input.action}`);
  process.stdout.write(`E2E_JSON=${JSON.stringify(result)}\n`);
} finally {
  await pool.end();
}
