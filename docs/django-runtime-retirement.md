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
volume or secret file. The production PostgreSQL and media named volumes
remain mounted until a reviewed bind-mount migration plan is executed.
CI builds the React Router and Nginx images and can publish them on a manual
production workflow dispatch. The old SSH deployment job was removed because
there is no active production host and its remote Compose file expected a
Django image. Deployment needs a new, reviewed host procedure.

Browser and API matrices now seed and clean up synthetic rows using
`scripts/e2e_fixture.mjs` in the frontend container. It requires the exact
disposable development database, a marked `restored_site` clone, or the
isolated admin replay clone. The fixture uses the same legacy user UUID and
PBKDF2 hash shape as an archived Django row, so first login still exercises
Better Auth's import path. The retired Django task invocation was removed from
the post race matrix because there is no worker or Django service to run it.

`backend/` remains as offline historical migration code. The September 2024
data-only backups still require the Django migration sequence documented in
`docs/backup-replay.md`. Moving that replay to an independent SQL migration
path is the next data portability batch; removing the runtime does not make
the archived backup directly loadable into a fresh database.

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
