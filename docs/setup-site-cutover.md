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
transaction. The wizard checks the same password policy as the server before
submitting that step. Site setup stores the title, optional description, and
explicit CAPTCHA mode. Google keys are required only when reCAPTCHA is chosen. Policies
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
and permission tests; HTTP OOBE rehearsal. A Chromium run entered the database,
site, and SMTP settings through the rendered wizard, tested SMTP, and reached
`/login`. The admin form rendered and the disposable admin was created through
the corresponding resource action. The run exposed a malformed TLS checkbox,
which now renders as a normal labeled control. In the unfinished email state,
blog, contact, terms, privacy, and unknown routes all redirected to setup. After
completion, those routes reopened and the 404 page retained the site shell.
The disposable admin then signed in through the browser, opened Settings, and
saved a new site title; the public site-info response and rendered metadata
reflected it. Login and protected loaders now read the current profile through
React Router's `/account/me` reader, so this handoff does not need a Django
profile API response.

A separate database cloned from the previously restored September archive
started at the email step with its three users and ten posts intact. The new
SMTP action completed against Mailpit; the archived users and posts remained,
and the missing reCAPTCHA key still offered the explicit recovery route. The
same clone was also attached to a second isolated frontend with an empty
`/config` bind mount. Submitting its database credentials through the new
database action recognized the existing schema, wrote the config, and reported
setup complete without changing the three-user, ten-post, one-SMTP counts. The
original backup restore procedure and production image deployment checks remain
separate release gates. The tagged Browser and Computer tools failed during
kernel initialization in this run; Chromium browser scenarios and screenshots
provided the visible checks.

Upstream references: [React Router actions](https://reactrouter.com/start/framework/actions),
[resource routes](https://reactrouter.com/how-to/resource-routes),
[node-postgres pools](https://node-postgres.com/apis/pool),
[PostgreSQL advisory locks](https://www.postgresql.org/docs/15/functions-admin.html),
[Better Auth migrations](https://better-auth.com/docs/concepts/cli).
