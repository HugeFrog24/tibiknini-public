# Report submission cutover

Post, comment, and user report dialogs now submit to the React Router resource
action `POST /content/reports`. The active reason list comes from the replayed
`moderation_reportreason` table through the page loaders and
`GET /content/report-reasons`. Anonymous visitors receive an empty list;
signed-in visitors receive the active reasons. The page no longer proxies
report submissions through Django or sends mismatched serializer fields.

The action requires a Better Auth session, the current active Django user,
finished web setup, same origin, JSON, an active reason, and a visible target.
It rejects self-reporting and reports on drafts, hidden posts, hidden
comments, missing targets, and inactive users. PostgreSQL row locks keep the
user, target, and reason checks valid until commit. A UUID idempotency key
replays the committed result; reuse with different content returns 409. At
most one pending report per reporter and target is created, including when
different keys arrive concurrently. New reports are limited to 20 per user
per one-hour window. Retry receipts and rate counters are initialized with
Better Auth after an archived SQL restore; the replayed moderation tables
retain their original schema.

The dialogs keep errors visible and close only after success. The staff queue
continues to read Django's report list, so new reports appear there without a
read schema migration. The old Django report-create endpoint now returns 405
for authenticated callers, and Django admin cannot add a report. Existing
staff report listing and verdict review remain on Django and Celery for the
next cutover. The web database setup step runs Django's
`init_report_reasons` command, which seeds five defaults only when the table
is empty. A restored site that skips that web step must ensure it has active
reasons before accepting reports. The production gateway does not expose
Django admin, so editing reason choices through the web remains part of the
staff moderation cutover.

The disposable development-stack gate is
`node scripts/e2e_report_matrix.mjs` followed by
`node scripts/e2e_report_browser.mjs`. It tests reason visibility, all three
targets, permissions, retries, duplicate and rate behavior, target and reason
races, browser error and retry behavior, dialog submission, and appearance in
the staff queue. Both
scripts remove their synthetic fixtures in `finally`. The Django permission
matrix covers the retired create endpoint and admin add path.

Upstream guidance: [React Router resource routes](https://reactrouter.com/how-to/resource-routes),
[`useFetcher`](https://reactrouter.com/api/hooks/useFetcher),
[React Router race conditions](https://reactrouter.com/explanation/race-conditions),
[Better Auth sessions](https://better-auth.com/docs/concepts/session-management),
and [PostgreSQL locking](https://www.postgresql.org/docs/15/explicit-locking.html).
