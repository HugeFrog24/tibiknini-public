import { pbkdf2 as pbkdf2Callback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { hashPassword, verifyPassword } from "better-auth/crypto";

const pbkdf2 = promisify(pbkdf2Callback);

export const hashCompatiblePassword = hashPassword;

export async function verifyCompatiblePassword({ hash, password }: { hash: string; password: string }) {
  if (!hash.startsWith("pbkdf2_sha256$")) {
    return verifyPassword({ hash, password });
  }

  const parts = hash.split("$");
  if (parts.length !== 4) return false;
  const [algorithm, iterationText, salt, digest] = parts;
  const iterations = Number(iterationText);
  if (
    algorithm !== "pbkdf2_sha256" ||
    !Number.isSafeInteger(iterations) ||
    iterations < 1 ||
    iterations > 5_000_000 ||
    !salt ||
    !digest ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(digest)
  ) return false;

  const expected = Buffer.from(digest, "base64");
  if (expected.length !== 32) return false;
  const actual = await pbkdf2(password, salt, iterations, expected.length, "sha256");
  return timingSafeEqual(actual, expected);
}
