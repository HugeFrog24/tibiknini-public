import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { requireCurrentAccount } from "../auth/account.server";
import { getReadyAuth } from "../auth/auth.server";
import { dbId, viewerFrom } from "./posts.server";

type TargetType = "post" | "comment" | "user";
type ReportResult = { success: true; report_id: number; target_type: TargetType; target_id: number; duplicate: boolean };

export class ReportInputError extends Error {
  constructor(public fields: Record<string, string>, public status = 400) {
    super("Invalid report");
  }
}

export async function listReportReasons(request: Request) {
  if (!await viewerFrom(request)) return [];
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query<{ id: string; name: string; description: string }>(`
    SELECT id, name, description FROM moderation_reportreason
    WHERE is_active = true ORDER BY name, id
  `);
  return rows.map((row) => ({ id: dbId(row.id), name: row.name, description: row.description }));
}

export async function readReportJson(request: Request) {
  const body = await request.text();
  if (Buffer.byteLength(body, "utf8") > 16_384) throw new Response("Request too large", { status: 413 });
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

function positiveId(value: unknown, field: string) {
  const id = typeof value === "number" ? value :
    typeof value === "string" && /^[1-9]\d*$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(id) || id < 1 || id > 2_147_483_647) {
    throw new ReportInputError({ [field]: "Choose a valid ID" });
  }
  return id;
}

function normalize(input: Record<string, unknown>) {
  const fields: Record<string, string> = {};
  for (const field of Object.keys(input)) {
    if (!["target_type", "target_id", "reason_id", "description", "idempotency_key"].includes(field)) {
      fields[field] = "This field cannot be set here";
    }
  }
  const type = input.target_type;
  if (type !== "post" && type !== "comment" && type !== "user") {
    fields.target_type = "Choose post, comment, or user";
  }
  let targetId = 0;
  let reasonId = 0;
  try { targetId = positiveId(input.target_id, "target_id"); }
  catch { fields.target_id = "Choose a valid target"; }
  try { reasonId = positiveId(input.reason_id, "reason_id"); }
  catch { fields.reason_id = "Choose a valid reason"; }
  const description = typeof input.description === "string" ? input.description.trim() : "";
  if (input.description !== undefined && typeof input.description !== "string") {
    fields.description = "Enter text";
  } else if ([...description].length > 2_000) {
    fields.description = "Keep details under 2,000 characters";
  }
  const key = typeof input.idempotency_key === "string" ? input.idempotency_key.toLowerCase() : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(key)) {
    fields.idempotency_key = "Supply a UUID idempotency key";
  }
  if (Object.keys(fields).length) throw new ReportInputError(fields);
  return { type: type as TargetType, targetId, reasonId, description, key };
}

async function targetContentType(client: PoolClient, type: TargetType) {
  const model = type === "user" ? "customuser" : type === "post" ? "blogpost" : "comment";
  const app = type === "user" ? "users" : "blog";
  const { rows } = await client.query<{ id: string }>(`
    SELECT id FROM django_content_type WHERE app_label = $1 AND model = $2 LIMIT 1
  `, [app, model]);
  if (!rows[0]) throw new Error(`Missing ${type} content type`);
  return dbId(rows[0].id);
}

async function requireReportableTarget(client: PoolClient, type: TargetType, id: number, reporterId: number) {
  if (type === "post") {
    const { rows } = await client.query<{ author_id: string; is_draft: boolean; hidden: boolean }>(`
      SELECT author_id, is_draft, hidden FROM blog_blogpost WHERE id = $1 FOR SHARE
    `, [id]);
    if (!rows[0] || rows[0].is_draft || rows[0].hidden) throw new Response("Post not found", { status: 404 });
    if (Number(rows[0].author_id) === reporterId) throw new Response("Cannot report your own post", { status: 403 });
  } else if (type === "comment") {
    const location = await client.query<{ blog_post_id: string }>(`
      SELECT blog_post_id FROM blog_comment WHERE id = $1
    `, [id]);
    if (!location.rows[0]) throw new Response("Comment not found", { status: 404 });
    // Comment writes also lock the post first, then the comment.
    const post = await client.query<{ hidden: boolean; is_draft: boolean }>(`
      SELECT hidden, is_draft FROM blog_blogpost WHERE id = $1 FOR SHARE
    `, [location.rows[0].blog_post_id]);
    if (!post.rows[0] || post.rows[0].hidden || post.rows[0].is_draft) {
      throw new Response("Comment not found", { status: 404 });
    }
    const comment = await client.query<{ author_id: string; blog_post_id: string; hidden: boolean }>(`
      SELECT author_id, blog_post_id, hidden FROM blog_comment WHERE id = $1 FOR SHARE
    `, [id]);
    if (!comment.rows[0] || comment.rows[0].hidden ||
        comment.rows[0].blog_post_id !== location.rows[0].blog_post_id) {
      throw new Response("Comment not found", { status: 404 });
    }
    if (Number(comment.rows[0].author_id) === reporterId) {
      throw new Response("Cannot report your own comment", { status: 403 });
    }
  } else {
    const { rows } = await client.query<{ id: string }>(`
      SELECT id FROM users_customuser WHERE id = $1 AND is_active = true FOR SHARE
    `, [id]);
    if (!rows[0]) throw new Response("User not found", { status: 404 });
    if (id === reporterId) throw new Response("Cannot report yourself", { status: 403 });
  }
}

