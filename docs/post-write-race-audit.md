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
- The first cutover guarded delayed Django update and delete tasks with
  PostgreSQL `xmin` and deduplicated keyed legacy creates. The subsequent
  endpoint retirement made all three post task handlers inert; both old and
  newer queued messages now return a failed result without mutating content.

Run `node scripts/e2e_post_race_matrix.mjs` only against a disposable
`restored_site` clone with the test domain, certificate, loopback PostgreSQL
port, and fixture container configured through `E2E_DB_PORT`,
`E2E_FIXTURE_CONTAINER`, and the fixture's isolated-stack marker.
The script asserts the clone database name before creating fixtures. The full
HTTPS auth/content matrix and frontend typecheck were also run after the
changes. With Django removed from the normal Compose profiles, the current
matrix no longer invokes its retired task handlers; broker inventory remains
a separate archival audit.

Django post list, detail, and task-status URLs are retired at the public
gateway with 410; see `docs/legacy-api-retirement.md`. Internally, post-write
methods return 405 without enqueueing Celery tasks. Inspect the persistent
Redis queue before starting any old worker. The current stack has no Celery
handlers to consume or classify archived tasks.

Upstream references: [PostgreSQL table and row locking](https://www.postgresql.org/docs/15/explicit-locking.html),
[row version system columns](https://www.postgresql.org/docs/15/ddl-system-columns.html),
[Django `select_for_update`](https://docs.djangoproject.com/en/5.2/ref/models/querysets/#select-for-update),
and [Celery task idempotence](https://docs.celeryq.dev/en/stable/userguide/tasks.html).
