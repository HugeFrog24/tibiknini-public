import type { PoolClient } from "pg";
import { APIError } from "better-auth/api";
import { removeDeletedAccountImage } from "./account-image.server";
import { AccountInputError } from "./account.server";
import { getReadyAuth } from "./auth.server";

type DeletingAccount = { id: number; uuid: string };

export async function deleteLegacyRelations(client: PoolClient, userId: number) {
  // Django's on_delete rules are ORM operations; the replayed foreign keys use
  // NO ACTION. Lock posts before removing their children so a new comment or
  // like cannot appear between the child and parent deletes.
  await client.query("SELECT id FROM blog_blogpost WHERE author_id = $1 FOR UPDATE", [userId]);

  const removedComments = `
    SELECT id FROM blog_comment WHERE author_id = $1
       OR blog_post_id IN (SELECT id FROM blog_blogpost WHERE author_id = $1)
  `;
  const removedPosts = "SELECT id FROM blog_blogpost WHERE author_id = $1";
  const contentType = (model: string) => `
    SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = '${model}'
  `;
  for (const table of ["notifications_notification", "moderation_contentanalysisresult"] as const) {
    await client.query(`DELETE FROM ${table} WHERE
      (content_type_id IN (${contentType("comment")}) AND object_id IN (${removedComments}))
      OR (content_type_id IN (${contentType("blogpost")}) AND object_id IN (${removedPosts}))
    `, [userId]);
  }

  await client.query("DELETE FROM blog_like WHERE user_id = $1 OR post_id IN (SELECT id FROM blog_blogpost WHERE author_id = $1)", [userId]);
  await client.query(`DELETE FROM blog_comment WHERE author_id = $1
    OR blog_post_id IN (SELECT id FROM blog_blogpost WHERE author_id = $1)`, [userId]);
  await client.query("DELETE FROM blog_blogpost_tags WHERE blogpost_id IN (SELECT id FROM blog_blogpost WHERE author_id = $1)", [userId]);
  await client.query("DELETE FROM blog_blogpost WHERE author_id = $1", [userId]);

  // CASCADE relations to the legacy user.
  for (const [table, predicate] of [
    ["users_follow", "follower_id = $1 OR following_id = $1"],
    ["notifications_notification", "recipient_id = $1 OR actor_id = $1"],
    ["moderation_userwarning", "user_id = $1"],
    ["notifications_notificationpreference", "user_id = $1"],
    ["presence_userpresence", "user_id = $1"],
    ["users_profile", "user_id = $1"],
    ["users_customuser_groups", "customuser_id = $1"],
    ["users_customuser_user_permissions", "customuser_id = $1"],
    ["django_admin_log", "user_id = $1"],
  ] as const) {
    await client.query(`DELETE FROM ${table} WHERE ${predicate}`, [userId]);
  }

  // SET_NULL relations preserve reports, moderation history, and staff data.
  for (const [table, column] of [
    ["moderation_contentreport", "reporter_id"],
    ["moderation_contentreport", "reviewed_by_id"],
    ["moderation_reportreason", "created_by_id"],
    ["moderation_reportreason", "last_modified_by_id"],
    ["moderation_moderationaction", "performed_by_id"],
    ["moderation_userwarning", "issued_by_id"],
    ["moderation_badword", "created_by_id"],
    ["moderation_badword", "last_modified_by_id"],
  ] as const) {
    await client.query(`UPDATE ${table} SET ${column} = NULL WHERE ${column} = $1`, [userId]);
  }
}

export async function deleteAccount(request: Request, account: DeletingAccount, password: unknown) {
  if (typeof password !== "string" || !password || password.length > 1024) {
    throw new AccountInputError({ password: "Enter your current password" });
  }
  const { auth, pool } = await getReadyAuth();
  const headers = new Headers({
    cookie: request.headers.get("cookie") || "",
    host: "frontend:3000",
  });
  const session = await auth.api.getSession({ headers });
  if (session?.user?.id !== account.uuid || !session.session?.id) {
    throw new Response("Unauthorized", { status: 401 });
  }
  try {
    const result = await auth.api.verifyPassword({ body: { password }, headers });
    if (!result.status) throw new AccountInputError({ password: "Incorrect password" }, 403);
  } catch (error) {
    if (error instanceof APIError && (error.status === "BAD_REQUEST" || error.status === "UNAUTHORIZED")) {
      throw new AccountInputError({ password: "Incorrect password" }, 403);
    }
    throw error;
  }

  const client = await pool.connect();
  let image: string | null = null;
  try {
    await client.query("BEGIN");
    const locked = await client.query<{ id: string }>(`
      SELECT u.id FROM users_customuser u
      JOIN auth_legacy_user_map m ON m.legacy_user_id = u.id AND m.auth_user_id = $2
      WHERE u.id = $1 AND u.uuid::text = $2 AND u.is_active = true FOR UPDATE OF u
    `, [account.id, account.uuid]);
    if (!locked.rowCount) throw new Response("Unauthorized", { status: 401 });
    // Reset and sign-out can revoke a session after the password check. Verify
    // it again under the legacy user lock before deleting either identity.
    const liveSession = await client.query(`
      SELECT 1 FROM "session" WHERE id = $1 AND "userId" = $2 AND "expiresAt" > now()
      FOR SHARE
    `, [session.session.id, account.uuid]);
    if (!liveSession.rowCount) throw new Response("Unauthorized", { status: 401 });
    const profile = await client.query<{ image: string | null }>(
      "SELECT image FROM users_profile WHERE user_id = $1 FOR UPDATE", [account.id],
    );
    image = profile.rows[0]?.image || null;

    await deleteLegacyRelations(client, account.id);
    await client.query("DELETE FROM verification WHERE value = $1 AND identifier LIKE 'reset-password:%'", [account.uuid]);
    await client.query("DELETE FROM users_customuser WHERE id = $1", [account.id]);
    // Better Auth's credential and session tables cascade from this user.
    const deletedAuth = await client.query('DELETE FROM "user" WHERE id = $1', [account.uuid]);
    if (deletedAuth.rowCount !== 1) throw new Error("Better Auth user mapping is missing");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  // Files cannot join the database transaction. A failed unlink is logged for
  // repair without reporting that the already committed deletion failed.
  if (image) await removeDeletedAccountImage(account.uuid, image).catch((error) =>
    console.error("Deleted account image cleanup failed:", error));
}
