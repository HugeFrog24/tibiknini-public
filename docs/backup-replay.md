# September 2024 backup replay

The current replay needs PostgreSQL 15, Python 3, and `psql`; it does not run
Django or its migration graph. Both archived SQL files were verified in separate
empty databases in an isolated PostgreSQL 15 container with a host bind mount.
The original backups and all existing databases remain untouched.

## Inputs and result

| Backup | SHA-256 | Result |
| --- | --- | --- |
| `dumps/backup-sql-20240912-1542.sql` | `bb9336ed4393738abad7a738ce543bf8a04c5ef6f4adb7e3075da2e7816a413b` | Replayed into current schema |
| `../backup-sql-20240912-1542.sql` | `d27a783e9eea5d0abafe4b2339f93054608f71cb4f6f4efd72ce3ea4dcb6d25f` | Replayed into current schema |

The two same-named files have different contents. The copy under `dumps/` has
the later filesystem modification time. Each is a data-only SQL file with 12
`INSERT INTO public... VALUES` statements and no table definitions. The
December 2023 full dump lacks tables used by the September 2024 data.

Both September files produced three users, three profiles, ten posts, two tags,
two post-tag links, five likes, four follows, and one row each of site
information, privacy policy, and terms. The archived 17 content types and 68
permissions are generated metadata whose IDs conflict with the current seed.
The replay uses the current seed's 33 content types and 132 permissions instead;
no archived relation refers to the old metadata IDs. All foreign keys were
validated and every imported ID sequence remained at or above its table's
maximum ID. All three media paths referenced by the later database copy are
present in the six-file December 2023 media archive.

## Replay procedure

For a repeatable local check, run `python scripts/local_archive_replay.py
--data-dir ABSOLUTE_LOCAL_PATH` from the repository root. Use a local drive
outside the checkout. The runner verifies both pinned September SQL checksums,
builds the replay stream in memory, and loads each archive into its own empty
database in a disposable PostgreSQL 15 container. It checks row counts,
Better Auth tables and schema, foreign keys, ID sequences, and image references
against the archived media tarball. No PostgreSQL port is published. Each run
keeps its PostgreSQL host bind and private logs under the marked data root;
the container and its private Docker network stop at the end. The SQL archives
remain read only, and the runner never saves generated replay SQL.

The same rehearsal is an optional release gate:
`python scripts/local_release.py --data-dir ABSOLUTE_LOCAL_PATH --archive-replay`.
It runs after the normal local probes, using a separate marked bind root under
`ABSOLUTE_LOCAL_PATH/archive-replay`. Repeated runs create distinct bind
directories so earlier clones remain available for inspection.

Add `--browser-smoke` to the standalone command to start the current production
frontend and Nginx images against the later `dumps/` clone. The browser
completes the restored site's database and Mailpit email setup, checks public
pages plus an archived post and image, resets the archived superuser through
the emailed link, chooses no external CAPTCHA through the recovery form, and
checks staff access. It also resets an archived nonstaff reader through a
separate mailed link, checks public access and staff denial, then restarts
PostgreSQL and the frontend and rechecks both sessions, the post, and media.
The final clone retains three users, ten posts, and two legacy auth mappings.
It uses a fresh loopback HTTPS certificate and ephemeral
loopback ports. Python `cryptography`, Node, Playwright, Chrome or a Playwright
Chromium installation, Docker, and the archived media tarball are required.
The probe checks container labels and bind mounts before changing the clone.
It saves browser failure screenshots and private container logs under the
marked run directory. The cloned database, media, config, TLS, and Mailpit
bind data remain after the containers stop.

For a manual replay or production recovery rehearsal, use this procedure:

1. Start a **new** PostgreSQL 15 instance whose data directory is a host bind
   mount. Create a new empty database. Keep the SQL archive read only. Do not
   point this procedure at an existing app or production database.
2. From the repository root, build a separate replay file **outside Git**:

   ```sh
   python scripts/build_2024_replay.py SOURCE.sql /private/path/replay.sql
   ```

   The builder verifies the source checksum and 12-table shape, includes the
   versioned current schema and seed, removes the archive's `TRUNCATE` prelude
   and obsolete generated metadata, and maps the older `core_siteinfo` and
   `core_privacypolicy` columns. The missing site CAPTCHA values become the
   historical migration values: `recaptcha` with an empty key.
