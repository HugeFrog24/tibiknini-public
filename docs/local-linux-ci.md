# Local Linux CI parity

Run `python scripts/local_linux_ci.py --data-dir ABSOLUTE_LOCAL_PATH` from the
repository root. The path must be absent or empty and outside the checkout.
The script copies the workflow inputs to that local drive, which also makes
the check work when the source checkout is on a Windows network drive. It
retains a marked PostgreSQL bind directory, input snapshot, and logs, and
removes only its exact container and network.

The check executes the Linux Compose storage assertion, the pinned Redis
dependency audit in Python 3.11, and the frontend install, npm audit,
typecheck, build, and permission/password tests in Node 24 on Debian. It
then applies the fresh SQL schema and seed to `postgres:15-alpine`, runs the
Better Auth CLI migration, and checks the resulting schema. A separate
Chromium launch checks the Linux browser prerequisites using Playwright's
[Docker guidance](https://playwright.dev/docs/docker) and a matching package
and browser version. Production image builds and the full local browser suite
are covered by the [release gate](local-release-gate.md).

This reproduces the checks job's Linux toolchain without a GitHub runner,
registry login, public host, or paid service. It does not publish images.

On 15 December 2026, a fresh marked root passed every step, including an
actual headless Chromium launch and page load. The first attempt showed that
Docker Desktop cannot bind this checkout's `N:` network path into a Linux
container; staging the workflow inputs on the local drive resolved it. A
separate initial Linux run passed all workflow checks before the browser step
was added.
