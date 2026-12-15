# Production storage and deployment

For the current go/no-go gates, scheduled backup, restore drill, and saved
image promotion procedure, see [deployment-readiness.md](deployment-readiness.md).

The production Compose profile stores all mutable state under one host path:
`PROD_DATA_DIR` (default `/srv/tibiknini-data`). Its `config`, `media`,
`postgres`, `tls`, and optional `redis-archive` directories are bind mounted. Nginx
reads media and TLS files through read-only mounts. Static assets are built into the Nginx
image, and the mail queue is in PostgreSQL. No production service declares a
Docker named or anonymous volume.

The production PostgreSQL service builds `postgres/Dockerfile` from the
PostgreSQL 15 Alpine 3.25 official image. It replaces the bundled `gosu`
helper with Alpine `su-exec` and ships a flattened image without the retired
Go binary. The database major version and bind mount path remain the same.
Rebuild and recheck this image when updating PostgreSQL or Alpine.

There is no active production host. This procedure is for a future Linux host
or an existing installation with named volumes. It does not move data on its
own. Keep the data root outside the Git checkout and on storage backed up by
the host. `PROD_DATA_DIR` and `PROD_DB_PASSWORD` are infrastructure bootstrap
settings; the site name, CAPTCHA, database connection, and SMTP settings still
go through the web wizard. For a restored September 2024 SQL archive, follow
[backup-replay.md](backup-replay.md) in a separate empty database before
admitting traffic.

## Fresh host

Run from the checkout on the Docker host. Choose an absolute local path; the
default is shown here. Set `DOMAIN_NAME` to the intended public host. Do not
expose the site publicly until TLS is configured as described in
[SSL_SETUP.md](SSL_SETUP.md).

```sh
export PROD_DATA_DIR=/srv/tibiknini-data
export DOMAIN_NAME=example.com
read -rsp 'PostgreSQL bootstrap password: ' PROD_DB_PASSWORD
printf '\n'
export PROD_DB_PASSWORD
sudo install -d -m 0755 "$PROD_DATA_DIR" "$PROD_DATA_DIR/media"
sudo install -d -m 0700 "$PROD_DATA_DIR/config" "$PROD_DATA_DIR/postgres" "$PROD_DATA_DIR/redis-archive" "$PROD_DATA_DIR/tls"
```

The `postgres` directory must be empty for a new installation. Check the path
and contents before activating it. The storage gate requires the following
marker, written **only after** the directory is prepared or migrated:

```sh
sudo sh -c 'printf "tibiknini-prod-data-v1\n" > "$1/.tibiknini-prod-data"' sh "$PROD_DATA_DIR"
docker compose --profile prod config --quiet
docker compose --profile prod up -d --build
```

Open `/setup` through the intended gateway and enter the database host
`postgres`, port `5432`, database `tibiknini`, user `postgres`, and the
`PROD_DB_PASSWORD` entered above. PostgreSQL will not start if that value is
empty or the old `postgres` placeholder. This variable only initializes a
fresh database; changing it later does not change an existing PostgreSQL
account password. Supply it again for any later Compose recreation using a
private host credential store or another protected deployment mechanism; do
not commit it to Git. The wizard writes `backend.env` under `config`; the
auth secret is generated there on first auth use. Keep that directory private
and include it in host backups.

`prod-storage-check` must exit successfully before PostgreSQL or the optional
Redis archive starts. The gate checks the marker and all five directories.
Production Nginx additionally requires `tls/fullchain.pem` and `tls/privkey.pem`;
follow [SSL_SETUP.md](SSL_SETUP.md) before starting the profile.
`prod-db-check` also requires a non-placeholder bootstrap password before
PostgreSQL starts; inspecting an old Redis archive does not require it.
Bind mounts also set `create_host_path: false`; the gate is necessary because
some Compose versions have ignored that setting. An unmarked empty directory
cannot initialize a second production database by accident.

## Move an existing named-volume installation

