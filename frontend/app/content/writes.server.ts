import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { requireCurrentAccount } from "../auth/account.server";
import { getReadyAuth } from "../auth/auth.server";
import { analyzePublishedPost, enqueueAutoHideNotice } from "./moderation.server";
import { InvalidPostImageError, preparePostImage, removePostImage, writePostImage } from "./post-image.server";

export class PostInputError extends Error {
  constructor(public fields: Record<string, string>, public status = 400) {
    super("Invalid post");
  }
}

export async function readPostJson(request: Request): Promise<Record<string, unknown>> {
  const body = (await readBoundedPostBody(request, 262_144)).toString("utf8");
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

async function readBoundedPostBody(request: Request, limit: number) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > limit) throw new Response("Request too large", { status: 413 });
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new Response("Request too large", { status: 413 });
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}

export async function readPostWrite(request: Request) {
  const type = request.headers.get("content-type") || "";
  if (type.toLowerCase().startsWith("application/json")) {
    return { fields: await readPostJson(request), imageFile: null as File | null };
  }
  if (!type.toLowerCase().startsWith("multipart/form-data;")) {
    throw new Response("Expected JSON or multipart form data", { status: 415 });
  }
  const bytes = await readBoundedPostBody(request, 3 * 1024 * 1024);
  let form: FormData;
  try {
    form = await new Request(request.url, {
      method: "POST", headers: { "content-type": type }, body: new Uint8Array(bytes),
    }).formData();
  } catch { throw new PostInputError({ body: "Invalid upload form" }); }
  const fields: Record<string, unknown> = {};
  let imageFile: File | null = null;
  const allowed = new Set(["title", "content", "is_draft", "accent_color", "tags", "image_action", "image"]);
  for (const [key, value] of form.entries()) {
    if (!allowed.has(key) || key in fields || (key === "image" && imageFile)) {
      throw new PostInputError({ [key]: "Unexpected or repeated field" });
    }
    if (key === "image") {
      if (!(value instanceof File)) throw new PostInputError({ image: "Choose an image file" });
      imageFile = value;
    } else if (typeof value !== "string") {
      throw new PostInputError({ [key]: "Expected text" });
    } else if (key === "tags") {
      try { fields.tags = JSON.parse(value); }
      catch { throw new PostInputError({ tags: "Enter valid tags" }); }
    } else if (key === "is_draft") {
      fields.is_draft = value === "true" ? true : value === "false" ? false : value;
    } else fields[key] = value;
  }
  return { fields, imageFile };
}

type PostInput = {
  title?: string;
  content?: string;
  is_draft?: boolean;
  accent_color?: string;
  tags?: string[];
  image_action?: "remove";
};

function normalizedPost(input: Record<string, unknown>, requireText: boolean,
                        hasImage: boolean, creation: boolean): PostInput {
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
  if ("tags" in input) {
    if (!Array.isArray(input.tags) || input.tags.length > 20 ||
        input.tags.some((tag) => typeof tag !== "string" ||
          !/^[a-zA-Z0-9]{1,50}$/.test(tag))) {
      fields.tags = "Choose at most 20 tags with letters and numbers only";
    } else {
      post.tags = [...new Set((input.tags as string[]).map((tag) => tag.toLowerCase()))];
    }
  }
  if ("image_action" in input) {
    if (input.image_action !== "remove" || hasImage || creation) {
      fields.image_action = "Choose an image or remove the current image";
    } else post.image_action = "remove";
  }
  for (const unsupported of ["image", "author", "hidden"] as const) {
    if (unsupported in input) fields[unsupported] = "This field cannot be changed here";
  }
  if (Object.keys(fields).length) throw new PostInputError(fields);
  if (!Object.keys(post).length && !hasImage) throw new PostInputError({ detail: "No post fields supplied" });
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

async function applyTags(client: PoolClient, postId: number, tags: string[] | undefined) {
  if (tags === undefined) return;
  const ids: number[] = [];
  for (const name of [...tags].sort()) {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('blog-tag'), hashtext($1))", [name]);
    let found = await client.query<{ id: string }>(
      "SELECT id FROM blog_tag WHERE lower(name) = $1 ORDER BY id LIMIT 1", [name]);
    if (!found.rows[0]) {
      await client.query("INSERT INTO blog_tag (name, color) VALUES ($1, '#000000') ON CONFLICT (name) DO NOTHING", [name]);
      found = await client.query<{ id: string }>(
        "SELECT id FROM blog_tag WHERE lower(name) = $1 ORDER BY id LIMIT 1", [name]);
    }
    if (!found.rows[0]) throw new Error("Tag creation failed");
    ids.push(dbId(found.rows[0].id));
  }
  await client.query("DELETE FROM blog_blogpost_tags WHERE blogpost_id = $1 AND NOT (tag_id = ANY($2::bigint[]))",
    [postId, ids]);
  await client.query(`INSERT INTO blog_blogpost_tags (blogpost_id, tag_id)
    SELECT $1, unnest($2::bigint[]) ON CONFLICT (blogpost_id, tag_id) DO NOTHING`, [postId, ids]);
}

