import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPassword } from "better-auth/crypto";

process.env.BETTER_AUTH_SECRET ??= "disposable-auth-verifier-test-secret-32-chars";
const { verifyCompatiblePassword, pool } = await import("./auth.mjs");

test("new Better Auth passwords use its verifier", async () => {
  try {
    const hash = await hashPassword("disposable-test-password");
    assert.equal(
      await verifyCompatiblePassword({ hash, password: "disposable-test-password" }),
      true,
    );
    assert.equal(
      await verifyCompatiblePassword({ hash, password: "incorrect-password" }),
      false,
    );
  } finally {
    await pool.end();
  }
});
