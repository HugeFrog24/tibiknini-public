import type { PoolClient } from "pg";
import slugify from "slugify";
import { enqueueMail, siteTitle } from "../mail/outbox.server";

export async function insertCommentNotification(client: PoolClient, input: {
  commentId: number;
  commenterId: number;
  commenterName: string;
  content: string;
  contentTypeId: number;
  postId: number;
  postTitle: string;
  recipientId: number;
  origin: string;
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
  if (!recipient.rows[0]) return;
  const excerpt = [...input.content].slice(0, 100).join("");
  const message = `"${excerpt}${[...input.content].length > 100 ? "..." : ""}"`;
  let notificationId: number | null = null;
  if (recipient.rows[0].inapp_comments) {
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
    notificationId = Number(inserted.rows[0].id);
  }
  if (!recipient.rows[0].email_comments) return;
  const person = await client.query<{ email: string; username: string }>(
    "SELECT email, username FROM users_customuser WHERE id = $1", [input.recipientId]);
  const item = person.rows[0];
  if (!item?.email) return;
  const slug = slugify(input.postTitle, {
    lower: true, strict: true, locale: "vi", trim: true,
  });
  const title = `${input.commenterName} commented on your post`;
  await enqueueMail(client, {
    key: `comment:${input.commentId}:${input.recipientId}`,
    to: item.email, recipientUserId: input.recipientId,
    preference: "email_comments", requireActive: true, notificationId,
    subject: `${title} - ${await siteTitle(client)}`,
    body: `Hello ${item.username},\n\n${title}\n${message}\n\n${input.origin}/blog/posts/${input.postId}/${slug}`,
  });
}
