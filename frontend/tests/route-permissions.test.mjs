import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const frontend = dirname(dirname(fileURLToPath(import.meta.url)));
const output = join(frontend, "node_modules", ".cache", "route-permissions-test.mjs");
await mkdir(dirname(output), { recursive: true });
await build({
  entryPoints: [join(frontend, "app", "auth", "route-permissions.server.ts")],
  outfile: output,
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
});
const { authorizeRoute, requireUser, requireStaff } = await import(pathToFileURL(output).href);

const originalFetch = globalThis.fetch;
process.env.API_URL = "http://api.test";

function request(authenticated) {
  return new Request("http://site.test/reports", {
    headers: authenticated ? { cookie: "better-auth.session_token=test" } : {},
  });
}

function asUser(user) {
  globalThis.fetch = async (url) => {
    assert.equal(url, "http://api.test/api/users/me/");
    return new Response(JSON.stringify(user), {
      status: user ? 200 : 401,
      headers: { "content-type": "application/json" },
    });
  };
}

async function outcome(work) {
  try {
    return await work();
  } catch (error) {
    assert.ok(error instanceof Response);
    return error.status === 302 ? "login" : error.status;
  }
}

test("protected route permission matrix", async () => {
  try {
    for (const [name, user, authenticated, userExpected, staffExpected] of [
      ["anonymous", null, false, "login", "login"],
      ["expired session", null, true, "login", "login"],
      ["reader", { id: 1, is_staff: false }, true, "allowed", 403],
      ["author", { id: 2, is_staff: false }, true, "allowed", 403],
      ["staff", { id: 3, is_staff: true }, true, "allowed", "allowed"],
      ["superuser", { id: 4, is_staff: true, is_superuser: true }, true, "allowed", "allowed"],
    ]) {
      asUser(user);
      for (const [role, expected] of [["user", userExpected], ["staff", staffExpected]]) {
        assert.equal(await outcome(async () => {
          await authorizeRoute(request(authenticated), role);
          return "allowed";
        }), expected, `${name}: ${role}`);
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("middleware stops child work when access is denied", async () => {
  try {
    let childCalls = 0;
    const next = async () => {
      childCalls += 1;
      return new Response("child ran");
    };
    asUser({ id: 1, is_staff: false });
    assert.equal(await outcome(() => requireStaff({ request: request(true) }, next)), 403);
    assert.equal(childCalls, 0);
    assert.equal((await requireUser({ request: request(true) }, next)).status, 200);
    assert.equal(childCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("an API failure is not mistaken for an anonymous session", async () => {
  try {
    globalThis.fetch = async () => new Response("unavailable", { status: 503 });
    assert.equal(await outcome(() => authorizeRoute(request(true), "user")), 500);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
