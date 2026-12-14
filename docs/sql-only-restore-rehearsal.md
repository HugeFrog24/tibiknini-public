# SQL-only archive restore and web rehearsal

On 14 December 2026, the later September 2024 archive was replayed into a new
PostgreSQL 15 database using `scripts/build_2024_replay.py` and `psql -X -1 -v
ON_ERROR_STOP=1`. No Django process or migration ran. The isolated Compose
project was `tibiknini-sql-replay-e2e`, with PostgreSQL, config, and media on
host bind mounts under the task workspace's `work/sql-replay-e2e/`. The source
SQL and six-file media archive were read only. The existing dev database and
production volumes were not used.

The current React Router production image and Nginx gateway served the clone.
Mailpit caught all email locally. The initial database contained three users,
ten posts, one archived site title, no SMTP row, and `captcha_mode=recaptcha`
with no key. Before setup, login, blog, contact, policy, and unknown routes
redirected to `/setup`.

## Browser and app checks

| Check | Observed result |
| --- | --- |
| Restored web setup | The rendered wizard accepted the clone's PostgreSQL connection. It recognized the archived superuser and site title, skipped those completed steps, tested local SMTP, and finished the email step. `/setup/status` became `complete`, and the login page title reflected the archived site name. |
| Archived superuser | The forgot-password UI requested a reset. The mail worker delivered it to Mailpit. The reset link opened the rendered password form, which saved a new disposable password. The CAPTCHA recovery UI then accepted that admin password and an explicit choice of no external CAPTCHA. Login succeeded and `/account/me` reported staff and superuser access. |
| Public content | Guest home, blog, contact, terms, and privacy pages returned 200. Public post data loaded, an archived profile image returned 200 through Nginx, and the archived site title appeared in the page metadata. |
| Administration | The restored superuser opened `/manage`, users, ten archived post records, tags, and maintenance. Creating and deleting a synthetic tag through the rendered UI succeeded. Final counts stayed at three users, ten posts, and two original tags. |
| Permission boundary | An anonymous admin request redirected to login. A second archived, nonstaff account completed reset and login; its admin routes returned 403 while the public blog remained accessible. |
| Restart | PostgreSQL, frontend, presence, and Nginx restarted against the same bind mounts. Setup stayed complete, the Better Auth session stayed valid, and admin and content routes still loaded. The mail worker also recovered from a subsequent PostgreSQL restart and delivered a new local message without restarting its process. |
| Database/schema | Final clone: three users, ten posts, two Better Auth legacy mappings, one SMTP row, and zero unvalidated foreign keys. The pinned Better Auth CLI schema check passed against the live clone. |

The production image build initially exited while resolving the large
`@mui/icons-material` barrel. Direct per-icon imports made the rebuild pass.
The restart check then found that an idle PostgreSQL connection emitted an
unhandled mail-worker pool error. The worker now handles that event and keeps
polling; a second restart and post-restart delivery verified the fix. The
production image build and frontend typecheck passed after these changes.

This was a local HTTP and Mailpit rehearsal. It did not test a real mail
provider, TLS termination, or a live host. The original archive passwords are
unknown; login used passwords reset on the isolated clone. The historical
Django source was removed in the following repository cleanup batch.
