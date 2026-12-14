# Policy and contact cutover

React Router now serves `/privacy-policy`, `/terms-of-service`, and `/contact`
without a Django API call. Policy loaders read the archived
`core_privacypolicy` and `core_termsofservice` rows and replace `{SITE_NAME}`
with the current title on each read. Responses are not cached, so a title or
policy edit appears on the next navigation. The site shell remains around each
page. The setup middleware still sends unfinished installations to `/setup`.

A superuser can edit either policy from Settings. The editor saves to the
existing table, increments `version`, and requires the version it loaded; a
stale editor receives `409`. The stored Markdown retains `{SITE_NAME}` so later
site title changes still appear. The old Django policy reads are retired at
the public gateway; see `docs/legacy-api-retirement.md`. The Django admin route
has been removed; policy editing is available in the unified Settings screen.

The contact action validates and stores submissions in the existing
`site_messages_contactmessage` table. It accepts up to two successful messages
per client IP in a rolling hour. A PostgreSQL transaction advisory lock keeps
concurrent submissions within that limit. The limit applies only to contact
writes; policy and site metadata reads have no contact quota. Production Nginx
overwrites `X-Real-IP` and the frontend is internal to Compose. If a trusted
outer proxy is added, configure Nginx to recover the real client address from
that proxy; otherwise its address will share one contact quota.

The contact message and its two email jobs commit together. The Node worker
sends a notice to the configured sender address, with the visitor in Reply-To,
and a copy to the visitor. If SMTP was skipped or delivery fails, the jobs
retry and the message remains available in `/contact/inbox`. That inbox lets a
superuser filter and search open or closed messages, and close or reopen them. The old
Django contact POST returns `410`; contact review is available in the unified
inbox. Saving a policy version now queues notices to active users;
see `docs/mail-notification-cutover.md`.

## Rehearsal

The disposable development database accepted two contact submissions from one
IP and returned `429` for the third. Eight parallel submissions from a second
IP produced exactly two saves and six `429` responses. An invalid form was
rejected, and a cross-origin form was rejected before the route action. Mailpit
received both the support notice and visitor copy. The synthetic rows were
removed from the development database afterward.

An isolated setup database with a Better Auth superuser exercised policy read,
edit, stale-version conflict, contact submit, inbox listing, and close action.
A regular user received `403` on both management paths; a staff user without
superuser status still received `403` for personal contact messages and policy
editing. The policy Save button also completed in a Chromium browser session.
The first fast browser contact clickthrough exposed the old controlled form
state blocking submission even though the inputs appeared filled. The form now
uses native input values and browser constraints; a Playwright clickthrough
submitted successfully, showed confirmation, and saved one row.
In a deliberately mixed state with SMTP removed and the explicit email-skip
marker set, contact submission still returned success and saved its row. The
scratch SMTP row and configuration file were restored afterward.
Through development Nginx, the contact action saved one message with the
proxy-supplied client address; the policy response carried `Cache-Control:
no-store`. Inbox search found a matching message and excluded an unmatched
query. These synthetic rows were removed after the checks.

The previously restored September archive clone rendered both policy pages and
contact with its three users and ten posts intact. The policy's stored
`{SITE_NAME}` marker was replaced with the archived site title. This batch
does not change archived content tables or the backup normalization procedure.

Verification: frontend typecheck and production build; Django retired-write
and admin-permission test; live HTTP role, rate, mail, and status checks. A full
release image and original-backup replay remain separate deployment gates.

Upstream guidance: [React Router actions and form validation](https://reactrouter.com/how-to/form-validation),
[resource routes](https://reactrouter.com/how-to/resource-routes),
[node-postgres parameterized queries](https://node-postgres.com/features/queries),
[PostgreSQL transaction advisory locks](https://www.postgresql.org/docs/15/explicit-locking.html#ADVISORY-LOCKS),
[Nodemailer SMTP](https://nodemailer.com/smtp.html),
[Nodemailer Reply-To](https://nodemailer.com/message.html),
[Express trusted proxies](https://expressjs.com/en/guide/behind-proxies/), and
[OWASP server validation](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html).
