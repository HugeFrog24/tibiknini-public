# Comment write cutover

Comment creation, editing, and deletion use React Router resource actions on
the replayed `blog_comment` table. `POST /content/posts/:postId/comments`
creates a comment; `PATCH` and `DELETE /content/posts/:postId/comments/:commentId`
change and remove it. Each successful action returns
`{status: "completed", result: ...}` after the PostgreSQL transaction commits.
The post page submits through `useFetcher`, then React Router revalidates its
loader so the visible list comes from the same server read path as a reload.
No Celery worker or task-status polling is needed for these writes.

Actions require a Better Auth session, the current active Django user, a
same-origin request, finished web setup, and valid JSON for creation and
editing. Authors and current staff can change or delete a visible comment.
Draft and hidden posts can be used only by the post author or current staff.
The user, post, and comment rows are locked during permission checks and
writes, so simultaneous deactivation, role changes, post visibility changes,
and comment edits or deletion have a defined order.

`POST` requires a UUID `idempotency_key`. The action stores a body hash and
committed result in `content_comment_create_receipt` with the comment. The
same key and content return that result; a different body returns 409. This
also handles concurrent duplicate submissions. A database-backed limit of 60
comment writes per user per one-hour window applies to creation, editing,
and deletion; a completed create replay is not charged again. The two small
tables are initialized alongside Better Auth after an archived SQL restore.
The archived September 2024 backup contains no comment rows.

Creation and edits run the existing moderation rules before commit, store an
analysis row, and immediately hide critical content. Hidden comments are
excluded from readers. Visible new comments create the post author's in-app
notification in the same transaction, honoring the existing preference and
skipping self-comments. Email and auto-hide notices enter the PostgreSQL
outbox in the same transaction and are delivered by the Node mail worker;
see `docs/mail-notification-cutover.md`.
Deletion also removes the comment's analysis and notification rows. Direct
post deletion performs the same cleanup for its comments.

Django's old comment URLs stay readable but return 405 for `POST`, `PUT`,
`PATCH`, and `DELETE`. Superusers now manage `hidden` and `pinned` at
`/manage/comments`. Django admin can still inspect comments but cannot write
them during the Better Auth cutover.
The retired Celery comment write, analysis, and notification task names stay
registered to consume old Redis messages without replaying writes or creating
duplicate notifications. Before enabling a worker on a restored Redis bind
mount, inspect queued legacy tasks and stop workers running the old image.

On the disposable development stack, run
`node scripts/e2e_comment_write_matrix.mjs` and
`node scripts/e2e_comment_browser.mjs` against the comment-write frontend
build. The matrix checks authorization, origin and input validation, retry
behavior, notifications, immediate moderation, edit/delete concurrency,
role and visibility races, and the rate limit. The browser test clicks through
create, edit, delete, and hidden-comment feedback. Fixtures are removed in
`finally`. The Django permission matrix checks the retired endpoints,
queued task behavior, and admin permissions.

Upstream guidance: [React Router actions](https://reactrouter.com/start/framework/actions),
[`useFetcher`](https://reactrouter.com/api/hooks/useFetcher),
[React Router race conditions](https://reactrouter.com/explanation/race-conditions),
[PostgreSQL locking](https://www.postgresql.org/docs/15/explicit-locking.html),
and [Celery task behavior](https://docs.celeryq.dev/en/stable/userguide/tasks.html).
