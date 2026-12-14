# Comment read cutover

The post page and `/blog/posts/:postId/comments` metadata page now load
comments directly from the replayed PostgreSQL `blog_comment` table. The
standalone React Router resource loader at
`GET /content/posts/:postId/comments?page=N` uses the same query. There is no
comment schema migration, and these reads no longer call Django.

The loader validates the Better Auth viewer, then checks post visibility and
reads comments on one repeatable-read database snapshot. Anonymous visitors
can read comments on public posts; authors and current staff can also read
comments on drafts and hidden posts. Other signed-in users receive `403` for
those posts, anonymous visitors receive `401`, and missing posts receive
`404`. Hidden comments are excluded for every role. Results use 10-item
pagination, newest first with ID
as a tie breaker, and return no-store response headers. Author IDs are Django
user IDs, matching the existing frontend permissions. Media URLs are
site-relative. Comment dates retain PostgreSQL microseconds to match Django's
serializer.

The disposable dev-stack matrix in `scripts/e2e_comment_read_matrix.mjs`
creates synthetic comments, compares public results with Django's current
serializer, and checks pagination, both page loaders, hidden comments, and the
private-post permission matrix. It cleans up the fixture in a `finally` block.
The September 2024 archive has no comment rows, so archived-data parity for
comments is not available from that backup.

Comment creation, editing, deletion, moderation, and Celery task receipts still
use Django. Their cutover is a separate step. The old Django comment read URL
remains available for clients that have not moved.

Upstream guidance: [React Router server loaders](https://reactrouter.com/start/framework/data-loading)
and [resource routes](https://reactrouter.com/how-to/resource-routes).
