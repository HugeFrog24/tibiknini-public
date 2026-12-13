import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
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

export async function uploadAccountImage(userUuid: string, request: Request) {
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_UPLOAD_BYTES + 50_000) {
    throw new AccountInputError({ image: "Image must be at most 2 MB" }, 413);
  }
  const form = await request.formData();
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
  const relative = `profile_pics/${userUuid}/${randomUUID()}.jpg`;
  const path = join(root, relative);
  await mkdir(join(root, `profile_pics/${userUuid}`), { recursive: true });
  // Media is public through Nginx, which runs under a different container UID.
  await writeFile(path, output, { flag: "wx", mode: 0o644 });
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  let oldImage: string | null = null;
  try {
    await client.query("BEGIN");
    const current = await client.query(`
      SELECT p.image FROM users_profile p
      JOIN users_customuser u ON u.id = p.user_id
      WHERE u.uuid::text = $1 AND u.is_active = true FOR UPDATE OF p
    `, [userUuid]);
    if (!current.rowCount) throw new Response("Unauthorized", { status: 401 });
    oldImage = current.rows[0].image;
    await client.query(`
      UPDATE users_profile p SET image = $2
      FROM users_customuser u
      WHERE p.user_id = u.id AND u.uuid::text = $1 AND u.is_active = true
    `, [userUuid, relative]);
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

export async function deleteAccountImage(userUuid: string) {
  const root = mediaRoot();
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  let oldImage: string | null = null;
  try {
    await client.query("BEGIN");
    const current = await client.query(`
      SELECT p.image FROM users_profile p
      JOIN users_customuser u ON u.id = p.user_id
      WHERE u.uuid::text = $1 AND u.is_active = true FOR UPDATE OF p
    `, [userUuid]);
    if (!current.rowCount) throw new Response("Unauthorized", { status: 401 });
    oldImage = current.rows[0].image;
    await client.query(`
      UPDATE users_profile p SET image = NULL
      FROM users_customuser u
      WHERE p.user_id = u.id AND u.uuid::text = $1 AND u.is_active = true
    `, [userUuid]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await removeOldImage(root, userUuid, oldImage);
}
