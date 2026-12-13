import { pbkdf2 as pbkdf2Callback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { betterAuth } from "better-auth";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { username } from "better-auth/plugins";
import pg from "pg";

const pbkdf2 = promisify(pbkdf2Callback);
const { Pool } = pg;

if (!process.env.BETTER_AUTH_SECRET) {
  throw new Error("BETTER_AUTH_SECRET is required for the migration spike");
}

export const pool = new Pool({
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || 5432),
  database: process.env.PGDATABASE,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
});

export async function verifyCompatiblePassword({ hash, password }) {
  if (!hash.startsWith("pbkdf2_sha256$")) {
    return verifyPassword({ hash, password });
  }

  const [algorithm, iterationText, salt, digest] = hash.split("$");
  const iterations = Number(iterationText);
  if (
    algorithm !== "pbkdf2_sha256" ||
    !Number.isSafeInteger(iterations) ||
    iterations < 1 ||
    iterations > 5_000_000 ||
    !salt ||
    !digest ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(digest)
  ) {
    return false;
  }

  const expected = Buffer.from(digest, "base64");
  if (expected.length !== 32) return false;
  const actual = await pbkdf2(password, salt, iterations, expected.length, "sha256");
  return timingSafeEqual(actual, expected);
}

export const auth = betterAuth({
  database: pool,
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: "http://localhost:3000",
  emailAndPassword: {
    enabled: true,
    password: {
      hash: hashPassword,
      verify: verifyCompatiblePassword,
    },
  },
  plugins: [
    username({
      displayUsername: false,
      minUsernameLength: 1,
      maxUsernameLength: 30,
      usernameNormalization: (value) => value.toLowerCase(),
      usernameValidator: (value) => /^[a-z0-9._-]+$/.test(value),
    }),
  ],
});