async function reserveReport(client: PoolClient, reporterId: number) {
  const { rowCount } = await client.query(`
    INSERT INTO content_report_write_limit (user_id, window_start, attempts)
    VALUES ($1, now(), 1)
    ON CONFLICT (user_id) DO UPDATE SET
      window_start = CASE WHEN content_report_write_limit.window_start < now() - interval '1 hour'
        THEN now() ELSE content_report_write_limit.window_start END,
      attempts = CASE WHEN content_report_write_limit.window_start < now() - interval '1 hour'
        THEN 1 ELSE content_report_write_limit.attempts + 1 END
    WHERE content_report_write_limit.window_start < now() - interval '1 hour'
       OR content_report_write_limit.attempts < 20
    RETURNING attempts
  `, [reporterId]);
  if (!rowCount) throw new Response("Try reporting again later", { status: 429 });
}

export async function createReport(request: Request, input: Record<string, unknown>) {
  const account = await requireCurrentAccount(request);
  const { type, targetId, reasonId, description, key } = normalize(input);
  const hash = createHash("sha256")
    .update(JSON.stringify({ type, targetId, reasonId, description })).digest("hex");
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const writer = await client.query(`
      SELECT id FROM users_customuser WHERE id = $1 AND is_active = true FOR SHARE
    `, [account.id]);
    if (!writer.rows[0]) throw new Response("Unauthorized", { status: 401 });
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [String(account.id), key]);
    const saved = await client.query<{ request_hash: string; result: ReportResult }>(`
      SELECT request_hash, result FROM content_report_create_receipt
      WHERE requester_id = $1 AND idempotency_key = $2
    `, [account.id, key]);
    if (saved.rows[0]) {
      if (saved.rows[0].request_hash !== hash) {
        throw new ReportInputError({ idempotency_key: "Key already used for a different report" }, 409);
      }
      await client.query("COMMIT");
      return saved.rows[0].result;
    }
    const contentTypeId = await targetContentType(client, type);
    await requireReportableTarget(client, type, targetId, account.id);
    const reason = await client.query(`
      SELECT id FROM moderation_reportreason WHERE id = $1 AND is_active = true FOR SHARE
    `, [reasonId]);
    if (!reason.rows[0]) throw new ReportInputError({ reason_id: "Choose an active reason" });
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [
      `report:${account.id}`, `${contentTypeId}:${targetId}`,
    ]);
    const existing = await client.query<{ id: string }>(`
      SELECT id FROM moderation_contentreport
      WHERE reporter_id = $1 AND content_type_id = $2 AND object_id = $3 AND verdict = 'pending'
      ORDER BY id LIMIT 1
    `, [account.id, contentTypeId, targetId]);
    let result: ReportResult;
    if (existing.rows[0]) {
      result = { success: true, report_id: dbId(existing.rows[0].id), target_type: type,
        target_id: targetId, duplicate: true };
    } else {
      await reserveReport(client, account.id);
      const inserted = await client.query<{ id: string }>(`
        INSERT INTO moderation_contentreport
          (reporter_id, content_type_id, object_id, reason_id, description, reported_at,
           reviewed_at, reviewed_by_id, verdict, verdict_note, action_taken)
        VALUES ($1, $2, $3, $4, $5, now(), NULL, NULL, 'pending', '', false)
        RETURNING id
      `, [account.id, contentTypeId, targetId, reasonId, description]);
      result = { success: true, report_id: dbId(inserted.rows[0].id), target_type: type,
        target_id: targetId, duplicate: false };
    }
    await client.query(`
      INSERT INTO content_report_create_receipt (requester_id, idempotency_key, request_hash, result)
      VALUES ($1, $2, $3, $4::jsonb)
    `, [account.id, key, hash, JSON.stringify(result)]);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
