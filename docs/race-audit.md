# Disposable stack race audit

This records the staged 2026 race checks on a bind-mounted development stack
and separate throwaway setup databases. No archived backup or production
database was modified. The current runtime has no Django service or worker;
the older Django-only test commands are no longer release gates.

| Scenario | Observed result after fixes |
| --- | --- |
| Eight parallel registrations for the same or case-variant identity | One `201`, seven `409`; one legacy user row, Better Auth mapping, and credential. |
| Two simultaneous first-run database submissions | One `200`, one `409`; schema initialization finishes once. |
| Simultaneous admin, site, and email setup submissions | One success and one `409` at each step; out-of-order requests get `403`. |
| Bad database password, then a valid retry | `400`, no configuration file published on failure, then a successful retry. |
| Four frontend processes initializing an empty Better Auth schema | All become ready; the CLI schema check passes. |
| Image upload racing account deletion in both orders | Upload completes before deletion or returns `401` after it; deletion returns `204`; no user or image file remains. |
| Reset racing account deletion in both orders | Reset first revokes the existing session; deletion first invalidates the link. |
| Two simultaneous redemptions of one reset link | One `200`, one `400`; the token is consumed once. |
| Login and reset while deactivation holds the user row | Both reject after deactivation commits; an earlier session stays invalid after reactivation. |

Setup uses a PostgreSQL advisory lock and publishes its configuration by an
atomic file operation. Better Auth schema initialization uses a separate
transaction advisory lock. Profile image writes and deletion lock the same
profile row. The login and reset paths lock the legacy user row while checking
active status. The versioned SQL baseline includes the deactivation trigger
from the former `users.0016` migration, so raw SQL deactivation revokes Better
Auth sessions too. The SQL-only replay verified this trigger. A subsequent
restored-site rehearsal completed browser login and permission checks; see
[sql-only-restore-rehearsal.md](sql-only-restore-rehearsal.md).

Current checks include `npm run test:permissions`, `npm run test:password`,
frontend typecheck, and the focused browser and race matrices under `scripts/`.
The matrices that write fixtures require a marked disposable database. Inspect
an archived Redis broker separately before running any worker from an older
checkout; see [celery-cutover.md](celery-cutover.md).

Implementation references: [PostgreSQL advisory locks](https://www.postgresql.org/docs/15/explicit-locking.html#ADVISORY-LOCKS),
[PostgreSQL triggers](https://www.postgresql.org/docs/15/sql-createtrigger.html),
[Better Auth reset semantics](https://better-auth.com/docs/authentication/email-password),
and [Node file links](https://nodejs.org/api/fs.html#fslinksyncexistingpath-newpath).
