import { isIP } from "node:net";
import { enqueueMail } from "../mail/outbox.server";
import type { PoolClient } from "pg";
import { requireCurrentAccount } from "../auth/account.server";
import { getReadyAuth } from "../auth/auth.server";
import { requireFinishedSetup } from "../setup/setup-config.server";

export type PolicyKind = "privacy" | "terms";

const policyTables = { privacy: "core_privacypolicy", terms: "core_termsofservice" } as const;

function policyTable(kind: string) {
  if (kind !== "privacy" && kind !== "terms") throw new Response("Policy not found", { status: 404 });
  return policyTables[kind];
}

async function requireSuperuser(request: Request) {
  await requireFinishedSetup();
  const account = await requireCurrentAccount(request);
  if (!account.is_superuser) throw new Response("Forbidden", { status: 403 });
}

async function requireContactAdmin(request: Request) {
  await requireFinishedSetup();
  const account = await requireCurrentAccount(request);
  // The old Django admin grants contact-message access to a superuser by default.
  if (!account.is_superuser) throw new Response("Forbidden", { status: 403 });
}

export async function readPolicy(kind: string) {
  await requireFinishedSetup();
  const table = policyTable(kind);
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query<{
    title: string; content: string; version: number; last_updated: Date; site_title: string;
  }>(`SELECT p.title, p.content, p.version, p.last_updated,
      (SELECT site_title FROM core_siteinfo ORDER BY id LIMIT 1) AS site_title
    FROM ${table} p ORDER BY p.id LIMIT 1`);
  const policy = rows[0];
  if (!policy) throw new Response("Policy not found", { status: 404 });
  return {
    title: policy.title,
    content: policy.content.split("{SITE_NAME}").join(policy.site_title || ""),
    version: policy.version,
    last_updated: policy.last_updated.toISOString(),
  };
}

export async function readEditablePolicy(request: Request, kind: string) {
  await requireSuperuser(request);
  const table = policyTable(kind);
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query<{
    title: string; content: string; version: number; last_updated: Date;
  }>(`SELECT title, content, version, last_updated FROM ${table} ORDER BY id LIMIT 1`);
  if (!rows[0]) throw new Response("Policy not found", { status: 404 });
  return { ...rows[0], last_updated: rows[0].last_updated.toISOString() };
}

export async function updatePolicy(request: Request, kind: string, input: Record<string, unknown>) {
  await requireSuperuser(request);
  const table = policyTable(kind);
  if (Object.keys(input).some((key) => !["title", "content", "expected_version"].includes(key))) {
    throw new Response("Unknown policy field", { status: 400 });
  }
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const content = typeof input.content === "string" ? input.content : "";
  const expectedVersion = input.expected_version;
  if (!title || [...title].length > 50 || /[\u0000-\u001f]/.test(title)) {
    throw new Response("Enter a title of at most 50 characters", { status: 400 });
  }
  if (!content.trim() || content.includes("\u0000") || Buffer.byteLength(content, "utf8") > 100_000) {
    throw new Response("Enter policy text of at most 100 KB", { status: 400 });
  }
  if (!Number.isSafeInteger(expectedVersion) || Number(expectedVersion) < 1) {
    throw new Response("Reload this policy before saving", { status: 400 });
  }
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{
      title: string; content: string; version: number; last_updated: Date;
    }>(`UPDATE ${table} SET title = $1, content = $2, version = version + 1, last_updated = now()
      WHERE id = (SELECT id FROM ${table} ORDER BY id LIMIT 1) AND version = $3
      RETURNING title, content, version, last_updated`, [title, content, expectedVersion]);
    if (!rows[0]) throw new Response("Policy changed; reload before saving", { status: 409 });
    const policy = rows[0];
    const site = await client.query<{ site_title: string }>(
      "SELECT site_title FROM core_siteinfo ORDER BY id LIMIT 1");
    const siteName = site.rows[0]?.site_title || "Our Platform";
    const label = kind === "privacy" ? "Privacy Policy" : "Terms of Service";
    const url = `${request.headers.get("origin") || new URL(request.url).origin}/${kind === "privacy" ? "privacy-policy" : "terms-of-service"}`;
    // A single set-based insert keeps the policy version and its recipient
    // snapshot together. The old Django signal referenced a nonexistent date.
    await client.query(`INSERT INTO mail_outbox
      (dedupe_key, recipient, recipient_user_id, require_active, subject, body)
      SELECT $1 || u.id::text, u.email, u.id, true, $2, $3
      FROM users_customuser u WHERE u.is_active = true AND u.email <> ''
      ON CONFLICT (dedupe_key) DO NOTHING`,
    [`policy:${kind}:${policy.version}:`, `Important: ${label} Update - ${siteName}`,
      `${label} version ${policy.version} is now available for ${siteName}.\n\nRead it here: ${url}`]);
    await client.query("COMMIT");
    return { ...policy, last_updated: policy.last_updated.toISOString() };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export class ContactInputError extends Error {
  constructor(public fields: Record<string, string>, public status = 400) {
    super("Invalid contact message");
  }
}

export async function readBoundedText(request: Request, limit: number) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) throw new Response("Request too large", { status: 413 });
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new Response("Request too large", { status: 413 });
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks).toString("utf8");
}

