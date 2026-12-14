import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  server: {
    allowedHosts: ["frontend-dev", "nginx-dev"],
    strictPort: true,
  },
  plugins: [
    reactRouter(),
    tsconfigPaths(),
  ],
});
