# Notification inbox and preferences cutover

The navbar bell, `/notifications` inbox, and `/notifications/preferences` page
now use React Router resource routes and Better Auth sessions. They read and
write the replayed `notifications_notification` and
`notifications_notificationpreference` tables directly. No archived table is
renamed or transformed. The inbox supports pagination, unread filtering,
marking one or all as read, marking one as unread, deleting one, clearing read
items, and clearing all items. The bell uses a lightweight unread count query
every 30 seconds. The former “View All Notifications” link now has a page.

Preference reads create a row with Django's field defaults if a Better Auth
registration did not get one from the old Django user signal. The preference
page exposes email, in-app, push, and digest settings. Push remains a future
delivery channel; saving its choices does not enable push delivery. Each
resource route checks the current active account, and mutations require
same-origin JSON. SQL scopes all notification operations to the recipient;
the user row is locked through writes so deactivation or deletion cannot
cross a commit. Mark-read and bulk operations are idempotent and complete
synchronously.

The old Django list, detail, statistics, unread-count, and preference URLs
are retired at the public gateway with `410` for all methods; see
`docs/legacy-api-retirement.md`. The retired queued mark-read task returns an
unsuccessful result without changing data; inspect a persistent Redis queue before restarting workers
after a restore. React Router now creates the active follow and security
notices; the Node worker delivers their email. See
`docs/mail-notification-cutover.md`. Superusers inspect notification and
preference records under `/manage/records`. The legacy actor serializer also
reads the image from the actor's profile, matching the Django schema.

On the disposable development stack, run
`node scripts/e2e_notifications_matrix.mjs` and
`node scripts/e2e_notifications_browser.mjs`. They cover account isolation,
pagination, filters, read and delete effects, concurrent read and preference
edits, deactivation during a write, default preference creation, the bell,
inbox, and preference page.
Both scripts remove their synthetic records. Run
`python manage.py test notifications.tests --noinput` in a configured Django
container for the retired endpoints, task, and admin restrictions. The new
flow has not yet been rehearsed against a restored production backup.

Upstream guidance: [React Router actions](https://reactrouter.com/start/framework/actions),
[race conditions](https://reactrouter.com/explanation/race-conditions),
[Better Auth sessions](https://better-auth.com/docs/concepts/session-management),
and [Celery task behavior](https://docs.celeryq.dev/en/stable/userguide/tasks.html).
