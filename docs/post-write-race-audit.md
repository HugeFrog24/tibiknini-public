# Post write race audit

The audit used the restored 2024 HTTPS database clone on an isolated Docker
stack. PostgreSQL was exposed only on loopback for controlled transaction
pauses. No Celery worker was started and the persistent Redis queue was not
flushed. The test cleaned its users, posts, rules, and receipts afterward.

## Reproduced before the fix

1. Two simultaneous, identical direct create requests inserted two posts.
2. A published post could complete while a critical moderation rule insert
   was uncommitted, then remain visible after the rule committed.
3. A delayed Django update task could overwrite a newer direct edit.

## Changes and observed outcomes

- Direct creates require a UUID idempotency key. A PostgreSQL transaction lock
  serializes matching keys across frontend workers, and a receipt saves the
  committed result. Matching replays return one post; altered content returns
  409. A failed moderation check rolls back both post and receipt, allowing a
  same-key retry after the rule is repaired.
- Publication holds a SHARE lock on the moderation rule table through commit.
  A rule insert paused in another transaction blocked publication; after the
  rule committed, the post was hidden before returning 201.
- Direct edits and deletes lock the post row, so a held row lock blocked both
  requests until release. The observed final state had no post and no partial
  edit. Staff demotion committed while a write waited on the user row; the
  write returned 403 and left the post unchanged.
- Legacy Django update and delete tasks capture PostgreSQL `xmin` when queued
  and compare it under row lock when executed. A delayed task rejected a newer
  direct edit. Pre-cutover tasks without a version fail closed. Legacy create
  tasks use the same receipt table and reject old messages without a key;
  keyed redelivery produced one post.

Run `node scripts/e2e_post_race_matrix.mjs` only against a disposable
`restored_site` clone with the test domain, certificate, loopback PostgreSQL
port, and fixture container configured as in `scripts/e2e_auth_matrix.mjs`.
The script asserts the clone database name before creating fixtures. The full
HTTPS auth/content matrix and frontend typecheck were also run after the
changes.

The legacy Django API still accepts post writes for older clients. It has a
separate asynchronous moderation path and should be retired as the remaining
read/comment flows move to server routes. Inspect the persistent Redis queue
before starting a worker; the new guards prevent old post tasks from changing
content but do not classify unrelated queued tasks.

Upstream references: [PostgreSQL table and row locking](https://www.postgresql.org/docs/15/explicit-locking.html),
[row version system columns](https://www.postgresql.org/docs/15/ddl-system-columns.html),
[Django `select_for_update`](https://docs.djangoproject.com/en/5.2/ref/models/querysets/#select-for-update),
and [Celery task idempotence](https://docs.celeryq.dev/en/stable/userguide/tasks.html).
