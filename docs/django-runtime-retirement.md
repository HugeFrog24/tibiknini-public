# Django runtime retirement

The normal `dev` and `prod` Compose profiles no longer start a Django web
service. Nginx serves the React Router app, Better Auth, and Node presence;
its `/api/` fallback returns `410`. The internal `/internal/auth/session`
bridge, its secret handling, and the Django CAPTCHA recovery endpoint were
removed. Existing secret files are left untouched. React Router owns CAPTCHA
recovery and the web setup wizard.

The development and production Nginx configs no longer mount or serve
`/django-static/`. The `static_volume` and Django secret declarations were
removed from Compose, but this change does not delete any existing Docker
volume or secret file. Production persistence now uses host bind mounts;
existing named volumes require the reviewed procedure in
`docs/production-storage-deployment.md` before switching an installation.
CI builds the React Router and Nginx images and can publish them on a manual
production workflow dispatch. The old SSH deployment job was removed because
there is no active production host and its remote Compose file expected a
Django image. Deployment needs a new, reviewed host procedure.

## Source retirement

The tracked `backend/` tree, its Dockerfile, and Python dependency lockfile
were removed after the SQL-only restored-site rehearsal. The one tool still
needed for archival operations, the read-only Redis queue inventory, lives at
`scripts/audit_celery_redis.py` with its own small image and pinned dependency.
The duplicate `migration/auth-spike/` prototype was removed; the frontend's
`test:password` covers archived PBKDF2 and new Better Auth hashes. CI no longer
installs or audits Django dependencies.

PostgreSQL table names such as `users_customuser` and `django_admin_log`, the
`django_migrations` seed rows, and the config filename `backend.env` remain
for replay and existing-installation compatibility. They are data formats,
not a Django runtime dependency. Renaming them needs a separate data and
configuration migration. Original SQL and media backups are unchanged.

Browser and API matrices now seed and clean up synthetic rows using
`scripts/e2e_fixture.mjs` in the frontend container. It requires the exact
disposable development database, a marked `restored_site` clone, or the
isolated admin replay clone. The fixture uses the same legacy user UUID and
PBKDF2 hash shape as an archived Django row, so first login still exercises
Better Auth's import path. The retired Django task invocation was removed from
the post race matrix because there is no worker or Django service to run it.

The SQL-only replay builds on the versioned schema snapshot and never runs
Django migrations. The unmodified archives still cannot load directly into a
fresh database.

## Verification

The disposable dev Compose profile had no Django container. Through its
rebuilt Nginx gateway, `/`, `/setup`, `/content/posts`, and Better Auth returned
success; a retired `/api/` URL returned 410 and the removed bridge returned
404. Comment, profile/follow, report, notification, moderation, and admin
browser matrices passed with the SQL fixture. The isolated September clone
admin browser matrix also passed. Frontend typecheck, permission tests, the
production image build, and the fresh SQL baseline with Better Auth schema
check passed locally. A temporary marked `restored_site` database exercised
the release-mode fixture guard and was removed afterward. No hosted CI or
production deployment ran in this batch.
