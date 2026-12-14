# Setup and site settings cutover

React Router now owns first-run database, admin, site, CAPTCHA, and SMTP steps
through `/setup/*` resource actions. The wizard remains the primary interface;
the only pre-existing application input it needs is a writable `/config` bind
mount and a reachable PostgreSQL service. The database step writes
`backend.env` atomically after schema creation. `frontend/app/setup/schema.sql`
and `schema-seed.sql` are the current empty-install baseline, including Django
content types and permissions needed by the shared data model. Archived SQL
backups still follow `docs/backup-replay.md`; the empty-install baseline is not
a replacement for that historical normalization procedure.

The initial admin is created in the legacy user and Better Auth tables in one
transaction. Site setup stores the title, optional description, and explicit
CAPTCHA mode. Google keys are required only when reCAPTCHA is chosen. Policies
and moderation reasons are seeded from files in the frontend package. SMTP can
be tested and saved against a local sink, or explicitly skipped. A skipped
installation has no email password reset until a superuser configures SMTP in
Settings. The admin settings page also edits the site title, description, and
CAPTCHA choice. Public title and metadata reads query PostgreSQL directly and
do not use the Django API throttle.

Django's old setup writes and site-info/title writes return 410 when
`BETTER_AUTH_CUTOVER=true`. Its setup reader recognizes the explicit email-skip
marker so remaining Django routes can run during the gradual cutover. The
internal CAPTCHA recovery endpoint is retained for rollback compatibility,
but React Router now validates the admin credential and writes the choice
directly. The endpoint should be removed with the final Django bridge.

## Rehearsal

An isolated frontend with its own `/config` bind mount and a dedicated empty
PostgreSQL database completed all four steps: database, admin, site with no
external CAPTCHA, and skipped email. A later superuser request configured a
local Mailpit sink. The site title and description appeared in the rendered
metadata immediately after an update. 110 consecutive anonymous site-info
reads returned 200 with no 429. Before setup, `/blog` and `/contact` redirected
to `/setup`. A deliberately incomplete reCAPTCHA state accepted admin recovery
and redirected to login. The schema and seed files also replayed into a second
empty database with `psql -1 -v ON_ERROR_STOP=1`.

Verification: frontend typecheck and production build; Django setup/recovery
and permission tests; HTTP OOBE rehearsal. A fresh visual browser clickthrough,
mixed-state UI checks, and restored-backup rehearsal remain release gates for
this cutover.

Upstream references: [React Router actions](https://reactrouter.com/start/framework/actions),
[resource routes](https://reactrouter.com/how-to/resource-routes),
[node-postgres pools](https://node-postgres.com/apis/pool),
[PostgreSQL advisory locks](https://www.postgresql.org/docs/15/functions-admin.html),
[Better Auth migrations](https://better-auth.com/docs/concepts/cli).
