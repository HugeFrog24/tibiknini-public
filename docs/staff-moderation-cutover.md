# Staff moderation cutover

The staff queue at `/reports`, reason editor at `/reports/reasons`, and review
actions now run through React Router using Better Auth sessions and the
replayed Django PostgreSQL tables. The queue is paginated at 20 reports and
shows target content, reason, reporter, verdict, reviewer, and note. A database
error reaches the normal error boundary instead of appearing as an empty queue.

Staff can create, edit, activate, and deactivate reasons. Deactivation removes
a reason from the public report form while preserving existing reports. Hard
delete is intentionally absent. Reason changes and reviews write
`moderation_moderationaction` rows. The new
`content_moderation_review_receipt` table is additive and is initialized with
Better Auth after setup or a data-only restore. A repeated review UUID with
the same body returns the committed result; a changed body returns 409. A
second verdict for an already reviewed report also returns 409.

Review effects are applied within the report transaction. Rejecting changes
only the report. Hiding applies to posts and comments; a user account cannot
be hidden. Warning creates a `moderation_userwarning` for the post or comment
author, or the reported user. Banning deactivates that user and deletes their
Better Auth sessions. Review actions recheck the reviewer's live staff role
under a row lock before committing. The UI uses a React Router fetcher and
revalidates the queue after success, with no Celery polling.

The Django review endpoint returns 405 and its retired Celery task returns
an unsuccessful result without changing data if an old task is found in Redis.
Superusers inspect warnings, moderation actions, and admin audit entries under
`/manage/records`; reports and reasons remain in their dedicated screens.
During deployment, stop old workers before exposing the new frontend; inspect
the persistent Redis queue before restarting any workers. Preserve the Redis
and PostgreSQL bind mounts. The old Django list and task-status URLs are now
retired at the public gateway; see `docs/legacy-api-retirement.md`.

On the disposable development stack, run
`node scripts/e2e_moderation_matrix.mjs` and
`node scripts/e2e_moderation_browser.mjs`. The matrix covers staff access,
same-origin checks, reason state, all verdict and target combinations,
idempotency, concurrent reviews, demotion during a review, and session
revocation. The browser test covers reason management and a queue review.
Both remove their synthetic records. The historical Django permission matrix
covered the retired endpoint, task, and admin restrictions before Django was
removed.

## Restored production-image rehearsal

On 14 December 2026, the stopped September 2024 HTTPS rehearsal was copied to
a new `tibiknini-moderation-release` project with separate PostgreSQL, config,
media, and TLS bind directories. The archived SQL and source clone were not
modified. Its initial database had three archived users, ten posts, and no
reports. The production images served the clone over loopback HTTPS with a
disposable local certificate. The fixture required an explicit marker in that
clone's config directory and checked the three-user, ten-post baseline before
adding test rows.

The API matrix passed its staff/anonymous boundaries, pagination, reason
updates, cross-origin rejection, concurrent and duplicate reviews, staff
demotion during a review, post/comment hiding, warnings, bans, and session
revocation. The Chromium clickthrough passed reason creation, editing,
deactivation, reactivation, queue navigation, and a review. After cleanup the
database again had three users, ten posts, zero reports, zero synthetic users
or reasons, and no unvalidated foreign keys.

The test scripts accept `E2E_BASE_URL`, `E2E_POSTGRES_CONTAINER`,
`E2E_FIXTURE_CONTAINER`, `E2E_DB_NAME`, and `E2E_DB_USER` so the same matrices
can target the disposable dev or production-image stack. Set
`E2E_ISOLATED_STACK=tibiknini-moderation-release` only for the marked clone;
its container fixture guard rejects an unmarked database. For self-signed
loopback HTTPS, point Node's `NODE_EXTRA_CA_CERTS` at the disposable
certificate. The browser test ignores certificate errors only when its base
URL uses HTTPS. A Windows CRLF checkout initially made the Nginx entrypoint
unexecutable; `.gitattributes` now pins shell files to LF and the gateway
Dockerfile normalizes an existing checkout when building.

An immediate repeat after two API runs reached Better Auth's login limit at
the browser's sign-in step. Its failed-run fixtures cleaned up to the archived
counts. Restarting only the disposable frontend cleared the in-memory test
counter, and the browser matrix passed again. Persistent authentication rate
limiting was added in the subsequent Better Auth batch; see
[better-auth-cutover.md](better-auth-cutover.md).

Upstream guidance: [React Router actions and fetchers](https://reactrouter.com/start/framework/actions),
[React Router race conditions](https://reactrouter.com/explanation/race-conditions),
[PostgreSQL row locks](https://www.postgresql.org/docs/15/explicit-locking.html),
and [Celery task behavior](https://docs.celeryq.dev/en/stable/userguide/tasks.html).
