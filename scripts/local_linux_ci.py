#!/usr/bin/env python3
"""Rehearse the deploy.yml Linux checks against a fresh bind-mounted PostgreSQL.

Leaves the marked PostgreSQL bind directory and logs; removes only exact containers
and network created by this run. No public host, registry, or paid service is used.
"""

import argparse
import os
import re
import secrets
import shutil
import subprocess
import time
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MARKER = ".allow-local-linux-ci"
MARKER_VALUE = "tibiknini-local-linux-ci-v1"


def command(label: str, args: list[str], logs: Path) -> None:
    log = logs / (re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-") + ".log")
    with log.open("wb") as output:
        result = subprocess.run(args, cwd=ROOT, stdout=output, stderr=subprocess.STDOUT, check=False)
    if result.returncode:
        tail = log.read_text(encoding="utf-8", errors="replace").splitlines()[-25:]
        raise RuntimeError(f"{label} failed ({result.returncode}): {' | '.join(tail)}; see {log}")
    print(f"[linux-ci] PASS: {label}", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", required=True, type=Path)
    args = parser.parse_args()
    if not args.data_dir.is_absolute():
        parser.error("--data-dir must be absolute")
    data = args.data_dir.resolve()
    if data == ROOT or ROOT in data.parents:
        parser.error("Keep CI bind data outside the checkout")
    if data.exists() and any(data.iterdir()):
        parser.error("Use a new empty CI bind root; this check requires a fresh PostgreSQL cluster")
    data.mkdir(parents=True, exist_ok=True)
    (data / MARKER).write_text(MARKER_VALUE + "\n", encoding="utf-8")
    postgres = data / "postgres"
    logs = data / "logs"
    workspace = data / "workspace"
    postgres.mkdir()
    logs.mkdir()
    workspace.mkdir()
    exclude = shutil.ignore_patterns("node_modules", "build", ".react-router", "__pycache__",
                                     ".git", ".env", ".env.*")
    for folder in ("frontend", "scripts", "nginx", "postgres"):
        shutil.copytree(ROOT / folder, workspace / folder, ignore=exclude)
    shutil.copy2(ROOT / "docker-compose.yml", workspace / "docker-compose.yml")
    suffix = secrets.token_hex(4)
    network = f"tibiknini-linux-ci-{suffix}"
    db_container = f"{network}-postgres"
    image = f"{network}-frontend"
    db_started = False
    network_created = False
    try:
        command("Linux Compose storage check", ["docker", "run", "--rm", "--mount",
            f"type=bind,source={workspace},target=/src,readonly", "--mount",
            "type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock",
            "-w", "/src", "docker:cli", "sh", "-ec",
            "apk add --no-cache python3 >/dev/null && python3 scripts/check_compose_storage.py"], logs)
        command("Python 3.11 Redis dependency audit", ["docker", "run", "--rm", "--mount",
            f"type=bind,source={workspace / 'scripts'},target=/src,readonly", "-w", "/src",
            "python:3.11-slim", "sh", "-ec",
            "pip install --quiet pip-audit && python -m pip_audit -r redis-audit-requirements.txt --no-deps --disable-pip"], logs)
        command("Build and check Node 24 Debian frontend", ["docker", "build", "--progress=plain",
            "-t", image, "-f", str(workspace / "scripts" / "local-linux-ci.Dockerfile"),
            str(workspace / "frontend")], logs)
        command("Create isolated CI network", ["docker", "network", "create", "--label",
            "tibiknini.audit=local-linux-ci", network], logs)
        network_created = True
        command("Start fresh PostgreSQL 15", ["docker", "run", "-d", "--name", db_container,
            "--label", "tibiknini.audit=local-linux-ci", "--network", network,
            "--network-alias", "audit-db", "--mount",
            f"type=bind,source={postgres},target=/var/lib/postgresql/data",
            "-e", "POSTGRES_DB=audit", "-e", "POSTGRES_USER=audit",
            "-e", "POSTGRES_PASSWORD=audit-only-password", "postgres:15-alpine"], logs)
        db_started = True
        for _ in range(60):
            ready = subprocess.run(["docker", "exec", db_container, "pg_isready", "-h",
                "127.0.0.1", "-U", "audit", "-d", "audit"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
            if ready.returncode == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError("Fresh PostgreSQL did not become ready")
        db_env = ["-e", "POSTGRES_DB=audit", "-e", "POSTGRES_USER=audit",
                  "-e", "POSTGRES_PASSWORD=audit-only-password", "-e", "POSTGRES_HOST=audit-db",
                  "-e", "POSTGRES_PORT=5432", "-e", "DEBUG=True", "-e", "REDIS_HOST=localhost",
                  "-e", f"BETTER_AUTH_SECRET={secrets.token_urlsafe(48)}"]
        command("Fresh SQL and Better Auth migration", ["docker", "run", "--rm", "--network",
            network, *db_env, image, "sh", "-ec",
            "PGPASSWORD=\"$POSTGRES_PASSWORD\" psql -h \"$POSTGRES_HOST\" -U \"$POSTGRES_USER\" -d \"$POSTGRES_DB\" "
            "-v ON_ERROR_STOP=1 -1 -f app/setup/schema.sql -f app/setup/schema-seed.sql "
            "&& npx auth migrate --config ./auth.ts --yes && npm run auth:schema-check"], logs)
        command("Linux Chromium prerequisites and launch", ["docker", "run", "--rm", image,
            "sh", "-ec", "npm install --prefix /tmp/pw playwright@1.66.0 --no-audit --no-fund "
            "&& /tmp/pw/node_modules/.bin/playwright install --with-deps chromium "
            "&& node -e \"const { chromium } = require('/tmp/pw/node_modules/playwright'); "
            "(async () => { const browser = await chromium.launch(); "
            "const page = await browser.newPage(); await page.goto('data:text/html,<title>Linux browser ready</title>'); "
            "if (await page.title() !== 'Linux browser ready') throw new Error('Browser page failed'); "
            "await browser.close(); console.log('Linux Chromium launch passed'); })()\""], logs)
        # The production image builds are already exercised by local_release.py;
        # this check targets the Ubuntu workflow's distinct Node/Python/SQL path.
    finally:
        if db_started:
            subprocess.run(["docker", "stop", "--time", "30", db_container],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
            subprocess.run(["docker", "rm", db_container], stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, check=False)
        if network_created:
            subprocess.run(["docker", "network", "rm", network], stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, check=False)
    print(f"[linux-ci] PASS: bind root and logs retained at {data}", flush=True)


if __name__ == "__main__":
    main()
