import type { PoolClient } from "pg";
import nodemailer from "nodemailer";
import { requireCurrentAccount } from "../auth/account.server";
import { getReadyAuth } from "../auth/auth.server";
import type { Follow } from "../types/user";
import { dbId, mediaUrl, viewerFrom } from "./posts.server";

type ProfileRow = {
  id: string; username: string; date_joined: Date; image: string | null;
  bio: string | null;
};
type FollowRow = {
  follower: string; following: string; created_at: Date;
  follower_image: string | null; following_image: string | null;
};

function checkedUsername(username: string) {
  // Reads must also accept usernames already present in an archived database;
  // current registration rules should not hide a historical account.
  if (!username || [...username].length > 30 || /[\/\u0000-\u001f]/.test(username)) {
    throw new Response("User not found", { status: 404 });
  }
  return username;
}

function serializeFollow(row: FollowRow): Follow {
  return {
    follower: row.follower, following: row.following,
    created_at: row.created_at.toISOString(),
    follower_image: mediaUrl(row.follower_image),
    following_image: mediaUrl(row.following_image),
  };
}

export async function getProfilePage(request: Request, rawUsername: string) {
  const username = checkedUsername(rawUsername);
  const viewer = await viewerFrom(request);
  const { pool } = await getReadyAuth();
  const profile = await pool.query<ProfileRow>(`
    SELECT u.id, u.username, u.date_joined, p.image, p.bio
    FROM users_customuser u
    LEFT JOIN users_profile p ON p.user_id = u.id
    WHERE u.username = $1 AND u.is_active = true
  `, [username]);
  const row = profile.rows[0];
  if (!row) throw new Response("User not found", { status: 404 });
  const id = dbId(row.id);
  const [followersResult, followingResult] = await Promise.all([
    pool.query<FollowRow>(`
      SELECT follower.username AS follower, target.username AS following,
             f.created_at, follower_profile.image AS follower_image,
             target_profile.image AS following_image
      FROM users_follow f
      JOIN users_customuser follower ON follower.id = f.follower_id AND follower.is_active = true
      JOIN users_customuser target ON target.id = f.following_id
      LEFT JOIN users_profile follower_profile ON follower_profile.user_id = follower.id
      LEFT JOIN users_profile target_profile ON target_profile.user_id = target.id
      WHERE f.following_id = $1 ORDER BY f.created_at DESC, f.id DESC
    `, [id]),
    pool.query<FollowRow>(`
      SELECT follower.username AS follower, target.username AS following,
             f.created_at, follower_profile.image AS follower_image,
             target_profile.image AS following_image
      FROM users_follow f
      JOIN users_customuser follower ON follower.id = f.follower_id
      JOIN users_customuser target ON target.id = f.following_id AND target.is_active = true
      LEFT JOIN users_profile follower_profile ON follower_profile.user_id = follower.id
      LEFT JOIN users_profile target_profile ON target_profile.user_id = target.id
      WHERE f.follower_id = $1 ORDER BY f.created_at DESC, f.id DESC
    `, [id]),
  ]);
  const followers = followersResult.rows.map(serializeFollow);
  return {
    user: { id, username: row.username, date_joined: row.date_joined.toISOString(),
      image: mediaUrl(row.image) },
    bio: row.bio || "",
    followers,
    following: followingResult.rows.map(serializeFollow),
    isFollowing: !!viewer && followers.some((follow) => follow.follower === viewer.username),
    authenticatedUser: viewer ? { id: viewer.id, username: viewer.username } : null,
  };
}

async function lockUsers(client: PoolClient, firstId: number, secondUsername: string) {
  // Resolve the target, then lock both users before writing.
  const target = await client.query<{ id: string }>(`
    SELECT id FROM users_customuser WHERE username = $1 AND is_active = true
  `, [secondUsername]);
  if (!target.rows[0]) throw new Response("User not found", { status: 404 });
  const secondId = dbId(target.rows[0].id);
  if (firstId === secondId) throw new Response("You cannot follow yourself", { status: 400 });
  // The ascending order prevents opposite-direction deadlocks. These locks
  // also serialize preference changes, deactivation, and deletion.
  const locked = await client.query<{ id: string }>(`
    SELECT id FROM users_customuser
    WHERE id = ANY($1::bigint[]) AND is_active = true
    ORDER BY id FOR NO KEY UPDATE
  `, [[firstId, secondId]]);
  if (locked.rowCount !== 2) throw new Response("User not found", { status: 404 });
  return secondId;
}

