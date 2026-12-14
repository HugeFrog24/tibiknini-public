import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { betterAuth } from "better-auth";
import { parse } from "dotenv";
import pg from "pg";
import { WebSocket, WebSocketServer } from "ws";

const configDir = process.env.SETUP_CONFIG_DIR || join(process.cwd(), "auth-data");
const port = Number(process.env.PRESENCE_PORT || 3001);
const connections = new Map();
const wss = new WebSocketServer({ noServer: true, maxPayload: 256, perMessageDeflate: false });
let state;
let initialization;
let operations = Promise.resolve();

function enqueue(operation) {
  operations = operations.then(operation).catch((error) => console.error("Presence update failed:", error));
  return operations;
}

function authConfig() {
  const path = join(configDir, "backend.env");
  if (!existsSync(path)) return null;
  const config = parse(readFileSync(path));
  const keys = ["POSTGRES_HOST", "POSTGRES_PORT", "POSTGRES_DB", "POSTGRES_USER", "POSTGRES_PASSWORD"];
  if (!keys.every((key) => config[key])) return null;
  const secretPath = join(configDir, "better-auth-secret");
  const secret = process.env.BETTER_AUTH_SECRET || (existsSync(secretPath) && readFileSync(secretPath, "utf8").trim());
  if (!secret || secret.length < 32) return null;
  return { config, secret };
}

async function getState() {
  if (state) return state;
  if (initialization) return initialization;
  initialization = (async () => {
    const values = authConfig();
    if (!values) return null;
    const { config, secret } = values;
    const pool = new pg.Pool({
      host: config.POSTGRES_HOST,
      port: Number(config.POSTGRES_PORT),
      database: config.POSTGRES_DB,
      user: config.POSTGRES_USER,
      password: config.POSTGRES_PASSWORD,
      connectionTimeoutMillis: 3000,
    });
    pool.on("error", (error) => console.error("Presence database pool error:", error.message));
    try {
      // Compose runs one presence process. Clear rows left by a crashed process
      // before accepting a new connection; the browser snapshot comes from live sockets.
      await pool.query("UPDATE presence_userpresence SET is_online = false, channel_name = '' WHERE is_online = true");
      const domain = process.env.DOMAIN_NAME || "localhost";
      const loopback = domain === "localhost" || domain === "127.0.0.1";
      const auth = betterAuth({
        database: pool,
        secret,
        basePath: "/api/better-auth",
        baseURL: { allowedHosts: [domain, "localhost", "localhost:*", "127.0.0.1", "127.0.0.1:*", "frontend:3000"], protocol: "auto" },
        advanced: {
          trustedProxyHeaders: true,
          useSecureCookies: process.env.AUTH_SECURE_COOKIES === "false" ? false : !loopback,
          ipAddress: { ipAddressHeaders: ["x-real-ip"] },
        },
      });
      state = { pool, auth };
      return state;
    } catch (error) {
      await pool.end();
      throw error;
    }
  })().finally(() => { initialization = undefined; });
  return initialization;
}

async function authenticatedUser(request) {
  const current = await getState();
  if (!current) return null;
  const cookie = request.headers.cookie || "";
  if (!cookie) return null;
  const session = await current.auth.api.getSession({
    headers: new Headers({ cookie, host: "frontend:3000" }),
    query: { disableCookieCache: true },
  });
  if (!session?.user?.id) return null;
  const { rows } = await current.pool.query(`
    SELECT u.id FROM users_customuser u
    JOIN auth_legacy_user_map m ON m.legacy_user_id = u.id
    WHERE m.auth_user_id = $1 AND u.uuid::text = $1 AND u.is_active = true
  `, [session.user.id]);
  const userId = Number(rows[0]?.id);
  return Number.isSafeInteger(userId) && userId > 0 ? userId : null;
}

function aggregateStatus(userId) {
  let away = false;
  for (const connection of connections.values()) {
    if (connection.userId !== userId) continue;
    if (connection.status === "online") return "online";
    away = true;
  }
  return away ? "away" : "offline";
}

function snapshot() {
  const users = new Map();
  for (const { userId } of connections.values()) users.set(userId, aggregateStatus(userId));
  return [...users].map(([user_id, status]) => ({ user_id, status }));
}

function send(socket, value) {
  if (socket.readyState !== WebSocket.OPEN) return;
  if (socket.bufferedAmount > 65536) return socket.terminate();
  socket.send(JSON.stringify(value));
}

