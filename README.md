# Tibik-Nini

This project is a multi-user blog platform, utilizing Django for the backend and React for the frontend. The goal is to connect minds and voices from across the globe.

## Tech Stack
### Containerization
| Technology | Path | Description |
|------------|------|-------------|
| ![Docker](https://img.shields.io/badge/docker-%230db7ed.svg?style=flat-square&logo=docker&logoColor=white) | Root Directory, [`backend`](./backend) directory, [`nginx`](./nginx) directory | Docker is used to containerize the application, ensuring consistent performance in different environments. It includes Docker configuration files for the frontend, backend, and NGINX server. |

### Frontend
| Technology | Path | Description |
|------------|------|-------------|
| ![React](https://img.shields.io/badge/react-%2320232a.svg?style=flat-square&logo=react&logoColor=%2361DAFB) | [`frontend`](./frontend) directory | The frontend utilizes React, a popular JavaScript library, along with libraries like react-bootstrap, axios, formik, and yup for UI components, HTTP requests, form handling, and validation, respectively. |

### Backend
| Technology | Path | Description |
|------------|------|-------------|
| ![Django](https://img.shields.io/badge/django-%23092E20.svg?style=flat-square&logo=django&logoColor=white) | [`backend`](./backend) directory | The backend is developed using Django, a high-level Python web framework, managing data and server-side logic. |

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
PostgreSQL, media, static files, Mailpit mail, and wizard configuration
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
Backend edits restart Django; Nginx
configuration edits restart Nginx. Dependency and Dockerfile edits
trigger an image rebuild. This keeps `node_modules` inside the image. Keep the
watch command running while editing.
`docker compose -p tibiknini-dev --profile dev down` stops the stack while
preserving the `DEV_DATA_DIR` bind directory.

### Production Environment
```bash
docker compose --profile prod up
```

The production profile still needs `secrets/django_secret_key.txt` for Django's
signing key. Configure CAPTCHA and SMTP through the web setup wizard; no
reCAPTCHA or email secret files are needed to start the services. PostgreSQL
is reachable only within the Compose network. The production PostgreSQL,
Redis archive, media, and static mounts are legacy named volumes.
Set `DOMAIN_NAME` to the actual site host when deploying outside the original
`boger.dev` domain; the auth URL and Django host checks both use it.
Plan and verify a data migration before replacing those mounts with host bind
directories on a production host.

Celery workers and beat have been removed from Compose, and Redis is excluded
from the normal `dev` and `prod` profiles. Older Redis data is preserved for a
supervised queue audit through the opt-in `legacy-redis-dev` or
`legacy-redis-prod` profile. See
`docs/celery-cutover.md` before starting any legacy worker or restoring an old
Redis archive.

## TODO
- [ ] Test the project in different configurations and environments to improve stability.

## Contributing
Contributions are welcome. For major changes, please open a pull request to discuss what you would like to change.
