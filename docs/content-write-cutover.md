# Post write cutover

The web editor now writes posts through React Router resource actions at
`/content/posts` and `/content/posts/:postId`. The actions use the replayed
`blog_blogpost` tables, Better Auth sessions, live Django staff flags, and a
single PostgreSQL client for each transaction. The old Django post write and
Celery task-status endpoints remain available for other clients, but the web
editor no longer calls them. No content schema migration is required for the
archived SQL backup; the Better Auth initializer adds a small post-create
receipt table after restore.

`POST`, `PUT`/`PATCH`, and `DELETE` return `{status: "completed", result: ...}`
only after the transaction commits. The editor navigates from that result; it
does not poll a Celery receipt. Drafts remain private to their author and
staff. Published posts are analyzed in the same transaction when created,
published, or their title or content is edited. Scores and flags are written
to Django's existing
`moderation_contentanalysisresult` table. Critical content is hidden before
the write reports completion. An auto-hide notice is sent using the SMTP
settings entered in the web setup wizard, when configured. Delivery failure
is logged without reversing a completed post write.

New direct `POST` requests require a UUID `Idempotency-Key`. The editor keeps
one key through a pending create or failed retry, then generates a fresh key
after success. A replay with the same body returns the original post result;
reusing a key for different content returns 409. The receipt and post commit
together. The endpoint checks same-origin requests, validates title, content, draft
state, and accent color on the server, and checks current author/staff rights
inside the transaction. It rejects image, tag, author, and hidden fields; the
current editor does not submit these fields. The Django endpoints still handle
older clients that use their asynchronous contracts.

Before enabling a Celery worker against a restored database and Redis bind
mount, inspect queued legacy post tasks. Pre-cutover post create, update, and
delete tasks now fail closed: old create tasks lack an idempotency key and old
update/delete tasks lack the post row version. Newly queued legacy creates use
the same receipt table, while queued updates and deletes check the row version
again under lock before applying changes. The web editor's actions do not
enqueue post tasks; comments and other Django operations still need their
existing worker until those flows are migrated.

Published direct writes hold a PostgreSQL SHARE table lock on active moderation
rules through commit. Concurrent rule changes therefore finish before or after
publication, and the post is analyzed against the corresponding rule set.
See [the post write race audit](post-write-race-audit.md) for the reproduced
interleavings and repeatable test.

The restored 2024 HTTPS clone was exercised with no Celery worker running.
The matrix covered anonymous and cross-origin rejection, invalid fields,
author/staff permissions, live staff changes and deactivation, immediate
create/publish/delete visibility, critical content on create and edit,
persisted analysis, and Mailpit delivery of an auto-hide notice. A headless
browser also saved a draft through the editor, published an edit, and deleted
the post. The archived clone had no active moderation regex rules. JavaScript
and Python regex syntax can differ; an active rule that JavaScript cannot
compile or complete within
the per-rule execution limit blocks a published write instead of silently
publishing without that rule. Regex rules should be reviewed when importing a
backup that contains them.

Upstream guidance: [React Router actions](https://reactrouter.com/start/framework/actions),
[resource routes](https://reactrouter.com/how-to/resource-routes),
[node-postgres transactions](https://node-postgres.com/features/transactions),
the [Node.js VM timeout](https://nodejs.org/api/vm.html), and
[Better Auth server session API](https://better-auth.com/docs/concepts/api).
