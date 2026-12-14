import type { PoolClient } from "pg";
import slugify from "slugify";
import { requireCurrentAccount } from "../auth/account.server";
import { getReadyAuth } from "../auth/auth.server";
import { dbId, mediaUrl } from "./posts.server";

const PAGE_SIZE = 20;
const BOOLEAN_PREFERENCES = [
  "email_comments", "email_follows", "email_likes", "email_system", "email_digest",
  "inapp_comments", "inapp_follows", "inapp_likes", "inapp_system",
  "push_comments", "push_follows", "push_likes", "push_system",
] as const;
const DEFAULT_TRUE = new Set([
  "email_comments", "email_follows", "email_system", "email_digest",
  "inapp_comments", "inapp_follows", "inapp_likes", "inapp_system",
]);

export type NotificationItem = {
  id: number; title: string; message: string; notification_type: string;
  notification_type_display: string; actor: { id: number; username: string; image: string | null } | null;
  actor_display_name: string; is_read: boolean; created_at: string; read_at: string | null;
  content_url: string | null; extra_data: Record<string, unknown>; time_since: string;
};
export type NotificationPreferences = Record<(typeof BOOLEAN_PREFERENCES)[number], boolean> & {
  digest_frequency: "daily" | "weekly" | "monthly" | "never";
};

export class NotificationInputError extends Error {
  constructor(public fields: Record<string, string>, public status = 400) {
    super("Invalid notification input");
  }
}

function parseId(raw: string) {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Response("Notification not found", { status: 404 });
  }
  return Number(raw);
}

function parseQuery(url: URL) {
  const rawPage = url.searchParams.get("page") || "1";
  const rawSize = url.searchParams.get("page_size") || String(PAGE_SIZE);
  const page = /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : NaN;
  const size = /^[1-9]\d*$/.test(rawSize) ? Number(rawSize) : NaN;
  if (!Number.isSafeInteger(page) || !Number.isSafeInteger(size) || size > 100) {
    throw new Response("Invalid notification page", { status: 400 });
  }
  const unread = url.searchParams.get("unread_only");
  if (unread !== null && unread !== "true" && unread !== "false") {
    throw new Response("Invalid unread filter", { status: 400 });
  }
  const type = url.searchParams.get("notification_type") || null;
  if (type !== null && (type.length > 50 || !/^[a-z_]+$/.test(type))) {
    throw new Response("Invalid notification type", { status: 400 });
  }
  return { page, size, unreadOnly: unread === "true", type };
}

function timeSince(created: Date) {
  const seconds = Math.max(0, Math.floor((Date.now() - created.getTime()) / 1000));
  if (seconds < 60) return "Just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  if (days < 30) {
    const weeks = Math.floor(days / 7);
    return `${weeks} week${weeks === 1 ? "" : "s"} ago`;
  }
  const months = Math.floor(days / 30);
  return `${months} month${months === 1 ? "" : "s"} ago`;
}

const TYPE_LABELS: Record<string, string> = {
  comment_on_post: "Comment on Post", reply_to_comment: "Reply to Comment",
  comment_liked: "Comment Liked", new_follower: "New Follower",
  followed_user_posted: "Followed User Posted", post_liked: "Post Liked",
  post_shared: "Post Shared", password_changed: "Password Changed",
  security_alert: "Security Alert", content_moderated: "Content Moderated",
  weekly_digest: "Weekly Digest", subscription_post: "Subscription Post",
};

function postUrl(id: number | null, title: string | null) {
  if (id === null || !title) return null;
  const slug = slugify(title, { lower: true, strict: true, locale: "vi", trim: true });
  return `/blog/posts/${id}/${slug}`;
}

