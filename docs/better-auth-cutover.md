# Better Auth cutover

The React Router server now owns sign-in, sign-out, password change, and
password reset under `/api/better-auth/`. Django keeps content, profile, and
staff data. Its protected HTTP and presence WebSocket routes resolve the
Better Auth session through an internal, secret-protected endpoint. Django's
`is_staff` and `is_superuser` fields remain the authorization source, so role
changes take effect on the next request.

## First setup and persistent files

The web wizard remains the configuration path. Compose mounts `./config` at
`/config` in Django and React Router. The wizard writes `backend.env` there;
React Router reads its PostgreSQL connection values. On first auth use, the
frontend generates `better-auth-secret` and `auth-bridge-secret` in the same
bind directory. Keep that directory private, backed up, and outside Git.
On Linux, make the directory writable by Django's UID 999 before first setup.
The existing PostgreSQL, Redis, media, and static mounts are unchanged by this
cutover; migrating their named volumes to host bind mounts remains a separate
data migration.

For an **existing** installation, copy the running Django container's
`/usr/src/app/.env` to `./config/backend.env` before replacing that container.
Preserve the original file and check that the copy contains the wizard's
database and reCAPTCHA values. Give UID 999 write access to the copy and
directory. Starting without this copy can make completed setup appear
unfinished. The React Router service must be able to reach the same database
as Django. The production frontend port is internal to Compose; Nginx routes
auth requests to it and blocks `/internal/` from public access.

Run Django migrations before enabling traffic or Celery workers. Migration
`users.0016` also revokes Better Auth sessions for raw SQL deactivation, so a
later reactivation cannot revive an old session. The production Celery worker
and beat use the same cutover, domain, Redis, and media settings as Django.

The first request after a **fresh** web setup creates Better Auth's initial
tables. If tables already exist and the pinned Better Auth version requires a
schema change, requests fail closed until an explicit, reviewed migration is
run. The isolated `migration/auth-spike/setup.mjs` uses the same pinned version
and username plugin to rehearse that schema migration on a database clone.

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
all sessions are revoked when a reset succeeds. Protected Django API writes
still require a CSRF cookie and header. The old Django API login, logout, and
password reset/change endpoints return 410 after cutover. The production proxy
no longer exposes Django admin. Account deletion removes both user records and
the Better Auth sessions and credential account.

The legacy blog and comment task-status routes still accept previously issued
signed, one-day receipts. New blog and comment writes use React Router actions
and return committed results directly. Raw Celery IDs issued before the auth
cutover cannot be polled. Inspect queued jobs before restarting workers on a
restored Redis bind mount; retired blog and comment write tasks remain
registered but cannot mutate content.

## Live permission matrix

Run `node scripts/e2e_auth_matrix.mjs` against the disposable development
Compose stack on `127.0.0.1:8080`, with Mailpit on `127.0.0.1:8025` and CAPTCHA
disabled in the web wizard. The fixture accepts `tibiknini_dev` with Django
`DEBUG`, or the isolated `restored_site` clone only when the production stack
identifier and a marker in `/config` agree. It creates uniquely named users
and content, then removes them. The run exercises real Better Auth sessions
through Nginx for anonymous, reader, author, staff, and superuser roles:
protected pages and React Router data routes; Django API reads and CSRF
writes; report visibility and review; staff promotion and demotion on an
existing session; Django deactivation; Mailpit password reset and old-session
revocation; and account registration and deletion in both user stores.

On 2026-12-14, the full matrix passed on the local HTTPS release-image stack
using the restored September 2024 database clone, Mailpit, and a process-local
DNS override for `boger.dev` to loopback. A disposable certificate covered that
host; no request reached the live site. This exercised secure Better Auth
cookies, the configured Django host, CSRF, WebSocket origin checks, reset,
deactivation, and deletion. An earlier run exposed account registration's
comparison of the public HTTPS origin with the frontend's internal HTTP URL.
The origin check now uses Nginx's overwritten `X-Forwarded-Proto` and forwarded
Host. Django likewise uses that header for `request.is_secure()` in production.
The production Nginx container currently publishes HTTP port 80 only. Before a
live deployment, configure and verify TLS termination at Nginx, or explicitly
design a trusted outer-proxy path that preserves the verified public scheme;
the local TLS template is test-only.

Presence WebSockets require an explicit same-site origin. The development
allowlist uses the configured `DEV_WEB_PORT`; production uses `DOMAIN_NAME`
over HTTPS. A connected socket rechecks its Better Auth session every ten
seconds and closes with code `4001` after deactivation, reset, or deletion.
The Redis channel layer sets a 15-second read timeout because redis-py 8's
five-second default races Channels' five-second blocking receive and otherwise
disconnects idle sockets with code `1011`.

## Deployment and rollback boundary

This changes live authentication behavior and requires a database clone
rehearsal, the config-file copy, a host bind mount permissions check, and a
working SMTP delivery test before a production deployment. GitHub image
publishing and VPS deployment remain manual. The hosted checks currently
cannot start because of the GitHub account billing lock.

The Django password hash is copied to Better Auth. When a user later changes
or resets a password there, the Django hash is replaced with an unusable value.
A rollback to old Django login must first force resets or migrate the new
credentials; otherwise those users cannot sign in. Do not treat a Git revert
alone as an auth rollback.
Registration requests now enter through React Router, while Django still
owns the content identity and deletion rules. Public and protected post reads
now use React Router server routes against the replayed blog tables; see
`docs/content-read-cutover.md`. Post writes also use React Router server
actions, and Django's former post-write URLs are read-only; see
`docs/content-write-cutover.md`. Likes also use React Router actions; see
`docs/like-cutover.md`. Comment reads and writes also use React Router; see
`docs/comment-read-cutover.md` and `docs/comment-write-cutover.md`. Report
submissions and reason loading have moved too; see
`docs/report-submission-cutover.md`. Staff queue, review, and reason management
are also on React Router; see `docs/staff-moderation-cutover.md`. The
notification inbox and preferences have moved too; see
`docs/notification-inbox-cutover.md`. Public profiles and follows have moved
too; see `docs/profile-follow-cutover.md`. Remaining unification work includes
other notification producers, Django session bridges for presence,
media storage, presence itself, and administration before retiring Django. Account deletion
and profile image cleanup now run in React Router; see `docs/account-cutover.md`. Public policy
pages, the policy editor, contact form, and contact inbox have moved to React
Router; see `docs/policy-contact-cutover.md`.
First-run setup and site settings have a React Router implementation; see
`docs/setup-site-cutover.md` for its rehearsal and remaining release gates.

Current upstream references: [React Router integration](https://better-auth.com/docs/integrations/react-router),
[username plugin](https://better-auth.com/docs/plugins/username),
[password reset and session revocation](https://better-auth.com/docs/authentication/email-password),
[SMTP transport](https://nodemailer.com/smtp.html),
[Channels WebSocket origin validation](https://channels.readthedocs.io/en/latest/topics/security.html),
[redis-py timeout guidance](https://redis.io/docs/latest/develop/clients/redis-py/produsage/#timeouts),
[channels-redis timeout issue](https://github.com/django/channels_redis/issues/422).
