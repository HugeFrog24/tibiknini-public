# Production image OOBE browser audit — 14 December 2026

This audit used a newly initialized PostgreSQL bind directory, the production
Compose images behind loopback HTTPS, and local Mailpit. The web wizard supplied
all application settings. Compose supplied only infrastructure bootstrap values:
the bind root, PostgreSQL initialization password, loopback ports, and local TLS.
No archive was restored, and no public host or paid service was used.

The disposable Compose project was `tibiknini-oobe-release`. Its PostgreSQL,
config, media, TLS, and Mailpit data lived in explicit host bind directories.
The temporary Mailpit Compose override had to join `app_network`; when it was
left on Compose's default network, the frontend correctly reported a failed
SMTP test because it could not resolve `mailpit`. This was a test harness
configuration error, not an application defect.

Two application setup rough edges were fixed during the audit. Home's route
metadata used a hard-coded welcome description, so the description saved in
the wizard or Settings was absent from Home's description and Open Graph tags.
The app loader now passes the saved description to Home's metadata. Also, the
production storage gate rejected a valid marker written with Windows CRLF line
endings. It now accepts LF and CRLF while still rejecting an incorrect marker.

## Browser results

The browser drove every wizard form through the production gateway. Before
setup, Blog, Contact, Terms, Privacy, Login, and an unknown route redirected
to the current wizard step. The wizard kept the header and footer. A bad
database password returned 400 without publishing config, and a separate
database with only `users_customuser` returned 409 for a mixed schema. The
fresh database then initialized, and refresh resumed at Admin. The admin
step created a working Better Auth login; refresh resumed at Site. Choosing
Google reCAPTCHA without keys showed required field errors. The no external
CAPTCHA option completed the Site step. An unreachable SMTP host failed its
test; local Mailpit received a successful test email; Finish opened Login.

After setup, direct `/setup` navigation redirected to Home and the new admin
signed in through the browser. Editing the site title and description in
Settings returned 200, and the Home title, description, and Open Graph
description plus the Blog page title and header reflected the new values. A
browser made 110 anonymous `/site/info` reads, all returning 200.
An unknown app route returned 404 with header/footer. Renaming the blog table
temporarily produced a 500 with header/footer; the table was restored in a
`finally` block. Blanking the site title temporarily returned the site to
the Site wizard step: attempted Blog navigation, browser Back, refresh, and
frontend restart all resumed there with header/footer. The title was restored
in a `finally` block. With the frontend stopped, Nginx returned 504 and its
static gateway page retained a navigation header and footer; the frontend was
restarted.

The browser probe is [`scripts/e2e_oobe_production_browser.mjs`](../scripts/e2e_oobe_production_browser.mjs).
It requires the exact disposable project, loopback ports, a marker in
`config/.allow-e2e-oobe`, matching bind mounts, and supplied throwaway DB and
admin passwords. The initial run requires an empty config bind directory and
creates the `mixed_oobe` scratch database. `E2E_OOBE_RESUME=admin`, `email`, or `login`
resumes at a saved wizard step after an interrupted probe. The probe's
deliberate SQL fault and incomplete-site checks are guarded by exact project
and mount assertions and restore state before exit. It must not be pointed at
an existing installation.

The observed 504 is a gateway timeout for a stopped frontend, not an app
route error. This audit checked DOM accessibility and HTTP results; it did
not include a mobile viewport visual review, archive replay, external SMTP,
or a public-host deployment.

The corrected production image passed a second complete browser run on a
different empty bind root. The frontend build and container typecheck passed.
The production storage gate accepted both LF and CRLF markers and rejected an
incorrect marker. Both disposable stacks were stopped without deleting bind
data.
