# Post read cutover

React Router now serves blog listing, post detail, edit-page loading, and
profile post tabs from the existing PostgreSQL tables. Resource routes at
`/content/posts` and `/content/posts/:postId` provide browser reads; page
loaders use the same server-side query directly. Archived SQL backups replay
without a content schema conversion.

The list includes published, visible posts and keeps 10-item pagination. The
detail route allows authors and current Django staff to read drafts and hidden
posts through their Better Auth sessions; an anonymous request gets `401`, and
another signed-in user gets `403`. Likes, tags, dates, and media paths use the
stored blog data. Author IDs in these new routes are Django user IDs, matching
the frontend's permission checks. Media URLs are site-relative.

The isolated HTTPS release-image matrix covered pagination, likes, private
posts, staff promotion and demotion, and deactivation. Responses for all 10
archived public posts matched the Django serializer on content, dates, tags,
likes, and media paths after URL normalization. The tests used a local DNS
override; no request reached the live domain.

Post creation, editing, and deletion now use React Router actions; see
`docs/content-write-cutover.md`. Likes use React Router actions too; see
`docs/like-cutover.md`. Comment reads now use React Router loaders; see
`docs/comment-read-cutover.md`. Comment writes now use React Router actions;
see `docs/comment-write-cutover.md`. Staff report moderation now uses React
Router; see `docs/staff-moderation-cutover.md`. Django still owns other
moderation workflows and the setup-status gate. Keep the older read APIs
available until remaining callers have moved.

Upstream guidance: [React Router resource routes](https://reactrouter.com/how-to/resource-routes),
[server loaders](https://reactrouter.com/start/framework/data-loading), and
[server actions](https://reactrouter.com/start/framework/actions).
