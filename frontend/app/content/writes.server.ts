import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { requireCurrentAccount } from "../auth/account.server";
import { getReadyAuth } from "../auth/auth.server";
import { analyzePublishedPost, enqueueAutoHideNotice } from "./moderation.server";

export class PostInputError extends Error {
  constructor(public fields: Record<string, string>, public status = 400) {
    super("Invalid post");
  }
}

export async function readPostJson(request: Request): Promise<Record<string, unknown>> {
  const body = await request.text();
  if (body.length > 262_144) throw new Response("Request too large", { status: 413 });
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Malformed JSON and non-object input use the same response.
  }
  throw new Response("Invalid JSON", { status: 400 });
}

type PostInput = {
  title?: string;
  content?: string;
  is_draft?: boolean;
  accent_color?: string;
};

function normalizedPost(input: Record<string, unknown>, requireText: boolean): PostInput {
  const fields: Record<string, string> = {};
  const post: PostInput = {};
  for (const field of ["title", "content"] as const) {
    if (requireText || field in input) {
      const value = input[field];
      if (typeof value !== "string" || !value.trim()) fields[field] = "This field cannot be blank";
      else if (field === "title" && [...value].length > 200) fields.title = "Title cannot exceed 200 characters";
      else post[field] = value;
    }
  }
  if ("is_draft" in input) {
    if (typeof input.is_draft !== "boolean") fields.is_draft = "Expected a boolean";
    else post.is_draft = input.is_draft;
  }
  if ("accent_color" in input) {
    if (typeof input.accent_color !== "string" ||
        !/^#(?:[0-9a-fA-F]{3}){1,2}$/.test(input.accent_color)) {
      fields.accent_color = "Enter a valid hex color";
    } else post.accent_color = input.accent_color.toUpperCase();
  }
  for (const unsupported of ["image", "tags", "author", "hidden"] as const) {
    if (unsupported in input) fields[unsupported] = "This field cannot be changed here";
  }
  if (Object.keys(fields).length) throw new PostInputError(fields);
  if (!Object.keys(post).length) throw new PostInputError({ detail: "No post fields supplied" });
  return post;
}

function postId(raw: string): number {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Response("Post not found", { status: 404 });
  }
  return Number(raw);
}

function dbId(raw: string): number {
  const id = Number(raw);
  if (!Number.isSafeInteger(id)) throw new Error("Stored post ID exceeds JavaScript precision");
  return id;
}

async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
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
  const { rows } = await client.query<{
    id: string; is_staff: boolean; email: string; username: string;
  }>(`SELECT id, is_staff, email, username FROM users_customuser
      WHERE id = $1 AND is_active = true FOR SHARE`, [id]);
  if (!rows[0]) throw new Response("Unauthorized", { status: 401 });
  return rows[0];
}

export async function createPost(request: Request, raw: Record<string, unknown>) {
  const account = await requireCurrentAccount(request);
  const input = normalizedPost(raw, true);
  const key = request.headers.get("idempotency-key")?.trim().toLowerCase() || "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(key)) {
    throw new PostInputError({ idempotency_key: "Supply a UUID idempotency key" });
  }
  const draft = input.is_draft ?? true;
  const accent = input.accent_color ?? "#FFFFFF";
  const requestHash = createHash("sha256").update(JSON.stringify({
    title: input.title, content: input.content, is_draft: draft, accent_color: accent,
  })).digest("hex");
  const result = await transaction(async (client) => {
    const writer = await currentWriter(client, account.id);
    // Same-key requests serialize even when they reach different frontend workers.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [writer.id, key]);
    const saved = await client.query<{ request_hash: string; result: {
      success: boolean; post_id: number; title: string; is_draft: boolean;
      hidden: boolean; created_at: string;
    } }>(`SELECT request_hash, result FROM content_post_create_receipt
        WHERE requester_id = $1 AND idempotency_key = $2`, [writer.id, key]);
    if (saved.rows[0]) {
      if (saved.rows[0].request_hash !== requestHash) {
        throw new PostInputError({ idempotency_key: "Key already used for a different post" }, 409);
      }
      return saved.rows[0].result;
    }
    const inserted = await client.query<{ id: string; pub_date: Date }>(`
      INSERT INTO blog_blogpost
        (author_id, title, content, pub_date, image, is_draft, hidden, accent_color)
      VALUES ($1, $2, $3, now(), '', $4, false, $5) RETURNING id, pub_date
    `, [writer.id, input.title, input.content, draft, accent]);
    const id = dbId(inserted.rows[0].id);
    const moderation = !draft
      ? await analyzePublishedPost(client, { id, title: input.title!, content: input.content! }) : null;
    const publicResult = {
      success: true, post_id: id, title: input.title!, is_draft: draft,
      hidden: moderation?.auto_hide || false,
      created_at: inserted.rows[0].pub_date.toISOString(),
    };
    if (moderation?.auto_hide) await enqueueAutoHideNotice(client, id,
      { userId: account.id, email: writer.email, title: input.title!, moderation });
    await client.query(`INSERT INTO content_post_create_receipt
        (requester_id, idempotency_key, request_hash, result) VALUES ($1, $2, $3, $4::jsonb)`,
    [writer.id, key, requestHash, JSON.stringify(publicResult)]);
    return publicResult;
  });
  return result;
}

