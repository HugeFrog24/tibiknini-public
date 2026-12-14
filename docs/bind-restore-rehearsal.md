# Cold bind-root restore rehearsal — 14 December 2026

This rehearsal copied the completed disposable OOBE installation into a
second host bind root and ran it as a different production Compose project.
It used no live host, external SMTP provider, or 2024 archive. The source
project was `tibiknini-oobe-release`; the restored project was
`tibiknini-oobe-restore`. Both roots are under the local task workspace's
`work/` directory, and both are now stopped with their bind files intact.

## Backup and restore

The source's previous default Compose shutdown had left PostgreSQL's control
file in `shutting down` state with `postmaster.pid` present. PostgreSQL
recovered on the next start. Stopping that service with a 120-second timeout
then yielded `shut down` in `pg_controldata`; a subsequent `down` kept it so.
The production and development PostgreSQL services now set
`stop_grace_period: 2m`. A normal `down` of the restored project with this
setting also left its cluster in `shut down` state. Before making a physical
copy, check the control-file state; a stopped container alone is insufficient.

The copy included `postgres`, `config`, `media`, `tls`, `mailpit`, and
`redis-archive` bind directories plus the production root marker. The source
had no media, so a synthetic text file was added to its media directory to
prove the copy and Nginx path. The destination was new and separately marked.
Before startup, SHA-256 comparison matched all 1,864 copied files. The
PostgreSQL 15 control file in the copy reported `shut down`. The new Compose
project used different loopback HTTPS, HTTP, and Mailpit ports. Container
inspection confirmed PostgreSQL, frontend config/media, Nginx TLS/media, and
Mailpit data all mounted from the new root as host binds.

| Check on restored project | Result |
| --- | --- |
| Database | One legacy user, one Better Auth user and mapping, zero posts, one SMTP row, and site title `OOBE Updated Site`; counts matched the source. `/setup/status` returned `complete`. |
| Media and metadata | Nginx served the synthetic media file with `200`; Home rendered the saved title and description metadata. |
| Authentication | The restored admin signed in through the browser; `/account/me` reported staff and superuser, `/manage` opened, and an anonymous `/manage` visit redirected to Login. The session still opened `/manage` after a frontend restart. |
| Site and email settings | Settings showed the saved title, description, Mailpit host/port, sender, and TLS choice. “Test and save email delivery” returned `200` and Mailpit received a message. |
| Mailpit persistence | The local test override initially used `MP_DATA_FILE`, which Mailpit ignores. With the documented `MP_DATABASE` setting and its bind mount, the message survived a Mailpit restart and the SQLite file remained after `down`. The repository's development Mailpit service now uses `MP_DATABASE` too. |

The browser verification is in
[`scripts/e2e_bind_restore_browser.mjs`](../scripts/e2e_bind_restore_browser.mjs).
It requires the exact marked restore project and matching bind mounts before
signing in or saving SMTP settings. It accepts a throwaway admin password
through an environment variable and does not print it.

This was a **cold physical copy** within PostgreSQL major version 15. It does
not establish an online backup procedure, a portable cross-version restore,
or a recovery point objective. The September archive's three users and ten
posts were tested separately in
[sql-only-restore-rehearsal.md](sql-only-restore-rehearsal.md). A real host
still needs its own backup schedule, off-host copy, and restore drill.

Upstream guidance: [PostgreSQL 15 file-level backup](https://www.postgresql.org/docs/15/backup-file/),
[Compose stop grace period](https://docs.docker.com/reference/compose-file/container-spec/#stop_grace_period),
and [Mailpit persistent storage](https://mailpit.axllent.org/docs/configuration/email-storage/).
