import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  // React Router discovers many route modules only after navigation. Scan them
  // at startup so Vite does not invalidate already requested dependency URLs
  // while a newly opened page is hydrating.
  optimizeDeps: {
    entries: ["app/entry.client.tsx", "app/routes/**/*.tsx", "app/components/**/*.tsx"],
  },
  server: {
    allowedHosts: ["frontend-dev", "nginx-dev"],
    strictPort: true,
  },
  plugins: [
    reactRouter(),
    tsconfigPaths(),
  ],
});
