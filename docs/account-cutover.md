# Account cutover

Better Auth owns login, sessions, credential changes, and password reset. The
React Router account resource routes own registration, current-profile reads,
profile name, bio, image, and account deletion requests. Login loads the
current profile from `/account/me`, and protected route loaders use the same
PostgreSQL-backed reader instead of the Django user API. The browser does not
write those fields
through the Django API when `BETTER_AUTH_CUTOVER=true`.

The Django user row remains the content and permission identity. New
registrations create the Django row, profile, Better Auth user, credential,
and `auth_legacy_user_map` in one PostgreSQL transaction. A replayed Django
user is imported into Better Auth at first login or password reset request.
Staff and active status come from Django. After a successful password change
or reset, the old Django password hash is replaced with an unusable value.

Account deletion enters through `/account/me`. The server verifies the Better
Auth session and calls Django internally with a shared secret because Django
currently implements the content `CASCADE` and `SET_NULL` rules in its ORM.
The direct Django deletion endpoint rejects browser requests during cutover.
Keep this adapter until content relations have moved to the consolidated
server path; deleting the Better Auth user alone would leave the Django
content graph inconsistent.

After Django migrations and `auth migrate --config ./auth.ts --yes`, run
`npm run auth:schema-check` from `frontend/`. The deployment workflow does
this against a fresh database. For the September 2024 archive, follow
[backup-replay.md](backup-replay.md) in an isolated database before checking
the Better Auth schema and importing a replayed account. Neither the source
archive nor a production database should be used as a test database.
