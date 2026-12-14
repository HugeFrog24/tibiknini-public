import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import WebSocket from "ws";

if (process.env.PRESENCE_TEST !== "1" || !process.env.POSTGRES_DB?.endsWith("_dev")) {
  throw new Error("Run only against the disposable development database with PRESENCE_TEST=1");
}

const origin = "http://nginx-dev";
const wsUrl = "ws://nginx-dev/ws/presence/";
const tag = randomUUID().replaceAll("-", "").slice(0, 10);
const password = "CedarRiver#2026";
const pool = new pg.Pool({
  host: process.env.POSTGRES_HOST, port: Number(process.env.POSTGRES_PORT || 5432),
  database: process.env.POSTGRES_DB, user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
});

async function write(path, body, cookie = "") {
  return fetch(`${origin}${path}`, {
    method: "POST",
    headers: { origin, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
}

async function register(label) {
  const username = `presence${label}${tag}`;
  const registered = await write("/account/register", {
    username, email: `${username}@example.test`, first_name: label,
    last_name: "Fixture", password, password2: password, recaptcha: "",
  });
  assert.equal(registered.status, 201, await registered.text());
  const row = (await pool.query("SELECT id, uuid FROM users_customuser WHERE username = $1", [username])).rows[0];
  assert.ok(row);
  const login = await write("/api/better-auth/sign-in/username", { username, password, recaptcha: "" });
  assert.equal(login.status, 200, await login.text());
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  return { username, id: Number(row.id), uuid: row.uuid, cookie };
}

function connect(cookie, suppliedOrigin = origin) {
  const ws = new WebSocket(wsUrl, { origin: suppliedOrigin, headers: cookie ? { cookie } : {} });
  ws.messages = [];
  ws.on("message", (bytes) => ws.messages.push(JSON.parse(bytes.toString())));
  return ws;
}

async function opened(ws) {
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  return ws;
}

async function rejected(cookie, suppliedOrigin, expectedStatus) {
  const ws = connect(cookie, suppliedOrigin);
  const status = await new Promise((resolve, reject) => {
    ws.once("unexpected-response", (_request, response) => {
      response.resume();
      ws.terminate();
      resolve(response.statusCode);
    });
    ws.once("error", reject);
  });
  assert.equal(status, expectedStatus);
}

async function message(ws, predicate, timeout = 3000) {
  const existing = ws.messages.find(predicate);
  if (existing) return existing;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.off("message", check); reject(new Error("Presence message timed out")); }, timeout);
    function check(bytes) {
      const value = JSON.parse(bytes.toString());
      if (!predicate(value)) return;
      clearTimeout(timer);
      ws.off("message", check);
      resolve(value);
    }
    ws.on("message", check);
  });
}

async function closed(ws, timeout = 15000) {
  if (ws.readyState === WebSocket.CLOSED) return;
  await Promise.race([
    new Promise((resolve) => ws.once("close", resolve)),
    delay(timeout, undefined, { ref: false }).then(() => { throw new Error("Presence socket did not close"); }),
  ]);
}

const sockets = [];
const users = [];
try {
  const alice = await register("alice"); users.push(alice);
  const bob = await register("bob"); users.push(bob);

  await rejected("", origin, 401);
  await rejected(alice.cookie, "https://elsewhere.test", 403);
  await rejected("better-auth.session_token=forged", origin, 401);

  const a1 = await opened(connect(alice.cookie)); sockets.push(a1);
  const a1Snapshot = await message(a1, (m) => m.type === "presence_snapshot");
  assert.ok(a1Snapshot.users.some((u) => u.user_id === alice.id && u.status === "online"));

  const b1 = await opened(connect(bob.cookie)); sockets.push(b1);
  const b1Snapshot = await message(b1, (m) => m.type === "presence_snapshot");
  assert.ok(b1Snapshot.users.some((u) => u.user_id === alice.id));
  assert.ok(b1Snapshot.users.some((u) => u.user_id === bob.id));
  await message(a1, (m) => m.type === "presence_update" && m.user_id === bob.id && m.status === "online");

  const a2 = await opened(connect(alice.cookie)); sockets.push(a2);
  await message(a2, (m) => m.type === "presence_snapshot");
  const before = b1.messages.length;
  a1.close(); await closed(a1);
  await delay(250);
  assert.ok(!b1.messages.slice(before).some((m) => m.user_id === alice.id && m.status === "offline"));
  assert.equal((await pool.query("SELECT is_online FROM presence_userpresence WHERE user_id = $1", [alice.id])).rows[0].is_online, true);

  a2.send(JSON.stringify({ type: "presence", status: "away", user_id: bob.id }));
  await message(b1, (m) => m.type === "presence_update" && m.user_id === alice.id && m.status === "away");
  assert.equal((await pool.query("SELECT is_online FROM presence_userpresence WHERE user_id = $1", [bob.id])).rows[0].is_online, true);

  const signedOut = await write("/api/better-auth/sign-out", {}, alice.cookie);
  assert.equal(signedOut.status, 200, await signedOut.text());
  await closed(a2);
  await message(b1, (m) => m.type === "presence_update" && m.user_id === alice.id && m.status === "offline", 15000);
  await rejected(alice.cookie, origin, 401);

  b1.close(); await closed(b1);
  await delay(250);
  assert.equal((await pool.query("SELECT is_online FROM presence_userpresence WHERE user_id = $1", [bob.id])).rows[0].is_online, false);
  console.log("Presence integration passed", tag);
} finally {
  for (const ws of sockets) if (ws.readyState === WebSocket.OPEN) ws.close();
  for (const user of users) {
    const login = await write("/api/better-auth/sign-in/username", { username: user.username, password, recaptcha: "" });
    if (login.status === 200) {
      const cookie = login.headers.get("set-cookie")?.split(";")[0];
      await fetch(`${origin}/account/me`, {
        method: "DELETE", headers: { origin, cookie, "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
    }
  }
  await pool.end();
}
