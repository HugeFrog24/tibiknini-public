import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { requireCurrentAccount } from "../auth/account.server";
import { getReadyAuth } from "../auth/auth.server";
import { dbId, parsePostId } from "./posts.server";
import { analyzeComment, sendCommentAutoHideNotice } from "./moderation.server";
import { insertCommentNotification, sendCommentNotificationEmail } from "./comment-notifications.server";

export class CommentInputError extends Error {
  constructor(public fields: Record<string, string>, public status = 400) {
    super("Invalid comment");
  }
}

export async function readCommentJson(request: Request) {
  const body = await request.text();
  if (body.length > 32_768) throw new Response("Request too large", { status: 413 });
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Invalid JSON and invalid shapes share one response.
  }
  throw new Response("Invalid JSON", { status: 400 });
}

function normalizedContent(input: Record<string, unknown>, creation: boolean) {
  const fields: Record<string, string> = {};
  const content = typeof input.content === "string" ? input.content.trim() : "";
  if (!content) fields.content = "Comment content is required";
  else if ([...content].length > 20_000) fields.content = "Comment is too long";
  for (const field of Object.keys(input)) {
    if (field !== "content" && !(creation && field === "idempotency_key")) {
      fields[field] = "This field cannot be changed here";
    }
  }
  if (Object.keys(fields).length) throw new CommentInputError(fields);
  return content;
}

function commentId(raw: string) {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Response("Comment not found", { status: 404 });
  }
  return Number(raw);
}

async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  const { pool } = await getReadyAuth();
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

async function currentWriter(client: PoolClient, id: number) {
  const result = await client.query<{
    id: string; username: string; email: string; is_staff: boolean;
  }>(`SELECT id, username, email, is_staff FROM users_customuser
      WHERE id = $1 AND is_active = true FOR SHARE`, [id]);
  if (!result.rows[0]) throw new Response("Unauthorized", { status: 401 });
  return result.rows[0];
}

async function currentPost(client: PoolClient, id: number, writer: {
  id: string; is_staff: boolean;
}) {
  const result = await client.query<{
    author_id: string; title: string; hidden: boolean; is_draft: boolean;
  }>(`SELECT author_id, title, hidden, is_draft FROM blog_blogpost
      WHERE id = $1 FOR SHARE`, [id]);
  const post = result.rows[0];
  if (!post) throw new Response("Post not found", { status: 404 });
  if ((post.hidden || post.is_draft) && post.author_id !== writer.id && !writer.is_staff) {
    throw new Response("Private post", { status: 403 });
  }
  return post;
}

async function reserveWrite(client: PoolClient, userId: string) {
  const result = await client.query(`
    INSERT INTO content_comment_write_limit (user_id, window_start, attempts)
    VALUES ($1, now(), 1)
    ON CONFLICT (user_id) DO UPDATE SET
      window_start = CASE WHEN content_comment_write_limit.window_start < now() - interval '1 hour'
        THEN now() ELSE content_comment_write_limit.window_start END,
      attempts = CASE WHEN content_comment_write_limit.window_start < now() - interval '1 hour'
        THEN 1 ELSE content_comment_write_limit.attempts + 1 END
    WHERE content_comment_write_limit.window_start < now() - interval '1 hour'
       OR content_comment_write_limit.attempts < 60
    RETURNING attempts
  `, [userId]);
  if (!result.rowCount) throw new Response("Try commenting again later", { status: 429 });
}

function formatDate(value: string) {
  return value.replace(".000000Z", "Z");
}