function broadcast(value) {
  for (const socket of connections.keys()) send(socket, value);
}

async function persistStatus(userId, status) {
  await state.pool.query(`
    INSERT INTO presence_userpresence (last_seen, is_online, channel_name, user_id)
    VALUES (now(), $2, '', $1)
    ON CONFLICT (user_id) DO UPDATE SET
      last_seen = now(), is_online = EXCLUDED.is_online, channel_name = ''
  `, [userId, status !== "offline"]);
}

function validOrigin(request) {
  try {
    const origin = new URL(request.headers.origin);
    return ["http:", "https:"].includes(origin.protocol) &&
      origin.host === request.headers.host?.toLowerCase();
  } catch { return false; }
}

function reject(socket, status, reason) {
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

const server = createServer((request, response) => {
  if (request.url === "/health") {
    response.writeHead(200).end("ok");
  } else {
    response.writeHead(404).end();
  }
});

server.on("upgrade", async (request, socket, head) => {
  if (request.url !== "/ws/presence/") return reject(socket, 404, "Not Found");
  if (!validOrigin(request)) return reject(socket, 403, "Forbidden");
  try {
    const userId = await authenticatedUser(request);
    if (userId == null) return reject(socket, 401, "Unauthorized");
    if (socket.destroyed) return;
    wss.handleUpgrade(request, socket, head, (ws) => wss.emit("connection", ws, request, userId));
  } catch (error) {
    console.error("Presence authentication failed:", error);
    reject(socket, 503, "Service Unavailable");
  }
});

wss.on("connection", (ws, request, userId) => {
  let checking = false;
  let alive = true;
  ws.on("pong", () => { alive = true; });
  const sessionTimer = setInterval(async () => {
    if (checking || ws.readyState !== WebSocket.OPEN) return;
    checking = true;
    try {
      if (await authenticatedUser(request) !== userId) ws.close(4001, "Session expired");
    } catch (error) {
      console.error("Presence session recheck failed:", error);
      ws.close(4001, "Session unavailable");
    } finally { checking = false; }
  }, 10000);
  const heartbeatTimer = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (!alive) return ws.terminate();
    alive = false;
    ws.ping();
  }, 25000);

  enqueue(async () => {
    if (ws.readyState !== WebSocket.OPEN) return;
    const previous = aggregateStatus(userId);
    connections.set(ws, { userId, status: "online", windowStart: 0, messageCount: 0 });
    try { await persistStatus(userId, "online"); }
    catch (error) { connections.delete(ws); ws.close(1011, "Presence unavailable"); throw error; }
    if (ws.readyState !== WebSocket.OPEN) {
      connections.delete(ws);
      await persistStatus(userId, aggregateStatus(userId));
      return;
    }
    send(ws, { type: "presence_snapshot", users: snapshot() });
    if (previous !== "online") broadcast({ type: "presence_update", user_id: userId, status: "online" });
  });

  ws.on("message", (bytes) => {
    let message;
    try { message = JSON.parse(bytes.toString()); } catch { return ws.close(4000, "Invalid message"); }
    if (message?.type !== "presence" || !["online", "away"].includes(message.status)) return;
    enqueue(async () => {
      const connection = connections.get(ws);
      if (!connection || ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - connection.windowStart >= 10000) {
        connection.windowStart = Date.now();
        connection.messageCount = 0;
      }
      if (++connection.messageCount > 20) return ws.close(4008, "Too many updates");
      const previous = aggregateStatus(userId);
      const oldStatus = connection.status;
      connection.status = message.status;
      const next = aggregateStatus(userId);
      if (previous === next) return;
      try { await persistStatus(userId, next); }
      catch (error) { connection.status = oldStatus; ws.close(1011, "Presence unavailable"); throw error; }
      broadcast({ type: "presence_update", user_id: userId, status: next });
    });
  });

  ws.on("close", () => {
    clearInterval(sessionTimer);
    clearInterval(heartbeatTimer);
    enqueue(async () => {
      if (!connections.has(ws)) return;
      const previous = aggregateStatus(userId);
      connections.delete(ws);
      const next = aggregateStatus(userId);
      await persistStatus(userId, next);
      if (previous !== next) broadcast({ type: "presence_update", user_id: userId, status: next });
    });
  });
  ws.on("error", (error) => console.error("Presence WebSocket error:", error));
});

server.listen(port, "0.0.0.0", () => console.log(`Presence listening on ${port}`));