3. Load into the **empty** database in one transaction:

   ```sh
   psql -X -1 -v ON_ERROR_STOP=1 -d NEW_DATABASE -f /private/path/replay.sql
   ```

4. Confirm the counts above, `33` content types, `132` permissions, the six
   auth-related tables (`user`, `account`, `session`, `verification`,
   `auth_legacy_user_map`, `rateLimit`), zero unvalidated foreign keys, and
   every imported ID sequence at or above its table maximum. Run the pinned
   Better Auth schema check on this clone before attaching the app. Restore
   media separately and verify its referenced paths. Keep the original archive
   and checksum; remove
   the generated replay file after the rehearsal because it contains private
   archived data.

The unmodified September dump fails on a fresh current schema (`captcha_mode`
is absent from its rows), and its `TRUNCATE` statements would erase seeded
metadata. The archive has no SMTP settings, Django sessions, or comment rows;
those cannot be recovered from it. Its missing reCAPTCHA key requires explicit
web CAPTCHA recovery after email setup, as described below.

## Historical rehearsals

The following rehearsals predate the SQL-only replay. Their Django migration
steps describe the earlier method and are retained as historical test evidence.
The current production-image web rehearsal is in
[sql-only-restore-rehearsal.md](sql-only-restore-rehearsal.md).

## Better Auth rehearsal on the later September dump

On 13 December 2026, the later `dumps/` copy was restored again into a fresh
PostgreSQL 15 database on a separate host bind mount. The normalized dump
loaded with `psql -1 -v ON_ERROR_STOP=1`, current Django migrations completed,
and the pinned Better Auth CLI migrated and checked its schema. The isolated
Django and React Router servers used only this clone. Mailpit intercepted
password reset messages. No archived password, email address, or session token
was printed by the probe.

| Check | Result |
| --- | --- |
| Archived users and roles | Three active users; two staff, including one superuser. No archived inactive user. |
| First-login import | A disposable Django PBKDF2 user signed in through the current username route. The Better Auth ID matched its Django UUID, and Django's session bridge returned the same profile. |
| Archived-user import | All three archived accounts imported through the current password-reset route, then signed in with newly set passwords. Each map matched the Django UUID, retained the original staff flags, and began with unverified email. |
| Inactive behavior | A disposable inactive user could neither sign in nor import; reactivation allowed first login. Deactivating one imported archived account revoked its session and blocked another sign-in. |
| Content relations | All ten posts, five likes, four follows, and two post-tag links still reached mapped users. The three archived profiles remained linked. Deactivation did not remove content. |
| Database integrity | No UUID mapping mismatch, unvalidated foreign key, or inactive session remained. The checked user and post sequences stayed above their maximum IDs. All three referenced media paths were in the six-file December 2023 media archive. |

The archive needs two explicit recovery choices before the runtime can be used.
It has no SMTP row, so complete the **web email setup step** first. It also has
no CAPTCHA keys. The newer migration assigns the restored site `recaptcha`
mode, which correctly makes login return `503` while a required key is absent.
After email setup, `/login` and `/register` link to
`/setup/captcha-recovery`. An active superuser enters their password there and
explicitly chooses either Google reCAPTCHA with both keys or no external
CAPTCHA. A forgotten admin password can be reset through `/forgot-password`
first. Recovery is available only while the restored reCAPTCHA configuration
is incomplete; a healthy configuration cannot be overwritten through this
route. The archive also lacks `backend.env`, so database configuration and auth
secrets must be recreated or recovered separately before serving it.

On the isolated clone, the incomplete setup reported complete while login
returned `503`. The new recovery page returned `200`, rejected a wrong admin
password with `401`, and saved an explicit opt-out from a disposable legacy
superuser. The site then stored `captcha_mode=none` and login returned `200`.
The clone was returned to the missing-key state with a simulated Better Auth
password reset: the old password was rejected and the new password completed
recovery. This also cleared the legacy password-change requirement.
The direct Django recovery endpoint returned `404` without the server bridge
secret. These disposable settings were not written to the source backup.

Archived plaintext passwords are unavailable, so their original passwords
could not be tested. The known disposable PBKDF2 fixture exercised that code
path; archived identities exercised reset and post-reset login. Background
email tasks were outside this isolated auth proof because no Celery worker or
Redis broker was started for the clone.

A later production-image rehearsal with a fresh bind-mounted restore, web SMTP
setup, Better Auth schema check, media, and restart checks is recorded in
[deployment-restore-rehearsal.md](deployment-restore-rehearsal.md).
