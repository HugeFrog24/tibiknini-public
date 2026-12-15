# September restore deployment rehearsal

This is a historical rehearsal from before the SQL-only restore and Django
source retirement. Use [sql-only-restore-rehearsal.md](sql-only-restore-rehearsal.md)
and [backup-replay.md](backup-replay.md) for the current procedure.

On 13–14 December 2026, the later `dumps/backup-sql-20240912-1542.sql`
(`bb9336ed4393738abad7a738ce543bf8a04c5ef6f4adb7e3075da2e7816a413b`)
was replayed into a **new** PostgreSQL 15.20 instance. The isolated Compose
project was `tibiknini-restore-deploy`; its files are under the task workspace's
`work/deployment-rehearsal-202409/`. The source SQL and media archives were
read-only inputs. No production host, database, or existing Compose project
was changed.

The rehearsal used the then-current production Django, React Router, and Nginx
images, Mailpit for SMTP, and a Redis instance. PostgreSQL, Redis, config,
media, and static paths were all explicit host bind mounts. The six-file
`dumps/backup-media-20231214-1550.tar.gz` was extracted into the isolated media
bind mount after checking archive paths. Existing production named volumes
were left alone; moving a live installation to bind mounts still requires a
separate data migration plan.

## Restore and web setup

1. The repository normalizer made a separate copy of the SQL and reported the
   expected source checksum. A fresh template database ran current Django
   migrations, then reversed `core` to `0012` and `blog` to `0004`.
2. Its schema and `django_migrations` rows were copied into a second empty
   database. The normalized archive loaded in one transaction with
   `ON_ERROR_STOP=1`, followed by forward Django migrations.
3. Before web setup, the restored database contained three users and ten
   posts, `captcha_mode=recaptcha`, and no SMTP row. The site sent `/login` to
   `/setup` while setup was incomplete.
4. The web database step wrote `backend.env` into the config bind mount. The
   web email step used `mailpit:1025` without TLS or credentials. Mailpit
   received its actual test message, and setup status changed from `503` to
   `200`.
5. The pinned Better Auth CLI reported no pending migrations and
   `npm run auth:schema-check` passed against this live restored database. It
   passed again after user import and full stack recreation.
6. A password-reset request for the archived superuser delivered a matching
   message to Mailpit. The reset, explicit no-CAPTCHA recovery choice, and
   username sign-in all returned success. The Django session bridge identified
   the signed-in user as both staff and superuser. No archived email, password,
   reset token, or session token was printed by the probe.

The final clone still has three archived users and ten posts. It has one
Better Auth legacy map from that reset, one configured SMTP row, no invalid
foreign keys, and `captcha_mode=none` from the explicit recovery choice.
Checked user and post sequences remained at or above their table maxima.

## Bind mounts and restart

The Django process ran as UID/GID 999. It wrote `backend.env` as UID/GID 999
with mode `600` and could read the shared bridge secret, write media, and write
static files. The frontend created `better-auth-secret` with mode `600` and
`auth-bridge-secret` with mode `644`; Django could read the latter. The
PostgreSQL and Redis data directories, config, media, and static paths were
confirmed as bind mounts; Nginx's media and static mounts were read-only.

Django's storage API wrote a disposable file into the media bind mount. Nginx
served it and an archived profile image with `200`; Django then deleted the
disposable file, after which Nginx returned `404`. The stack was removed and
recreated with `docker compose down` and `up` **without `-v`**. Database setup,
the signed-in session, auth secrets, static assets, and media survived.

## Issues found and fixed

| Cold-start finding | Change | Rehearsal evidence |
| --- | --- | --- |
| `pg_isready` accepted PostgreSQL's temporary Unix-socket server before TCP connections were available; the first Django migration failed with connection refused. | Probe `127.0.0.1` explicitly in both Compose PostgreSQL healthchecks. | Fresh bind-mounted PostgreSQL then became healthy only after TCP startup, and migration ran. |
| A static bind mount hid assets collected into the image. Persistent static mounts can also retain older assets after an image update. | Run `collectstatic --noinput` before the production Django server starts. | Removing one isolated static asset and recreating Django caused the startup command to copy it back; Nginx served it with `200`. |
| Django's hard-coded `MEDIA_ROOT` differed from the production media mount shared by React Router and Nginx. | Read `MEDIA_PATH` for `MEDIA_ROOT`, retaining the old path as a fallback. | Django storage write, Nginx read, and Django deletion all used the same bind mount. |

## Limits before a live deployment

This restore rehearsal used loopback HTTP and a local SMTP sink. A subsequent
release-image auth matrix passed over local HTTPS with the restored clone and
the public domain mapped to loopback for that test process. The production
Compose file still requires a reviewed TLS termination design. Neither run
proves HSTS or delivery through a real mail provider. Django's
`check --deploy` reported `security.W004` (HSTS unset) and `security.W008`
(SSL redirect unset); the live proxy topology should be decided before
changing those settings. Docker Desktop's Windows bind mount reported mode
`777` for the config directory even though the files inside had the expected
container owner/modes. A Linux host ownership and ACL check remains required
before deployment. In a follow-up on 2026-12-14, the release-image worker and
beat started on this clone. A worker task delivered a message to Mailpit, and
a one-off clocked beat task was dispatched and completed by the worker. The
production Compose Celery services now share Django's cutover, domain, Redis,
and media settings. Redis's persistent bind still held old disposable jobs;
starting the worker consumed them, including jobs referencing deleted test
objects and emails that failed while Mailpit was stopped. Inspect the broker
queue and finish or deliberately discard stale jobs before starting workers
after a database restore. This check used only the local mail sink; a real
provider delivery test remains for a live deployment.

Upstream guidance used: [Better Auth CLI schema checks](https://better-auth.com/docs/concepts/cli),
[Better Auth password reset](https://better-auth.com/docs/authentication/email-password),
[Nodemailer SMTP verification and delivery](https://nodemailer.com/smtp),
[Docker bind mounts](https://docs.docker.com/engine/storage/bind-mounts/),
[PostgreSQL `pg_isready` host selection](https://www.postgresql.org/docs/15/app-pg-isready.html),
and [Django's deployment checklist](https://docs.djangoproject.com/en/5.2/howto/deployment/checklist/).
