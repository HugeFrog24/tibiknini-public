import { getReadyAuth } from "../auth/auth.server";
import { dbId, mediaUrl, parsePostId, viewerFrom } from "./posts.server";

const PAGE_SIZE = 10;

type CommentRow = {
  id: string;
  blog_post_id: string;
  content: string;
  pinned: boolean;
  pub_date: string;
  author_id: string;
  author_username: string;
  author_is_staff: boolean;
  author_image: string | null;
  author_bio: string | null;
};

export async function listPostComments(rawPostId: string, request: Request, page = 1) {
  const postId = parsePostId(rawPostId);
  if (!Number.isSafeInteger(page) || page < 1) {
    throw new Response("Page not found", { status: 404 });
  }

  const viewer = await viewerFrom(request);
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  try {
    // Keep the post visibility decision and the comment page on one snapshot.
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const post = await client.query<{
      author_id: string; hidden: boolean; is_draft: boolean;
    }>("SELECT author_id, hidden, is_draft FROM blog_blogpost WHERE id = $1", [postId]);
    if (!post.rows[0]) throw new Response("Post not found", { status: 404 });
    if ((post.rows[0].hidden || post.rows[0].is_draft) &&
        !(viewer && (String(viewer.id) === post.rows[0].author_id || viewer.is_staff))) {
      throw new Response("Private post", { status: viewer ? 403 : 401 });
    }

    const counted = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM blog_comment WHERE blog_post_id = $1 AND hidden = false",
      [postId],
    );
    const count = counted.rows[0].count;
    const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));
    if (page > pageCount) throw new Response("Page not found", { status: 404 });

    const { rows } = await client.query<CommentRow>(`
      SELECT c.id, c.blog_post_id, c.content, c.pinned,
             to_char(c.pub_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS pub_date,
             u.id AS author_id, u.username AS author_username,
             u.is_staff AS author_is_staff, profile.image AS author_image,
             profile.bio AS author_bio
      FROM blog_comment c
      JOIN users_customuser u ON u.id = c.author_id
      LEFT JOIN users_profile profile ON profile.user_id = u.id
      WHERE c.blog_post_id = $1 AND c.hidden = false
      ORDER BY c.pinned DESC, c.pub_date DESC, c.id DESC
      LIMIT $2 OFFSET $3
    `, [postId, PAGE_SIZE, (page - 1) * PAGE_SIZE]);
    await client.query("COMMIT");
    return {
      count,
      page_count: pageCount,
      next: page < pageCount ? page + 1 : null,
      previous: page > 1 ? page - 1 : null,
      results: rows.map((row) => ({
        id: dbId(row.id),
        blog_post: dbId(row.blog_post_id),
        author: {
          id: dbId(row.author_id),
          username: row.author_username,
          image: mediaUrl(row.author_image),
          is_staff: row.author_is_staff,
          bio: row.author_bio || "",
        },
        content: row.content,
        pinned: row.pinned,
        pub_date: row.pub_date.replace(".000000Z", "Z"),
      })),
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
