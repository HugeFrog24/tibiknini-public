import type { LoaderFunctionArgs } from "react-router";
import { getReadyAuth } from "../auth/auth.server";
import { requireFinishedSetup } from "../auth/account.server";
import { dbId, mediaUrl } from "../content/posts.server";

export async function loader({ params }: LoaderFunctionArgs) {
  await requireFinishedSetup();
  const rawId = params.userId || "";
  if (!/^[1-9]\d*$/.test(rawId) || !Number.isSafeInteger(Number(rawId))) {
    throw new Response("User not found", { status: 404 });
  }
  const { pool } = await getReadyAuth();
  const result = await pool.query<{ id: string; username: string; image: string | null }>(`
    SELECT u.id, u.username, p.image FROM users_customuser u
    LEFT JOIN users_profile p ON p.user_id = u.id
    WHERE u.id = $1 AND u.is_active = true
  `, [rawId]);
  const row = result.rows[0];
  if (!row) throw new Response("User not found", { status: 404 });
  return Response.json({ id: dbId(row.id), username: row.username, avatar: mediaUrl(row.image) },
    { headers: { "cache-control": "no-store" } });
}
