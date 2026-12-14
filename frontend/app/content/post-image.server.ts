import { randomUUID } from "node:crypto";
import { chown, chmod, mkdir, realpath, rmdir, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import sharp from "sharp";

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 3 * 1024 * 1024;
const ACCEPTED_FORMATS = new Set(["jpeg", "png", "gif", "webp"]);

export class InvalidPostImageError extends Error {
  constructor(message = "Choose a valid JPEG, PNG, GIF or WebP image of at most 2 MB") {
    super(message);
  }
}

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

export async function preparePostImage(file: File | null) {
  if (!file) return null;
  if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) throw new InvalidPostImageError();
  try {
    const input = Buffer.from(await file.arrayBuffer());
    const image = sharp(input, { limitInputPixels: 20_000_000, pages: 1 });
    const metadata = await image.metadata();
    if (!metadata.format || !ACCEPTED_FORMATS.has(metadata.format) ||
        !metadata.width || !metadata.height) throw new InvalidPostImageError();
    const output = await image.rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 86 }).toBuffer();
    if (!output.length || output.length > MAX_OUTPUT_BYTES) throw new InvalidPostImageError();
    return output;
  } catch {
    throw new InvalidPostImageError();
  }
}

function safePostImagePath(name: string) {
  const parts = name.split("/");
  if (parts[0] !== "blog_images" || parts.length < 2 ||
      parts.some((part) => !part || part === "." || part === ".." || part.includes("\\"))) {
    return null;
  }
  const root = resolve(mediaRoot());
  const full = resolve(root, ...parts);
  return full.startsWith(root + sep) ? full : null;
}

export async function writePostImage(postId: number, output: Buffer) {
  const root = mediaRoot();
  const { uid, gid } = mediaOwner();
  const realRoot = await realpath(root);
  const imageRoot = join(root, "blog_images");
  await mkdir(imageRoot, { recursive: true });
  const realImageRoot = await realpath(imageRoot);
  if (!realImageRoot.startsWith(realRoot + sep)) throw new Error("Media directory escaped bind mount");
  const folder = join(root, "blog_images", String(postId));
  await mkdir(folder, { recursive: true });
  const realFolder = await realpath(folder);
  if (!realFolder.startsWith(realRoot + sep)) throw new Error("Media directory escaped bind mount");
  await chown(imageRoot, uid, gid);
  await chmod(imageRoot, 0o755);
  await chown(folder, uid, gid);
  await chmod(folder, 0o755);
  const name = `blog_images/${postId}/${randomUUID()}.jpg`;
  const path = join(root, name);
  try {
    await writeFile(path, output, { flag: "wx", mode: 0o644 });
    await chown(path, uid, gid);
  } catch (error) {
    await unlink(path).catch(() => undefined);
    throw error;
  }
  return name;
}

export async function removePostImage(name: string | null | undefined) {
  if (!name) return;
  const path = safePostImagePath(name);
  if (!path) return;
  try {
    const root = await realpath(mediaRoot());
    const parent = await realpath(dirname(path));
    if (!parent.startsWith(root + sep)) throw new Error("Media directory escaped bind mount");
    await unlink(path);
    if (relative(root, parent).split(sep).length > 1) {
      await rmdir(parent).catch(() => undefined);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error("Could not remove post image:", error);
    }
  }
}