function contactFields(input: Record<string, unknown>) {
  const fields: Record<string, string> = {};
  const values: Record<"name" | "email" | "subject" | "message", string> = {
    name: "", email: "", subject: "", message: "",
  };
  for (const key of Object.keys(values) as (keyof typeof values)[]) {
    if (typeof input[key] !== "string") fields[key] = "Enter text";
    else values[key] = input[key].trim();
  }
  if (!values.name || [...values.name].length > 200 || /[\u0000-\u001f]/.test(values.name)) {
    fields.name = "Enter a name of at most 200 characters";
  }
  if (!values.email || values.email.length > 254 || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(values.email)) {
    fields.email = "Enter a valid email address";
  }
  if (!values.subject || [...values.subject].length > 200 || /[\u0000-\u001f]/.test(values.subject)) {
    fields.subject = "Enter a subject of at most 200 characters";
  }
  if (!values.message || [...values.message].length > 10_000 || values.message.includes("\u0000")) {
    fields.message = "Enter a message of at most 10,000 characters";
  }
  if (Object.keys(fields).length) throw new ContactInputError(fields);
  return values;
}

function clientIp(request: Request) {
  // Production Nginx overwrites X-Real-IP. The frontend is internal to Compose.
  const candidate = request.headers.get("x-real-ip") || "127.0.0.1";
  if (!isIP(candidate)) throw new Response("Client address is unavailable", { status: 400 });
  return candidate;
}

export async function readContactForm(request: Request) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().startsWith("application/x-www-form-urlencoded")) {
    throw new Response("Expected form data", { status: 415 });
  }
  const body = await readBoundedText(request, 16_384);
  const form = new URLSearchParams(body);
  for (const key of form.keys()) {
    if (!["name", "email", "subject", "message"].includes(key) || form.getAll(key).length !== 1) {
      throw new Response("Invalid contact form", { status: 400 });
    }
  }
  return contactFields(Object.fromEntries(form));
}

async function saveContact(client: PoolClient, ip: string, values: ReturnType<typeof contactFields>) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`contact:${ip}`]);
  const { rows } = await client.query<{ count: number }>(`
    SELECT count(*)::int AS count FROM site_messages_contactmessage
    WHERE ip_address = $1::inet AND created_at >= now() - interval '1 hour'
  `, [ip]);
  if (rows[0].count >= 2) throw new Response("Please wait before sending another message", { status: 429 });
  const saved = await client.query<{ id: string }>(`
    INSERT INTO site_messages_contactmessage
      (name, email, subject, message, ip_address, status, created_at, updated_at)
    VALUES ($1, $2, $3, $4, $5::inet, 'OPEN', now(), now()) RETURNING id
  `, [values.name, values.email, values.subject, values.message, ip]);
  return saved.rows[0].id;
}

export async function createContactMessage(request: Request, values: ReturnType<typeof contactFields>) {
  await requireFinishedSetup();
  const ip = clientIp(request);
  const { pool } = await getReadyAuth();
  const client = await pool.connect();
  let id: string;
  try {
    await client.query("BEGIN");
    id = await saveContact(client, ip, values);
    await enqueueMail(client, {
      key: `contact:${id}:staff`, to: "@site", replyTo: values.email,
      subject: "New Contact Form Message",
      body: `You have a new message from: ${values.name} <${values.email}>.\nSubject: ${values.subject}.\nMessage: ${values.message}`,
    });
    await enqueueMail(client, {
      key: `contact:${id}:sender`, to: values.email,
      subject: "Your message has been received",
      body: `Dear ${values.name},\n\nThank you for contacting us. We have received your message and will respond as soon as possible.\n\nHere is a copy of your message for your reference:\nSubject: ${values.subject}\nMessage: ${values.message}\n\nBest regards,\nThe Team`,
    });
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
  return { id };
}

export async function listContactMessages(request: Request, page: number, status: string, search: string) {
  await requireContactAdmin(request);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) throw new Response("Invalid page", { status: 400 });
  if (!["OPEN", "CLOSED", "ALL"].includes(status)) throw new Response("Invalid status", { status: 400 });
  if ([...search].length > 100) throw new Response("Search is too long", { status: 400 });
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query<{
    id: string; name: string; email: string; subject: string; message: string;
    ip_address: string; status: string; created_at: Date; updated_at: Date;
  }>(`SELECT id, name, email, subject, message, ip_address::text, status, created_at, updated_at
    FROM site_messages_contactmessage WHERE ($1 = 'ALL' OR status = $1)
      AND ($2 = '' OR subject ILIKE '%' || $2 || '%' OR message ILIKE '%' || $2 || '%'
        OR name ILIKE '%' || $2 || '%' OR email ILIKE '%' || $2 || '%')
    ORDER BY created_at DESC, id DESC LIMIT 26 OFFSET $3`, [status, search, (page - 1) * 25]);
  return { messages: rows.slice(0, 25).map((row) => ({
    ...row, id: Number(row.id), created_at: row.created_at.toISOString(), updated_at: row.updated_at.toISOString(),
  })), hasMore: rows.length > 25, page, status, search };
}

export async function setContactMessageStatus(request: Request, id: number, status: string) {
  await requireContactAdmin(request);
  if (!Number.isSafeInteger(id) || id < 1 || id > 2_147_483_647) throw new Response("Invalid message", { status: 400 });
  if (status !== "OPEN" && status !== "CLOSED") throw new Response("Invalid status", { status: 400 });
  const { pool } = await getReadyAuth();
  const { rowCount } = await pool.query(`UPDATE site_messages_contactmessage
    SET status = $2, updated_at = now() WHERE id = $1`, [id, status]);
  if (!rowCount) throw new Response("Message not found", { status: 404 });
}
