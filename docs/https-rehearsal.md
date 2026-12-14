# Disposable HTTPS rehearsal

On 14 December 2026, the production Compose profile ran as the isolated
`tibiknini-tls-rehearsal` project. PostgreSQL, config, media, TLS certificate,
and the local Mailpit database used host bind mounts under the task workspace.
Nginx was bound to `127.0.0.1:18088` and `127.0.0.1:18443`; no live host or
public certificate was used. A two-day self-signed certificate for
`tibiknini.test` was kept outside Git. The later September 2024 SQL archive
was replayed into the fresh PostgreSQL 15 database in one transaction.

| Check | Result |
| --- | --- |
| HTTP redirect | 308 to `https://tibiknini.test` with path and query preserved, even for an arbitrary HTTP Host. |
| TLS hosts | The intended SNI and Host served HTTPS. Unknown SNI failed the handshake; intended SNI with a different Host returned 421. |
| Headers | `/setup`, `/blog`, a missing route redirect, and retired `/api/` responses carried `Strict-Transport-Security: max-age=300`. |
| Restore and wizard | The archived SQL replayed; database and local SMTP setup completed through HTTPS. Restored home, blog, and login pages returned 200. |
| Password reset | The archived superuser received a Mailpit reset email with an HTTPS link and HTTPS callback. The reset completed through the TLS gateway. |
| Document form | CAPTCHA recovery initially returned 400: React Router saw its internal HTTP URL against the browser's HTTPS Origin. A custom Express adapter with one trusted Nginx hop fixed it; the same form then returned 302 and saved `captcha_mode=none`. |
| Auth | Archived superuser login returned 200, set a Secure and HttpOnly session cookie, and `/account/me` reported staff and superuser. |
| CSRF and proxy spoof | A cross-origin document action returned 400. A same-origin action carrying a forged `X-Forwarded-Proto: http` passed React Router's origin check because Nginx overwrote the header. |
| Static and WebSocket | A built `/assets/` file returned 200. Authenticated `wss://` presence upgraded with 101 and delivered a snapshot. |
| Configuration | `nginx -t`, production/dev Compose config checks, and bind-mount checks passed. |

The first attempt to stop only the disposable frontend for a 502/HSTS check
was rejected by automatic approval review; the service was not stopped then.
A later gateway-only container used the production Nginx template and a
loopback address for the absent frontend. `/blog` returned 502 with HSTS and
the static error page's header, blog link, and footer. HTTP still returned 308
and the retired API returned 410. A live certificate, certificate
renewal, DNS, firewall, and external mail delivery are host-specific checks
for deployment. The isolated project was stopped without removing its bind
data. The archived replay and test credentials stay in the task workspace,
outside Git.

React Router's [v7.18 CSRF change](https://reactrouter.com/changelog) explains
the adapter behavior. Its [server guide](https://reactrouter.com/api/other-api/serve)
recommends owning the Express server when proxy configuration is needed.
Express's [proxy guide](https://expressjs.com/guide/behind-proxies/) requires
the last trusted proxy to overwrite forwarded headers, as production Nginx
does here.
