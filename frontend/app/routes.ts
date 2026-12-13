import { index, layout, prefix, route, type RouteConfig } from "@react-router/dev/routes";

export default [
  route("api/better-auth/*", "routes/api.better-auth.$.ts"),
  route("internal/auth/session", "routes/internal.auth.session.ts"),
  layout("routes/_app.tsx", [
    index("routes/_app._index.tsx"),
    ...prefix("blog", [index("routes/_app.blog._index.tsx")]),
    route("blog/posts/:postId/comments", "routes/_app.blog.posts.$postId.comments.tsx"),
    route("blog/posts/:postId/:slug", "routes/_app.blog.posts.$postId.$slug.tsx"),
    route("blog/edit/:postId", "routes/_app.blog.edit.$postId.tsx"),
    route("blog/posts/new", "routes/_app.blog.posts.new.tsx"),
    route("terms-of-service", "routes/_app.terms-of-service.tsx"),
    route("forgot-password", "routes/_app.forgot-password.tsx"),
    route("users/:username", "routes/_app.users.$username.tsx"),
    route("privacy-policy", "routes/_app.privacy-policy.tsx"),
    route("reset-password", "routes/_app.reset-password.tsx"),
    route("online-users", "routes/_app.online-users.tsx"),
    route("register", "routes/_app.register.tsx"),
    route("settings", "routes/_app.settings.tsx"),
    route("contact", "routes/_app.contact.tsx"),
    route("reports", "routes/_app.reports.tsx"),
    route("login", "routes/_app.login.tsx"),
    route("setup", "routes/_app.setup.tsx"),
    route("*", "routes/_app.$.tsx"),
  ]),
] satisfies RouteConfig;
