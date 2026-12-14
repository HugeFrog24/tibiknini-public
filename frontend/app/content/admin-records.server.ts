import { adminTransaction, lockSuperuser, superuserAccount } from "./admin-access.server";

const PAGE_SIZE = 25;

type View = {
  title: string;
  from: string;
  alias: string;
  list: string;
  detail: string;
  search: string;
  columns: string[];
};

// Every SQL fragment is fixed here. URL parameters are used only as query values.
const views: Record<string, View> = {
  posts: {
    title: "Posts", from: "blog_blogpost p LEFT JOIN users_customuser author ON author.id = p.author_id",
    alias: "p", list: "p.id, p.title, author.username AS author, p.author_id, p.is_draft, p.hidden, p.pub_date",
    detail: "p.*, author.username AS author", search: "p.title ILIKE '%' || $1 || '%' OR author.username ILIKE '%' || $1 || '%'",
    columns: ["id", "title", "author", "is_draft", "hidden", "pub_date"],
  },
  likes: {
    title: "Likes", from: "blog_like l LEFT JOIN users_customuser actor ON actor.id = l.user_id LEFT JOIN blog_blogpost post ON post.id = l.post_id",
    alias: "l", list: "l.id, actor.username AS username, l.user_id, post.title AS post_title, l.post_id, l.created",
    detail: "l.*, actor.username AS username, post.title AS post_title",
    search: "actor.username ILIKE '%' || $1 || '%' OR post.title ILIKE '%' || $1 || '%'",
    columns: ["id", "username", "post_title", "created"],
  },
  follows: {
    title: "Follows", from: "users_follow f LEFT JOIN users_customuser follower ON follower.id = f.follower_id LEFT JOIN users_customuser following ON following.id = f.following_id",
    alias: "f", list: "f.id, follower.username AS follower, f.follower_id, following.username AS following, f.following_id, f.created_at",
    detail: "f.*, follower.username AS follower, following.username AS following",
    search: "follower.username ILIKE '%' || $1 || '%' OR following.username ILIKE '%' || $1 || '%'",
    columns: ["id", "follower", "following", "created_at"],
  },
  profiles: {
    title: "Profiles", from: "users_profile p JOIN users_customuser person ON person.id = p.user_id",
    alias: "p", list: "p.id, person.username, p.user_id, p.bio, p.image",
    detail: "p.*, person.username", search: "person.username ILIKE '%' || $1 || '%' OR p.bio ILIKE '%' || $1 || '%'",
    columns: ["id", "username", "bio", "image"],
  },
  notifications: {
    title: "Notifications", from: "notifications_notification n LEFT JOIN users_customuser recipient ON recipient.id = n.recipient_id LEFT JOIN users_customuser actor ON actor.id = n.actor_id",
    alias: "n", list: "n.id, n.title, n.notification_type, recipient.username AS recipient, n.recipient_id, actor.username AS actor, n.actor_id, n.is_read, n.email_sent, n.created_at",
    detail: "n.*, recipient.username AS recipient, actor.username AS actor",
    search: "n.title ILIKE '%' || $1 || '%' OR recipient.username ILIKE '%' || $1 || '%' OR actor.username ILIKE '%' || $1 || '%'",
    columns: ["id", "title", "notification_type", "recipient", "is_read", "email_sent", "created_at"],
  },
  preferences: {
    title: "Notification preferences", from: "notifications_notificationpreference p JOIN users_customuser person ON person.id = p.user_id",
    alias: "p", list: "p.id, person.username, p.user_id, p.email_comments, p.email_follows, p.email_likes, p.email_system, p.digest_frequency, p.updated_at",
    detail: "p.*, person.username", search: "person.username ILIKE '%' || $1 || '%' OR person.email ILIKE '%' || $1 || '%'",
    columns: ["id", "username", "email_comments", "email_follows", "email_likes", "email_system", "digest_frequency", "updated_at"],
  },
  warnings: {
    title: "User warnings", from: "moderation_userwarning w LEFT JOIN users_customuser person ON person.id = w.user_id LEFT JOIN users_customuser issuer ON issuer.id = w.issued_by_id",
    alias: "w", list: "w.id, person.username, w.user_id, w.reason, issuer.username AS issued_by, w.issued_by_id, w.issued_at, w.acknowledged, w.report_id",
    detail: "w.*, person.username, issuer.username AS issued_by",
    search: "person.username ILIKE '%' || $1 || '%' OR w.reason ILIKE '%' || $1 || '%'",
    columns: ["id", "username", "reason", "issued_by", "issued_at", "acknowledged"],
  },
  actions: {
    title: "Moderation actions", from: "moderation_moderationaction a LEFT JOIN users_customuser actor ON actor.id = a.performed_by_id",
    alias: "a", list: "a.id, a.action_type, actor.username AS performed_by, a.performed_by_id, a.report_id, a.report_reason_id, a.notes, a.performed_at",
    detail: "a.*, actor.username AS performed_by",
    search: "a.notes ILIKE '%' || $1 || '%' OR actor.username ILIKE '%' || $1 || '%' OR a.action_type ILIKE '%' || $1 || '%'",
    columns: ["id", "action_type", "performed_by", "report_id", "notes", "performed_at"],
  },
  analyses: {
    title: "Content analyses", from: "moderation_contentanalysisresult a JOIN django_content_type type ON type.id = a.content_type_id",
    alias: "a", list: "a.id, type.app_label || '.' || type.model AS content_type, a.object_id, a.severity_score, a.max_severity, a.action_required, a.auto_hidden, a.analyzed_at",
    detail: "a.*, type.app_label || '.' || type.model AS content_type",
    search: "type.app_label || '.' || type.model ILIKE '%' || $1 || '%' OR a.object_id::text = $1",
    columns: ["id", "content_type", "object_id", "severity_score", "max_severity", "auto_hidden", "analyzed_at"],
  },
  audit: {
    title: "Admin audit trail", from: "django_admin_log l JOIN django_content_type type ON type.id = l.content_type_id LEFT JOIN users_customuser actor ON actor.id = l.user_id",
    alias: "l", list: "l.id, l.action_time, actor.username AS performed_by, l.user_id, type.app_label || '.' || type.model AS content_type, l.object_id, l.object_repr, l.action_flag, l.change_message",
    detail: "l.*, actor.username AS performed_by, type.app_label || '.' || type.model AS content_type",
    search: "l.object_repr ILIKE '%' || $1 || '%' OR actor.username ILIKE '%' || $1 || '%' OR l.change_message ILIKE '%' || $1 || '%'",
    columns: ["id", "action_time", "performed_by", "content_type", "object_repr", "action_flag", "change_message"],
  },
  groups: {
    title: "Legacy groups", from: "auth_group g", alias: "g",
    list: `g.id, g.name,
      (SELECT count(*)::int FROM users_customuser_groups ug WHERE ug.group_id = g.id) AS member_count,
      (SELECT count(*)::int FROM auth_group_permissions gp WHERE gp.group_id = g.id) AS permission_count`,
    detail: `g.*,
      (SELECT array_agg(u.username ORDER BY u.username) FROM users_customuser_groups ug
       JOIN users_customuser u ON u.id = ug.customuser_id WHERE ug.group_id = g.id) AS members,
      (SELECT array_agg(ct.app_label || '.' || p.codename ORDER BY ct.app_label, p.codename)
       FROM auth_group_permissions gp JOIN auth_permission p ON p.id = gp.permission_id
       JOIN django_content_type ct ON ct.id = p.content_type_id WHERE gp.group_id = g.id) AS permissions`,
    search: "g.name ILIKE '%' || $1 || '%'",
    columns: ["id", "name", "member_count", "permission_count"],
  },
  "periodic-tasks": {
    title: "Legacy periodic tasks", from: "django_celery_beat_periodictask t", alias: "t",
    list: "t.id, t.name, t.task, t.enabled, t.one_off, t.last_run_at, t.total_run_count, t.date_changed",
    detail: "t.*", search: "t.name ILIKE '%' || $1 || '%' OR t.task ILIKE '%' || $1 || '%'",
    columns: ["id", "name", "task", "enabled", "one_off", "last_run_at", "total_run_count"],
  },
  crontabs: {
    title: "Legacy crontab schedules", from: "django_celery_beat_crontabschedule c", alias: "c",
    list: "c.id, c.minute, c.hour, c.day_of_week, c.day_of_month, c.month_of_year, c.timezone",
    detail: "c.*", search: "c.timezone ILIKE '%' || $1 || '%'",
    columns: ["id", "minute", "hour", "day_of_week", "day_of_month", "month_of_year", "timezone"],
  },
  intervals: {
    title: "Legacy interval schedules", from: "django_celery_beat_intervalschedule i", alias: "i",
    list: "i.id, i.every, i.period", detail: "i.*",
    search: "i.period ILIKE '%' || $1 || '%' OR i.every::text = $1",
    columns: ["id", "every", "period"],
  },
  clocked: {
    title: "Legacy clocked schedules", from: "django_celery_beat_clockedschedule c", alias: "c",
    list: "c.id, c.clocked_time", detail: "c.*",
    search: "c.clocked_time::text ILIKE '%' || $1 || '%'",
    columns: ["id", "clocked_time"],
  },
  solar: {
    title: "Legacy solar schedules", from: "django_celery_beat_solarschedule s", alias: "s",
    list: "s.id, s.event, s.latitude, s.longitude", detail: "s.*",
    search: "s.event ILIKE '%' || $1 || '%'",
    columns: ["id", "event", "latitude", "longitude"],
  },
};

