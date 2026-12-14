import { randomUUID } from "node:crypto";
import { chown, chmod, mkdir, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve, sep } from "node:path";
import sharp from "sharp";
import { AccountInputError } from "./account.server";
import { getReadyAuth } from "./auth.server";

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const ACCEPTED_FORMATS = new Set(["jpeg", "png", "gif", "webp"]);

function mediaRoot() {
  const root = process.env.MEDIA_PATH;
  if (!root || !isAbsolute(root)) throw new Error("MEDIA_PATH must be an absolute bind mount");
  return root;
}

function mediaOwner() {
  const uid = Number(process.env.MEDIA_OWNER_UID);
  const gid = Number(process.env.MEDIA_OWNER_GID);
  if (!Number.isSafeInteger(uid) || uid < 0 || !Number.isSafeInteger(gid) || gid < 0) {
    throw new Error("MEDIA_OWNER_UID and MEDIA_OWNER_GID must be set");
  }
  return { uid, gid };
}

export async function prepareAccountImageDirectory(userUuid: string) {
  const { uid, gid } = mediaOwner();
  const imageDirectory = join(mediaRoot(), "profile_pics");
  const userDirectory = join(imageDirectory, userUuid);
  try {
    await chown(imageDirectory, uid, gid);
    await chmod(imageDirectory, 0o755);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  try {
    await chown(userDirectory, uid, gid);
    await chmod(userDirectory, 0o755);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

async function removeOldImage(root: string, userUuid: string, image: string | null) {
  const prefix = `profile_pics/${userUuid}/`;
  if (!image?.startsWith(prefix)) return;
  const target = resolve(root, image);
  if (!target.startsWith(resolve(root) + sep)) return;
  try {
    await unlink(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error("Could not remove old profile image:", error);
    }
  }
}

async function checkImageActor(client: import("pg").PoolClient, actorId?: number) {
  if (actorId === undefined) return;
  const { rows } = await client.query<{ is_active: boolean; is_superuser: boolean }>(
    "SELECT is_active, is_superuser FROM users_customuser WHERE id = $1 FOR SHARE", [actorId]);
  if (!rows[0]?.is_active || !rows[0].is_superuser) {
    throw new Response("Superuser access required", { status: 403 });
  }
}

async function logImageChange(client: import("pg").PoolClient, actorId: number,
                              targetId: number, username: string, verb: string) {
  await client.query(`INSERT INTO django_admin_log
    (action_time, object_id, object_repr, action_flag, change_message, content_type_id, user_id)
    VALUES (now(), $1, $2, 2, $3,
      (SELECT id FROM django_content_type WHERE app_label = 'users' AND model = 'profile' LIMIT 1), $4)`,
  [String(targetId), username.slice(0, 200), verb, actorId]);
}

export async function uploadAccountImage(userUuid: string, request: Request, adminActorId?: number) {
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_UPLOAD_BYTES + 50_000) {
    throw new AccountInputError({ image: "Image must be at most 2 MB" }, 413);
  }
  const form = await request.formData();
  if (form.getAll("image").length !== 1 || [...form.keys()].some((key) => key !== "image")) {
    throw new AccountInputError({ image: "Upload one image" });
  }
  const file = form.get("image");
  if (!(file instanceof File) || file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
    throw new AccountInputError({ image: "Choose an image of at most 2 MB" });
  }
  const input = Buffer.from(await file.arrayBuffer());
  let output: Buffer;
  try {
    const image = sharp(input, { limitInputPixels: 20_000_000, pages: 1 });
    const metadata = await image.metadata();
    if (!metadata.format || !ACCEPTED_FORMATS.has(metadata.format) || !metadata.width || !metadata.height) {
      throw new Error("Unsupported image format");
    }
    output = await image.rotate().resize({ width: 300, height: 300, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 90 }).toBuffer();
  } catch {
    throw new AccountInputError({ image: "Choose a valid JPEG, PNG, GIF or WebP image" });
  }
  const root = mediaRoot();
  const { uid, gid } = mediaOwner();
  const relative = `profile_pics/${userUuid}/${randomUUID()}.jpg`;
  const path = join(root, relative);
  const userDirectory = join(root, "profile_pics", userUuid);
  await mkdir(userDirectory, { recursive: true });
  // Keep the shared bind mount writable by the pinned backend UID during the
  // gradual cutover, including older uploads still served through Nginx.
  await prepareAccountImageDirectory(userUuid);
  try {
    await writeFile(path, output, { flag: "wx", mode: 0o644 });
    await chown(path, uid, gid);
  } catch (error) {
    await unlink(path).catch(() => undefined);
    throw error;
  }
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  let oldImage: string | null = null;
  try {
    await client.query("BEGIN");
    await checkImageActor(client, adminActorId);
    await client.query(`INSERT INTO users_profile (user_id, bio)
      SELECT id, '' FROM users_customuser
      WHERE uuid::text = $1 AND ($2::bigint IS NOT NULL OR is_active = true)
      ON CONFLICT (user_id) DO NOTHING`, [userUuid, adminActorId ?? null]);
    const current = await client.query<{ image: string | null; id: number; username: string }>(`
      SELECT p.image, u.id, u.username FROM users_profile p
      JOIN users_customuser u ON u.id = p.user_id
      WHERE u.uuid::text = $1 AND ($2::bigint IS NOT NULL OR u.is_active = true)
      FOR UPDATE OF p FOR SHARE OF u
    `, [userUuid, adminActorId ?? null]);
    if (!current.rowCount) throw new Response(adminActorId === undefined ? "Unauthorized" : "User not found",
      { status: adminActorId === undefined ? 401 : 404 });
    oldImage = current.rows[0].image;
    await client.query(`
      UPDATE users_profile p SET image = $2
      FROM users_customuser u
      WHERE p.user_id = u.id AND u.uuid::text = $1
    `, [userUuid, relative]);
    if (adminActorId !== undefined) await logImageChange(client, adminActorId,
      current.rows[0].id, current.rows[0].username, "Replaced profile image");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    await unlink(path).catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  await removeOldImage(root, userUuid, oldImage);
  return { image: `/media/${relative}` };
}

export async function deleteAccountImage(userUuid: string, adminActorId?: number) {
  const root = mediaRoot();
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  let oldImage: string | null = null;
  try {
    await client.query("BEGIN");
    await checkImageActor(client, adminActorId);
    const current = await client.query<{ image: string | null; id: number; username: string }>(`
      SELECT p.image, u.id, u.username FROM users_profile p
      JOIN users_customuser u ON u.id = p.user_id
      WHERE u.uuid::text = $1 AND ($2::bigint IS NOT NULL OR u.is_active = true)
      FOR UPDATE OF p FOR SHARE OF u
    `, [userUuid, adminActorId ?? null]);
    if (!current.rowCount) throw new Response(adminActorId === undefined ? "Unauthorized" : "User not found",
      { status: adminActorId === undefined ? 401 : 404 });
    oldImage = current.rows[0].image;
    await client.query(`
      UPDATE users_profile p SET image = NULL
      FROM users_customuser u
      WHERE p.user_id = u.id AND u.uuid::text = $1
    `, [userUuid]);
    if (adminActorId !== undefined && oldImage) await logImageChange(client, adminActorId,
      current.rows[0].id, current.rows[0].username, "Removed profile image");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await removeOldImage(root, userUuid, oldImage);
}

export async function removeDeletedAccountImage(userUuid: string, image: string) {
  await removeOldImage(mediaRoot(), userUuid, image);
}
