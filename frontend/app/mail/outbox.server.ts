import type { PoolClient } from "pg";

export async function ensureMailOutbox(client: PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS mail_outbox (
      id bigserial PRIMARY KEY,
      dedupe_key text NOT NULL UNIQUE,
      recipient text NOT NULL,
      recipient_user_id bigint REFERENCES users_customuser(id) ON DELETE CASCADE,
      preference_kind text,
      require_active boolean NOT NULL DEFAULT false,
      reply_to text,
      subject text NOT NULL,
      body text NOT NULL,
      notification_id bigint,
      cancel_on_notification_delete boolean NOT NULL DEFAULT true,
      available_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz,
      attempts integer NOT NULL DEFAULT 0,
      leased_until timestamptz,
      lease_token uuid,
      delivered_at timestamptz,
      last_error text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  // Existing disposable or upgraded installations may already have the
  // first version of the outbox table.
  await client.query(`ALTER TABLE mail_outbox ADD COLUMN IF NOT EXISTS
    recipient_user_id bigint REFERENCES users_customuser(id) ON DELETE CASCADE`);
  await client.query("ALTER TABLE mail_outbox ADD COLUMN IF NOT EXISTS preference_kind text");
  await client.query("ALTER TABLE mail_outbox ADD COLUMN IF NOT EXISTS require_active boolean NOT NULL DEFAULT false");
  await client.query(`ALTER TABLE mail_outbox ADD COLUMN IF NOT EXISTS
    cancel_on_notification_delete boolean NOT NULL DEFAULT true`);
  await client.query(`CREATE INDEX IF NOT EXISTS mail_outbox_due
    ON mail_outbox (available_at, id) WHERE delivered_at IS NULL`);
}

export async function enqueueMail(client: PoolClient, mail: {
  key: string; to: string; subject: string; body: string;
  replyTo?: string; notificationId?: number | null; expiresAt?: Date;
  recipientUserId?: number; preference?: "email_comments" | "email_follows";
  requireActive?: boolean;
  cancelOnNotificationDelete?: boolean;
}) {
  await client.query(`
    INSERT INTO mail_outbox
      (dedupe_key, recipient, recipient_user_id, preference_kind, require_active,
       reply_to, subject, body, notification_id, cancel_on_notification_delete, expires_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    ON CONFLICT (dedupe_key) DO NOTHING
  `, [mail.key, mail.to, mail.recipientUserId || null, mail.preference || null,
    mail.requireActive || false, mail.replyTo || null, mail.subject, mail.body,
    mail.notificationId || null, mail.cancelOnNotificationDelete ?? true,
    mail.expiresAt || null]);
}

export async function siteTitle(client: PoolClient) {
  const { rows } = await client.query<{ site_title: string }>(
    "SELECT site_title FROM core_siteinfo ORDER BY id LIMIT 1");
  return rows[0]?.site_title || "Our Platform";
}