export const recordKinds = Object.entries(views).map(([kind, view]) => ({ kind, title: view.title }));

function viewFor(kind: string) {
  const view = Object.prototype.hasOwnProperty.call(views, kind) ? views[kind] : undefined;
  if (!view) throw new Response("Record view not found", { status: 404 });
  return view;
}

function parseId(raw: string) {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Response("Record not found", { status: 404 });
  }
  return Number(raw);
}

function serializable(row: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key, value instanceof Date ? value.toISOString() : value]));
}

export async function listAdminRecords(request: Request, kind: string, page: number, search: string) {
  const account = await superuserAccount(request);
  const view = viewFor(kind);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) throw new Response("Page not found", { status: 404 });
  if ([...search].length > 100) throw new Response("Search is too long", { status: 400 });
  return adminTransaction(async (client) => {
    await lockSuperuser(client, account.id);
    const where = `($1 = '' OR ${view.search})`;
    const counted = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM ${view.from} WHERE ${where}`, [search]);
    const count = counted.rows[0].count;
    const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));
    if (page > pageCount) throw new Response("Page not found", { status: 404 });
    const { rows } = await client.query<Record<string, unknown>>(
      `SELECT ${view.list} FROM ${view.from} WHERE ${where} ORDER BY ${view.alias}.id DESC LIMIT $2 OFFSET $3`,
      [search, PAGE_SIZE, (page - 1) * PAGE_SIZE]);
    return { kind, title: view.title, columns: view.columns, kinds: recordKinds,
      count, page, page_count: pageCount, search, rows: rows.map(serializable) };
  });
}

export async function getAdminRecord(request: Request, kind: string, rawId: string) {
  const account = await superuserAccount(request);
  const view = viewFor(kind);
  const id = parseId(rawId);
  return adminTransaction(async (client) => {
    await lockSuperuser(client, account.id);
    const { rows } = await client.query<Record<string, unknown>>(
      `SELECT ${view.detail} FROM ${view.from} WHERE ${view.alias}.id = $1`, [id]);
    if (!rows[0]) throw new Response("Record not found", { status: 404 });
    return { kind, title: view.title, id, fields: serializable(rows[0]) };
  });
}