export async function listNotifications(request: Request) {
  const { page, size, unreadOnly, type } = parseQuery(new URL(request.url));
  const account = await requireCurrentAccount(request);
  const { pool } = await getReadyAuth();
  const where = `recipient_id = $1 AND ($2::boolean = false OR is_read = false)
                 AND ($3::text IS NULL OR notification_type = $3)`;
  const count = await pool.query<{ count: number }>(`
    SELECT count(*)::int AS count FROM notifications_notification WHERE ${where}
  `, [account.id, unreadOnly, type]);
  const total = count.rows[0].count;
  const pages = Math.max(1, Math.ceil(total / size));
  if (page > pages) throw new Response("Notification page not found", { status: 404 });
  const { rows } = await pool.query<{
    id: string; title: string; message: string; notification_type: string;
    is_read: boolean; created_at: Date; read_at: Date | null; extra_data: Record<string, unknown>;
    actor_id: string | null; actor_username: string | null; actor_image: string | null;
    app_label: string | null; model: string | null; object_id: number | null;
    post_title: string | null; post_id: string | null;
  }>(`
    SELECT n.id, n.title, n.message, n.notification_type, n.is_read, n.created_at,
           n.read_at, n.extra_data, n.object_id, actor.id AS actor_id,
           actor.username AS actor_username, actor_profile.image AS actor_image,
           ct.app_label, ct.model,
           COALESCE(post.id, comment_post.id) AS post_id,
           COALESCE(post.title, comment_post.title) AS post_title
    FROM notifications_notification n
    LEFT JOIN users_customuser actor ON actor.id = n.actor_id
    LEFT JOIN users_profile actor_profile ON actor_profile.user_id = actor.id
    LEFT JOIN django_content_type ct ON ct.id = n.content_type_id
    LEFT JOIN blog_blogpost post ON ct.app_label = 'blog' AND ct.model = 'blogpost' AND post.id = n.object_id
    LEFT JOIN blog_comment comment ON ct.app_label = 'blog' AND ct.model = 'comment' AND comment.id = n.object_id
    LEFT JOIN blog_blogpost comment_post ON comment_post.id = comment.blog_post_id
    WHERE n.${where}
    ORDER BY n.created_at DESC, n.id DESC LIMIT $4 OFFSET $5
  `, [account.id, unreadOnly, type, size, (page - 1) * size]);
  const results: NotificationItem[] = rows.map((row) => ({
    id: dbId(row.id), title: row.title, message: row.message,
    notification_type: row.notification_type,
    notification_type_display: TYPE_LABELS[row.notification_type] || row.notification_type,
    actor: row.actor_id ? { id: dbId(row.actor_id), username: row.actor_username || "deleted user",
      image: mediaUrl(row.actor_image) } : null,
    actor_display_name: row.actor_username || "System",
    is_read: row.is_read, created_at: row.created_at.toISOString(),
    read_at: row.read_at?.toISOString() || null,
    content_url: row.notification_type === "new_follower" && row.actor_username ?
      `/users/${encodeURIComponent(row.actor_username)}` :
      row.app_label === "blog" && ["blogpost", "comment"].includes(row.model || "") ?
        postUrl(row.post_id ? dbId(row.post_id) : null, row.post_title) : null,
    extra_data: row.extra_data || {}, time_since: timeSince(row.created_at),
  }));
  return { count: total, next: page < pages ? page + 1 : null,
    previous: page > 1 ? page - 1 : null, page_count: pages, results };
}

export async function notificationStats(request: Request) {
  const account = await requireCurrentAccount(request);
  const { pool } = await getReadyAuth();
  const [counts, types] = await Promise.all([
    pool.query<{ total_count: number; unread_count: number; recent_count: number }>(`
      SELECT count(*)::int AS total_count,
             count(*) FILTER (WHERE is_read = false)::int AS unread_count,
             count(*) FILTER (WHERE created_at >= now() - interval '24 hours')::int AS recent_count
      FROM notifications_notification WHERE recipient_id = $1
    `, [account.id]),
    pool.query<{ notification_type: string; count: number }>(`
      SELECT notification_type, count(*)::int AS count FROM notifications_notification
      WHERE recipient_id = $1 GROUP BY notification_type ORDER BY count DESC, notification_type
    `, [account.id]),
  ]);
  const row = counts.rows[0];
  return { ...row, read_count: row.total_count - row.unread_count,
    by_type: Object.fromEntries(types.rows.map((item) => [item.notification_type, item.count])) };
}

