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

The first request after a **fresh** web setup creates Better Auth's initial
tables. If tables already exist and the pinned Better Auth version requires a
schema change, requests fail closed until an explicit, reviewed migration is
run. The isolated `migration/auth-spike/setup.mjs` uses the same pinned version
and username plugin to rehearse that schema migration on a database clone.

## User transition

The first username login or reset request imports that active Django user
transactionally. Better Auth uses the existing Django UUID, username, email,
and PBKDF2 hash. The existing Django registration form remains in service;
its newly registered users are imported on first login. Users marked for a
password change must complete a Better Auth reset before login. Inactive users
cannot sign in or request a reset. Imported users are not marked as email
verified without proof from the old database.

Password reset email uses the SMTP host or local mail sink saved by the wizard.
The reset destination is restricted to this site's `/reset-password` page;
all sessions are revoked when a reset succeeds. Protected Django API writes
still require a CSRF cookie and header. The old Django API login, logout, and
password reset/change endpoints return 410 after cutover. The production proxy
no longer exposes Django admin. Account deletion removes both user records and
the Better Auth sessions and credential account.

Blog and comment mutation responses return a signed, one-day task receipt in
`task_id`. Treat it as opaque when polling. Status routes check the requester,
task kind, and post ID before reading Celery's result; staff can inspect a
known receipt. Raw Celery IDs issued before this change cannot be polled after
deployment, although their queued work still runs. Let in-flight jobs finish
before deploying if their status must remain visible.

## Deployment and rollback boundary

This changes live authentication behavior and requires a database clone
rehearsal, the config-file copy, a host bind mount permissions check, and a
working SMTP delivery test before a production deployment. GitHub image
publishing and VPS deployment remain manual. The hosted checks currently
cannot start because of the GitHub account billing lock.

The Django password hash is copied to Better Auth but is not updated when a
user later changes or resets a password there. A rollback to old Django login
must first force resets or migrate the new hashes; otherwise an earlier Django
password could still work. Do not treat a Git revert alone as an auth rollback.
The remaining unification work is moving registration, content routes, and
administration out of Django, then retiring the bridge.

Current upstream references: [React Router integration](https://better-auth.com/docs/integrations/react-router),
[username plugin](https://better-auth.com/docs/plugins/username),
[password reset and session revocation](https://better-auth.com/docs/authentication/email-password),
[SMTP transport](https://nodemailer.com/smtp.html).
