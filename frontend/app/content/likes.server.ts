import { requireCurrentAccount } from "../auth/account.server";
import { getReadyAuth } from "../auth/auth.server";

function parsePostId(raw: string): number {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Response("Post not found", { status: 404 });
  }
  return Number(raw);
}

export async function setPostLike(request: Request, rawPostId: string, liked: boolean) {
  const account = await requireCurrentAccount(request);
  const postId = parsePostId(rawPostId);
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Recheck the live account while preventing deactivation during this write.
    const writer = await client.query<{ is_staff: boolean }>(`
      SELECT is_staff FROM users_customuser
      WHERE id = $1 AND is_active = true FOR SHARE
    `, [account.id]);
    if (!writer.rows[0]) throw new Response("Unauthorized", { status: 401 });

    // Post edits and deletion must finish before the visibility decision.
    const post = await client.query<{
      author_id: string; hidden: boolean; is_draft: boolean;
    }>(`SELECT author_id, hidden, is_draft FROM blog_blogpost
        WHERE id = $1 FOR SHARE`, [postId]);
    if (!post.rows[0]) throw new Response("Post not found", { status: 404 });
    if ((post.rows[0].hidden || post.rows[0].is_draft) &&
        post.rows[0].author_id !== String(account.id) && !writer.rows[0].is_staff) {
      throw new Response("Private post", { status: 403 });
    }

    // All like changes to this post run in a committed order, including
    // requests from different users, so the returned count is authoritative.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('blog-post-like'), hashtext($1))", [String(postId)]);
    if (liked) {
      await client.query(`INSERT INTO blog_like (user_id, post_id, created)
          VALUES ($1, $2, now()) ON CONFLICT (user_id, post_id) DO NOTHING`,
      [account.id, postId]);
    } else {
      await client.query("DELETE FROM blog_like WHERE user_id = $1 AND post_id = $2",
        [account.id, postId]);
    }
    const state = await client.query<{ likes_count: number; is_liked: boolean }>(`
      SELECT count(*)::int AS likes_count,
             count(*) FILTER (WHERE user_id = $2)::int > 0 AS is_liked
      FROM blog_like WHERE post_id = $1
    `, [postId, account.id]);
    await client.query("COMMIT");
    return state.rows[0];
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