async function removeUnreferencedPostImage(name: string | null | undefined) {
  if (!name) return;
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query<{ in_use: boolean }>(
    "SELECT EXISTS(SELECT 1 FROM blog_blogpost WHERE image = $1) AS in_use", [name]);
  if (!rows[0].in_use) await removePostImage(name);
}

export async function createPost(request: Request, raw: Record<string, unknown>, imageFile: File | null = null) {
  const account = await requireCurrentAccount(request);
  const input = normalizedPost(raw, true, !!imageFile, true);
  let imageOutput: Buffer | null;
  try { imageOutput = await preparePostImage(imageFile); }
  catch (error) {
    if (error instanceof InvalidPostImageError) throw new PostInputError({ image: error.message });
    throw error;
  }
  const key = request.headers.get("idempotency-key")?.trim().toLowerCase() || "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(key)) {
    throw new PostInputError({ idempotency_key: "Supply a UUID idempotency key" });
  }
  const draft = input.is_draft ?? true;
  const accent = input.accent_color ?? "#FFFFFF";
  const requestHash = createHash("sha256").update(JSON.stringify({
    title: input.title, content: input.content, is_draft: draft, accent_color: accent,
    tags: input.tags || [], image: imageOutput ? createHash("sha256").update(imageOutput).digest("hex") : null,
  })).digest("hex");
  let writtenImage: string | null = null;
  try {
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
    if (imageOutput) {
      writtenImage = await writePostImage(id, imageOutput);
      await client.query("UPDATE blog_blogpost SET image = $2 WHERE id = $1", [id, writtenImage]);
    }
    await applyTags(client, id, input.tags);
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
  } catch (error) {
    if (writtenImage) await removeUnreferencedPostImage(writtenImage).catch((cleanupError) =>
      console.error("Could not clean up failed post image:", cleanupError));
    throw error;
  }
}

export async function updatePost(request: Request, rawId: string, raw: Record<string, unknown>,
                                 partial: boolean, imageFile: File | null = null) {
  const account = await requireCurrentAccount(request);
  const id = postId(rawId);
  const input = normalizedPost(raw, !partial, !!imageFile, false);
  // Reject unauthorized uploads before decoding image pixels. The row lock
  // below remains the final permission check for concurrent role changes.
  const { pool: preflightPool } = await getReadyAuth();
  const preflight = await preflightPool.query<{ author_id: string }>(
    "SELECT author_id FROM blog_blogpost WHERE id = $1", [id]);
  if (!preflight.rows[0]) throw new Response("Post not found", { status: 404 });
  if (dbId(preflight.rows[0].author_id) !== account.id && !account.is_staff) {
    throw new Response("Permission denied", { status: 403 });
  }
  let imageOutput: Buffer | null;
  try { imageOutput = await preparePostImage(imageFile); }
  catch (error) {
    if (error instanceof InvalidPostImageError) throw new PostInputError({ image: error.message });
    throw error;
  }
  let writtenImage: string | null = null;
  let oldImage: string | null = null;
  try {
  const result = await transaction(async (client) => {
    const writer = await currentWriter(client, account.id);
    const found = await client.query<{
      id: string; author_id: string; title: string; content: string;
      is_draft: boolean; hidden: boolean; email: string; image: string;
    }>(`SELECT p.id, p.author_id, p.title, p.content, p.is_draft, p.hidden, p.image, owner.email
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
    if (imageOutput) writtenImage = await writePostImage(id, imageOutput);
    const imageName = writtenImage || (input.image_action === "remove" ? "" : old.image);
    if (imageName !== old.image) oldImage = old.image;
    await client.query(`UPDATE blog_blogpost SET title = $2, content = $3,
        is_draft = $4, accent_color = COALESCE($5, accent_color), image = $6 WHERE id = $1`,
    [id, title, content, draft, input.accent_color ?? null, imageName]);
    await applyTags(client, id, input.tags);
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
  if (oldImage) await removeUnreferencedPostImage(oldImage).catch((error) =>
    console.error("Could not clean up replaced post image:", error));
  return result;
  } catch (error) {
    if (writtenImage) await removeUnreferencedPostImage(writtenImage).catch((cleanupError) =>
      console.error("Could not clean up failed post image:", cleanupError));
    throw error;
  }
}

export async function deletePost(request: Request, rawId: string) {
  const account = await requireCurrentAccount(request);
  const id = postId(rawId);
  let oldImage: string | null = null;
  const result = await transaction(async (client) => {
    const writer = await currentWriter(client, account.id);
    const found = await client.query<{
      author_id: string; title: string; username: string; image: string;
    }>(`SELECT p.author_id, p.title, p.image, owner.username FROM blog_blogpost p
        JOIN users_customuser owner ON owner.id = p.author_id
        WHERE p.id = $1 FOR UPDATE OF p`, [id]);
    const old = found.rows[0];
    if (!old) throw new Response("Post not found", { status: 404 });
    if (dbId(old.author_id) !== account.id && !writer.is_staff) {
      throw new Response("Permission denied", { status: 403 });
    }
    oldImage = old.image;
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
  if (oldImage) await removeUnreferencedPostImage(oldImage).catch((error) =>
    console.error("Could not clean up deleted post image:", error));
  return result;
}
