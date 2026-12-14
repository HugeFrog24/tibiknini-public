import { getReadyAuth } from "../auth/auth.server";
import { requireCurrentAccount } from "../auth/account.server";

const PAGE_SIZE = 10;

type Viewer = { id: number; username: string; is_staff: boolean } | null;

type PostRow = {
  id: string;
  title: string;
  content: string;
  pub_date: Date;
  image: string;
  is_draft: boolean;
  hidden: boolean;
  accent_color: string;
  author_id: string;
  author_username: string;
  author_is_staff: boolean;
  author_image: string | null;
  author_bio: string | null;
  tags: { name: string; color: string }[];
  likes_count: number;
  is_liked: boolean;
};

const POST_SELECT = `
  SELECT p.id, p.title, p.content, p.pub_date, p.image, p.is_draft,
         p.hidden, p.accent_color, u.id AS author_id,
         u.username AS author_username, u.is_staff AS author_is_staff,
         profile.image AS author_image, profile.bio AS author_bio,
         COALESCE(tags.items, '[]'::json) AS tags,
         (SELECT count(*)::int FROM blog_like likes WHERE likes.post_id = p.id) AS likes_count,
         EXISTS (SELECT 1 FROM blog_like liked
                 WHERE liked.post_id = p.id AND liked.user_id = $1::bigint) AS is_liked
  FROM blog_blogpost p
  JOIN users_customuser u ON u.id = p.author_id
  LEFT JOIN users_profile profile ON profile.user_id = u.id
  LEFT JOIN LATERAL (
    SELECT json_agg(json_build_object('name', tag.name, 'color', tag.color)
                    ORDER BY tag.name) AS items
    FROM blog_blogpost_tags post_tag
    JOIN blog_tag tag ON tag.id = post_tag.tag_id
    WHERE post_tag.blogpost_id = p.id
  ) tags ON true
`;

export function mediaUrl(name: string | null): string | null {
  if (!name) return null;
  const parts = name.replace(/\\/g, "/").split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) return null;
  return `/media/${parts.map(encodeURIComponent).join("/")}`;
}

export function dbId(value: string): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id)) throw new Response("Invalid stored ID", { status: 500 });
  return id;
}

function serializePost(row: PostRow) {
  const words = row.content.trim().split(/\s+/);
  return {
    id: dbId(row.id),
    author: {
      id: dbId(row.author_id),
      username: row.author_username,
      image: mediaUrl(row.author_image),
      is_staff: row.author_is_staff,
      bio: row.author_bio || "",
    },
    title: row.title,
    content: row.content,
    pub_date: row.pub_date.toISOString(),
    image: mediaUrl(row.image),
    is_draft: row.is_draft,
    tags: row.tags,
    likes_count: row.likes_count,
    is_liked: row.is_liked,
    accent_color: row.accent_color,
    summary: words.length > 50 ? `${words.slice(0, 50).join(" ")} …` : row.content,
  };
}

export async function viewerFrom(request?: Request): Promise<Viewer> {
  if (!request || !/(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/.test(
    request.headers.get("cookie") || "",
  )) return null;
  try {
    return await requireCurrentAccount(request);
  } catch (error) {
    if (error instanceof Response && error.status === 401) return null;
    throw error;
  }
}

function parsePage(page: number): number {
  if (!Number.isSafeInteger(page) || page < 1) {
    throw new Response("Invalid page", { status: 404 });
  }
  return page;
}

export function parsePostId(postId: string): number {
  if (!/^[1-9]\d*$/.test(postId) || !Number.isSafeInteger(Number(postId))) {
    throw new Response("Post not found", { status: 404 });
  }
  return Number(postId);
}

export async function listPublishedPosts(page = 1, author?: string, request?: Request) {
  page = parsePage(page);
  const viewer = await viewerFrom(request);
  if (author === "me") {
    if (!viewer) return { count: 0, page_count: 1, next: null, previous: null, results: [] };
    author = viewer.username;
  }
  const { pool } = await getReadyAuth();
  if (author) {
    const known = await pool.query("SELECT 1 FROM users_customuser WHERE username = $1", [author]);
    if (!known.rowCount) throw new Response("Author not found", { status: 404 });
  }
  const filter = `p.hidden = false AND p.is_draft = false
    AND ($1::text IS NULL OR u.username = $1)`;
  const counted = await pool.query(
    `SELECT count(*)::int AS count FROM blog_blogpost p
     JOIN users_customuser u ON u.id = p.author_id WHERE ${filter}`,
    [author || null],
  );
  const count = counted.rows[0].count as number;
  const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));
  if (page > pageCount) throw new Response("Page not found", { status: 404 });
  const { rows } = await pool.query<PostRow>(
    `${POST_SELECT} WHERE ${filter.replace(/\$1/g, () => "$2")}
     ORDER BY p.pub_date DESC, p.id DESC LIMIT $3 OFFSET $4`,
    [viewer?.id || null, author || null, PAGE_SIZE, (page - 1) * PAGE_SIZE],
  );
  return {
    count,
    page_count: pageCount,
    next: page < pageCount ? page + 1 : null,
    previous: page > 1 ? page - 1 : null,
    results: rows.map(serializePost),
  };
}

export async function getPostById(postId: string, request?: Request) {
  const id = parsePostId(postId);
  const viewer = await viewerFrom(request);
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query<PostRow>(
    `${POST_SELECT} WHERE p.id = $2`,
    [viewer?.id || null, id],
  );
  const post = rows[0];
  if (!post) throw new Response("Post not found", { status: 404 });
  if ((post.hidden || post.is_draft) && !(viewer &&
      (viewer.id === dbId(post.author_id) || viewer.is_staff))) {
    throw new Response("Private post", { status: viewer ? 403 : 401 });
  }
  return serializePost(post);
}
