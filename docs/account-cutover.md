# Account cutover

Better Auth owns login, sessions, credential changes, and password reset. The
React Router account resource routes own registration, current-profile reads,
profile name, bio, image, and account deletion requests. Login loads the
current profile from `/account/me`, and protected route loaders use the same
PostgreSQL-backed reader instead of the Django user API. The browser does not
write those fields through the retired Django API.

The archived `users_customuser` row remains the content and permission identity. New
registrations create the Django row, profile, Better Auth user, credential,
and `auth_legacy_user_map` in one PostgreSQL transaction. A replayed Django
user is imported into Better Auth at first login or password reset request.
Staff and active status come from that row. After a successful password change
or reset, the old Django password hash is replaced with an unusable value.

Account deletion enters through `/account/me` with a same-origin JSON request
and the user's current password. The React Router server uses Better Auth's
server-side `verifyPassword`, then locks the legacy user and profile rows in
one PostgreSQL transaction. It checks that the session still exists after the
lock, removes related posts, comments, likes, follows, notifications, profile,
presence, preferences, permissions, and admin log rows, and sets nullable
moderation references to null. Content reports and moderation history remain.
The transaction also deletes outstanding reset tokens and the Better Auth user;
its credential and session rows cascade. The profile image is unlinked after
commit, so a failed unlink is logged without falsely reporting a database
rollback. The old Django account-delete endpoint returns `410` during cutover.

Django's `on_delete` is implemented by its ORM rather than SQL cascade rules
in the archived schema. The direct SQL path explicitly mirrors those rules,
while also clearing generic notifications and analysis results tied to deleted
posts or comments. It leaves generic moderation reports as historical records,
matching the old deletion behavior. Existing post image files remain after
their posts are deleted, as they did under the old ORM; media cleanup needs a
separate retention decision. No schema change is needed for the archived backup.

The frontend no longer makes HTTP requests to Django. The online-users widget
reads user names and images from a React Router resource route, and the unused
Axios client and `API_URL` setting were removed. Presence WebSockets now use
the Node service described in `docs/presence-cutover.md`.

Verification: frontend typecheck, production build, permission tests, a
disposable database integration test covering cascade and nulling behavior,
password failure, two sessions, image cleanup, and a concurrent upload; a
browser login/settings/deletion clickthrough; and the Django retired-endpoint
test. The integration test also passed during the earlier cutover with the Django container stopped. A
disposable account on the previously restored September archive clone was
created and deleted; its archived three users and ten posts were unchanged.
That clone's original CAPTCHA setting was restored after the test. The clean
production frontend image build passed. Run the integration test only against
a disposable development database:

```text
docker exec -e ACCOUNT_DELETE_TEST=1 tibiknini-dev-frontend-dev-1 node tests/account-deletion.integration.mjs
```

The marked local release runner also runs this test with its opt-in flag and
checks that its disposable users are gone afterward.

Implementation references: [Django `on_delete`](https://docs.djangoproject.com/en/5.2/ref/models/fields/#django.db.models.ForeignKey.on_delete),
[Better Auth password verification and deletion](https://better-auth.com/docs/concepts/users-accounts),
[node-postgres transactions](https://node-postgres.com/features/transactions),
[PostgreSQL row locks](https://www.postgresql.org/docs/15/explicit-locking.html#LOCKING-ROWS).

After loading the versioned schema and running `auth migrate --config ./auth.ts --yes`, run
`npm run auth:schema-check` from `frontend/`. The deployment workflow does
this against a fresh database. For the September 2024 archive, follow
[backup-replay.md](backup-replay.md) in an isolated database before checking
the Better Auth schema and importing a replayed account. Neither the source
archive nor a production database should be used as a test database.
