import type { PoolClient } from "pg";
import { readBoundedText } from "./site-communication.server";
import { adminTransaction, lockSuperuser, logAdminChange, superuserAccount } from "./admin-access.server";
import { dbId } from "./posts.server";

const PAGE_SIZE = 25;

export class AdminContentInputError extends Error {
  constructor(public fields: Record<string, string>, public status = 400) {
    super("Invalid admin content input");
  }
}

export async function readAdminForm(request: Request, allowed: string[]) {
  if (!(request.headers.get("content-type") || "").toLowerCase().startsWith("application/x-www-form-urlencoded")) {
    throw new Response("Expected form data", { status: 415 });
  }
  const form = new URLSearchParams(await readBoundedText(request, 4096));
  for (const key of form.keys()) {
    if (!allowed.includes(key) || form.getAll(key).length !== 1) {
      throw new AdminContentInputError({ [key]: "Unexpected or repeated field" });
    }
  }
  return form;
}

function parseId(value: unknown, label: string) {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Response(`${label} not found`, { status: 404 });
  }
  return Number(value);
}

function validPage(page: number) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) {
    throw new Response("Page not found", { status: 404 });
  }
  return page;
}

export async function listAdminTags(request: Request, page: number, search: string) {
  const account = await superuserAccount(request);
  validPage(page);
  if ([...search].length > 100) throw new Response("Search is too long", { status: 400 });
  return adminTransaction(async (client) => {
    await lockSuperuser(client, account.id);
    const counted = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM blog_tag WHERE ($1 = '' OR name ILIKE '%' || $1 || '%')", [search]);
    const count = counted.rows[0].count;
    const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));
    if (page > pageCount) throw new Response("Page not found", { status: 404 });
    const { rows } = await client.query<{ id: string; name: string; color: string; post_count: number }>(`
      SELECT t.id, t.name, t.color, count(j.blogpost_id)::int AS post_count
      FROM blog_tag t LEFT JOIN blog_blogpost_tags j ON j.tag_id = t.id
      WHERE ($1 = '' OR t.name ILIKE '%' || $1 || '%')
      GROUP BY t.id ORDER BY t.name, t.id LIMIT $2 OFFSET $3`,
    [search, PAGE_SIZE, (page - 1) * PAGE_SIZE]);
    return { count, page, search, page_count: pageCount,
      tags: rows.map((row) => ({ ...row, id: dbId(row.id) })) };
  });
}

function tagValues(input: Record<string, unknown>) {
  const fields: Record<string, string> = {};
  for (const key of Object.keys(input)) {
    if (!["name", "color"].includes(key)) fields[key] = "Field is not allowed";
  }
  const name = typeof input.name === "string" ? input.name.trim().toLowerCase() : "";
  const color = typeof input.color === "string" ? input.color.trim().toUpperCase() : "";
  if (!/^[a-z0-9]{1,50}$/.test(name)) fields.name = "Use 1–50 letters or numbers";
  if (!/^#(?:[0-9A-F]{3}|[0-9A-F]{6})$/.test(color)) fields.color = "Enter a hex color";
  if (Object.keys(fields).length) throw new AdminContentInputError(fields);
  return { name, color };
}

async function lockTagName(client: PoolClient, name: string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('blog-tag'), hashtext($1))", [name]);
}

