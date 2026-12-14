import assert from "node:assert/strict";
import { pbkdf2Sync } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const frontend = dirname(dirname(fileURLToPath(import.meta.url)));
const output = join(frontend, "node_modules", ".cache", "password-compat-test.mjs");
await mkdir(dirname(output), { recursive: true });
await build({
  entryPoints: [join(frontend, "app", "auth", "password.server.ts")],
  outfile: output,
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
});
const { hashCompatiblePassword, verifyCompatiblePassword } = await import(pathToFileURL(output).href);

test("archived Django PBKDF2 hashes remain verifiable", async () => {
  const password = "disposable-legacy-password";
  const salt = "disposable-salt";
  const digest = pbkdf2Sync(password, salt, 600_000, 32, "sha256").toString("base64");
  const hash = `pbkdf2_sha256$600000$${salt}$${digest}`;
  assert.equal(await verifyCompatiblePassword({ hash, password }), true);
  assert.equal(await verifyCompatiblePassword({ hash, password: "wrong-password" }), false);
  assert.equal(await verifyCompatiblePassword({ hash: hash.replace("600000", "6000000"), password }), false);
  assert.equal(await verifyCompatiblePassword({ hash: "pbkdf2_sha256$abc$salt$invalid", password }), false);
});

test("new Better Auth hashes remain verifiable", async () => {
  const password = "disposable-new-password";
  const hash = await hashCompatiblePassword(password);
  assert.equal(await verifyCompatiblePassword({ hash, password }), true);
  assert.equal(await verifyCompatiblePassword({ hash, password: "wrong-password" }), false);
});
