import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { enqueueMail, siteTitle } from "../mail/outbox.server";
import { requireCurrentAccount } from "../auth/account.server";
import { getReadyAuth } from "../auth/auth.server";
import { dbId } from "./posts.server";

type TargetKind = "post" | "comment" | "user" | "unknown";
type Verdict = "rejected" | "upheld_hidden" | "upheld_warning" | "upheld_banned";
type ReasonInput = { name: string; description: string; isActive: boolean };

export class ModerationInputError extends Error {
  constructor(public fields: Record<string, string>, public status = 400) {
    super("Invalid moderation input");
  }
}

function parseId(raw: string, label: string) {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Response(`${label} not found`, { status: 404 });
  }
  return Number(raw);
}

function validateReview(input: Record<string, unknown>) {
  const fields: Record<string, string> = {};
  for (const field of Object.keys(input)) {
    if (!["verdict", "note", "idempotency_key"].includes(field)) fields[field] = "Field is not allowed";
  }
  const verdict = input.verdict;
  if (!["rejected", "upheld_hidden", "upheld_warning", "upheld_banned"].includes(String(verdict))) {
    fields.verdict = "Choose a valid verdict";
  }
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (input.note !== undefined && typeof input.note !== "string") fields.note = "Enter text";
  else if ([...note].length > 5_000) fields.note = "Keep the note under 5,000 characters";
  const key = typeof input.idempotency_key === "string" ? input.idempotency_key.trim().toLowerCase() : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(key)) {
    fields.idempotency_key = "Supply a UUID idempotency key";
  }
  if (Object.keys(fields).length) throw new ModerationInputError(fields);
  return { verdict: verdict as Verdict, note, key };
}

function validateReason(input: Record<string, unknown>, creation: boolean): ReasonInput {
  const fields: Record<string, string> = {};
  for (const field of Object.keys(input)) {
    if (!["name", "description", "is_active"].includes(field)) fields[field] = "Field is not allowed";
  }
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const description = typeof input.description === "string" ? input.description.trim() : "";
  if (!name || [...name].length > 100) fields.name = "Use a name of 1–100 characters";
  if (input.description !== undefined && typeof input.description !== "string") fields.description = "Enter text";
  else if ([...description].length > 2_000) fields.description = "Keep the description under 2,000 characters";
  if (typeof input.is_active !== "boolean" && (!creation || input.is_active !== undefined)) {
    fields.is_active = "Choose active or inactive";
  }
  if (Object.keys(fields).length) throw new ModerationInputError(fields);
  return { name, description, isActive: input.is_active === undefined ? creation : input.is_active as boolean };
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

async function lockStaff(client: PoolClient, id: number, mode: "SHARE" | "UPDATE" = "SHARE") {
  const { rows } = await client.query<{ id: string; is_staff: boolean; is_active: boolean; uuid: string }>(`
    SELECT id, is_staff, is_active, uuid FROM users_customuser WHERE id = $1 FOR ${mode}
  `, [id]);
  if (!rows[0]?.is_active) throw new Response("Unauthorized", { status: 401 });
  if (!rows[0].is_staff) throw new Response("Staff access required", { status: 403 });
  return rows[0];
}

async function staffAccount(request: Request) {
  const account = await requireCurrentAccount(request);
  if (!account.is_staff) throw new Response("Staff access required", { status: 403 });
  return account;
}

export async function listStaffReports(request: Request, page: number) {
  if (!Number.isSafeInteger(page) || page < 1) throw new Response("Page not found", { status: 404 });
  const account = await staffAccount(request);
  return transaction(async (client) => {
    await lockStaff(client, account.id);
    const counted = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM moderation_contentreport",
    );
    const count = counted.rows[0].count;
    const pageCount = Math.max(1, Math.ceil(count / 20));
    if (page > pageCount) throw new Response("Page not found", { status: 404 });
    const { rows } = await client.query<{
      id: string; content_type_id: string; object_id: number; app_label: string; model: string;
      reason_id: string; reason_name: string; reason_description: string;
      description: string; reported_at: Date; reviewed_at: Date | null;
      verdict: string; verdict_note: string; action_taken: boolean;
      reporter_id: string | null; reporter_name: string | null;
      reviewer_id: string | null; reviewer_name: string | null;
      post_title: string | null; comment_content: string | null; target_username: string | null;
    }>(`
      SELECT r.id, r.content_type_id, r.object_id, ct.app_label, ct.model,
             reason.id AS reason_id, reason.name AS reason_name,
             reason.description AS reason_description, r.description,
             r.reported_at, r.reviewed_at, r.verdict, r.verdict_note, r.action_taken,
             reporter.id AS reporter_id, reporter.username AS reporter_name,
             reviewer.id AS reviewer_id, reviewer.username AS reviewer_name,
             post.title AS post_title, comment.content AS comment_content,
             target_user.username AS target_username
      FROM moderation_contentreport r
      JOIN django_content_type ct ON ct.id = r.content_type_id
      JOIN moderation_reportreason reason ON reason.id = r.reason_id
      LEFT JOIN users_customuser reporter ON reporter.id = r.reporter_id
      LEFT JOIN users_customuser reviewer ON reviewer.id = r.reviewed_by_id
      LEFT JOIN blog_blogpost post ON ct.app_label = 'blog' AND ct.model = 'blogpost' AND post.id = r.object_id
      LEFT JOIN blog_comment comment ON ct.app_label = 'blog' AND ct.model = 'comment' AND comment.id = r.object_id
      LEFT JOIN users_customuser target_user ON ct.app_label = 'users' AND ct.model = 'customuser'
                                                AND target_user.id = r.object_id
      ORDER BY r.reported_at DESC, r.id DESC LIMIT 20 OFFSET $1
    `, [(page - 1) * 20]);
    return {
      count, page_count: pageCount, next: page < pageCount ? page + 1 : null,
      previous: page > 1 ? page - 1 : null,
      results: rows.map((row) => {
        const kind: TargetKind = row.app_label === "blog" && row.model === "blogpost" ? "post" :
          row.app_label === "blog" && row.model === "comment" ? "comment" :
          row.app_label === "users" && row.model === "customuser" ? "user" : "unknown";
        const display = kind === "post" ? row.post_title : kind === "comment" ?
          row.comment_content?.slice(0, 160) : kind === "user" ? row.target_username : null;
        return {
          id: dbId(row.id), content_type: dbId(row.content_type_id),
          content_type_str: kind === "unknown" ? row.model : kind,
          target_kind: kind, object_id: row.object_id,
          reason: { id: dbId(row.reason_id), name: row.reason_name, description: row.reason_description },
          description: row.description, reported_at: row.reported_at.toISOString(),
          reported_content_str: display || `${row.model} #${row.object_id} (deleted)`,
          reporter: row.reporter_id ? { id: dbId(row.reporter_id), username: row.reporter_name || "deleted user" } : null,
          reviewed_at: row.reviewed_at?.toISOString() || null,
          reviewed_by: row.reviewer_id ? { id: dbId(row.reviewer_id), username: row.reviewer_name || "deleted user" } : null,
          verdict: row.verdict, verdict_note: row.verdict_note, action_taken: row.action_taken,
        };
      }),
    };
  });
}

