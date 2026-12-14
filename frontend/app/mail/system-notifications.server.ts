import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { enqueueMail, siteTitle } from "./outbox.server";

export async function enqueuePasswordChanged(client: PoolClient, authUserId: string) {
  const { rows } = await client.query<{
    id: string; email: string; username: string; inapp_system: boolean;
  }>(`SELECT u.id, u.email, u.username,
      COALESCE(p.inapp_system, true) AS inapp_system
    FROM users_customuser u
    LEFT JOIN notifications_notificationpreference p ON p.user_id = u.id
    WHERE u.uuid::text = $1`, [authUserId]);
  const user = rows[0];
  if (!user) throw new Error("Legacy user mapping is missing");
  const title = await siteTitle(client);
  let notificationId: number | null = null;
  if (user.inapp_system) {
    const inserted = await client.query<{ id: string }>(`INSERT INTO notifications_notification
      (recipient_id, actor_id, notification_type, title, message,
       content_type_id, object_id, is_read, created_at, email_sent, push_sent, extra_data)
      VALUES ($1, NULL, 'password_changed', 'Password changed',
        'Your password was changed. If this was not you, contact site staff.',
        NULL, NULL, false, now(), false, false, '{}'::jsonb)
      RETURNING id`, [user.id]);
    notificationId = Number(inserted.rows[0].id);
  }
  await enqueueMail(client, {
    key: `password-changed:${randomUUID()}`, to: user.email,
    recipientUserId: Number(user.id), notificationId,
    cancelOnNotificationDelete: false,
    subject: `Password Changed - ${title}`,
    body: `Hello ${user.username},\n\nYour password on ${title} was changed. If this was not you, contact site staff.`,
  });
}
