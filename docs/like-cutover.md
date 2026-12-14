# Like cutover

Post likes now use the React Router resource action at
`PUT`/`DELETE /content/posts/:postId/like`. Both methods are idempotent and
return `{likes_count, is_liked}` after commit. The post detail button uses that
server result and pauses further clicks while a request is pending.

The action checks same origin, finished web setup, the live Better Auth user,
and the user's current staff flag in the archived user row. Private draft and hidden posts can
be liked only by their author or current staff. The writer and post rows are
locked while those decisions are made, so deactivation, moderation, editing,
and deletion cannot change the premise mid-write. Per-post transaction locks
serialize like changes and their returned counts. PostgreSQL's existing
unique `(user_id, post_id)` constraint and `ON CONFLICT DO NOTHING` make
repeated likes safe; repeated unlikes delete zero rows and still succeed.

The archived `blog_like` table is reused without a schema migration. The old
Django like URL is removed and superusers inspect archived likes under
`/manage/records/likes`. Existing post read routes still report the
stored count and viewer state. Comment reads and writes have since moved to
React Router; see `docs/comment-read-cutover.md` and
`docs/comment-write-cutover.md`.

Direct post deletion now removes dependent likes, comments, and post-tag links
before deleting the post. Django's `on_delete=CASCADE` was applied by the ORM;
the restored PostgreSQL foreign keys themselves are non-cascading, so the SQL
server action must perform this cleanup explicitly. The concurrency matrix
also deletes a liked post to verify this path.

The disposable HTTPS matrix checks authentication, origin, private-post
visibility, idempotent retries, deactivation, and the removed Django URL.
`scripts/e2e_like_race_matrix.mjs` is the concurrency gate on the marked
`restored_site` clone: simultaneous duplicate likes, simultaneous unlike
retries, two users liking together, and writes waiting behind a visibility,
staff-role, or deactivation change. It must run with no Celery worker against
the preserved bind-mounted clone, using the same local domain and certificate
as the auth matrix.

Upstream guidance: [React Router resource actions](https://reactrouter.com/how-to/resource-routes),
[PostgreSQL `ON CONFLICT`](https://www.postgresql.org/docs/15/sql-insert.html),
[transaction advisory locks](https://www.postgresql.org/docs/15/explicit-locking.html),
and [Better Auth session management](https://better-auth.com/docs/concepts/session-management).