export async function listStaffReasons(request: Request) {
  const account = await staffAccount(request);
  return transaction(async (client) => {
    await lockStaff(client, account.id);
    const { rows } = await client.query<{
      id: string; name: string; description: string; is_active: boolean; report_count: number;
    }>(`
      SELECT reason.id, reason.name, reason.description, reason.is_active,
             count(report.id)::int AS report_count
      FROM moderation_reportreason reason
      LEFT JOIN moderation_contentreport report ON report.reason_id = reason.id
      GROUP BY reason.id ORDER BY reason.name, reason.id
    `);
    return rows.map((row) => ({ id: dbId(row.id), name: row.name,
      description: row.description, is_active: row.is_active, report_count: row.report_count }));
  });
}

export async function saveReason(request: Request, input: Record<string, unknown>, rawId?: string) {
  const account = await staffAccount(request);
  const id = rawId ? parseId(rawId, "Reason") : null;
  const values = validateReason(input, id === null);
  return transaction(async (client) => {
    await lockStaff(client, account.id);
    const existing = id === null ? null : await client.query<{
      id: string; name: string; description: string; is_active: boolean;
    }>("SELECT id, name, description, is_active FROM moderation_reportreason WHERE id = $1 FOR UPDATE", [id]);
    if (id !== null && !existing?.rows[0]) throw new Response("Reason not found", { status: 404 });
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`report-reason:${values.name.toLowerCase()}`]);
    const duplicate = await client.query<{ id: string; description: string; is_active: boolean; created_by_id: string | null }>(`
      SELECT id, description, is_active, created_by_id FROM moderation_reportreason
      WHERE lower(name) = lower($1) AND ($2::bigint IS NULL OR id <> $2) LIMIT 1
    `, [values.name, id]);
    if (duplicate.rows[0]) {
      const row = duplicate.rows[0];
      if (id === null && row.description === values.description && row.is_active === values.isActive &&
          row.created_by_id === String(account.id)) {
        return { success: true, reason_id: dbId(row.id), duplicate: true };
      }
      throw new ModerationInputError({ name: "A reason with this name already exists" }, 409);
    }
    if (id === null) {
      const inserted = await client.query<{ id: string }>(`
        INSERT INTO moderation_reportreason
          (name, description, is_active, created_at, last_modified_at, created_by_id, last_modified_by_id)
        VALUES ($1, $2, $3, now(), now(), $4, $4) RETURNING id
      `, [values.name, values.description, values.isActive, account.id]);
      const reasonId = dbId(inserted.rows[0].id);
      await client.query(`
        INSERT INTO moderation_moderationaction
          (action_type, performed_at, previous_state, new_state, notes, performed_by_id, report_id, report_reason_id)
        VALUES ('reason_created', now(), NULL, $1::jsonb, '', $2, NULL, $3)
      `, [JSON.stringify(values), account.id, reasonId]);
      return { success: true, reason_id: reasonId, duplicate: false };
    }
    const old = existing!.rows[0];
    if (old.name === values.name && old.description === values.description && old.is_active === values.isActive) {
      return { success: true, reason_id: id, duplicate: true };
    }
    await client.query(`
      UPDATE moderation_reportreason SET name = $2, description = $3, is_active = $4,
        last_modified_at = now(), last_modified_by_id = $5 WHERE id = $1
    `, [id, values.name, values.description, values.isActive, account.id]);
    await client.query(`
      INSERT INTO moderation_moderationaction
        (action_type, performed_at, previous_state, new_state, notes, performed_by_id, report_id, report_reason_id)
      VALUES ($1, now(), $2::jsonb, $3::jsonb, '', $4, NULL, $5)
    `, [old.is_active && !values.isActive ? "reason_deactivated" : "reason_modified",
      JSON.stringify({ name: old.name, description: old.description, is_active: old.is_active }),
      JSON.stringify({ name: values.name, description: values.description, is_active: values.isActive }),
      account.id, id]);
    return { success: true, reason_id: id, duplicate: false };
  });
}

