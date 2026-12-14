import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { parse } from "dotenv";
import pg from "pg";
import nodemailer from "nodemailer";

const configPath = join(process.env.SETUP_CONFIG_DIR || "/config", "backend.env");
const config = existsSync(configPath) ? parse(readFileSync(configPath)) : {};
const pool = new pg.Pool({
  host: config.POSTGRES_HOST || process.env.POSTGRES_HOST,
  port: Number(config.POSTGRES_PORT || process.env.POSTGRES_PORT || 5432),
  database: config.POSTGRES_DB || process.env.POSTGRES_DB,
  user: config.POSTGRES_USER || process.env.POSTGRES_USER,
  password: config.POSTGRES_PASSWORD || process.env.POSTGRES_PASSWORD,
  max: 2,
  connectionTimeoutMillis: 5000,
  query_timeout: 10000,
});
// PostgreSQL restarts can close an idle client between polls. Without this
// listener, pg emits an unhandled pool error and terminates the worker.
pool.on("error", (error) => {
  console.error("Mail worker idle database connection closed:", error.message);
});

let lastPoll = 0;
let stopping = false;
const healthServer = createServer((_request, response) => {
  response.writeHead(Date.now() - lastPoll < 30_000 ? 200 : 503);
  response.end("mail worker\n");
}).listen(3002, "0.0.0.0");

async function claim() {
  // The worker is present during the first-run wizard, before the app creates
  // its schema. Polling still proves the database connection is healthy.
  const table = await pool.query("SELECT to_regclass('public.mail_outbox') AS name");
  if (!table.rows[0].name) return null;
  const token = randomUUID();
  const { rows } = await pool.query(`
    WITH due AS (
      SELECT id FROM mail_outbox
      WHERE delivered_at IS NULL AND available_at <= now()
        AND (leased_until IS NULL OR leased_until < now())
      ORDER BY available_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE mail_outbox AS m
    SET lease_token = $1, leased_until = now() + interval '45 seconds'
    FROM due WHERE m.id = due.id
    RETURNING m.*
  `, [token]);
  return rows[0];
}

async function finish(job, error = null) {
  if (error === null) {
    await pool.query(`
      WITH completed AS (
        UPDATE mail_outbox SET delivered_at = now(), leased_until = NULL,
          lease_token = NULL, last_error = NULL, body = '', reply_to = NULL
        WHERE id = $1 AND lease_token = $2 RETURNING notification_id
      )
      UPDATE notifications_notification SET email_sent = true
      WHERE id IN (SELECT notification_id FROM completed)
    `, [job.id, job.lease_token]);
  } else {
    await pool.query(`
      UPDATE mail_outbox SET attempts = attempts + 1,
        available_at = now() + make_interval(secs => LEAST(3600, 5 * power(2, LEAST(attempts, 9)))::integer),
        leased_until = NULL, lease_token = NULL, last_error = $3
      WHERE id = $1 AND lease_token = $2
    `, [job.id, job.lease_token, String(error).slice(0, 500)]);
  }
}

async function discard(job, reason) {
  await pool.query(`UPDATE mail_outbox SET delivered_at = now(),
    leased_until = NULL, lease_token = NULL, last_error = $3, body = '', reply_to = NULL
    WHERE id = $1 AND lease_token = $2`, [job.id, job.lease_token, reason]);
}

async function deliver(job) {
  if (job.expires_at && new Date(job.expires_at) <= new Date()) {
    await discard(job, "expired before delivery");
    return;
  }
  if (job.notification_id && job.cancel_on_notification_delete) {
    const notification = await pool.query(
      "SELECT id FROM notifications_notification WHERE id = $1", [job.notification_id]);
    if (!notification.rowCount) {
      await discard(job, "notification removed before delivery");
      return;
    }
  }
  if (job.recipient_user_id) {
    const owner = await pool.query(`SELECT u.email, u.is_active,
      COALESCE(p.email_comments, true) AS email_comments,
      COALESCE(p.email_follows, true) AS email_follows
      FROM users_customuser u
      LEFT JOIN notifications_notificationpreference p ON p.user_id = u.id
      WHERE u.id = $1`, [job.recipient_user_id]);
    const user = owner.rows[0];
    if (!user || user.email.toLowerCase() !== job.recipient.toLowerCase() ||
        (job.require_active && !user.is_active) ||
        (job.preference_kind === "email_comments" && !user.email_comments) ||
        (job.preference_kind === "email_follows" && !user.email_follows)) {
      await discard(job, "recipient or preference changed before delivery");
      return;
    }
  }
  const { rows } = await pool.query(`SELECT host, port, username, password,
    use_tls, from_email FROM core_smtpsettings ORDER BY id LIMIT 1`);
  const smtp = rows[0];
  if (!smtp?.host || !smtp.from_email) throw new Error("SMTP setup is incomplete");
  const recipient = job.recipient === "@site" ? smtp.from_email : job.recipient;
  const transport = nodemailer.createTransport({
    host: smtp.host, port: smtp.port, secure: smtp.port === 465,
    requireTLS: smtp.use_tls && smtp.port !== 465,
    ignoreTLS: !smtp.use_tls,
    auth: smtp.username ? { user: smtp.username, pass: smtp.password } : undefined,
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000,
  });
  try {
    const domain = smtp.from_email.split("@")[1] || "localhost";
    const digest = createHash("sha256").update(job.dedupe_key).digest("hex");
    const result = await transport.sendMail({
      from: smtp.from_email, to: recipient, replyTo: job.reply_to || undefined,
      subject: job.subject, text: job.body,
      messageId: `<${digest}@${domain}>`,
    });
    if (!result.accepted?.length) throw new Error("SMTP did not accept the recipient");
    await finish(job);
  } finally {
    transport.close();
  }
}

async function loop() {
  while (!stopping) {
    try {
      const job = await claim();
      lastPoll = Date.now();
      if (job) {
        try { await deliver(job); }
        catch (error) {
          console.error("Mail delivery failed:", job.id, error);
          await finish(job, error);
        }
        continue;
      }
    } catch (error) {
      console.error("Mail worker poll failed:", error);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  await pool.end();
}

function stop() {
  stopping = true;
  healthServer.close();
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
void loop();
