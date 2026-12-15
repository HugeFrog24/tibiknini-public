# Deployment readiness and recovery

**Status: local release and recovery rehearsals passed; public production is
not yet approved.** There is no active production host. This page is the
current checklist; older cutover and restore reports are dated evidence.
Use the web wizard for site name, CAPTCHA, database connection, and SMTP.
Only the PostgreSQL bootstrap password, host data path, and domain are
deployment inputs outside the wizard.

## Completed offline gates (15 December 2026)

| Gate | Evidence |
| --- | --- |
| Dependency, image, app and archive checks | The [local release gate](local-release-gate.md) passed full audits, 20 probes, both September SQL replays, and a production image browser smoke. The [image audit](offline-release-audit.md) recorded zero critical, high, or medium findings for the normal runtime images at its scan time. |
| Operational backup and restore | `scripts/prod_backup.py capture` paused writers, made a PostgreSQL custom dump and globals dump, copied config, media, TLS and Redis archive, verified SHA-256, resumed writers, and made a second copy. `restore-drill` restored an empty marked bind root and checked database row counts, HTTPS setup, media and mounts. A later capture to a separate mounted `N:` filesystem passed; an absent mount, missing mirror root, same-filesystem mirror, and simulated read-only write probe were rejected before container inspection. Retention ignored an incomplete mirror copy. |
| Saved image promotion | `scripts/prod_release.py package` built, scanned, saved, loaded and checked exact image IDs from revisions `f144784`, `5b14a7d`, and `86f5eb5`. The `5b14a7d` package was copied to an independent WSL ext4 Docker Engine; checksum verification, image load, and image ID checks passed there too. A cloned production bind root passed previous → `86f5eb5` → previous rollback → `86f5eb5` promotion using generated Compose files, with HTTPS, database and media checks at each stage. The generated production override matched the drill's final override byte for byte. |
| Native Linux profile | A dedicated Ubuntu 24.04 WSL2 ext4 root, running its own Docker Engine and Compose, passed production startup, bind ownership/modes, self-signed HTTPS and HSTS, Mailpit delivery, certificate replacement and Nginx reload, PostgreSQL restart, and a full Compose down/up with setup and mail persistence. Docker Desktop's WSL integration was unavailable in this environment, so this used the dedicated distro's Engine. |

These are disposable local projects and copied data. The test paths and
self-signed certificate are not deployment assets.
The mirror and release-render follow-up used Docker Desktop. Native Linux was
unavailable for that follow-up and was not rerun.

## Operational backup on a future Linux host

Use [production-storage-deployment.md](production-storage-deployment.md) to
prepare a marked, configured bind root. A bundle contains the database, user
data, site secrets, and TLS key; restrict its directory and any transferred
copy. Pick a backup root outside `PROD_DATA_DIR` and a mirror on genuinely
separate storage. Two paths on the same disk do not protect against disk loss.
The mirror must already exist, carry the `.tibiknini-backup-root` marker, and
be under the explicitly declared mount point. The runner refuses an absent
mount, a mirror on the source or primary backup filesystem, and a destination
that cannot pass a small flushed write probe. It checks again before copying.
This verifies distinct filesystems, not separate physical devices; check the
mount's actual backing storage on the host.
Keep database and application images at a compatible release revision when
restoring. The runner requires the configured production Compose project and
checks its container labels and bind sources before pausing writers.

```sh
# After mounting the separate backup filesystem:
sudo install -d -m 0700 /mnt/backup-disk/tibiknini
printf 'tibiknini-backup-root-v1\n' | sudo tee \
  /mnt/backup-disk/tibiknini/.tibiknini-backup-root >/dev/null
sudo chmod 0600 /mnt/backup-disk/tibiknini/.tibiknini-backup-root
python3 scripts/prod_backup.py capture \
  --data-dir /srv/tibiknini-data --project tibiknini-prod \
  --backup-root /srv/tibiknini-backups \
  --mirror-root /mnt/backup-disk/tibiknini \
  --mirror-mount /mnt/backup-disk --keep 14
python3 scripts/prod_backup.py verify \
  --bundle /srv/tibiknini-backups/BUNDLE_NAME
python3 scripts/prod_backup.py restore-drill \
  --bundle /srv/tibiknini-backups/BUNDLE_NAME \
  --target-root /srv/tibiknini-restore-drill \
  --project tibiknini-restore-drill
```

The restore target must be absent or empty and its project name must be
unused. `restore-drill` leaves the restored bind root for inspection and
stops its exact Compose project without removing data. A backup captures the
configured database and globals, but the automatic drill expects only the
standard `postgres` role; extra roles require a reviewed restore procedure.
Repeat a restore drill after schema changes and at least monthly on the host.
The verification compares checksums for accidental damage; it is not a
cryptographic signature against someone who can edit both files and manifest.
Interrupted captures leave an unmarked primary directory or `.incoming-...`
mirror directory for inspection; retention skips these incomplete directories.

The unit and timer in [`deploy/systemd`](../deploy/systemd) schedule this
daily at 02:00 host time with up to 15 minutes of jitter and catch up after
downtime. Adjust the example paths and use a separate mounted destination.
The initial unit files passed `systemd-analyze verify` on Ubuntu 24.04. The
updated service argument and timer still need validation on the chosen host;
the timer has not run on a production host.
Install and inspect them on the actual host:

