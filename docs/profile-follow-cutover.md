# Public profile and follow graph cutover

`/users/:username` now loads the profile, bio, follower list, following list,
and the viewer's follow state from the replayed `users_customuser`,
`users_profile`, and `users_follow` tables. The page no longer makes Django
profile or follow reads. It only returns the public fields needed by the page;
inactive accounts return 404. The existing profile image and bio edit routes
remain on the Better Auth account server routes. Anonymous visitors can browse
profiles and are prompted to sign in before following.

`PUT` and `DELETE /content/users/:username/follow` set the relationship using
the Better Auth session. They require a same-origin request and completed web
setup. The actor comes from the session, never from a client-supplied user ID.
The two user rows are checked and locked in ID order, and a per-pair advisory
transaction lock orders overlapping follow/unfollow requests. The archived
unique constraint makes repeated PUTs idempotent. Self-follow and inactive
targets are rejected. Only a new follow creates a notification. The follow and
in-app notification commit together, with the recipient's `inapp_follows`
preference checked in that transaction. The user lock also serializes a
concurrent preference change with the follow. The new-follower inbox item links to
the actor's profile.

Email is sent after commit using the SMTP settings entered in the web wizard
and the validated public request origin for its link. `email_follows` is
independent of `inapp_follows`. Like the existing comment mail path, delivery
is currently best effort after commit; a process failure at that moment can
lose an email. A durable Node-side mail queue belongs in the later general
notification-producer cutover.

When `BETTER_AUTH_CUTOVER` is enabled, Django's former follow write methods
return 405 and its Follow admin is read-only. Legacy profile and follow reads
remain available. The Django follow email signal is silent and the old
`create_follow_notification` and `new_follower` creation tasks are inert, so
old messages in persistent Redis cannot create duplicate alerts. Inspect that
queue before starting workers after restoring an older database.

On the disposable development stack, run
`node scripts/e2e_profile_follow_matrix.mjs` and
`node scripts/e2e_profile_follow_browser.mjs`. They cover public and inactive
profiles, same-origin and session checks, self-follow, mutual and repeated
follows, concurrent requests, notification preferences and inbox links, mail
through the local sink, browser tabs, bio edits, reloads, and `/users/me`.
Run `python manage.py test users.tests.test_views notifications.tests --noinput`
in a configured Django container for the retired write and queued-task paths.
The September 2024 data-only SQL dump contains `users_follow` rows and the
`users.follow` content type, but no notification table data. This batch adds
no schema migration. The cutover has not yet been rehearsed against a
restored production backup; that still needs an isolated clone with current
schema migrations and the Better Auth identity mapping run in the correct
order.

Upstream guidance: [React Router server actions](https://reactrouter.com/start/framework/actions),
[independent loader authorization](https://reactrouter.com/start/framework/data-loading),
[client cancellation and server races](https://reactrouter.com/explanation/race-conditions),
[Better Auth server session reads](https://better-auth.com/docs/concepts/client),
and [PostgreSQL conflict handling](https://www.postgresql.org/docs/15/sql-insert.html).
