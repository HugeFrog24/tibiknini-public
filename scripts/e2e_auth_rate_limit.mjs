// Runs only against a marked, bind-mounted restored production-image clone.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

const project = process.env.E2E_RATE_LIMIT_PROJECT;
const dataRoot = process.env.E2E_RATE_LIMIT_DATA_DIR;
const base = process.env.E2E_BASE_URL;
const local = process.env.E2E_RATE_LIMIT_MODE === "dev";
if (!project || !dataRoot || !base) throw new Error("Set E2E_RATE_LIMIT_PROJECT, E2E_RATE_LIMIT_DATA_DIR, and E2E_BASE_URL");
const origin = new URL(base);
assert.equal(origin.protocol, local ? "http:" : "https:");
assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname));
assert.equal(readFileSync(join(dataRoot, "config", local ? ".allow-local-release" : ".allow-e2e-rate-limit"), "utf8").trim(), project);

const postgres = `${project}-${local ? "postgres-dev" : "postgres"}-1`;
const frontend = `${project}-${local ? "frontend-dev" : "frontend"}-1`;
function inspect(name, service, destination, source) {
  const [container] = JSON.parse(execFileSync("docker", ["inspect", name], { encoding: "utf8" }));
  assert.equal(container.Config.Labels["com.docker.compose.project"], project);
  assert.equal(container.Config.Labels["com.docker.compose.service"], service);
  assert.equal(container.State.Running, true);
  const mount = container.Mounts.find((item) => item.Destination === destination);
  assert.equal(mount?.Type, "bind");
  assert.equal(resolve(mount.Source).toLowerCase(), resolve(dataRoot, source).toLowerCase());
}
inspect(postgres, local ? "postgres-dev" : "postgres", "/var/lib/postgresql/data", "postgres");
inspect(frontend, local ? "frontend-dev" : "frontend", "/config", "config");

function db(sql) {
  return execFileSync("docker", ["exec", postgres, "psql", "-X", "-v", "ON_ERROR_STOP=1",
    "-U", local ? "tibiknini_dev" : "postgres", "-d", local ? "tibiknini_dev" : "tibiknini",
    "-Atc", sql], { encoding: "utf8", timeout: 30000 }).trim();
}
const counts = db("SELECT (SELECT count(*) FROM users_customuser) || '|' || (SELECT count(*) FROM blog_blogpost)");
if (!local) assert.equal(counts, "3|10");
const username = db(`SELECT u.username FROM users_customuser u
  JOIN auth_legacy_user_map m ON m.legacy_user_id = u.id
  WHERE u.is_active AND NOT u.password_change_required LIMIT 1`);
assert.ok(username, "The restored clone needs one active mapped account");

const usernamePath = "/api/better-auth/sign-in/username";
const socialPath = "/api/better-auth/sign-in/social";
function clearTestBuckets() {
  db(`DELETE FROM public."rateLimit" WHERE key LIKE '%/sign-in/username' OR key LIKE '%/sign-in/social'`);
}
function bucketCount(path) {
  const count = db(`SELECT count FROM public."rateLimit" WHERE key LIKE '%${path}'`);
  assert.ok(count, `Missing database rate-limit row for ${path}`);
  return Number(count);
}
async function post(path, body, spoof = false) {
  const response = await fetch(new URL(path, origin), {
    method: "POST",
    headers: {
      origin: origin.origin,
      "content-type": "application/json",
      ...(spoof ? { "x-real-ip": "198.51.100.77", "x-forwarded-for": "198.51.100.88" } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  await response.arrayBuffer();
  return response.status;
}
async function waitForFrontend() {
  for (let attempt = 0; attempt < (local ? 120 : 40); attempt++) {
    const status = execFileSync("docker", ["inspect", frontend, "--format", "{{.State.Health.Status}}"],
      { encoding: "utf8" }).trim();
    if (status === "healthy") return;
    await pause(local ? 500 : 250);
  }
  throw new Error("Frontend did not recover after restart");
}

try {
  clearTestBuckets();
  const wrongPassword = randomBytes(32).toString("base64url");
  for (let i = 0; i < 3; i++) {
    assert.equal(await post(usernamePath, { username, password: wrongPassword }, i === 2), 401);
  }
  assert.equal(await post(usernamePath, { username, password: wrongPassword }, true), 429);
  assert.equal(bucketCount("/sign-in/username"), 3);

  execFileSync("docker", ["restart", frontend], { timeout: 30000 });
  await waitForFrontend();
  assert.equal(bucketCount("/sign-in/username"), 3);
  if (local) {
    // Vite can take longer than the login window to restart. The stored count
    // proves persistence; production-image runs additionally require 429.
    assert.ok([401, 429].includes(await post(usernamePath, { username, password: wrongPassword })));
  } else {
    assert.equal(await post(usernamePath, { username, password: wrongPassword }), 429);
  }

  clearTestBuckets();
  const unknown = `missing${randomBytes(8).toString("hex")}`;
  for (let i = 0; i < 3; i++) {
    assert.equal(await post(usernamePath, { username: unknown, password: wrongPassword }), 401);
  }
  assert.equal(await post(usernamePath, { username: unknown, password: wrongPassword }), 429);
  assert.equal(bucketCount("/sign-in/username"), 3);

  clearTestBuckets();
  const statuses = await Promise.all(Array.from({ length: 16 }, (_, i) =>
    post(socialPath, { provider: "unsupported" }, i % 2 === 0)));
  assert.equal(statuses.filter((status) => status === 404).length, 3, JSON.stringify(statuses));
  assert.equal(statuses.filter((status) => status === 429).length, 13, JSON.stringify(statuses));
  assert.equal(bucketCount("/sign-in/social"), 3);
  assert.equal(db("SELECT (SELECT count(*) FROM users_customuser) || '|' || (SELECT count(*) FROM blog_blogpost)"), counts);
  console.log(local
    ? "PASS: login counter persists across dev restart, unknown users count, and concurrent requests are atomic"
    : "PASS: login limit persists across restart, unknown users count, and concurrent requests are atomic");
} finally {
  clearTestBuckets();
}
