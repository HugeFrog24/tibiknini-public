# Local release gate

Run `python scripts/local_release.py --data-dir ABSOLUTE_LOCAL_PATH` from the
repository root. The path must be outside the checkout and either absent or
already marked for the same `tibiknini-local-release` Compose project. On this
Windows SMB checkout, put the data directory on a local drive. The runner
creates `config`, `media`, `postgres`, and `mailpit` bind directories plus a
`config/.allow-local-release` marker. It checks Compose labels and bind sources
before it seeds fixtures and refuses a running project pointed at a different
bind root. It never removes the bind directories or their data.

The default loopback ports are `18100` for Nginx, `18101` for Vite, `18102`
for Mailpit, and `18103` for PostgreSQL. Pass `--web-port`, `--app-port`,
`--mail-port`, and `--db-port` to change them. The runner checks the first setup
page at a 320 CSS pixel viewport, then uses setup resource routes to configure
an empty database, a disposable admin, a site
without external CAPTCHA, and local Mailpit SMTP. It does not exercise the
wizard's visual clickthrough; the separate production image browser regression
is recorded in [oobe-production-browser-audit.md](oobe-production-browser-audit.md).

The full command checks:

1. Production Compose bind mounts and the resolved disposable dev Compose file.
2. Frontend typecheck, permission and password tests, the production frontend
   build, and the Nginx, PostgreSQL, and Redis audit image builds.
3. Full and production-only `npm audit`, `pip-audit` of the pinned standalone
   Redis audit dependency, and Docker Scout critical/high/medium checks of
   those four built images. Advisory checks need internet access but no paid
   service or live site.
4. The pinned Better Auth schema check after setup.
5. Twenty comment, report, moderation, notification, profile/follow,
   editor/media, admin, post/like race, auth limiter, 320 CSS pixel reflow,
   account deletion, and presence probes. Each receives a fresh login
   allowance in the disposable database. The account deletion and presence
   tests run inside the verified dev frontend container with their explicit
   opt-in flags; the runner checks for leftover fixture users even if a test
   fails. The auth limiter probe also checks its PostgreSQL count across a dev
   frontend restart and atomic concurrent requests.

Logs are in `ABSOLUTE_LOCAL_PATH/logs`. The stack stops at the end, including
on a test failure, and its bind data remains for inspection. Use
`--probes-only --probe e2e_comment_browser.mjs` to rerun one probe with the
existing images and setup, or `--keep-running` when a failure needs live
inspection. Run the full command again after a fix. Add `--archive-replay` to
replay both pinned September SQL archives into a separate marked PostgreSQL
bind root after the normal probes. The archives and generated replay SQL are
never written into the release bind root. See [backup-replay.md](backup-replay.md)
for the standalone command and checks. Add `--archive-browser` to run the same
replay followed by the production-image browser smoke against its later clone.
These optional gates use Docker and the archived files, but no public host or
paid service.

## Result on 14 December 2026

A marked local Docker Desktop stack completed the full gate, then a second
run created an empty bind directory, completed setup without manual input,
and passed the same gate. The two npm audits and `pip-audit` found no known
vulnerabilities; Docker Scout found no
critical, high, or medium findings in the four built images. Typecheck,
production builds, Better Auth schema check, and all 17 probes passed. The
project was stopped without removing its PostgreSQL, config, media, or
Mailpit bind data. With the second project running, a deliberately mismatched
bind root was rejected before Compose could change its mounts.

The default run does not replay the September archive or prove a public host's DNS,
trusted TLS, firewall, external SMTP, or host backup and restore. The
separate [cold bind-root restore rehearsal](bind-restore-rehearsal.md) tests a
completed local installation against a second marked root. The
separate [current-schema logical backup rehearsal](current-backup-rehearsal.md)
tests `pg_dump` and `pg_restore` into another marked bind root. The
production-image auth limiter rehearsal in `better-auth-cutover.md` retains
the strict post-restart 429 assertion; a Vite dev restart can outlast the
short login window, so this gate checks its stored count across that restart.

Vite's [dependency optimization guidance](https://vite.dev/guide/dep-pre-bundling.html)
explains why scanning lazy route imports at startup avoids outdated dependency
requests during browser hydration.

## 320px follow-up on 15 December 2026

The new setup and configured-route reflow probes passed on a new marked bind
root with `--probes-only --probe e2e_reflow_320.mjs`. The selected run also
passed the Better Auth schema check and stopped its stack while preserving the
bind data. This was a targeted check, not a repeat of all release gates. See
[reflow-320-audit.md](reflow-320-audit.md) for the manual sweep and fixes.

## Account and presence follow-up on 15 December 2026

The account deletion and presence integration tests now run as the last two
probes. Both passed in a selected-probe run. A subsequent
`--probes-only` run passed all 20 probes in sequence. A final selected run
passed the new fixture cleanup checks, and a database query found zero legacy
or Better Auth users left by either test. The stack was stopped without
deleting its bind data. These runs reused built images and did not repeat the
dependency or image advisory scans.

## Optional September replay on 15 December 2026

The standalone archive runner passed for both pinned September SQL files in
separate databases on a new local bind root. The optional `--archive-replay`
stage then passed in a selected-probe release run. Both runs found the expected
row counts and three media references per archive, validated all foreign keys
and imported ID sequences, and passed the Better Auth schema check. The
disposable PostgreSQL containers and private networks stopped; the clone bind
data and private logs remain. A startup race found during the first rehearsal
was fixed by waiting for the final PostgreSQL server's TCP listener instead of
the entrypoint's temporary initialization server.

## Production-image archive browser smoke on 15 December 2026

The standalone `local_archive_replay.py --browser-smoke` command and a selected
`local_release.py --archive-browser` run passed against separate fresh clones.
The rendered wizard connected to the later September archive and completed
local Mailpit email setup. The browser loaded public pages, an archived post,
and an archived image through the production Nginx gateway. It requested an
admin password reset, opened the actual emailed Better Auth link, set a new
throwaway password, chose no external CAPTCHA in the recovery form, and signed
in as staff and superuser. The final clone had three users, ten posts, one
SMTP row, one legacy auth mapping, and `captcha_mode=none`. Disposable
containers and private networks stopped cleanly; marked bind data and private
logs remain. This is a local loopback HTTPS rehearsal with Mailpit, not a
public-host or external SMTP delivery test.

## Fresh combined gate on 15 December 2026

A new marked bind root passed the complete gate with `--archive-browser`:
dependency audits, all 20 probes, both pinned September SQL replays, and the
production-image browser clickthrough. The gateway, frontend, PostgreSQL, and
Mailpit stacks stopped while their bind data and private logs stayed on disk.
An initial run on a different fresh root reached the comment browser probe,
where the Vite dev process exited with `SIGSEGV`. That probe passed when rerun
on the preserved root, and the complete second fresh run passed. This remains
an intermittent development-runtime finding rather than a reproduced test
failure. The later standalone archive browser rehearsal also covers the
archived reader, staff denial, and PostgreSQL/frontend restart. A selected
`--probes-only --probe e2e_reflow_320.mjs --archive-browser` release run passed
again after those browser assertions were added.
