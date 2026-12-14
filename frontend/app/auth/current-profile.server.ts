import type { User } from "../types/user";
import { getProfilePage } from "../content/profiles.server";
import { getReadyAuth } from "./auth.server";
import { requireCurrentAccount } from "./account.server";

export async function getCurrentUserProfile(request: Request): Promise<User> {
  const account = await requireCurrentAccount(request);
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query<{
    first_name: string; last_name: string; email: string;
  }>(`
    SELECT u.first_name, u.last_name, u.email
    FROM users_customuser u
    WHERE u.id = $1 AND u.is_active = true
  `, [account.id]);
  const row = rows[0];
  if (!row) throw new Response("Unauthorized", { status: 401 });
  const page = await getProfilePage(request, account.username).catch((error: unknown) => {
    if (error instanceof Response && error.status === 404) {
      throw new Response("Unauthorized", { status: 401 });
    }
    throw error;
  });
  return {
    id: account.id,
    username: account.username,
    date_joined: page.user.date_joined,
    image: page.user.image,
    is_anonymous: false,
    email: account.is_staff ? row.email : null,
    is_authenticated: true,
    is_staff: account.is_staff,
    is_superuser: account.is_superuser,
    followers: page.followers, following: page.following,
    first_name: row.first_name, last_name: row.last_name,
  };
}