export async function saveAdminTag(request: Request, input: Record<string, unknown>, rawId?: string) {
  const account = await superuserAccount(request);
  const id = rawId === undefined ? null : parseId(rawId, "Tag");
  const values = tagValues(input);
  return adminTransaction(async (client) => {
    await lockSuperuser(client, account.id);
    const preview = id === null ? null : await client.query<{ name: string }>(
      "SELECT name FROM blog_tag WHERE id = $1", [id]);
    if (id !== null && !preview?.rows[0]) throw new Response("Tag not found", { status: 404 });
    const oldName = preview?.rows[0]?.name.toLowerCase();
    for (const name of [...new Set([oldName, values.name].filter((value): value is string => !!value))].sort()) {
      await lockTagName(client, name);
    }
    const existing = id === null ? null : await client.query<{ name: string; color: string }>(
      "SELECT name, color FROM blog_tag WHERE id = $1 FOR UPDATE", [id]);
    if (id !== null && !existing?.rows[0]) throw new Response("Tag not found", { status: 404 });
    if (id !== null && existing!.rows[0].name.toLowerCase() !== oldName) {
      throw new AdminContentInputError({ name: "Tag changed; reload before saving" }, 409);
    }
    const duplicate = await client.query<{ id: string }>(
      "SELECT id FROM blog_tag WHERE lower(name) = $1 AND ($2::bigint IS NULL OR id <> $2) LIMIT 1",
      [values.name, id]);
    if (duplicate.rows[0]) throw new AdminContentInputError({ name: "Tag name already exists" }, 409);
    if (id === null) {
      const inserted = await client.query<{ id: string }>(
        "INSERT INTO blog_tag (name, color) VALUES ($1, $2) RETURNING id", [values.name, values.color]);
      const newId = dbId(inserted.rows[0].id);
      await logAdminChange(client, account.id, "blog", "tag", newId, values.name, 1, "Created tag");
      return { id: newId, created: true };
    }
    if (existing!.rows[0].name === values.name && existing!.rows[0].color === values.color) {
      return { id, created: false, unchanged: true };
    }
    await client.query("UPDATE blog_tag SET name = $2, color = $3 WHERE id = $1", [id, values.name, values.color]);
    await logAdminChange(client, account.id, "blog", "tag", id, values.name, 2,
      `Changed name from ${existing!.rows[0].name} and color from ${existing!.rows[0].color}`);
    return { id, created: false };
  });
}

export async function deleteAdminTag(request: Request, rawId: string) {
  const account = await superuserAccount(request);
  const id = parseId(rawId, "Tag");
  return adminTransaction(async (client) => {
    await lockSuperuser(client, account.id);
    const preview = await client.query<{ name: string }>("SELECT name FROM blog_tag WHERE id = $1", [id]);
    if (!preview.rows[0]) throw new Response("Tag not found", { status: 404 });
    const name = preview.rows[0].name.toLowerCase();
    await lockTagName(client, name);
    const found = await client.query<{ name: string }>("SELECT name FROM blog_tag WHERE id = $1 FOR UPDATE", [id]);
    if (!found.rows[0]) throw new Response("Tag not found", { status: 404 });
    if (found.rows[0].name.toLowerCase() !== name) {
      throw new AdminContentInputError({ name: "Tag changed; reload before deleting" }, 409);
    }
    await client.query("DELETE FROM blog_blogpost_tags WHERE tag_id = $1", [id]);
    await client.query("DELETE FROM blog_tag WHERE id = $1", [id]);
    await logAdminChange(client, account.id, "blog", "tag", id, found.rows[0].name, 3, "Deleted tag and post links");
    return { id };
  });
}