Use the **same Compose project name** as the old installation. Record its old
checkout, image tags, database major version, and exact mount sources before
changing anything. Inspect the running containers; do not infer volume names
from this repository's defaults:

```sh
docker inspect OLD_POSTGRES_CONTAINER --format '{{range .Mounts}}{{println .Type .Name .Source .Destination}}{{end}}'
docker inspect OLD_FRONTEND_CONTAINER --format '{{range .Mounts}}{{println .Type .Name .Source .Destination}}{{end}}'
docker inspect OLD_NGINX_CONTAINER --format '{{range .Mounts}}{{println .Type .Name .Source .Destination}}{{end}}'
docker volume inspect OLD_POSTGRES_VOLUME OLD_MEDIA_VOLUME
```

If Redis was ever used, record its exact volume. After stopping it, copy the
volume and audit the copied queue before starting any worker; see
[celery-cutover.md](celery-cutover.md).
If any volume is missing, **stop**: `docker run --mount type=volume` can create
a new empty volume for a mistyped name. Locate the old config bind directory
and preserve `backend.env` and `better-auth-secret` if present.

1. Freeze application writes while keeping old PostgreSQL running, then make
   separate logical database, media, and config backups. Restrict backup file
   permissions; the SQL and config contain private data. Use the actual
   database user, container name,
   and volume name from the old installation. For example, on a Linux host:

   ```sh
   umask 077
   export BACKUP_DIR=/srv/tibiknini-migration-backup
   sudo install -d -m 0700 -o "$(id -u)" -g "$(id -g)" "$BACKUP_DIR"
   docker exec "$OLD_POSTGRES_CONTAINER" pg_dump -U postgres -Fc tibiknini \
     > "$BACKUP_DIR/tibiknini-before-bind.dump"
   docker run --rm --mount "type=volume,source=$OLD_MEDIA_VOLUME,target=/from,readonly" \
     --mount "type=bind,source=$BACKUP_DIR,target=/backup" \
     alpine:3.25.0 tar -C /from -cf /backup/media-before-bind.tar .
   sudo tar -C "$OLD_CONFIG_DIR" -cf "$BACKUP_DIR/config-before-bind.tar" .
   sudo chmod 0600 "$BACKUP_DIR/config-before-bind.tar"
   test -s "$BACKUP_DIR/tibiknini-before-bind.dump"
   test -s "$BACKUP_DIR/media-before-bind.tar"
   test -s "$BACKUP_DIR/config-before-bind.tar"
   ```

   Check every command's exit status. The existing archived SQL dumps are not
   a substitute for a backup of later writes.
2. Stop writes, then gracefully stop the **old** Compose project using its
   saved Compose file(s) and project name, for example
   `docker compose -f OLD_COMPOSE_FILE -p PROJECT down` **without `-v`**.
   Give its PostgreSQL service at least 120 seconds to stop before copying
   the physical data directory. Confirm PostgreSQL and Redis are stopped, and
   inspect PostgreSQL's control file with `pg_controldata`: the database
   cluster state must be `shut down`. A stopped container can still leave the
   cluster in `shutting down` state if the stop timeout expired. If so, restart
   the old database under the write freeze, let recovery finish, and stop it
   with a longer grace period before checking again. Keep all old named
   volumes untouched.
