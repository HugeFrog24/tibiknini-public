import type { PoolClient } from "pg";
import nodemailer from "nodemailer";
import slugify from "slugify";
import { getReadyAuth } from "../auth/auth.server";

export async function insertCommentNotification(client: PoolClient, input: {
  commentId: number;
  commenterId: number;
  commenterName: string;
  content: string;
  contentTypeId: number;
  postId: number;
  postTitle: string;
  recipientId: number;
}) {
  if (input.commenterId === input.recipientId) return null;
  const recipient = await client.query<{
    inapp_comments: boolean; email_comments: boolean;
  }>(`
    SELECT COALESCE(pref.inapp_comments, true) AS inapp_comments,
           COALESCE(pref.email_comments, true) AS email_comments
    FROM users_customuser u
    LEFT JOIN notifications_notificationpreference pref ON pref.user_id = u.id
    WHERE u.id = $1 AND u.is_active = true
  `, [input.recipientId]);
  if (!recipient.rows[0]?.inapp_comments) return null;
  const excerpt = [...input.content].slice(0, 100).join("");
  const message = `"${excerpt}${[...input.content].length > 100 ? "..." : ""}"`;
  const inserted = await client.query<{ id: string }>(`
    INSERT INTO notifications_notification
      (recipient_id, actor_id, notification_type, title, message,
       content_type_id, object_id, is_read, created_at, email_sent, push_sent, extra_data)
    VALUES ($1, $2, 'comment_on_post', $3, $4, $5, $6, false, now(), false, false, $7::jsonb)
    RETURNING id
  `, [input.recipientId, input.commenterId,
    `${input.commenterName} commented on your post`, message,
    input.contentTypeId, input.commentId,
    JSON.stringify({ post_id: input.postId, post_title: input.postTitle })]);
  return recipient.rows[0].email_comments ? Number(inserted.rows[0].id) : null;
}

export async function sendCommentNotificationEmail(notificationId: number) {
  const { pool } = await getReadyAuth();
  const notification = await pool.query<{
    title: string; message: string; email_sent: boolean;
    extra_data: { post_id: number; post_title: string };
    email: string; username: string;
  }>(`
    SELECT n.title, n.message, n.email_sent, n.extra_data, u.email, u.username
    FROM notifications_notification n
    JOIN users_customuser u ON u.id = n.recipient_id
    WHERE n.id = $1 AND n.notification_type = 'comment_on_post' AND u.is_active = true
  `, [notificationId]);
  const item = notification.rows[0];
  if (!item || item.email_sent || !item.email) return;
  const smtp = await pool.query<{
    host: string; port: number; username: string; password: string;
    use_tls: boolean; from_email: string;
  }>("SELECT host, port, username, password, use_tls, from_email FROM core_smtpsettings LIMIT 1");
  const config = smtp.rows[0];
  if (!config?.host || !config.from_email) return;
  const site = await pool.query<{ site_title: string }>("SELECT site_title FROM core_siteinfo LIMIT 1");
  const siteName = site.rows[0]?.site_title || "Our Platform";
  const domain = process.env.DOMAIN_NAME || "localhost";
  const origin = `${domain === "localhost" ? "http" : "https"}://${domain}`;
  const slug = slugify(item.extra_data.post_title, {
    lower: true, strict: true, locale: "vi", trim: true,
  });
  const url = `${origin}/blog/posts/${item.extra_data.post_id}/${slug}`;
  const transport = nodemailer.createTransport({
    host: config.host, port: config.port, secure: config.port === 465,
    requireTLS: config.use_tls && config.port !== 465,
    ignoreTLS: !config.use_tls,
    auth: config.username ? { user: config.username, pass: config.password } : undefined,
  });
  await transport.sendMail({
    from: config.from_email, to: item.email,
    subject: `${item.title} - ${siteName}`,
    text: `Hello ${item.username},\n\n${item.title}\n${item.message}\n\n${url}`,
  });
  await pool.query("UPDATE notifications_notification SET email_sent = true WHERE id = $1", [notificationId]);
}
