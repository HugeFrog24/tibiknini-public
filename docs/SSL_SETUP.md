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
`X-Forwarded-Proto` with its own `$scheme`; both Django's secure-request check
and the frontend account origin check rely on that verified value. An outer
proxy that sends HTTP to this Nginx would make them see HTTP even when the
browser used HTTPS.

The site domain must match `DOMAIN_NAME`. After configuring TLS, repeat
`scripts/e2e_auth_matrix.mjs` against a disposable stack with that domain,
including CSRF writes, secure cookies, WebSockets, and reset links. Then review
HSTS and HTTP-to-HTTPS redirects for the chosen topology.
