"""Poll a mapped-drive checkout and sync edits into the Compose dev stack.

Docker Compose Watch cannot subscribe to changes on some Windows SMB drives.
This fallback uses only Python's standard library and the Docker CLI.
"""

import argparse
import os
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


REPO = Path(__file__).absolute().parents[1]
SKIP_DIRS = {".git", "__pycache__", "media", "staticfiles", "node_modules", "build"}
SKIP_FILES = {".env", "requirements.lock", "Dockerfile"}
SYNC_RULES = {
    "backend": [
        ("django-dev", "/usr/src/app"),
        ("celery_worker-dev", "/usr/src/app"),
        ("celery_beat-dev", "/usr/src/app"),
    ],
    "frontend/app": [("frontend-dev", "/app/app")],
    "frontend/presence": [("presence-dev", "/app/presence")],
    "frontend/mail": [("mail-worker-dev", "/app/mail")],
    "frontend/public": [
        ("frontend-dev", "/app/public"),
        ("nginx-dev", "/var/www/html"),
    ],
    "frontend/vite.config.ts": [("frontend-dev", "/app/vite.config.ts")],
    "frontend/react-router.config.ts": [("frontend-dev", "/app/react-router.config.ts")],
    "nginx/nginx.conf.dev": [("nginx-dev", "/etc/nginx/conf.d/default.conf.template")],
    "nginx/gateway-error.html": [("nginx-dev", "/var/www/html/_gateway-error.html")],
}
RESTART_ON_SYNC = {"django-dev", "celery_worker-dev", "celery_beat-dev", "presence-dev", "mail-worker-dev"}
RESTART_FILES = {
    "frontend/vite.config.ts",
    "frontend/react-router.config.ts",
    "nginx/nginx.conf.dev",
    "nginx/gateway-error.html",
}
REBUILD_RULES = {
    "backend/requirements.lock": ["django-dev", "celery_worker-dev", "celery_beat-dev"],
    "backend/Dockerfile": ["django-dev", "celery_worker-dev", "celery_beat-dev"],
    "frontend/package.json": ["frontend-dev", "presence-dev", "mail-worker-dev"],
    "frontend/package-lock.json": ["frontend-dev", "presence-dev", "mail-worker-dev"],
    "frontend/Dockerfile.dev": ["frontend-dev", "presence-dev", "mail-worker-dev"],
    "nginx/Dockerfile": ["nginx-dev"],
}


def run(*args, capture=False):
    result = subprocess.run(
        args,
        cwd=REPO,
        check=True,
        text=True,
        capture_output=capture,
    )
    return result.stdout.strip() if capture else None


def snapshot():
    files = {}
    for source in (*SYNC_RULES, *REBUILD_RULES):
        path = REPO / source
        if path.is_file() and not path.is_symlink():
            stat = path.stat()
            files[source] = (stat.st_mtime_ns, stat.st_size)
        elif path.is_dir():
            for root, dirs, names in os.walk(path):
                dirs[:] = [name for name in dirs if name not in SKIP_DIRS]
                for name in names:
                    if name in SKIP_FILES or name.endswith((".pyc", ".swp", "~")):
                        continue
                    file_path = Path(root) / name
                    if file_path.is_symlink():
                        continue
                    stat = file_path.stat()
                    files[file_path.relative_to(REPO).as_posix()] = (stat.st_mtime_ns, stat.st_size)
    return files


def destinations(source):
    for watched, targets in SYNC_RULES.items():
        if source == watched:
            return targets
        if source.startswith(watched + "/"):
            suffix = source[len(watched) + 1 :]
            return [(service, target + "/" + suffix) for service, target in targets]
    return []


def container_id(project, service):
    identity = run(
        "docker", "compose", "-p", project, "--profile", "dev", "ps", "-q", service,
        capture=True,
    )
    if not identity:
        raise RuntimeError(f"{service} is not running; start the dev stack first")
    return identity


def sync_file(project, source, service, target):
    identity = container_id(project, service)
    path = REPO / source
    if path.is_file():
        run("docker", "exec", identity, "mkdir", "-p", target.rsplit("/", 1)[0])
        run("docker", "cp", str(path), f"{identity}:{target}")
    else:
        run("docker", "exec", identity, "sh", "-c", 'rm -f -- "$1"', "sh", target)


def apply_changes(project, changes):
    rebuild = set()
    for source in changes:
        rebuild.update(REBUILD_RULES.get(source, ()))
    if rebuild:
        services = sorted(rebuild)
        print("Rebuilding:", ", ".join(services), flush=True)
        run("docker", "compose", "-p", project, "--profile", "dev", "up", "-d", "--build", *services)

    restart = set()
    if rebuild & {"django-dev", "frontend-dev", "presence-dev"} and "nginx-dev" not in rebuild:
        # Nginx resolves upstream container addresses when it starts.
        restart.add("nginx-dev")
    for source in changes:
        for service, target in destinations(source):
            if service in rebuild:
                continue
            sync_file(project, source, service, target)
            if service in RESTART_ON_SYNC or source in RESTART_FILES:
                restart.add(service)
        if source not in REBUILD_RULES:
            print("Synced:", source, flush=True)
    if restart:
        # Celery's shutdown can take several seconds; restart services together.
        with ThreadPoolExecutor(max_workers=len(restart)) as pool:
            futures = {
                service: pool.submit(
                    run, "docker", "restart", "-t", "5",
                    container_id(project, service), capture=True,
                )
                for service in sorted(restart)
            }
            for service, future in futures.items():
                future.result()
                print("Restarted:", service, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", default="tibiknini-dev")
    parser.add_argument("--interval", type=float, default=1.0)
    args = parser.parse_args()
    if args.interval <= 0:
        parser.error("--interval must be positive")
    if str(REPO.resolve()).startswith("\\\\") and not os.getenv("DEV_DATA_DIR"):
        parser.error("Set DEV_DATA_DIR to an explicit local bind directory for this network-drive checkout")

    previous = snapshot()
    print(f"Watching {REPO} every {args.interval:g}s. Press Ctrl+C to stop.", flush=True)
    try:
        while True:
            time.sleep(args.interval)
            current = snapshot()
            changes = sorted(
                source for source in previous.keys() | current.keys()
                if previous.get(source) != current.get(source)
            )
            if changes:
                try:
                    apply_changes(args.project, changes)
                except (OSError, RuntimeError, subprocess.CalledProcessError) as error:
                    print(f"Sync failed, retrying: {error}", flush=True)
                    continue
                previous = current
    except KeyboardInterrupt:
        print("Stopped watching. Containers remain running.", flush=True)


if __name__ == "__main__":
    main()
