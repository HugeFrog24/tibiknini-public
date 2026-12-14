import type { PoolClient } from "pg";

export async function ensureContentSchema(client: PoolClient) {
  // The Better Auth initializer holds a database advisory lock around this call.
  // This table adds retry safety without changing replayed Django content tables.
  await client.query(`
    CREATE TABLE IF NOT EXISTS content_post_create_receipt (
      requester_id bigint NOT NULL REFERENCES users_customuser(id) ON DELETE CASCADE,
      idempotency_key uuid NOT NULL,
      request_hash text NOT NULL,
      result jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (requester_id, idempotency_key)
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS content_comment_create_receipt (
      requester_id bigint NOT NULL REFERENCES users_customuser(id) ON DELETE CASCADE,
      idempotency_key uuid NOT NULL,
      request_hash text NOT NULL,
      result jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (requester_id, idempotency_key)
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS content_comment_write_limit (
      user_id bigint PRIMARY KEY REFERENCES users_customuser(id) ON DELETE CASCADE,
      window_start timestamptz NOT NULL,
      attempts integer NOT NULL
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS content_report_create_receipt (
      requester_id bigint NOT NULL REFERENCES users_customuser(id) ON DELETE CASCADE,
      idempotency_key uuid NOT NULL,
      request_hash text NOT NULL,
      result jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (requester_id, idempotency_key)
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS content_report_write_limit (
      user_id bigint PRIMARY KEY REFERENCES users_customuser(id) ON DELETE CASCADE,
      window_start timestamptz NOT NULL,
      attempts integer NOT NULL
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS content_moderation_review_receipt (
      reviewer_id bigint NOT NULL REFERENCES users_customuser(id) ON DELETE CASCADE,
      idempotency_key uuid NOT NULL,
      request_hash text NOT NULL,
      result jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (reviewer_id, idempotency_key)
    )
  `);
}
