# Production HTTPS

The production Nginx container terminates HTTPS on port 443 and redirects
port 80 to the `DOMAIN_NAME` host. It reads a certificate and private key
from the host bind directory `PROD_DATA_DIR/tls`. The dev profile still uses
loopback HTTP. Use a publicly trusted certificate for the actual domain;
the disposable local rehearsal uses a short-lived self-signed certificate.

## Before starting the production profile

1. Set `DOMAIN_NAME` to the public DNS hostname without a scheme or port.
   Point DNS to the host. The site, Better Auth, WebSocket origin checks, and
   HTTP redirect all use this same value.
2. Obtain a certificate covering that hostname through a trusted ACME issuer
   or your chosen certificate provider. Place the full certificate chain in
   `PROD_DATA_DIR/tls/fullchain.pem` and its matching private key in
   `PROD_DATA_DIR/tls/privkey.pem`. Restrict access to the key. Keep the TLS
   directory on host storage backed up separately from the Docker images.
3. Prepare the other bind directories and activation marker in
   [production-storage-deployment.md](production-storage-deployment.md).
   `PROD_DATA_DIR` must be an absolute host path. Start with
   `docker compose --profile prod up -d --build` only after the certificate
   files exist; Nginx cannot start without them.
4. Open TCP ports 80 and 443 to the intended audience. To bind to specific
   interfaces or ports, set `PROD_HTTP_BIND` and `PROD_HTTPS_BIND` to Compose
   port mappings such as `127.0.0.1:18088:80` and `127.0.0.1:18443:443`.
   Their defaults are `80:80` and `443:443`.

Nginx overwrites `X-Forwarded-Proto` with the actual client-facing scheme.
It also overwrites `X-Forwarded-Host`. The production Express adapter trusts
this one proxy hop so React Router constructs the public HTTPS request URL
before its document-action CSRF check. The application uses the scheme for
Better Auth URLs, cookies, and its own write origin checks. Do not put an HTTPS
proxy in front that forwards plain HTTP to this Nginx without revisiting those
checks: the application would see HTTP.
Unknown TLS hostnames fail the handshake; an HTTP request with an arbitrary
Host is redirected to the configured `DOMAIN_NAME` rather than reflecting the
request's Host. A mismatch between known SNI and the request Host returns 421.

After replacing or renewing the certificate files, check the certificate and
key pair, then run `docker compose --profile prod exec nginx nginx -t` and
`docker compose --profile prod exec nginx nginx -s reload`. Arrange renewal
and reload with the chosen certificate provider. Watch the expiry date.

## Validation before public traffic

Test against the actual hostname and proxy path, including an HTTP redirect,
the trusted certificate, a site page, a 404 and the retired `/api` response.
Check that HTTPS responses include `Strict-Transport-Security: max-age=300`,
that login creates a Secure session cookie, and that password reset links use
`https://`. Exercise an authenticated form write and presence WebSocket over
TLS. Repeat with a restored SQL clone if deploying restored content. The
short initial HSTS lifetime gives time to verify the real certificate and
renewal before increasing it; do not enable `includeSubDomains` or preload
without an explicit domain-wide plan.

The [disposable HTTPS rehearsal](https-rehearsal.md) records the local
restored-site checks and their remaining host-specific limits.

References: [Nginx HTTPS configuration](https://nginx.org/en/docs/http/configuring_https_servers.html),
[Nginx WebSocket proxying](https://nginx.org/en/docs/http/websocket.html),
[Better Auth security](https://better-auth.com/docs/reference/security), and
[HSTS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Strict-Transport-Security).
