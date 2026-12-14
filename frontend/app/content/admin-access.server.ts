import type { PoolClient } from "pg";
import { requireCurrentAccount } from "../auth/account.server";
import { getReadyAuth } from "../auth/auth.server";

export async function superuserAccount(request: Request) {
  const account = await requireCurrentAccount(request);
  if (!account.is_superuser) throw new Response("Superuser access required", { status: 403 });
  return account;
}

export async function adminTransaction<T>(work: (client: PoolClient) => Promise<T>) {
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export async function lockSuperuser(client: PoolClient, id: number) {
  const { rows } = await client.query<{ is_active: boolean; is_superuser: boolean }>(
    "SELECT is_active, is_superuser FROM users_customuser WHERE id = $1 FOR SHARE", [id]);
  if (!rows[0]?.is_active) throw new Response("Unauthorized", { status: 401 });
  if (!rows[0].is_superuser) throw new Response("Superuser access required", { status: 403 });
}

export async function logAdminChange(client: PoolClient, userId: number,
                                     app: string, model: string, objectId: number,
                                     objectName: string, flag: 1 | 2 | 3, message: string) {
  await client.query(`INSERT INTO django_admin_log
    (action_time, object_id, object_repr, action_flag, change_message, content_type_id, user_id)
    VALUES (now(), $1, $2, $3, $4,
      (SELECT id FROM django_content_type WHERE app_label = $5 AND model = $6 LIMIT 1), $7)`,
  [String(objectId), objectName.slice(0, 200), flag, message, app, model, userId]);
}