type ReportRow = { id: string; content_type_id: string; object_id: number;
  verdict: string; action_taken: boolean; reason_id: string };

async function targetKind(client: PoolClient, contentTypeId: string): Promise<TargetKind> {
  const { rows } = await client.query<{ app_label: string; model: string }>(`
    SELECT app_label, model FROM django_content_type WHERE id = $1
  `, [contentTypeId]);
  const type = rows[0];
  if (type?.app_label === "blog" && type.model === "blogpost") return "post";
  if (type?.app_label === "blog" && type.model === "comment") return "comment";
  if (type?.app_label === "users" && type.model === "customuser") return "user";
  return "unknown";
}

async function targetOwner(client: PoolClient, kind: TargetKind, objectId: number) {
  if (kind === "user") return objectId;
  if (kind === "unknown") return null;
  const table = kind === "post" ? "blog_blogpost" : "blog_comment";
  const { rows } = await client.query<{ author_id: string }>(`
    SELECT author_id FROM ${table} WHERE id = $1
  `, [objectId]);
  return rows[0] ? dbId(rows[0].author_id) : null;
}

async function lockTarget(client: PoolClient, kind: TargetKind, objectId: number, ownerId: number | null) {
  if (kind === "user") {
    return ownerId === objectId ? { kind, hidden: false } : null;
  }
  if (kind === "post") {
    const { rows } = await client.query<{ author_id: string; hidden: boolean }>(`
      SELECT author_id, hidden FROM blog_blogpost WHERE id = $1 FOR UPDATE
    `, [objectId]);
    return rows[0] && dbId(rows[0].author_id) === ownerId ? { kind, hidden: rows[0].hidden } : null;
  }
  if (kind === "comment") {
    const location = await client.query<{ blog_post_id: string }>(`
      SELECT blog_post_id FROM blog_comment WHERE id = $1
    `, [objectId]);
    if (!location.rows[0]) return null;
    const post = await client.query("SELECT id FROM blog_blogpost WHERE id = $1 FOR SHARE", [location.rows[0].blog_post_id]);
    if (!post.rows[0]) return null;
    const { rows } = await client.query<{ author_id: string; hidden: boolean; blog_post_id: string }>(`
      SELECT author_id, hidden, blog_post_id FROM blog_comment WHERE id = $1 FOR UPDATE
    `, [objectId]);
    return rows[0] && dbId(rows[0].author_id) === ownerId &&
      rows[0].blog_post_id === location.rows[0].blog_post_id ? { kind, hidden: rows[0].hidden } : null;
  }
  return null;
}

