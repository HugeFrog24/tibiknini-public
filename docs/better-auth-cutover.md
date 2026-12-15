# Better Auth cutover

This document records the earlier staged cutover. The current Compose runtime
has no Django service or auth bridge; see `docs/django-runtime-retirement.md`.

The React Router server owns sign-in, sign-out, password change, and password
reset under `/api/better-auth/`. The public Django API was retired in
`docs/legacy-api-retirement.md`. PostgreSQL retains the archived content,
profile, and staff tables for data compatibility. Presence WebSockets validate
Better Auth directly in the Node service. The archived `is_staff` and
`is_superuser` columns remain the authorization source, so role changes take
effect on the next request.

## First setup and persistent files

The web wizard remains the configuration path. Compose mounts
`PROD_DATA_DIR/config` at `/config` in React Router, presence, and the mail
worker. The wizard writes `backend.env` there; React Router reads its
PostgreSQL connection values. On
first auth use, the frontend generates `better-auth-secret` in the same bind
directory. Keep that directory private, backed up, and outside Git. Make it
writable by the frontend container before first setup. Existing named-volume
installations need the migration in `docs/production-storage-deployment.md`.

The old live-host cutover procedure copied Django's `/usr/src/app/.env` into
`./config/backend.env`. There is no active production host or Django container
to copy from now. For a restored archive, complete the web wizard with a
reachable database and use the SQL-only replay described below. The production
frontend port is internal to Compose; Nginx routes auth requests to it and
blocks `/internal/` from public access.

For a restored 2024 archive, run the SQL-only replay in
`docs/backup-replay.md` before enabling traffic. The versioned schema includes
the `users.0016` deactivation trigger, which revokes Better Auth sessions for
raw SQL deactivation. Normal Compose profiles have no Celery worker.

The fresh web setup baseline includes Better Auth's initial tables. If those
tables are absent, the first auth request creates them. If tables already
exist and the pinned Better Auth version requires a schema change, requests
fail closed until an explicit, reviewed migration is
run. Use the pinned Better Auth CLI and `npm run auth:schema-check` against a
database clone before applying any future auth schema upgrade.

The one reviewed exception is the additive `rateLimit` table. Better Auth
1.7.30 now stores its login counters in PostgreSQL. The fresh SQL baseline and
September 2024 replay include this table; an existing site missing only this
table adds it under the auth initializer's PostgreSQL advisory lock. Other
Better Auth schema changes still fail closed. Nginx overwrites `X-Real-IP`
before forwarding auth requests, so a client-supplied address cannot select a
new bucket. The separate registration and CAPTCHA recovery limits also remain
in PostgreSQL.

On a disposable production-image clone, three wrong-password attempts for an
active archived account returned 401 and the fourth returned 429. The stored
count remained three after a frontend restart, and the next request still
returned 429. Unknown usernames also consumed the login bucket and reached
429 after three attempts. Sixteen concurrent requests to the unsupported
social sign-in endpoint, which has no account-row lock, produced three 404s
and thirteen 429s; spoofed client-IP headers did not create extra buckets.
The test removed only its disposable rate-limit rows. A separate empty database
replayed the September archive in one transaction with the new table and
passed the pinned Better Auth schema check; the CLI reported no pending
migration. A successful archived-account sign-in and sign-out still worked
after the route change. The repeatable
`scripts/e2e_auth_rate_limit.mjs` probe requires `E2E_RATE_LIMIT_PROJECT`,
`E2E_RATE_LIMIT_DATA_DIR`, `E2E_BASE_URL` (loopback HTTPS), and a matching
`config/.allow-e2e-rate-limit` marker in that bind directory. Trust its
disposable certificate with `NODE_EXTRA_CA_CERTS`. It verifies the container
project labels and bind sources before it changes counters or restarts the
frontend; run it only against a disposable clone.
The local release gate also runs this probe against a marked dev stack with
`E2E_RATE_LIMIT_MODE=dev`. Because Vite can take longer than the login window
to restart, that mode checks that the stored count survives the restart; the
production-image mode continues to require a post-restart `429`.

