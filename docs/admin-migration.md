# Administration migration

Superusers can use `/manage` for user identity, access flags, bio, account
creation, password changes, profile images, and confirmed account deletion;
tag names and colors; comment visibility and pinning; moderation rules and
the bundled default-rule import; and manual post reanalysis. These actions run in
React Router against the existing tables. User identity changes update both
the legacy and Better Auth rows in one PostgreSQL transaction. Access loss,
identity changes, and admin password changes revoke affected sessions. Each
write checks current superuser status in the transaction and records an entry
in `django_admin_log` for compatibility with archived data. Archived posts,
likes, follows, profiles, notifications, preferences, warnings, moderation
actions, content analyses, admin audit entries, legacy groups, and the five
`django-celery-beat` schedule types have read-only list and detail views under
`/manage/records`. User detail also shows legacy terms acceptance, password
change state, groups, and direct Django permissions. These old permissions do
not grant access in React Router. The existing Reports, Contact inbox, and Site
settings screens remain linked from `/manage`. `/manage/maintenance` shows
recent moderation counts, the current Node mail queue, and preserved records
that the former Django cleanup tasks would have purged.

The former `BETTER_AUTH_CUTOVER` phase disabled Django admin writes to users,
profiles, tags, and comments. The Django admin URL and development Nginx proxy
have since been removed. `/admin` and `/admin/*` redirect to `/manage`; its screens
require a live Better Auth superuser. Production Nginx already sent those
paths to React Router.

The normal Compose profiles no longer run Celery worker or beat. The restored
September database has no custom periodic tasks; the current development
database has only Celery's built-in `celery.backend_cleanup` schedule. The web
rule editor, default-rule import, and manual post reanalysis replace
`load_bad_words` and `analyze_existing_content` workflows. Historical
notifications and moderation actions remain preserved pending a retention
policy. See `docs/celery-cutover.md` for the Redis queue findings and the
required audit before retiring any future production broker.

On the disposable development stack, `scripts/e2e_admin_content_browser.mjs`
covered tag CRUD and reuse, comment pinning/hiding, rule create/deactivate,
post reanalysis, all 16 archive inspection types and details, staff denial,
`/admin/` redirection, and browser errors. The companion
`scripts/e2e_admin_users_browser.mjs` covered create, synchronized identity,
role changes, session revocation, profile image upload/removal, password
replacement, confirmed hard deletion, and self-lockout prevention. The
`scripts/e2e_admin_replay_browser.mjs` rehearsal passed on the isolated
September backup clone with three original users and ten posts: CAPTCHA
recovery, Better Auth import, admin and archive routes, and a tag write. Its
cleanup restored the original user, post, and CAPTCHA state. Typecheck and the
production frontend build passed. During the earlier staged cutover, Django's
system check and a direct permission probe confirmed that its admin writes
were blocked. The Django service and its direct `/admin/` route are now removed.

Upstream guidance: [React Router protected loaders and actions](https://reactrouter.com/start/framework/data-loading),
[route actions](https://reactrouter.com/start/framework/actions),
[Better Auth admin plugin and its additional schema](https://better-auth.com/docs/plugins/admin),
[session management](https://better-auth.com/docs/concepts/session-management), and
[PostgreSQL row locks](https://www.postgresql.org/docs/15/explicit-locking.html).
