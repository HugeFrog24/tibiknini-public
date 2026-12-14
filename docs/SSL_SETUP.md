# TLS deployment status

As of 2026-12-14, the production `nginx/nginx.conf.prod` listens on port 80,
and the production Compose profile publishes only port 80. It has no certificate
mount or HTTPS listener. Older instructions in this file described a Cloudflare
Origin Certificate, port 443, and an HTTP redirect as though they were already
configured; they were not.

The release-image authentication matrix passed on an isolated local stack with
a temporary Nginx HTTPS template and certificate. That template is not the
production configuration. Before hosting the site, choose the TLS topology,
configure the production listener and certificate mounts, and verify HTTPS
requests through the actual proxy chain. Nginx currently overwrites
`X-Forwarded-Proto` with its own `$scheme`; the frontend account origin check
relies on that verified value. An outer proxy that sends HTTP to this Nginx
would make the app see HTTP even when the browser used HTTPS.

The site domain must match `DOMAIN_NAME`. After configuring TLS, repeat the
SQL-only restore browser rehearsal and focused auth, content, and permission
checks against a disposable stack with that domain, including CSRF writes,
secure cookies, WebSockets, and reset links. Then review HSTS and
HTTP-to-HTTPS redirects for the chosen topology.
