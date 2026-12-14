# Administration migration

Superusers can use `/manage` for user identity, access flags, bio, account
creation, and password changes; tag names and colors; comment visibility and
pinning; moderation rules; and manual post reanalysis. These actions run in
React Router against the existing tables. User identity changes update both
the legacy and Better Auth rows in one PostgreSQL transaction. Access loss,
identity changes, and admin password changes revoke affected sessions. Each
write checks current superuser status in the transaction and records an entry
in `django_admin_log` for compatibility with archived data. The existing
Reports, Contact inbox, and Site settings screens remain linked from `/manage`.

During `BETTER_AUTH_CUTOVER`, Django admin no longer allows writes to users,
tags, or comments. Development Nginx still exposes `/admin/` for the remaining
legacy screens, so the new hub uses `/manage`. Production Nginx does not expose
Django admin. Remove the development proxy only after the remaining views are
replaced.

Remaining work for this part of Django retirement:

- Add superuser inspection of archived posts, likes, follows, notifications,
  preferences, warnings, moderation actions, and the admin audit trail.
- Decide whether superusers need profile image replacement and hard deletion;
  the current screen supports bio edits and deactivation. Profile images and
  self deletion already have React Router paths.
- Replace or explicitly retire the remaining scheduled Django maintenance
  tasks, then inspect any restored Redis queue before removing Celery.
- Verify this admin batch on an isolated replay of the archived backup.

On the disposable development stack, `scripts/e2e_admin_content_browser.mjs`
covered tag CRUD and reuse, comment pinning/hiding, rule create/deactivate,
post reanalysis, staff denial, and browser errors. The companion
`scripts/e2e_admin_users_browser.mjs` covered create, synchronized identity,
role changes, session revocation, password replacement, and self-lockout
prevention. Typecheck and production frontend build passed. Django's system
check and a direct permission probe confirmed that the retired Django admin
writes are blocked.

Upstream guidance: [React Router protected loaders and actions](https://reactrouter.com/start/framework/data-loading),
[route actions](https://reactrouter.com/start/framework/actions),
[Better Auth admin plugin and its additional schema](https://better-auth.com/docs/plugins/admin),
[session management](https://better-auth.com/docs/concepts/session-management), and
[PostgreSQL row locks](https://www.postgresql.org/docs/15/explicit-locking.html).
