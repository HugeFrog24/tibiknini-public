# Current-schema logical backup rehearsal

`scripts/local_current_backup_rehearsal.py` exercises a portable backup of an
already configured, marked **local-release** stack. It creates disposable
reader and author data, signs in, and links a known image to a profile. It
stops application writers, runs PostgreSQL `pg_dump -Fc`, copies wizard config
and media, and records SHA-256 checksums in a private manifest. It then
restores the dump with `pg_restore --single-transaction --no-owner --no-acl`
into a separate marked PostgreSQL bind root. The check compares row counts,
the profile image relation, Better Auth schema, restored session, a new login,
post and media responses, then repeats session and content checks after a
PostgreSQL and frontend restart.

Run it from the repository root with a completed local-release source and
three distinct absolute paths on a **local drive**:

```powershell
python scripts/local_current_backup_rehearsal.py `
  --source-data-dir C:\local\tibiknini-release --source-project tibiknini-local-release `
  --backup-dir C:\local\tibiknini-logical-backup `
  --restore-data-dir C:\local\tibiknini-logical-restore `
  --restore-project tibiknini-local-release-backup
```

The source must have its matching `.allow-local-release` marker. Both
destination paths must be absent or empty. The runner stops only its two
selected Compose projects, never invokes `down -v`, and retains the source,
backup bundle, restored bind data, and private logs. The backup bundle
contains credentials and user data, so keep it private. This is a local
disaster-recovery rehearsal, not a scheduled production backup job.
For the operational production backup and systemd timer, use
[deployment-readiness.md](deployment-readiness.md).

On 15 December 2026, the rehearsal passed with distinct source, backup, and
restore roots. Users, posts, media, sessions, schema, and restart checks all
passed. The source was the fresh combined release-gate root. The first
attempt stopped before dumping due to a script name collision; the corrected
run used new empty destination roots and passed.

PostgreSQL documents [`pg_dump -Fc`](https://www.postgresql.org/docs/15/app-pgdump.html)
as a consistent custom-format dump and
[`pg_restore --single-transaction`](https://www.postgresql.org/docs/15/app-pgrestore.html)
as an all-or-nothing restore. The rehearsal quiesces application writers so
the SQL dump, wizard config, and media describe the same installation state.