async function insertFollowNotification(client: PoolClient, followerId: number,
  followerName: string, targetId: number, followId: number) {
  const preference = await client.query<{ inapp_follows: boolean; email_follows: boolean }>(`
    SELECT COALESCE(p.inapp_follows, true) AS inapp_follows,
           COALESCE(p.email_follows, true) AS email_follows
    FROM users_customuser u
    LEFT JOIN notifications_notificationpreference p ON p.user_id = u.id
    WHERE u.id = $1 AND u.is_active = true
  `, [targetId]);
  if (!preference.rows[0]?.inapp_follows) {
    return { notificationId: null, email: !!preference.rows[0]?.email_follows };
  }
  const inserted = await client.query<{ id: string }>(`
    INSERT INTO notifications_notification
      (recipient_id, actor_id, notification_type, title, message,
       content_type_id, object_id, is_read, created_at, email_sent, push_sent, extra_data)
    VALUES ($1, $2, 'new_follower', $3, $4,
      (SELECT id FROM django_content_type WHERE app_label = 'users' AND model = 'follow' LIMIT 1),
      $5, false, now(), false, false, $6::jsonb)
    RETURNING id
  `, [targetId, followerId, `${followerName} started following you`,
    `${followerName} is now following your updates.`,
    followId <= 2_147_483_647 ? followId : null,
    JSON.stringify({ follower_username: followerName })]);
  return { notificationId: dbId(inserted.rows[0].id), email: preference.rows[0].email_follows };
}

async function sendFollowEmail(followerId: number, targetId: number, notificationId: number | null,
  origin: string) {
  const { pool } = await getReadyAuth();
  const people = await pool.query<{
    follower_name: string; target_name: string; email: string; email_follows: boolean;
    email_sent: boolean | null;
  }>(`
    SELECT follower.username AS follower_name, target.username AS target_name,
           target.email, COALESCE(pref.email_follows, true) AS email_follows,
           n.email_sent
    FROM users_customuser follower
    JOIN users_customuser target ON target.id = $2 AND target.is_active = true
    LEFT JOIN notifications_notificationpreference pref ON pref.user_id = target.id
    LEFT JOIN notifications_notification n ON n.id = $3 AND n.recipient_id = target.id
    WHERE follower.id = $1
  `, [followerId, targetId, notificationId]);
  const person = people.rows[0];
  if (!person?.email || !person.email_follows || person.email_sent) return;
  const smtp = await pool.query<{
    host: string; port: number; username: string; password: string;
    use_tls: boolean; from_email: string;
  }>("SELECT host, port, username, password, use_tls, from_email FROM core_smtpsettings LIMIT 1");
  const config = smtp.rows[0];
  if (!config?.host || !config.from_email) return;
  const site = await pool.query<{ site_title: string }>("SELECT site_title FROM core_siteinfo LIMIT 1");
  const siteName = site.rows[0]?.site_title || "Our Platform";
  const transport = nodemailer.createTransport({
    host: config.host, port: config.port, secure: config.port === 465,
    requireTLS: config.use_tls && config.port !== 465,
    ignoreTLS: !config.use_tls,
    auth: config.username ? { user: config.username, pass: config.password } : undefined,
  });
  await transport.sendMail({
    from: config.from_email, to: person.email,
    subject: `${person.follower_name} started following you on ${siteName}`,
    text: `Hello ${person.target_name},\n\n${person.follower_name} started following you on ${siteName}.\n\n${origin}/users/${encodeURIComponent(person.follower_name)}`,
  });
  if (notificationId !== null) {
    await pool.query("UPDATE notifications_notification SET email_sent = true WHERE id = $1", [notificationId]);
  }
}

export async function setFollow(request: Request, rawUsername: string, followed: boolean) {
  const username = checkedUsername(rawUsername);
  const account = await requireCurrentAccount(request);
  const origin = request.headers.get("origin")!; // The action checked this against the public host.
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  let email: { followerId: number; targetId: number; notificationId: number | null } | null = null;
  try {
    await client.query("BEGIN");
    const targetId = await lockUsers(client, account.id, username);
    // Serialize opposite requests for this pair; the unique constraint alone
    // only prevents duplicate rows, not a stale toggle result.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('user-follow'), hashtext($1))",
      [`${account.id}:${targetId}`]);
    if (followed) {
      const inserted = await client.query<{ id: string }>(`
        INSERT INTO users_follow (follower_id, following_id, created_at)
        VALUES ($1, $2, now()) ON CONFLICT (follower_id, following_id) DO NOTHING
        RETURNING id
      `, [account.id, targetId]);
      if (inserted.rows[0]) {
        const notice = await insertFollowNotification(client, account.id, account.username,
          targetId, dbId(inserted.rows[0].id));
        if (notice.email) email = { followerId: account.id, targetId,
          notificationId: notice.notificationId };
      }
    } else {
      await client.query("DELETE FROM users_follow WHERE follower_id = $1 AND following_id = $2",
        [account.id, targetId]);
    }
    await client.query("COMMIT");
    if (email) void sendFollowEmail(email.followerId, email.targetId, email.notificationId, origin)
      .catch((error) => console.error("Follow notification email failed:", error));
    return { is_following: followed };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
