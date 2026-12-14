# Notification producers and mail delivery

React Router now writes welcome, password-change, comment, follow, automatic
hide, moderation-review, contact, and policy-version notices. These writes use
the archived user, notification, preference, and site tables. The policy
notice is sent when a superuser saves a new version: Django's old scheduler
referenced an `effective_date` field that never existed on either policy.
An upheld warning sends one consolidated moderation email rather than the two
overlapping emails previously scheduled by separate Django signals.

Each producer inserts its email into `mail_outbox` in the same PostgreSQL
transaction as its content or account change. Password reset is the exception:
Better Auth creates its verification token first, then its callback persists
the email before the request returns. The queue is created by the frontend
schema initializer after web setup; it is a new table and does not change the
archived SQL schema. Restore a backup before starting the new app, then let
the frontend initializer create the queue.

The separate `mail-worker` or `mail-worker-dev` service reads the wizard's
PostgreSQL and SMTP settings from `/config`. It claims one due row with
`FOR UPDATE SKIP LOCKED` and a lease, sends through SMTP, and marks the row
delivered only after the SMTP server accepts a recipient. Failures get an
exponential retry, capped at one hour. If SMTP was skipped in setup, jobs
remain pending and resume after SMTP is configured. Password reset jobs
expire after one hour; a reset request returns a clear service error when
SMTP is unconfigured. Mail bodies and Reply-To fields are cleared after
delivery or expiry. The unique job key and the existing write receipts
suppress request retries. SMTP can accept a message just before the worker
dies and before PostgreSQL records completion, so delivery is **at least
once**; the stable Message-ID helps downstream deduplication but cannot
guarantee it.

User-targeted jobs have a foreign key that deletes them with the account.
Before delivery, the worker checks the current email address, active state
when required, and current comment/follow email preference. Deleted in-app
social notifications suppress their related queued email. System and moderation
security mail still delivers if its inbox item is cleared and does not depend
on opt-in preferences. Contact support and
visitor-copy jobs are independent, so one SMTP failure cannot lose the other.
Unfollowing and deleting or hiding a comment cancel its pending social email;
deleting a post also cancels pending comment emails for that post.

The queue lives in the same PostgreSQL data directory as the rest of the
site. The development and production stacks bind-mount that directory. An
existing named PostgreSQL volume needs the migration in
`docs/production-storage-deployment.md`. No Redis or new volume is added. Do
not start an old Celery image against a restored persistent Redis queue without inspecting
the old messages; retired task names remain registered to consume them.

To inspect delivery without exposing mail bodies:

```sql
SELECT count(*) FILTER (WHERE delivered_at IS NULL) AS pending,
       count(*) FILTER (WHERE delivered_at IS NOT NULL) AS completed,
       count(*) FILTER (WHERE attempts > 0 AND delivered_at IS NULL) AS retrying
FROM mail_outbox;
SELECT id, dedupe_key, attempts, available_at, left(last_error, 120)
FROM mail_outbox WHERE delivered_at IS NULL ORDER BY available_at, id LIMIT 20;
```

On the disposable development stack, registration and password reset reached
Mailpit, a failed SMTP DNS lookup retried after recovery, and a pending job
survived a worker restart. HTTP follow and comment actions respected email-only
preferences and idempotent repeats. Contact sent both copies; policy editing
queued one job per active user; moderation review and password changes created
their email and in-app notices. A preference changed after enqueue suppressed
delivery. Frontend typecheck, production build, and Compose validation passed.
Pausing the worker, following, and then unfollowing removed the pending email
before the worker restarted.

Upstream references: [PostgreSQL queue locking](https://www.postgresql.org/docs/15/sql-select.html),
[idempotent insert](https://www.postgresql.org/docs/15/sql-insert.html),
[Better Auth reset email](https://better-auth.com/docs/authentication/email-password),
[Nodemailer SMTP](https://nodemailer.com/smtp.html), and
[Nodemailer Message-ID](https://nodemailer.com/message.html).
