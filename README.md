# Tibik-Nini

This project is a multi-user blog platform. React Router serves the site and
server routes, Better Auth handles login, PostgreSQL stores the data, and
Nginx is the public gateway. The September 2024 backups replay through the
versioned SQL baseline and `scripts/build_2024_replay.py` without running
Django migrations. The historical Django source and image have been removed;
no Django service runs in the normal Compose profiles.

## Tech Stack
### Containerization
| Technology | Path | Description |
|------------|------|-------------|
| Docker Compose | [`docker-compose.yml`](./docker-compose.yml) | Runs PostgreSQL, React Router, presence, mail worker, and Nginx. |

### Frontend
| Technology | Path | Description |
|------------|------|-------------|
| React Router and Better Auth | [`frontend`](./frontend) directory | Server-rendered pages, data routes, authentication, and background mail delivery. |

### Backend
| Technology | Path | Description |
|------------|------|-------------|
| PostgreSQL | [`frontend/app/setup`](./frontend/app/setup) directory | The fresh-install schema and archived-table data model. Older backups still need the offline replay procedure. |

## Features

- Content Management:
    - Create, edit, update, and delete posts.
    - Customizable profile, including the ability to upload profile pictures and add a personal bio.
- User Interaction:
    - Login and registration functionalities.
    - Users can follow each other.
    - Users can like and comment on posts.
- Design Considerations:
    - Platform- and environment-agnostic.
    - Dark Mode support.

## Running the Application

The application uses Docker Compose profiles to manage different environments:

### Development Environment
When the checkout is on a network drive such as `N:`, choose a local Docker
Desktop bind directory first. In PowerShell, for example:

```powershell
$env:DEV_DATA_DIR = 'C:/Dev/tibiknini-dev-data'
```

For a local checkout, the default is `./dev-data`.

```bash
docker compose -p tibiknini-dev --profile dev up --build --watch
```

Docker Compose Watch cannot subscribe to this `N:` SMB share. For a mapped-drive
checkout, use the polling fallback instead:

```powershell
docker compose -p tibiknini-dev --profile dev up -d --build
python scripts/dev_watch.py
```

Open the setup wizard at <http://127.0.0.1:8080/setup>. The dev profile keeps
PostgreSQL, media, Mailpit mail, and wizard configuration
under the explicit `DEV_DATA_DIR` bind directory. It does not use the production
database or `./config` directory. The web port can be changed with
`DEV_WEB_PORT`; Mailpit is at <http://127.0.0.1:8025> and uses `DEV_MAIL_PORT`.

Enter these local infrastructure values in the web wizard:

| Setting | Value |
| --- | --- |
| Database host / port | `postgres-dev` / `5432` |
| Database name / user / password | `tibiknini_dev` / `tibiknini_dev` / `dev-only-password` |
| Bot protection | No external CAPTCHA, unless testing reCAPTCHA |
| SMTP host / port | `mailpit-dev` / `1025` |
| SMTP credentials / TLS | Leave credentials blank; turn TLS off |

Compose Watch or `scripts/dev_watch.py` syncs `frontend/app` and
`frontend/public` into the container; React Router/Vite then picks up edits
without rebuilding. Presence and mail worker edits sync and restart their Node
processes. Email jobs persist in PostgreSQL; see `docs/mail-notification-cutover.md`.
Nginx configuration edits restart Nginx. Dependency and Dockerfile edits
trigger an image rebuild. This keeps `node_modules` inside the image. Keep the
watch command running while editing.
`docker compose -p tibiknini-dev --profile dev down` stops the stack while
preserving the `DEV_DATA_DIR` bind directory.

### Local release gate

On Windows with Docker Desktop, Node, Python, Chrome, and global Playwright,
run the local release gate with a new data directory outside this checkout:

```powershell
python scripts/local_release.py --data-dir "$env:LOCALAPPDATA\tibiknini-local-release-data"
```

It builds and audits the production images, typechecks and tests the frontend,
checks Compose bind mounts and the Better Auth schema, then runs the browser
and race probes against a marked disposable dev stack. It stops that project
without deleting its bind-mounted data. See
[the local release gate](docs/local-release-gate.md) for the probe list,
ports, logs, and scope.

### Production Environment

Prepare an absolute host directory outside the checkout and follow
[production-storage-deployment.md](docs/production-storage-deployment.md). The
current [deployment readiness checklist](docs/deployment-readiness.md) records
the backup, saved-image, native Linux, and public-host gates.
The default is `/srv/tibiknini-data`; set `PROD_DATA_DIR` to use another path.
The production profile refuses to start PostgreSQL until that directory has its
five bind-mount subdirectories, an activation marker, and a non-placeholder
`PROD_DB_PASSWORD` for database bootstrap. Existing named-volume installations
must be copied and verified before marking the new directory.

```bash
export PROD_DATA_DIR=/srv/tibiknini-data
read -rsp 'PostgreSQL bootstrap password: ' PROD_DB_PASSWORD
printf '\n'
export PROD_DB_PASSWORD
docker compose --profile prod up -d --build
```

Configure CAPTCHA and SMTP through the web setup wizard; no
reCAPTCHA or email secret files are needed to start the services. PostgreSQL
is reachable only within the Compose network. Production PostgreSQL, config,
media, TLS certificate files, and the optional Redis archive use host bind
mounts. Nginx reads media and TLS files through read-only mounts. Static assets
are built into its image.
Set `DOMAIN_NAME` to the actual site host when deploying outside the original
`boger.dev` domain; Better Auth uses it for host and cookie handling.
Place the host's certificate and key in `PROD_DATA_DIR/tls` before starting
Nginx; see [SSL_SETUP.md](docs/SSL_SETUP.md). Production Nginx listens on
HTTPS and redirects HTTP to `DOMAIN_NAME`.
The latest local dependency, image, and restart checks are recorded in
[offline-release-audit.md](docs/offline-release-audit.md).

Celery workers and beat have been removed from Compose, and Redis is excluded
from the normal `dev` and `prod` profiles. Older Redis data is preserved for a
supervised queue audit through the opt-in `legacy-redis-dev` or
`legacy-redis-prod` profile. See
`docs/celery-cutover.md` before starting any legacy worker or restoring an old
Redis archive. The read-only queue inventory runs from the standalone
`scripts/redis-audit.Dockerfile` image; it does not need the removed Django
image.

## TODO
- [ ] Test the project in different configurations and environments to improve stability.

## Contributing
Contributions are welcome. For major changes, please open a pull request to discuss what you would like to change.
