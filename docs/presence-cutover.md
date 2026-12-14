# Presence cutover

The browser's `/ws/presence/` connection now terminates in `frontend/presence/server.mjs`.
Nginx routes only that path to the Node presence service. Django's ASGI app no
longer has a WebSocket route or Better Auth WebSocket middleware. The existing
`presence_userpresence` table stays compatible with archived database replays;
this batch adds no database columns or migration.

The service reads the wizard's `/config/backend.env` and the same persistent
Better Auth secret as React Router. It uses Better Auth's `getSession` with
`disableCookieCache` and checks the active legacy user mapping before accepting
a connection. It repeats that check every ten seconds so sign-out, reset,
deactivation, and deletion close live sockets. The browser never supplies its
identity. A missing or mismatched host in `Origin` is rejected before authentication.

One provider opens a connection after the signed-in user is loaded. It supplies
the online-users widget, receives an initial snapshot, sends visible or away
state, and retries with backoff after a disconnect. The server aggregates all
tabs for a user: closing one tab does not mark the user offline while another
tab remains. A ping/pong heartbeat removes broken sockets. On service start,
stale `is_online` values from a crashed process are cleared.

The current Compose topology runs **one** presence service process. Its live
socket registry is in memory; do not scale it to multiple replicas without
moving that registry to shared storage and coordinating broadcasts. The
service health endpoint stays available before setup; WebSocket authentication
requires the wizard's database configuration. The production `/config` mount
is the same host bind mount shared with the web app. No Redis state or named
volume is added.

The protected legacy `/api/presence/` HTTP endpoints and other Django HTTP
routes are retired at the public gateway; see
`docs/legacy-api-retirement.md`. The browser's presence feature uses only the
Node WebSocket service.

Verification on the disposable dev stack:

```text
docker exec -e PRESENCE_TEST=1 tibiknini-dev-frontend-dev-1 node tests/presence.integration.mjs
```

The marked local release runner also runs this test with its opt-in flag and
checks that its disposable users are gone afterward.

The integration test covers anonymous, forged-cookie and cross-origin rejection;
initial snapshots and cross-user broadcasts; two tabs; away status with a
spoofed user ID; and WebSocket closure after Better Auth sign-out. It creates
and removes only synthetic users in the disposable development database.
A Chromium clickthrough signed in through the rendered login form, opened
Online Users, observed the new snapshot and username, and reconnected after
the presence container restarted. Typecheck, permission tests, and production
frontend and presence image builds also passed. The Django image build belonged
to the earlier staged cutover and is no longer a release gate.

Upstream references: [Better Auth session management](https://better-auth.com/docs/concepts/session-management),
[ws upgrade and heartbeat guidance](https://github.com/websockets/ws), and
[Nginx WebSocket proxying](https://nginx.org/en/docs/http/websocket.html).
