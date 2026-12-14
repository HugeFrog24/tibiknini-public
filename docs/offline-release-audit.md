# Offline release audit — 14 December 2026

This batch was run with Docker Desktop and a disposable production Compose
project on loopback. It did not use a public host, paid service, or live
certificate. The September 2024 SQL replay was already present in the
disposable PostgreSQL bind directory; these checks did not change the archive.

## Dependency and image findings

The frontend lockfile passed both full and production-only `npm audit` with
zero reported advisories. `pip-audit` found no known vulnerability in the
Redis inspection tool's pinned `redis==8.2.0` dependency. These are advisory
database checks, not a guarantee about every package or future rebuild.

Docker Scout v1.28.0 scanned local Linux/amd64 images at all severity levels.
The table gives critical, high, and medium counts before and after the image
changes in this batch. The frontend image was unchanged.

| Runtime image | Before | After | Change |
| --- | ---: | ---: | --- |
| Frontend | 0 / 0 / 0 | 0 / 0 / 0 | None. |
| Nginx gateway | 0 / 2 / 0 | 0 / 0 / 0 | Build from Alpine 3.25 with its Nginx package and current Alpine updates. |
| PostgreSQL 15 | 4 / 30 / 25 | 0 / 0 / 0 | Build from `postgres:15-alpine3.25`; replace the bundled Go `gosu` binary with Alpine `su-exec`, then flatten the shipped filesystem. |
| Redis audit tool | 0 / 6 / 2 | 0 / 0 / 0 | Use Alpine 3.25 and remove unused pip vendor code from the runtime image. |
| Optional Redis 7 archive reader | 1 / 10 / 4 | 0 / 0 / 1 | Apply available Alpine package updates to the selected official Redis base. |

The optional Redis 8 archive reader also has 0 critical, 0 high, and 1 medium
after the update. That remaining medium is BusyBox `wget`
[CVE-2025-60876](https://ubuntu.com/security/CVE-2025-60876), for which the
scanned Redis Alpine bases had no fixed package. The Redis server does not
invoke `wget` while reading an archived queue. Redis stays outside normal
Compose profiles and must be started only for a supervised archive audit.
Rebuild and rescan all runtime images before deployment; mutable upstream
tags and advisory data can change.

## Runtime checks

- The new PostgreSQL image initialized a fresh bind mounted data directory,
  retained a sentinel row across stop and restart, and read the disposable
  September 2024 restored database. The production Compose project ran with
  the same restored bind directory.
- The production and development gateway images passed `nginx -t`. In an
  isolated gateway with its upstream absent, `/blog` returned 502 with HSTS
  and the error page's navigation and footer; HTTP redirected with 308 and
  retired `/api/` returned 410.
- The production Compose project served `/`, `/blog`, and `/login` with 200,
  `/api/` with 410, and an authenticated `/account/me` with 200 over local
  HTTPS. The production frontend, presence service, mail worker, and
  PostgreSQL reported healthy.
- Restarting PostgreSQL caused a short 503 while it was unavailable. The
  authentication database pool logged its idle-client error and recovered:
  `/account/me` returned 200 with the same session afterward, while the
  frontend process stayed up without a container restart. The frontend also
  has a Compose restart policy for unrelated process failures.
- The optional Redis 7 image started with a disposable bind directory and
  answered `PONG`. No legacy worker was started or queued task executed.
- Frontend typechecking and its three permission plus two password
  compatibility tests passed. Production/dev Compose parsing and bind-mount
  checks passed locally.

## Remaining release gates

GitHub hosted checks remain unavailable because repository Actions billing
is locked; local checks above are the current evidence. A public deployment
still needs a real host, DNS, a trusted TLS certificate and renewal, firewall
validation, external SMTP delivery, a host backup/restore run, and the final
post-deployment login and restore checks. None of those was inferred from the
loopback rehearsal. The optional Redis medium finding should be revisited
when its upstream Alpine base publishes a fixed package.

References: [npm audit](https://docs.npmjs.com/cli/commands/npm-audit/),
[Docker Scout CVE command](https://docs.docker.com/reference/cli/docker/scout/cves/),
[gosu and Alpine su-exec](https://github.com/tianon/gosu),
[PostgreSQL image entrypoint](https://github.com/docker-library/postgres/blob/master/docker-entrypoint.sh),
and [node-postgres pool error handling](https://node-postgres.com/apis/pool).