export async function listAdminComments(request: Request, page: number, state: string, search: string) {
  const account = await superuserAccount(request);
  validPage(page);
  if (!["all", "visible", "hidden", "pinned"].includes(state)) throw new Response("Invalid filter", { status: 400 });
  if ([...search].length > 100) throw new Response("Search is too long", { status: 400 });
  return adminTransaction(async (client) => {
    await lockSuperuser(client, account.id);
    const condition = `($1 = 'all' OR ($1 = 'visible' AND NOT c.hidden) OR
      ($1 = 'hidden' AND c.hidden) OR ($1 = 'pinned' AND c.pinned))
      AND ($2 = '' OR c.content ILIKE '%' || $2 || '%' OR author.username ILIKE '%' || $2 || '%'
        OR post.title ILIKE '%' || $2 || '%')`;
    const from = `FROM blog_comment c JOIN blog_blogpost post ON post.id = c.blog_post_id
      JOIN users_customuser author ON author.id = c.author_id`;
    const counted = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count ${from} WHERE ${condition}`, [state, search]);
    const count = counted.rows[0].count;
    const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));
    if (page > pageCount) throw new Response("Page not found", { status: 404 });
    const { rows } = await client.query<{
      id: string; blog_post_id: string; post_title: string; author_id: string;
      author_name: string; content: string; pub_date: Date; hidden: boolean; pinned: boolean;
    }>(`SELECT c.id, c.blog_post_id, post.title AS post_title, c.author_id,
        author.username AS author_name, c.content, c.pub_date, c.hidden, c.pinned
        ${from} WHERE ${condition} ORDER BY c.pub_date DESC, c.id DESC LIMIT $3 OFFSET $4`,
    [state, search, PAGE_SIZE, (page - 1) * PAGE_SIZE]);
    return { count, page, page_count: pageCount, state, search,
      comments: rows.map((row) => ({ ...row, id: dbId(row.id), blog_post_id: dbId(row.blog_post_id),
        author_id: dbId(row.author_id), pub_date: row.pub_date.toISOString() })) };
  });
}

export async function saveAdminComment(request: Request, rawId: string, input: Record<string, unknown>) {
  const account = await superuserAccount(request);
  const id = parseId(rawId, "Comment");
  const fields: Record<string, string> = {};
  for (const key of Object.keys(input)) if (!["hidden", "pinned"].includes(key)) fields[key] = "Field is not allowed";
  if (typeof input.hidden !== "boolean") fields.hidden = "Choose visible or hidden";
  if (typeof input.pinned !== "boolean") fields.pinned = "Choose pinned or unpinned";
  if (Object.keys(fields).length) throw new AdminContentInputError(fields);
  const hidden = input.hidden as boolean;
  const pinned = input.pinned as boolean;
  if (hidden && pinned) throw new AdminContentInputError({ pinned: "A hidden comment cannot be pinned" });
  return adminTransaction(async (client) => {
    await lockSuperuser(client, account.id);
    const preview = await client.query<{ blog_post_id: string }>(
      "SELECT blog_post_id FROM blog_comment WHERE id = $1", [id]);
    if (!preview.rows[0]) throw new Response("Comment not found", { status: 404 });
    const postId = dbId(preview.rows[0].blog_post_id);
    // Serialize all pin changes for this post before locking comment rows.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('comment-pin'), hashtext($1))", [String(postId)]);
    const post = await client.query("SELECT id FROM blog_blogpost WHERE id = $1 FOR SHARE", [postId]);
    if (!post.rows[0]) throw new Response("Post not found", { status: 404 });
    const found = await client.query<{ blog_post_id: string; content: string; hidden: boolean; pinned: boolean }>(
      "SELECT blog_post_id, content, hidden, pinned FROM blog_comment WHERE id = $1 FOR UPDATE", [id]);
    if (!found.rows[0] || dbId(found.rows[0].blog_post_id) !== postId) {
      throw new AdminContentInputError({ detail: "Comment moved; reload before saving" }, 409);
    }
    const old = found.rows[0];
    if (old.hidden === hidden && old.pinned === pinned) return { id, unchanged: true };
    if (pinned) await client.query(
      "UPDATE blog_comment SET pinned = false WHERE blog_post_id = $1 AND pinned = true AND id <> $2", [postId, id]);
    await client.query("UPDATE blog_comment SET hidden = $2, pinned = $3 WHERE id = $1", [id, hidden, pinned]);
    await logAdminChange(client, account.id, "blog", "comment", id, old.content.slice(0, 200), 2,
      `Changed hidden ${old.hidden} → ${hidden}; pinned ${old.pinned} → ${pinned}`);
    return { id, unchanged: false };
  });
}