export async function createComment(request: Request, rawPostId: string, input: Record<string, unknown>) {
  const account = await requireCurrentAccount(request);
  const postId = parsePostId(rawPostId);
  const content = normalizedContent(input, true);
  const key = typeof input.idempotency_key === "string" ? input.idempotency_key.trim().toLowerCase() : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(key)) {
    throw new CommentInputError({ idempotency_key: "Supply a UUID idempotency key" });
  }
  const requestHash = createHash("sha256").update(JSON.stringify({ postId, content })).digest("hex");
  const result = await transaction(async (client) => {
    const writer = await currentWriter(client, account.id);
    const post = await currentPost(client, postId, writer);
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [writer.id, key]);
    const saved = await client.query<{ request_hash: string; result: {
      success: boolean; comment_id: number; post_id: number; content: string;
      hidden: boolean; created_at: string;
    } }>(`SELECT request_hash, result FROM content_comment_create_receipt
        WHERE requester_id = $1 AND idempotency_key = $2`, [writer.id, key]);
    if (saved.rows[0]) {
      if (saved.rows[0].request_hash !== requestHash) {
        throw new CommentInputError({ idempotency_key: "Key already used for a different comment" }, 409);
      }
      return { publicResult: saved.rows[0].result, notificationId: null, notice: null };
    }
    await reserveWrite(client, writer.id);
    const inserted = await client.query<{ id: string; pub_date: string }>(`
      INSERT INTO blog_comment (blog_post_id, author_id, content, pub_date, pinned, hidden)
      VALUES ($1, $2, $3, now(), false, false)
      RETURNING id, to_char(pub_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS pub_date
    `, [postId, writer.id, content]);
    const id = dbId(inserted.rows[0].id);
    const moderation = await analyzeComment(client, { id, content });
    const publicResult = {
      success: true, comment_id: id, post_id: postId, content,
      hidden: moderation.auto_hide, created_at: formatDate(inserted.rows[0].pub_date),
    };
    const notificationId = !moderation.auto_hide ? await insertCommentNotification(client, {
      commentId: id, commenterId: account.id, commenterName: writer.username,
      content, contentTypeId: moderation.content_type_id, postId,
      postTitle: post.title, recipientId: dbId(post.author_id),
    }) : null;
    await client.query(`INSERT INTO content_comment_create_receipt
        (requester_id, idempotency_key, request_hash, result) VALUES ($1, $2, $3, $4::jsonb)`,
    [writer.id, key, requestHash, JSON.stringify(publicResult)]);
    return {
      publicResult, notificationId,
      notice: moderation.auto_hide ? { email: writer.email, commentId: id, moderation } : null,
    };
  });
  if (result.notificationId) void sendCommentNotificationEmail(result.notificationId).catch((error) =>
    console.error("Comment notification email failed:", error));
  if (result.notice) void sendCommentAutoHideNotice(result.notice).catch((error) =>
    console.error("Comment moderation notice failed:", error));
  return result.publicResult;
}

export async function updateComment(request: Request, rawPostId: string, rawCommentId: string,
                                    input: Record<string, unknown>) {
  const account = await requireCurrentAccount(request);
  const postId = parsePostId(rawPostId);
  const id = commentId(rawCommentId);
  const content = normalizedContent(input, false);
  const result = await transaction(async (client) => {
    const writer = await currentWriter(client, account.id);
    await currentPost(client, postId, writer);
    const found = await client.query<{ author_id: string; content: string; author_email: string }>(`
      SELECT c.author_id, c.content, owner.email AS author_email
      FROM blog_comment c JOIN users_customuser owner ON owner.id = c.author_id
      WHERE c.id = $1 AND c.blog_post_id = $2 AND c.hidden = false FOR UPDATE OF c
    `, [id, postId]);
    const old = found.rows[0];
    if (!old) throw new Response("Comment not found", { status: 404 });
    if (old.author_id !== writer.id && !writer.is_staff) {
      throw new Response("Permission denied", { status: 403 });
    }
    await reserveWrite(client, writer.id);
    if (old.content === content) return { publicResult: {
      success: true, comment_id: id, post_id: postId, content, hidden: false,
    }, notice: null };
    await client.query("UPDATE blog_comment SET content = $2 WHERE id = $1", [id, content]);
    const moderation = await analyzeComment(client, { id, content });
    if (moderation.auto_hide) {
      await client.query(`DELETE FROM notifications_notification
          WHERE content_type_id = $1 AND object_id = $2`, [moderation.content_type_id, id]);
    }
    return {
      publicResult: { success: true, comment_id: id, post_id: postId, content,
        hidden: moderation.auto_hide },
      notice: moderation.auto_hide ? { email: old.author_email, commentId: id, moderation } : null,
    };
  });
  if (result.notice) void sendCommentAutoHideNotice(result.notice).catch((error) =>
    console.error("Comment moderation notice failed:", error));
  return result.publicResult;
}

export async function deleteComment(request: Request, rawPostId: string, rawCommentId: string) {
  const account = await requireCurrentAccount(request);
  const postId = parsePostId(rawPostId);
  const id = commentId(rawCommentId);
  return transaction(async (client) => {
    const writer = await currentWriter(client, account.id);
    await currentPost(client, postId, writer);
    const found = await client.query<{ author_id: string }>(`
      SELECT author_id FROM blog_comment
      WHERE id = $1 AND blog_post_id = $2 AND hidden = false FOR UPDATE
    `, [id, postId]);
    const old = found.rows[0];
    if (!old) throw new Response("Comment not found", { status: 404 });
    if (old.author_id !== writer.id && !writer.is_staff) {
      throw new Response("Permission denied", { status: 403 });
    }
    await reserveWrite(client, writer.id);
    const type = await client.query<{ id: number }>(`
      SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'comment' LIMIT 1
    `);
    if (!type.rows[0]) throw new Error("Comment content type is missing");
    await client.query(`DELETE FROM moderation_contentanalysisresult
        WHERE content_type_id = $1 AND object_id = $2`, [type.rows[0].id, id]);
    await client.query(`DELETE FROM notifications_notification
        WHERE content_type_id = $1 AND object_id = $2`, [type.rows[0].id, id]);
    await client.query("DELETE FROM blog_comment WHERE id = $1", [id]);
    return { success: true, comment_id: id, post_id: postId };
  });
}