export async function reviewReport(request: Request, rawId: string, input: Record<string, unknown>) {
  const account = await staffAccount(request);
  const reportId = parseId(rawId, "Report");
  const { verdict, note, key } = validateReview(input);
  const hash = createHash("sha256").update(JSON.stringify({ reportId, verdict, note })).digest("hex");
  return transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [
      `review-key:${account.id}`, key,
    ]);
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [
      "review-report", String(reportId),
    ]);
    const preview = await client.query<ReportRow>(`
      SELECT id, content_type_id, object_id, verdict, action_taken, reason_id
      FROM moderation_contentreport WHERE id = $1
    `, [reportId]);
    if (!preview.rows[0]) throw new Response("Report not found", { status: 404 });
    const kind = await targetKind(client, preview.rows[0].content_type_id);
    const ownerId = await targetOwner(client, kind, preview.rows[0].object_id);
    const userIds = [...new Set([account.id, ownerId].filter((id): id is number => id !== null))].sort((a, b) => a - b);
    const lockedUsers = new Map<number, { id: string; uuid: string; is_active: boolean; is_staff: boolean }>();
    for (const id of userIds) {
      const { rows } = await client.query<{ id: string; uuid: string; is_active: boolean; is_staff: boolean }>(`
        SELECT id, uuid, is_active, is_staff FROM users_customuser WHERE id = $1 FOR UPDATE
      `, [id]);
      if (rows[0]) lockedUsers.set(id, rows[0]);
    }
    const reviewer = lockedUsers.get(account.id);
    if (!reviewer?.is_active) throw new Response("Unauthorized", { status: 401 });
    if (!reviewer.is_staff) throw new Response("Staff access required", { status: 403 });
    const saved = await client.query<{ request_hash: string; result: {
      success: true; report_id: number; verdict: Verdict; action_taken: boolean; reviewed_at: string;
    } }>(`
      SELECT request_hash, result FROM content_moderation_review_receipt
      WHERE reviewer_id = $1 AND idempotency_key = $2
    `, [account.id, key]);
    if (saved.rows[0]) {
      if (saved.rows[0].request_hash !== hash) {
        throw new ModerationInputError({ idempotency_key: "Key already used for a different review" }, 409);
      }
      return saved.rows[0].result;
    }
    const report = await client.query<ReportRow>(`
      SELECT id, content_type_id, object_id, verdict, action_taken, reason_id
      FROM moderation_contentreport WHERE id = $1 FOR UPDATE
    `, [reportId]);
    const row = report.rows[0];
    if (!row) throw new Response("Report not found", { status: 404 });
    if (row.verdict !== "pending") throw new Response("Report already reviewed", { status: 409 });
    if (row.content_type_id !== preview.rows[0].content_type_id ||
        row.object_id !== preview.rows[0].object_id) {
      throw new Response("Report target changed", { status: 409 });
    }
    if (kind === "user" && verdict === "upheld_hidden") {
      throw new ModerationInputError({ verdict: "A user account cannot be hidden; choose warning or ban" });
    }
    if (verdict !== "rejected" && kind === "unknown") {
      throw new ModerationInputError({ verdict: "Unsupported report target" });
    }
    const target = await lockTarget(client, kind, row.object_id, ownerId);
    if (verdict !== "rejected" && (!target || ownerId === null || !lockedUsers.has(ownerId))) {
      throw new Response("Reported target no longer exists", { status: 409 });
    }
    const reason = await client.query<{ name: string }>(`
      SELECT name FROM moderation_reportreason WHERE id = $1 FOR SHARE
    `, [row.reason_id]);
    if (!reason.rows[0]) throw new Error("Report reason is missing");
    let actionType: string | null = null;
    let previousState: Record<string, unknown> | null = null;
    let newState: Record<string, unknown> | null = null;
    if (verdict === "upheld_hidden") {
      const table = kind === "post" ? "blog_blogpost" : "blog_comment";
      await client.query(`UPDATE ${table} SET hidden = true WHERE id = $1`, [row.object_id]);
      if (kind === "comment") {
        await client.query(`DELETE FROM notifications_notification
          WHERE content_type_id = $1 AND object_id = $2`, [row.content_type_id, row.object_id]);
        await client.query("DELETE FROM mail_outbox WHERE dedupe_key LIKE $1 AND delivered_at IS NULL",
          [`comment:${row.object_id}:%`]);
      }
      actionType = "content_hidden";
      previousState = { hidden: target!.hidden };
      newState = { hidden: true };
    } else if (verdict === "upheld_warning") {
      await client.query(`
        INSERT INTO moderation_userwarning
          (user_id, issued_by_id, reason, report_id, issued_at, acknowledged)
        VALUES ($1, $2, $3, $4, now(), false)
      `, [ownerId, account.id, reason.rows[0].name, reportId]);
      actionType = "content_warned";
      previousState = { warning_issued: false };
      newState = { warning_issued: true, user_id: ownerId };
    } else if (verdict === "upheld_banned") {
      const owner = lockedUsers.get(ownerId!)!;
      await client.query("UPDATE users_customuser SET is_active = false WHERE id = $1", [ownerId]);
      await client.query('DELETE FROM "session" WHERE "userId" = $1', [String(owner.uuid)]);
      actionType = "content_banned";
      previousState = { is_active: owner.is_active };
      newState = { is_active: false, user_id: ownerId };
    }
    const updated = await client.query<{ reviewed_at: Date }>(`
      UPDATE moderation_contentreport SET verdict = $2, verdict_note = $3,
        reviewed_at = now(), reviewed_by_id = $4, action_taken = $5
      WHERE id = $1 RETURNING reviewed_at
    `, [reportId, verdict, note, account.id, verdict !== "rejected"]);
    if (actionType) {
      await client.query(`
        INSERT INTO moderation_moderationaction
          (action_type, performed_at, previous_state, new_state, notes, performed_by_id, report_id, report_reason_id)
        VALUES ($1, now(), $2::jsonb, $3::jsonb, $4, $5, $6, NULL)
      `, [actionType, JSON.stringify(previousState), JSON.stringify(newState), note, account.id, reportId]);
      const affected = await client.query<{
        email: string; username: string; inapp_system: boolean;
      }>(`SELECT u.email, u.username, COALESCE(p.inapp_system, true) AS inapp_system
        FROM users_customuser u
        LEFT JOIN notifications_notificationpreference p ON p.user_id = u.id
        WHERE u.id = $1`, [ownerId]);
      const user = affected.rows[0];
      if (user) {
        const action = verdict === "upheld_hidden" ? "hidden" :
          verdict === "upheld_warning" ? "warning issued" : "account suspended";
        const title = await siteTitle(client);
        const message = `A moderation review resulted in: ${action}. Reason: ${reason.rows[0].name}.`;
        let notificationId: number | null = null;
        if (user.inapp_system) {
          const inserted = await client.query<{ id: string }>(`INSERT INTO notifications_notification
            (recipient_id, actor_id, notification_type, title, message,
             content_type_id, object_id, is_read, created_at, email_sent, push_sent, extra_data)
            VALUES ($1, NULL, 'content_moderated', 'Moderation action', $2,
              NULL, NULL, false, now(), false, false, $3::jsonb)
            RETURNING id`,
          [ownerId, message, JSON.stringify({ report_id: reportId, verdict })]);
          notificationId = Number(inserted.rows[0].id);
        }
        if (user.email) await enqueueMail(client, {
          key: `moderation:report:${reportId}`, to: user.email,
          recipientUserId: ownerId!, notificationId,
          cancelOnNotificationDelete: false,
          subject: `Content Moderation Action - ${title}`,
          body: `Hello ${user.username},\n\n${message}${note ? `\nStaff note: ${note}` : ""}\n\nContact the site staff if you need help.`,
        });
      }
    }
    await client.query(`
      INSERT INTO moderation_moderationaction
        (action_type, performed_at, previous_state, new_state, notes, performed_by_id, report_id, report_reason_id)
      VALUES ('report_reviewed', now(), $1::jsonb, $2::jsonb, $3, $4, $5, NULL)
    `, [JSON.stringify({ verdict: "pending", action_taken: false }),
      JSON.stringify({ verdict, action_taken: verdict !== "rejected" }), note, account.id, reportId]);
    const result = { success: true as const, report_id: reportId, verdict,
      action_taken: verdict !== "rejected", reviewed_at: updated.rows[0].reviewed_at.toISOString() };
    await client.query(`
      INSERT INTO content_moderation_review_receipt (reviewer_id, idempotency_key, request_hash, result)
      VALUES ($1, $2, $3, $4::jsonb)
    `, [account.id, key, hash, JSON.stringify(result)]);
    return result;
  });
}
