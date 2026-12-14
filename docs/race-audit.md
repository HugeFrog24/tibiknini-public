# Disposable stack race audit

Run against the local bind-mounted development stack and separate throwaway setup databases. No archived backup or production database was used.

| Scenario | Observed result after fixes |
| --- | --- |
| Eight parallel registrations for the same username, same email, or case-variant username | One `201`, seven `409`; one Django user, Better Auth user mapping, and credential. |
| Two simultaneous first-run database submissions | One `200`, one `409`; migrations finish once. |
| Simultaneous admin, site, and email setup submissions | One success and one `409` at each step. Earlier steps are required, so out-of-order requests get `403`. |
| Bad database password, then a valid retry | `400` with a connection hint; no `backend.env` is published on failure; retry succeeds. |
| Four frontend processes initializing an empty Better Auth schema | All four become ready; the CLI schema check passes. |
| Image upload against account deletion, in both orders | Upload succeeds before deletion or returns `401` after it; deletion returns `204`; no user or image file remains. |
| Reset against account deletion, in both orders | Reset first revokes the existing session; after a new login, deletion succeeds. Deletion first makes the link return `400`; no account remains. |
| Two simultaneous redemptions of one reset link | One `200`, one `400`; the token is consumed once and the new password works. |
| Login and reset while deactivation holds the user row | Both return `401`/`400` after deactivation commits. A session issued before normal Django deactivation is revoked and stays invalid after reactivation. |

The setup lock uses Python's nonblocking `flock` on the shared config bind mount. The database and CAPTCHA settings are published by atomic file replacement. Better Auth schema initialization uses a PostgreSQL transaction advisory lock; persistent secrets are published by a hard link to a fully written temporary file. Image writes and deletion lock the same profile row, and the image parent directory and new files are owned by the backend's pinned UID 999.

The reset and sign-in handlers hold the legacy user row lock through Better Auth's response. React Router account deletion locks that row before removing either identity and checks the session again after acquiring it. Migration `users.0016` adds a PostgreSQL trigger that deletes Better Auth sessions whenever `is_active` changes from true to false, including raw SQL updates that bypass Django signals. It safely skips deletion during first setup before Better Auth creates its session table. The user suite exercises both states, and a restored-clone check used the real Better Auth table; reactivation did not restore the old session. The account-deletion integration test also races a profile-image upload against the new deletion route.

The `users.tests` suite now uses the current namespaced routes and follow API, supplies `CustomUser` fixtures, and checks both the image field and stored file after deletion. Its test package is discoverable, and its user signals cannot enqueue welcome mail into the running Redis stack. CAPTCHA tests explicitly select legacy-login mode and a temporary setup path, so the combined `users.tests api.tests` run passes with the normal cutover-enabled environment: 53 tests on the disposable development database.

Historical verification commands from the staged cutover (the current dev
profile no longer starts a Django container):

```text
docker exec tibiknini-dev-django-dev-1 python manage.py test users.tests api.tests
docker exec tibiknini-dev-frontend-dev-1 npm run typecheck
docker exec tibiknini-dev-frontend-dev-1 npm run build
docker exec -e POSTGRES_DB=auth_init_race_fixed -e SETUP_CONFIG_DIR=/config/race-init-fixed tibiknini-dev-frontend-dev-1 npm run auth:schema-check
docker compose config --quiet
```

Implementation references: [Django row locks](https://docs.djangoproject.com/en/5.2/ref/models/querysets/#select-for-update), [PostgreSQL advisory locks](https://www.postgresql.org/docs/18/explicit-locking.html#ADVISORY-LOCKS), [PostgreSQL row triggers](https://www.postgresql.org/docs/15/sql-createtrigger.html), [Better Auth reset semantics](https://better-auth.com/docs/authentication/email-password), [Python `flock`](https://docs.python.org/3.11/library/fcntl.html), [Node file links](https://nodejs.org/api/fs.html#fslinksyncexistingpath-newpath).
