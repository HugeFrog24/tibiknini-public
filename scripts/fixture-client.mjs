import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "e2e_fixture.mjs");

export function createFixtureRunner({
  container = process.env.E2E_FIXTURE_CONTAINER || "tibiknini-dev-frontend-dev-1",
  mode,
  env = {},
} = {}) {
  execFileSync("docker", ["cp", script, `${container}:/app/e2e_fixture.mjs`], { timeout: 30000 });
  const overrides = Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]);
  return (action, options = {}) => {
    const output = execFileSync("docker", ["exec", "-i", ...overrides, container,
      "node", "/app/e2e_fixture.mjs"], {
      input: JSON.stringify({ action, mode, ...options }), encoding: "utf8", timeout: 60000,
    });
    const marker = output.split(/\r?\n/).find((line) => line.startsWith("E2E_JSON="));
    if (!marker) throw new Error(output);
    return JSON.parse(marker.slice(9));
  };
}
