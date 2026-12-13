import { createAuthClient } from "better-auth/react";
import { usernameClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({
  basePath: "/api/better-auth",
  plugins: [usernameClient({ displayUsername: false })],
});
