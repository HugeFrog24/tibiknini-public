import { adminTransaction, lockSuperuser, superuserAccount } from "./admin-access.server";

export async function getAdminMaintenance(request: Request) {
  const account = await superuserAccount(request);
  return adminTransaction(async (client) => {
    await lockSuperuser(client, account.id);
    const report = await client.query<{
      total: number; pending: number; upheld: number; rejected: number;
    }>(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE verdict = 'pending')::int AS pending,
        count(*) FILTER (WHERE verdict LIKE 'upheld%')::int AS upheld,
        count(*) FILTER (WHERE verdict = 'rejected')::int AS rejected
      FROM moderation_contentreport WHERE reported_at >= now() - interval '30 days'`);
    const warning = await client.query<{ total: number }>(`
      SELECT count(*)::int AS total FROM moderation_userwarning
      WHERE issued_at >= now() - interval '30 days'`);
    const outbox = await client.query<{
      pending: number; due: number; retrying: number; leased: number; delivered: number;
      last_delivered: Date | null;
    }>(`SELECT count(*) FILTER (WHERE delivered_at IS NULL)::int AS pending,
        count(*) FILTER (WHERE delivered_at IS NULL AND available_at <= now())::int AS due,
        count(*) FILTER (WHERE delivered_at IS NULL AND attempts > 0)::int AS retrying,
        count(*) FILTER (WHERE delivered_at IS NULL AND leased_until > now())::int AS leased,
        count(*) FILTER (WHERE delivered_at IS NOT NULL)::int AS delivered,
        max(delivered_at) AS last_delivered FROM mail_outbox`);
    const pendingMail = await client.query<{
      id: string; recipient: string; subject: string; attempts: number;
      available_at: Date; last_error: string | null;
    }>(`SELECT id, recipient, subject, attempts, available_at,
        left(last_error, 160) AS last_error
      FROM mail_outbox WHERE delivered_at IS NULL
      ORDER BY available_at, id LIMIT 20`);
    const retention = await client.query<{ read_notifications: number; moderation_actions: number }>(`
      SELECT
        (SELECT count(*)::int FROM notifications_notification
         WHERE is_read = true AND read_at < now() - interval '30 days') AS read_notifications,
        (SELECT count(*)::int FROM moderation_moderationaction
         WHERE performed_at < now() - interval '90 days') AS moderation_actions`);
    return {
      reports_30_days: { ...report.rows[0], warnings: warning.rows[0].total },
      mail: { ...outbox.rows[0], last_delivered: outbox.rows[0].last_delivered?.toISOString() || null,
        pending_items: pendingMail.rows.map((row) => ({ ...row, available_at: row.available_at.toISOString() })) },
      retention: retention.rows[0],
    };
  });
}