export async function updatePost(request: Request, rawId: string, raw: Record<string, unknown>, partial: boolean) {
  const account = await requireCurrentAccount(request);
  const id = postId(rawId);
  const input = normalizedPost(raw, !partial);
  const result = await transaction(async (client) => {
    const writer = await currentWriter(client, account.id);
    const found = await client.query<{
      id: string; author_id: string; title: string; content: string;
      is_draft: boolean; hidden: boolean; email: string;
    }>(`SELECT p.id, p.author_id, p.title, p.content, p.is_draft, p.hidden, owner.email
        FROM blog_blogpost p JOIN users_customuser owner ON owner.id = p.author_id
        WHERE p.id = $1 FOR UPDATE OF p`, [id]);
    const old = found.rows[0];
    if (!old) throw new Response("Post not found", { status: 404 });
    if (dbId(old.author_id) !== account.id && !writer.is_staff) {
      throw new Response("Permission denied", { status: 403 });
    }
    const title = input.title ?? old.title;
    const content = input.content ?? old.content;
    const draft = input.is_draft ?? old.is_draft;
    await client.query(`UPDATE blog_blogpost SET title = $2, content = $3,
        is_draft = $4, accent_color = COALESCE($5, accent_color) WHERE id = $1`,
    [id, title, content, draft, input.accent_color ?? null]);
    const changed = title !== old.title || content !== old.content || (old.is_draft && !draft);
    const moderation = !draft && changed ? await analyzePublishedPost(client, { id, title, content }) : null;
    if (!old.hidden && moderation?.auto_hide) await enqueueAutoHideNotice(client, id,
      { userId: dbId(old.author_id), email: old.email, title, moderation });
    return {
      success: true, post_id: id, title, is_draft: draft,
      hidden: old.hidden || moderation?.auto_hide || false,
      updated_at: new Date().toISOString(),
    };
  });
  return result;
}

export async function deletePost(request: Request, rawId: string) {
  const account = await requireCurrentAccount(request);
  const id = postId(rawId);
  return transaction(async (client) => {
    const writer = await currentWriter(client, account.id);
    const found = await client.query<{
      author_id: string; title: string; username: string;
    }>(`SELECT p.author_id, p.title, owner.username FROM blog_blogpost p
        JOIN users_customuser owner ON owner.id = p.author_id
        WHERE p.id = $1 FOR UPDATE OF p`, [id]);
    const old = found.rows[0];
    if (!old) throw new Response("Post not found", { status: 404 });
    if (dbId(old.author_id) !== account.id && !writer.is_staff) {
      throw new Response("Permission denied", { status: 403 });
    }
    await client.query(`DELETE FROM moderation_contentanalysisresult
        WHERE object_id = $1 AND content_type_id IN
          (SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'blogpost')`, [id]);
    await client.query(`DELETE FROM moderation_contentanalysisresult
        WHERE content_type_id IN
          (SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'comment')
          AND object_id IN (SELECT id FROM blog_comment WHERE blog_post_id = $1)`, [id]);
    await client.query(`DELETE FROM notifications_notification
        WHERE content_type_id IN
          (SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'comment')
          AND object_id IN (SELECT id FROM blog_comment WHERE blog_post_id = $1)`, [id]);
    await client.query(`DELETE FROM mail_outbox m WHERE m.delivered_at IS NULL
      AND EXISTS (SELECT 1 FROM blog_comment c WHERE c.blog_post_id = $1
        AND m.dedupe_key LIKE 'comment:' || c.id::text || ':%')`, [id]);
    await client.query(`DELETE FROM mail_outbox WHERE delivered_at IS NULL
      AND dedupe_key LIKE $1`, [`auto-hide:post:${id}:%`]);
    // Django's on_delete=CASCADE is implemented by its ORM; the replayed
    // PostgreSQL foreign keys do not cascade direct SQL deletes.
    await client.query("DELETE FROM blog_like WHERE post_id = $1", [id]);
    await client.query("DELETE FROM blog_comment WHERE blog_post_id = $1", [id]);
    await client.query("DELETE FROM blog_blogpost_tags WHERE blogpost_id = $1", [id]);
    await client.query("DELETE FROM blog_blogpost WHERE id = $1", [id]);
    return {
      success: true, post_id: id, title: old.title, author: old.username,
      deleted_at: new Date().toISOString(),
    };
  });
}
