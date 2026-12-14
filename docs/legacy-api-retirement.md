# Legacy Django API retirement

Both Nginx profiles reserve `/api/better-auth/` for the React Router server
and return JSON `410 Gone` for `/api` and every other `/api/` path. The retired
response has `Cache-Control: no-store`; it does not depend on Django or a
completed web setup. Nginx no longer waits for Django to become healthy.
The normal Compose profiles no longer start a Django container. The archived
Python code remains in `backend/` as historical migration code. The archived
backup replay now uses `scripts/build_2024_replay.py` and the SQL baseline.

| Former Django API purpose | Current public path |
| --- | --- |
| Authentication and password reset | `/api/better-auth/` and site account pages |
| Post, comment, like, report, and profile data | `/content/`, `/account/`, and site pages |
| Site metadata, policies, and setup | `/site/`, `/setup/`, and site pages |
| Staff administration and moderation | `/manage/` and `/reports/` |
| Notifications | `/account/notifications` and `/notifications` |
| Presence | `/ws/presence/` |

These are purpose mappings, not wire-compatible URL replacements. The old
endpoints' shapes and permissions differ from the React Router routes. Review
each client before changing its URL. `scripts/e2e_auth_matrix.mjs` still
exercises retired Django endpoints and is an archival regression tool; its
legacy API assertions are no longer a release gate. Use the focused React
Router matrices and an Nginx smoke check for current behavior.

The internal Django session bridge and code that creates or reads its shared
secret have been removed. Existing secret files are left untouched.
Database table names and archived SQL replay compatibility do not change in
this runtime cutover. See `docs/django-runtime-retirement.md`.

Nginx's [location selection rules](https://nginx.org/en/docs/http/ngx_http_core_module.html#location)
give `/api/better-auth/` precedence over `/api/`; `^~` also prevents a later
regex for static assets from capturing an API URL.