3. Create the five destination directories as above. Verify each destination
   is empty. Copy the stopped PostgreSQL 15 data directory and media files to
   the host bind directories, preserving ownership and modes. The source
   volume names below must be replaced with the inspected exact names:

   ```sh
   docker volume inspect "$OLD_POSTGRES_VOLUME" "$OLD_MEDIA_VOLUME"
   docker run --rm --mount "type=volume,source=$OLD_POSTGRES_VOLUME,target=/from,readonly" \
     --mount "type=bind,source=$PROD_DATA_DIR/postgres,target=/to" \
     alpine:3.25.0 sh -ec 'cp -a /from/. /to/'
   docker run --rm --mount "type=volume,source=$OLD_MEDIA_VOLUME,target=/from,readonly" \
     --mount "type=bind,source=$PROD_DATA_DIR/media,target=/to" \
     alpine:3.25.0 sh -ec 'cp -a /from/. /to/'
   sudo cp -a "$OLD_CONFIG_DIR/." "$PROD_DATA_DIR/config/"
   ```

   Copy an archived Redis volume into `redis-archive` with the same stopped,
   read-only-source pattern, then inspect the copy before starting any worker:

   ```sh
   docker volume inspect "$OLD_REDIS_VOLUME"
   docker run --rm --mount "type=volume,source=$OLD_REDIS_VOLUME,target=/from,readonly" \
     --mount "type=bind,source=$PROD_DATA_DIR/redis-archive,target=/to" \
     alpine:3.25.0 sh -ec 'cp -a /from/. /to/'
   ```

   Skip this command if no old Redis volume exists. Do not start an old Celery
   worker to drain it. The normal `prod` profile does not run Redis.
4. Compare the source and destination trees before switching. For example,
   mount an old volume read-only and its new bind directory read-only in an
   Alpine helper, then run `diff -qr /from /to`. Confirm
   `postgres/PG_VERSION` is `15`, the expected media files are present, and
   `config/backend.env` points at the intended database. Check host ownership
   and permissions with the actual container users. The PostgreSQL image may
   adjust its bind directory ownership on first start; Nginx needs read access
   to media and the Node services need write access to config and media.
5. Write the marker from the fresh-host section only after those checks pass.
   Set `PROD_DATA_DIR`, `PROD_DB_PASSWORD` (the current database password),
   and the **same project name** in the new checkout, then
   run `docker compose -p PROJECT --profile prod config --quiet` and
   `docker compose -p PROJECT --profile prod up -d --build`.
6. Inspect real container mounts. Every persistent mount should have type
   `bind`, point under `PROD_DATA_DIR`, and use the expected destination:

   ```sh
   docker inspect "$(docker compose -p PROJECT ps -q postgres)" --format '{{range .Mounts}}{{println .Type .Source .Destination}}{{end}}'
   docker inspect "$(docker compose -p PROJECT ps -q frontend)" --format '{{range .Mounts}}{{println .Type .Source .Destination}}{{end}}'
   docker inspect "$(docker compose -p PROJECT ps -q nginx)" --format '{{range .Mounts}}{{println .Type .Source .Destination .RW}}{{end}}'
   ```

   Verify PostgreSQL health, `/setup` completion, HTTPS login, post and profile
   images, and a restart with the same files and session. Verify an actual
   backup and restore plan for all five host directories. Keep old named
   volumes and the logical backup until the new installation is accepted.

If validation fails before new writes, stop the new project without `-v` and
restart the saved old checkout against its original named volumes. If the new
site has accepted writes, reconcile its data before reverting; simply
restarting the old volume would lose those writes. Never run `docker system
prune -af --volumes` or `docker compose down -v` as cleanup.

The local bind-mount rehearsal confirmed the gates reject an unmarked root or
an unset database password, and rerun after a later `up`. PostgreSQL and the
production frontend started with bind mounts, `/setup` returned `200`, and a
database row survived restart and `down`/`up`. A synthetic media named-volume
copy matched its bind destination byte for byte. A second fresh bind directory
initialized PostgreSQL with a throwaway password; a network connection with
that password succeeded and a wrong password failed. The rehearsal used a separate
Compose project and task-workspace host path; it did not touch an active host.

References: [PostgreSQL 15 file-level backup](https://www.postgresql.org/docs/15/backup-file/),
[Docker bind mounts](https://docs.docker.com/engine/storage/bind-mounts/),
[volume backup and migration](https://docs.docker.com/engine/storage/volumes/#back-up-restore-or-migrate-data-volumes),
and [Compose startup dependencies](https://docs.docker.com/reference/compose-file/services/#depends_on).