Upstream: [Better Auth rate-limit storage and proxy IP guidance](https://better-auth.com/docs/concepts/rate-limit)
and [Better Auth migrations](https://better-auth.com/docs/concepts/cli).

## User transition

The first username login or reset request imports that active Django user
transactionally. Better Auth uses the existing Django UUID, username, email,
and PBKDF2 hash. The React Router registration route creates Django and Better
Auth records together; previously archived users are imported on first login
or reset. Users marked for a password change must complete a Better Auth reset
before login. Inactive users cannot sign in or request a reset. Imported users
are not marked as email verified without proof from the old database.

Password reset email uses the SMTP host or local mail sink saved by the wizard.
The reset destination is restricted to this site's `/reset-password` page;
all sessions are revoked when a reset succeeds. The old Django API returns 410
at the public gateway. The production proxy no longer exposes Django admin.
Account deletion removes both user records and
the Better Auth sessions and credential account.

The legacy blog and comment task-status routes are now retired at the public
gateway. New blog and comment writes use React Router actions and return
committed results directly. Raw Celery IDs issued before the auth
cutover cannot be polled. Inspect queued jobs before starting any worker from
an older checkout against a restored Redis broker and verify its target
database first.

## Historical permission matrix

The removed gateway auth matrix predates public Django API retirement. It ran against the
disposable development Compose stack on `127.0.0.1:8080`, with Mailpit on
`127.0.0.1:8025` and CAPTCHA
disabled in the web wizard. The fixture accepts `tibiknini_dev` with Django
`DEBUG`, or the isolated `restored_site` clone only when the production stack
identifier and a marker in `/config` agree. It creates uniquely named users
and content, then removes them. The run exercises real Better Auth sessions
through Nginx for anonymous, reader, author, staff, and superuser roles:
protected pages and React Router data routes; historical Django API reads and
CSRF writes; report visibility and review; staff promotion and demotion on an
existing session; Django deactivation; Mailpit password reset and old-session
revocation; and account registration and deletion in both user stores.

On 2026-12-14, before Django source retirement, the full matrix passed on the
local HTTPS release-image stack using the restored September 2024 database
clone, Mailpit, and a process-local
DNS override for `boger.dev` to loopback. A disposable certificate covered that
host; no request reached the live site. This exercised secure Better Auth
cookies, the configured Django host, CSRF, WebSocket origin checks, reset,
deactivation, and deletion. An earlier run exposed account registration's
comparison of the public HTTPS origin with the frontend's internal HTTP URL.
The origin check now uses Nginx's overwritten `X-Forwarded-Proto` and forwarded
Host. The Django `request.is_secure()` check mentioned in that matrix belonged
to the retired server. Current production Nginx terminates HTTPS on port 443,
redirects port 80, and uses the host bind-mounted certificate described in
[SSL_SETUP.md](SSL_SETUP.md).

Presence WebSockets require an explicit matching-host origin. The Node service
compares it with the forwarded request host and rechecks the Better Auth
session every ten seconds. See `docs/presence-cutover.md`.

## Deployment and rollback boundary

The cutover changed authentication behavior and required a database clone
rehearsal. That local rehearsal and the later SQL-only browser replay passed.
A future deployment still needs host bind-mount permission checks and a real
SMTP delivery test. GitHub image publishing and VPS deployment remain manual;
the hosted checks have been unavailable because of the GitHub account billing
lock. Use the current [deployment readiness checklist](deployment-readiness.md)
for the remaining gates.

The Django password hash is copied to Better Auth. When a user later changes
or resets a password there, the Django hash is replaced with an unusable value.
A rollback to the retired Django login would first need forced resets or a
credential migration; those users could not otherwise sign in. Do not treat
a Git revert alone as an auth rollback.
Registration requests enter through React Router, while archived PostgreSQL
rows retain the content identity and deletion rules. Public and protected post reads
now use React Router server routes against the replayed blog tables; see
`docs/content-read-cutover.md`. Post writes also use React Router server
actions, and Django's former post-write URLs are retired; see
`docs/content-write-cutover.md`. Likes also use React Router actions; see
`docs/like-cutover.md`. Comment reads and writes also use React Router; see
`docs/comment-read-cutover.md` and `docs/comment-write-cutover.md`. Report
submissions and reason loading have moved too; see
`docs/report-submission-cutover.md`. Staff queue, review, and reason management
are also on React Router; see `docs/staff-moderation-cutover.md`. The
notification inbox and preferences have moved too; see
`docs/notification-inbox-cutover.md`. Public profiles and follows have moved
too; see `docs/profile-follow-cutover.md`. Production media uses bind mounts,
and the local restored-release validation passed. Admin
inspection and maintenance now run through `/manage`; see
`docs/admin-migration.md`. Presence and its
WebSocket session check have moved to Node; see `docs/presence-cutover.md`. Account deletion
and profile image cleanup now run in React Router; see `docs/account-cutover.md`. Public policy
pages, the policy editor, contact form, and contact inbox have moved to React
Router; see `docs/policy-contact-cutover.md`.
First-run setup and site settings have a React Router implementation; see
`docs/setup-site-cutover.md` for its rehearsal and remaining release gates.

Current upstream references: [React Router integration](https://better-auth.com/docs/integrations/react-router),
[username plugin](https://better-auth.com/docs/plugins/username),
[password reset and session revocation](https://better-auth.com/docs/authentication/email-password),
[SMTP transport](https://nodemailer.com/smtp.html),
[Nginx WebSocket proxying](https://nginx.org/en/docs/http/websocket.html).