export async function notificationUnreadCount(request: Request) {
  const account = await requireCurrentAccount(request);
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query<{ unread_count: number }>(`
    SELECT count(*)::int AS unread_count FROM notifications_notification
    WHERE recipient_id = $1 AND is_read = false
  `, [account.id]);
  return rows[0];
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

async function lockAccount(client: PoolClient, id: number) {
  const { rows } = await client.query<{ is_active: boolean }>(
    "SELECT is_active FROM users_customuser WHERE id = $1 FOR SHARE", [id],
  );
  if (!rows[0]?.is_active) throw new Response("Unauthorized", { status: 401 });
}

export async function changeNotification(request: Request, rawId: string,
  method: "PATCH" | "DELETE", input: Record<string, unknown>) {
  const id = parseId(rawId);
  const account = await requireCurrentAccount(request);
  if (method === "PATCH") {
    if (Object.keys(input).some((key) => key !== "is_read") || typeof input.is_read !== "boolean") {
      throw new NotificationInputError({ is_read: "Choose read or unread" });
    }
  } else if (Object.keys(input).length) {
    throw new NotificationInputError({ body: "No fields are accepted for deletion" });
  }
  return transaction(async (client) => {
    await lockAccount(client, account.id);
    const selected = await client.query<{ id: string; is_read: boolean }>(`
      SELECT id, is_read FROM notifications_notification
      WHERE id = $1 AND recipient_id = $2 FOR UPDATE
    `, [id, account.id]);
    if (!selected.rows[0]) throw new Response("Notification not found", { status: 404 });
    if (method === "DELETE") {
      await client.query("DELETE FROM notifications_notification WHERE id = $1", [id]);
      return { success: true, deleted_count: 1 };
    }
    const isRead = input.is_read as boolean;
    const changed = await client.query<{ read_at: Date | null }>(`
      UPDATE notifications_notification SET is_read = $2,
        read_at = CASE WHEN $2 THEN COALESCE(read_at, now()) ELSE NULL END
      WHERE id = $1 RETURNING read_at
    `, [id, isRead]);
    return { success: true, id, is_read: isRead,
      read_at: changed.rows[0].read_at?.toISOString() || null };
  });
}

export async function bulkNotifications(request: Request, method: "POST" | "DELETE",
  input: Record<string, unknown>) {
  const account = await requireCurrentAccount(request);
  const fields: Record<string, string> = {};
  if (method === "POST") {
    for (const key of Object.keys(input)) if (key !== "notification_ids") fields[key] = "Field is not allowed";
    if (input.notification_ids !== undefined &&
        (!Array.isArray(input.notification_ids) || input.notification_ids.length > 100 ||
         input.notification_ids.some((id) => !Number.isSafeInteger(id) || id < 1))) {
      fields.notification_ids = "Choose at most 100 notification IDs";
    }
  } else if (Object.keys(input).some((key) => key !== "scope") ||
             typeof input.scope !== "string" || !["all", "read"].includes(input.scope)) {
    fields.scope = "Choose all or read notifications";
  }
  if (Object.keys(fields).length) throw new NotificationInputError(fields);
  return transaction(async (client) => {
    await lockAccount(client, account.id);
    if (method === "POST") {
      const ids = input.notification_ids as number[] | undefined;
      const changed = await client.query(`
        UPDATE notifications_notification SET is_read = true, read_at = now()
        WHERE recipient_id = $1 AND is_read = false AND ($2::bigint[] IS NULL OR id = ANY($2))
      `, [account.id, ids || null]);
      return { success: true, updated_count: changed.rowCount || 0 };
    }
    const deleted = await client.query(`
      DELETE FROM notifications_notification
      WHERE recipient_id = $1 AND ($2::text = 'all' OR is_read = true)
    `, [account.id, input.scope]);
    return { success: true, deleted_count: deleted.rowCount || 0 };
  });
}

const PREF_COLUMNS = [...BOOLEAN_PREFERENCES, "digest_frequency"];
const DEFAULT_PREFS = [...BOOLEAN_PREFERENCES.map((key) => DEFAULT_TRUE.has(key)), "weekly"];

async function ensurePreferences(client: PoolClient, id: number) {
  await client.query(`
    INSERT INTO notifications_notificationpreference
      (user_id, ${PREF_COLUMNS.join(", ")}, created_at, updated_at)
    VALUES ($1, ${DEFAULT_PREFS.map((_, index) => `$${index + 2}`).join(", ")}, now(), now())
    ON CONFLICT (user_id) DO NOTHING
  `, [id, ...DEFAULT_PREFS]);
}

function serializedPreferences(row: Record<string, unknown>): NotificationPreferences {
  return Object.fromEntries(PREF_COLUMNS.map((key) => [key, row[key]])) as NotificationPreferences;
}

export async function getNotificationPreferences(request: Request) {
  const account = await requireCurrentAccount(request);
  return transaction(async (client) => {
    await lockAccount(client, account.id);
    await ensurePreferences(client, account.id);
    const { rows } = await client.query<Record<string, unknown>>(`
      SELECT ${PREF_COLUMNS.join(", ")} FROM notifications_notificationpreference WHERE user_id = $1
    `, [account.id]);
    return serializedPreferences(rows[0]);
  });
}

export async function saveNotificationPreferences(request: Request, input: Record<string, unknown>) {
  const account = await requireCurrentAccount(request);
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (BOOLEAN_PREFERENCES.includes(key as (typeof BOOLEAN_PREFERENCES)[number])) {
      if (typeof value !== "boolean") fields[key] = "Choose enabled or disabled";
    } else if (key === "digest_frequency") {
      if (typeof value !== "string" || !["daily", "weekly", "monthly", "never"].includes(value)) {
        fields[key] = "Choose a valid digest frequency";
      }
    } else fields[key] = "Field is not allowed";
  }
  if (!Object.keys(input).length) fields.body = "Choose a preference to change";
  if (Object.keys(fields).length) throw new NotificationInputError(fields);
  return transaction(async (client) => {
    await lockAccount(client, account.id);
    await ensurePreferences(client, account.id);
    const keys = Object.keys(input);
    const updated = await client.query<Record<string, unknown>>(`
      UPDATE notifications_notificationpreference SET
        ${keys.map((key, index) => `${key} = $${index + 2}`).join(", ")}, updated_at = now()
      WHERE user_id = $1 RETURNING ${PREF_COLUMNS.join(", ")}
    `, [account.id, ...keys.map((key) => input[key])]);
    return serializedPreferences(updated.rows[0]);
  });
}