```sh
sudo install -d -m 0700 /etc/tibiknini
sudo install -m 0600 deploy/systemd/backup.env.example /etc/tibiknini/backup.env
sudo install -m 0644 deploy/systemd/tibiknini-backup.service /etc/systemd/system/
sudo install -m 0644 deploy/systemd/tibiknini-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now tibiknini-backup.timer
sudo systemctl start tibiknini-backup.service
sudo systemctl status tibiknini-backup.service tibiknini-backup.timer
```

Edit `/etc/tibiknini/backup.env` before enabling. The script reads the
database password from the wizard's private `config/backend.env`; the unit
needs Docker socket access, so it runs as root. The timer and `--keep 14`
retain 14 marked bundles in each location. Retention never touches an
unmarked directory. Check available space and transfer success; a mounted
mirror is required for the unit as written. A remote/offsite copy is a further
host decision. Test the timer and restore before admitting traffic.

## Saved images and rollback

Create packages on an audited builder with Docker Scout available. Replace
the example revisions with actual commits. Copy each complete package
directory to the target, preserving both tar files and the manifest; verify
the copied package, then load it. The SHA-256 manifest and image IDs detect
accidental corruption or the wrong loaded tag. They do not authenticate the
builder or replace a trusted transfer channel.
Use Python 3.12 or newer for the packaging script.
New packages carry the matching base Compose file. Older packages require
the corresponding Git revision in the local checkout when rendering.

```sh
python3 scripts/prod_release.py package --revision CURRENT_COMMIT \
  --output-dir /secure/releases/CURRENT_COMMIT
python3 scripts/prod_release.py verify \
  --package /secure/releases/CURRENT_COMMIT --load
python3 scripts/prod_release.py render \
  --package /secure/releases/CURRENT_COMMIT \
  --output-dir /secure/deploy/CURRENT_COMMIT
python3 scripts/prod_release.py drill \
  --previous-package /secure/releases/PREVIOUS_COMMIT \
  --current-package /secure/releases/CURRENT_COMMIT \
  --data-dir /srv/tibiknini-cloned-data \
  --project tibiknini-release-drill --domain localhost
```

`render` verifies checksums and loaded image IDs, then writes the package's
base `docker-compose.yml`, generated `release.compose.yml`, and a manifest into
a new directory. Its resolved production services have saved image tags and
no build configuration. The drill uses the same generated files with loopback
ports supplied through `PROD_HTTP_BIND` and `PROD_HTTPS_BIND`; it verifies
running image IDs and bind sources and stops its marked **clone** after the
final promotion. It does not point at live data.

On a real host, retain both saved packages and a logical backup before
promotion. Set `PROD_DATA_DIR`, `PROD_DB_PASSWORD`, and `DOMAIN_NAME` for the
existing production project, then inspect and use the rendered files:

```sh
docker compose -f /secure/deploy/CURRENT_COMMIT/docker-compose.yml \
  -f /secure/deploy/CURRENT_COMMIT/release.compose.yml \
  -p tibiknini-prod --profile prod config --quiet
docker compose -f /secure/deploy/CURRENT_COMMIT/docker-compose.yml \
  -f /secure/deploy/CURRENT_COMMIT/release.compose.yml \
  -p tibiknini-prod --profile prod up -d --no-build --pull never nginx
```

Render the previous package into its own directory to roll back application
images. Keep the database and data if a schema migration has accepted writes;
rehearse on a clone before any irreversible database change. Never delete
bind roots as part of rollback.

The generated override uses Docker Compose's
[`!reset`](https://docs.docker.com/reference/compose-file/merge/) to remove
build instructions. The drill and host command use
[`--no-build --pull never`](https://docs.docker.com/reference/cli/docker/compose/up/)
to require the saved local images.

## Public-host go/no-go

The remaining checks need an actual host or public service. Mark each one
complete with a dated result before calling the site production ready:

- [ ] Choose a supported Linux host, verify native filesystem ownership and
  capacity, and mount the production and separate backup paths. Confirm
  firewall exposure and that PostgreSQL is not public.
- [ ] Point DNS at the host; install a trusted certificate for `DOMAIN_NAME`;
  test renewal and Nginx reload, HTTP redirect, HSTS, Secure cookies, login,
  form writes, and WebSocket over the public path. See [SSL_SETUP.md](SSL_SETUP.md).
- [ ] Complete the web wizard through the real gateway and test external SMTP
  delivery, including password reset. The local Mailpit check covers only
  application delivery to a local sink.
- [ ] Rebuild and rescan exact image artifacts, run the local release gate at
  the chosen revision, transfer and load those artifacts, then rehearse
  promotion and rollback on a clone of the host bind root.
- [ ] Enable the backup timer with a genuinely separate second copy; verify
  one scheduled capture, retention and a fresh restore drill on the host.
- [ ] After deployment, check real login and staff permissions, content and
  media, monitoring, logs, certificate expiry, backup health, and a rollback
  decision point. Hosted GitHub checks remain blocked by account billing;
  record local gate results until that is resolved.

Do not run `docker compose down -v` or broad Docker volume pruning for this
project. Production state lives on explicit host bind mounts.
