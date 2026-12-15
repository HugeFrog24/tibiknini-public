#!/usr/bin/env python3
"""Capture, verify, and restore-drill a configured production Compose installation.

Backup pauses application writers, retains PostgreSQL online for pg_dump, and
always resumes the services it stopped. Every bundle and restore target is a
marked host bind root. No command uses Compose down -v or Docker volume pruning.
"""

import argparse
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
ROOT_MARKER = ".tibiknini-prod-data"
ROOT_MARKER_VALUE = "tibiknini-prod-data-v1"
BACKUP_MARKER = ".tibiknini-backup-root"
BACKUP_MARKER_VALUE = "tibiknini-backup-root-v1"
BUNDLE_MARKER = ".tibiknini-backup-bundle"
BUNDLE_MARKER_VALUE = "tibiknini-backup-bundle-v1"
BUNDLE_NAME = re.compile(r"\d{8}T\d{6}Z-[0-9a-f]{8}\Z")
PROJECT = re.compile(r"tibiknini-[a-z0-9-]{3,60}\Z")
DATA_DIRS = ("config", "media", "tls", "redis-archive")
SNAPSHOT_SQL = ("SELECT row_to_json(t) FROM (SELECT "
                "(SELECT count(*) FROM users_customuser) AS users, "
                "(SELECT count(*) FROM users_profile) AS profiles, "
                "(SELECT count(*) FROM blog_blogpost) AS posts, "
                "(SELECT count(*) FROM public.\"user\") AS auth_users, "
                "(SELECT count(*) FROM public.\"session\") AS sessions, "
                "(SELECT count(*) FROM core_smtpsettings) AS smtp, "
                "(SELECT site_title FROM core_siteinfo ORDER BY id LIMIT 1) AS site_title) t")


def fail(message: str) -> None:
    raise RuntimeError(message)


def run(label: str, args: list[str], logs: Path | None = None, *, env=None,
        input_file: Path | None = None, output_file: Path | None = None) -> bytes:
    if logs:
        logs.mkdir(exist_ok=True)
        log = logs / (re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-") + ".log")
    else:
        log = None
    with (input_file.open("rb") if input_file else open(os.devnull, "rb")) as source:
        if output_file:
            with output_file.open("xb") as output, (log.open("wb") if log else open(os.devnull, "wb")) as errors:
                result = subprocess.run(args, cwd=ROOT, env=env, stdin=source,
                                        stdout=output, stderr=errors, check=False)
            data = b""
        else:
            result = subprocess.run(args, cwd=ROOT, env=env, stdin=source,
                                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT, check=False)
            data = result.stdout
            if log:
                log.write_bytes(data)
    if result.returncode:
        fail(f"{label} failed ({result.returncode}); see {log or 'command output'}")
    return data


def safe_path(path: Path) -> Path:
    if not path.is_absolute():
        fail(f"Path must be absolute: {path}")
    resolved = path.resolve()
    if resolved == ROOT or ROOT in resolved.parents:
        fail("Persistent data must be outside the checkout")
    return resolved


def separate(*paths: Path) -> None:
    for i, first in enumerate(paths):
        for second in paths[i + 1:]:
            if first == second or first in second.parents or second in first.parents:
                fail("Source, backup, mirror, and restore roots must be separate")


def marked_source(path: Path) -> None:
    if not (path / ROOT_MARKER).is_file() or \
            (path / ROOT_MARKER).read_text(encoding="utf-8").strip() != ROOT_MARKER_VALUE:
        fail("Source is not a marked production bind root")
    if not all((path / name).is_dir() for name in (*DATA_DIRS, "postgres")):
        fail("Source production bind root is incomplete")
    if not (path / "config" / "backend.env").is_file():
        fail("Source web setup is incomplete")


def backup_root(path: Path) -> None:
    marker = path / BACKUP_MARKER
    if path.exists() and any(path.iterdir()) and \
            (not marker.is_file() or marker.read_text(encoding="utf-8").strip() != BACKUP_MARKER_VALUE):
        fail(f"Existing backup root has no matching marker: {path}")
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    marker.write_text(BACKUP_MARKER_VALUE + "\n", encoding="utf-8")
    if os.name != "nt":
        path.chmod(0o700)
        marker.chmod(0o600)


def checked_mirror(source: Path, backups: Path, mirror: Path, mount: Path) -> None:
    if not mount.is_dir() or not os.path.ismount(mount):
        fail(f"Mirror mount is absent: {mount}")
    if os.name != "nt" and mount == Path(mount.anchor):
        fail("The filesystem root cannot be the mirror mount")
    if mirror != mount and mount not in mirror.parents:
        fail("Mirror root must be beneath its declared mount")
    if not mirror.is_dir() or mirror.stat().st_dev != mount.stat().st_dev:
        fail("Mirror root is absent or on a different mount")
    if mirror.stat().st_dev in (source.stat().st_dev, backups.stat().st_dev):
        fail("Mirror must use a different filesystem from data and primary backup")
    marker = mirror / BACKUP_MARKER
    if not marker.is_file() or marker.read_text(encoding="utf-8").strip() != BACKUP_MARKER_VALUE:
        fail("Mirror root must be prepared and marked before capture")
    # A missing, read-only, or full destination must fail before writers pause.
    with tempfile.NamedTemporaryFile(dir=mirror, prefix=".tibiknini-write-probe-", mode="wb") as probe:
        probe.write(b"tibiknini backup mirror probe\n")
        probe.flush()
        os.fsync(probe.fileno())


def empty_target(path: Path) -> None:
    if path.exists() and any(path.iterdir()):
        fail(f"Restore target must be absent or empty: {path}")


def compose(project: str, override: Path | None = None) -> list[str]:
    args = ["docker", "compose", "-f", str(ROOT / "docker-compose.yml")]
    if override:
        args += ["-f", str(override)]
    return args + ["-p", project, "--profile", "prod"]


def inspect(project: str, service: str, mounts: dict[str, Path]) -> dict:
    name = f"{project}-{service}-1"
    data = json.loads(subprocess.check_output(["docker", "inspect", name]))[0]
    labels = data["Config"]["Labels"]
    if labels.get("com.docker.compose.project") != project or labels.get("com.docker.compose.service") != service:
        fail(f"Unexpected Compose identity for {name}")
    if not data["State"]["Running"]:
        fail(f"{name} is not running")
    for destination, source in mounts.items():
        mount = next((item for item in data["Mounts"] if item["Destination"] == destination), None)
        if not mount or mount["Type"] != "bind" or Path(mount["Source"]).resolve() != source.resolve():
            fail(f"{name} has a different persistent mount at {destination}")
    return data


def env_values(container: dict) -> dict[str, str]:
    return dict(item.split("=", 1) for item in container["Config"]["Env"] if "=" in item)


def backend_config(path: Path) -> dict[str, str]:
    result = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        match = re.fullmatch(r"([A-Z_]+)=(.*)", line.strip())
        if match:
            value = match.group(2)
            result[match.group(1)] = json.loads(value) if value.startswith('"') else value
    return result


def checked_config(path: Path) -> dict[str, str]:
    config = backend_config(path / "config" / "backend.env")
    if (config.get("POSTGRES_HOST"), config.get("POSTGRES_PORT"), config.get("POSTGRES_DB"),
            config.get("POSTGRES_USER")) != ("postgres", "5432", "tibiknini", "postgres"):
        fail("Configured database differs from the supported production Compose database")
    if not config.get("POSTGRES_PASSWORD") or config["POSTGRES_PASSWORD"] == "postgres":
        fail("Configured database password is empty or a placeholder")
    return config


def digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as source:
        while chunk := source.read(1024 * 1024):
            value.update(chunk)
    return value.hexdigest()


def copy_tree(source: Path, destination: Path) -> None:
    destination.mkdir(parents=True, exist_ok=True)
    for path in source.rglob("*"):
        if path.is_symlink():
            fail(f"Symlink in persistent data: {path}")
        target = destination / path.relative_to(source)
        if path.is_dir():
            target.mkdir(parents=True, exist_ok=True)
        elif path.is_file():
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.exists():
                fail(f"Backup target already contains {target}")
            shutil.copy2(path, target)
        else:
            fail(f"Unsupported persistent file type: {path}")


def query(container: str, sql: str, logs: Path | None, label: str) -> str:
    return run(label, ["docker", "exec", container, "psql", "-X", "-v", "ON_ERROR_STOP=1",
                       "-U", "postgres", "-d", "tibiknini", "-Atc", sql], logs).decode().strip()


def snapshot(container: str, logs: Path | None, label: str) -> dict:
    return json.loads(query(container, SNAPSHOT_SQL, logs, label))


def file_hashes(bundle: Path) -> dict[str, str]:
    return {path.relative_to(bundle).as_posix(): digest(path) for path in bundle.rglob("*")
            if path.is_file() and path.relative_to(bundle).parts[0] != "logs"
            and path.relative_to(bundle).as_posix() not in ("manifest.json", BUNDLE_MARKER)}


def verify(bundle: Path) -> dict:
    if not (bundle / BUNDLE_MARKER).is_file() or \
            (bundle / BUNDLE_MARKER).read_text(encoding="utf-8").strip() != BUNDLE_MARKER_VALUE:
        fail("Bundle marker is missing or different")
    for path in bundle.rglob("*"):
        if path.is_symlink():
            fail("Backup bundle contains a symlink")
    manifest = json.loads((bundle / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("format") != BUNDLE_MARKER_VALUE or manifest.get("files") != file_hashes(bundle):
        fail("Bundle manifest or SHA-256 checksums differ from the files")
    if not all((bundle / name).is_dir() for name in DATA_DIRS):
        fail("Backup bundle is missing a persistent directory")
    print(f"[prod-backup] PASS verified {len(manifest['files'])} files in {bundle}", flush=True)
    return manifest


def prune(root: Path, keep: int) -> None:
    bundles = []
    for path in root.iterdir():
        if path.is_dir() and BUNDLE_NAME.fullmatch(path.name) and (path / BUNDLE_MARKER).is_file() and \
                (path / BUNDLE_MARKER).read_text(encoding="utf-8").strip() == BUNDLE_MARKER_VALUE:
            bundles.append(path)
    for path in sorted(bundles, key=lambda item: item.name, reverse=True)[keep:]:
        if path.resolve().parent != root.resolve() or path.is_symlink():
            fail("Retention target escaped the marked backup root")
        shutil.rmtree(path)
        print(f"[prod-backup] Retention removed old marked bundle {path.name}", flush=True)


def capture(args) -> None:
    source, backups = safe_path(args.data_dir), safe_path(args.backup_root)
    if bool(args.mirror_root) != bool(args.mirror_mount):
        fail("Supply --mirror-root and --mirror-mount together")
    mirrors = safe_path(args.mirror_root) if args.mirror_root else None
    mirror_mount = safe_path(args.mirror_mount) if args.mirror_mount else None
    separate(*([source, backups, mirrors] if mirrors else [source, backups]))
    if not PROJECT.fullmatch(args.project) or args.keep < 1:
        fail("Choose a named production project and keep at least one backup")
    marked_source(source)
    config = checked_config(source)
    backup_root(backups)
    if mirrors:
        checked_mirror(source, backups, mirrors, mirror_mount)
    postgres = inspect(args.project, "postgres", {"/var/lib/postgresql/data": source / "postgres"})
    frontend = inspect(args.project, "frontend", {"/config": source / "config",
                                                    "/var/www/media": source / "media"})
    inspect(args.project, "nginx", {"/etc/nginx/tls": source / "tls",
                                    "/var/www/media": source / "media"})
    inspect(args.project, "presence", {"/config": source / "config"})
    running = ["frontend", "presence", "nginx"]
    worker = subprocess.run(["docker", "inspect", f"{args.project}-mail-worker-1"],
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    if worker.returncode == 0 and json.loads(worker.stdout)[0]["State"]["Running"]:
        inspect(args.project, "mail-worker", {"/config": source / "config"})
        running.insert(2, "mail-worker")
    if env_values(postgres).get("POSTGRES_DB") != "tibiknini" or \
            env_values(postgres).get("POSTGRES_USER") != "postgres":
        fail("PostgreSQL container uses an unexpected database identity")
    domain = env_values(frontend).get("DOMAIN_NAME")
    if not domain or not re.fullmatch(r"[A-Za-z0-9.-]+", domain):
        fail("Frontend domain is missing or invalid")
    environment = os.environ | {"PROD_DATA_DIR": str(source), "PROD_DB_PASSWORD": config["POSTGRES_PASSWORD"],
                                "DOMAIN_NAME": domain}
    bundle_name = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ") + "-" + secrets.token_hex(4)
    bundle = backups / bundle_name
    bundle.mkdir(mode=0o700)
    if os.name != "nt":
        bundle.chmod(0o700)
    logs = bundle / "logs"
    logs.mkdir()
    stopped = False
    completed = False
    try:
        # A failed Compose stop can already have stopped some writers.
        stopped = True
        run("Stop application writers", compose(args.project) + ["stop", *running], logs, env=environment)
        for service in running:
            data = json.loads(subprocess.check_output(["docker", "inspect", f"{args.project}-{service}-1"]))[0]
            if data["State"]["Running"]:
                fail(f"{service} was still running after quiesce")
        pg = f"{args.project}-postgres-1"
        before = snapshot(pg, logs, "Source row counts")
        run("PostgreSQL custom dump", ["docker", "exec", pg, "pg_dump", "-Fc", "-U", "postgres",
                                       "-d", "tibiknini"], logs, output_file=bundle / "database.dump")
        run("PostgreSQL globals", ["docker", "exec", pg, "pg_dumpall", "--globals-only", "-U",
                                   "postgres"], logs, output_file=bundle / "globals.sql")
        for name in DATA_DIRS:
            copy_tree(source / name, bundle / name)
        if os.name != "nt":
            for path in bundle.rglob("*"):
                if path.is_file():
                    path.chmod(0o600)
        manifest = {"format": BUNDLE_MARKER_VALUE, "created_at": datetime.now(timezone.utc).isoformat(),
                    "source_project": args.project, "domain": domain, "database": "tibiknini",
                    "counts": before, "files": file_hashes(bundle)}
        (bundle / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        if os.name != "nt":
            (bundle / "manifest.json").chmod(0o600)
        (bundle / BUNDLE_MARKER).write_text(BUNDLE_MARKER_VALUE + "\n", encoding="utf-8")
        verify(bundle)
        completed = True
    finally:
        try:
            if not completed:
                (bundle / BUNDLE_MARKER).unlink(missing_ok=True)
        finally:
            if stopped:
                run("Resume application writers", compose(args.project) + ["start", *running], logs,
                    env=environment)
    if mirrors:
        checked_mirror(source, backups, mirrors, mirror_mount)
        target = mirrors / bundle_name
        incoming = mirrors / (".incoming-" + bundle_name)
        if target.exists() or incoming.exists():
            fail("Mirror already contains this bundle name or an incomplete copy")
        copy_tree(bundle, incoming)
        verify(incoming)
        incoming.rename(target)
        prune(mirrors, args.keep)
    prune(backups, args.keep)
    print(f"[prod-backup] PASS backup {bundle}", flush=True)


def wait_healthy(container: str) -> None:
    for _ in range(90):
        result = subprocess.run(["docker", "inspect", "--format", "{{json .State.Health.Status}}",
                                 container], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        if result.returncode == 0 and result.stdout.strip() == b'"healthy"':
            return
        time.sleep(2)
    fail(f"{container} did not become healthy")


def gateway(domain: str, port: int, path: str) -> bytes:
    return subprocess.check_output(["curl", "--silent", "--show-error", "--fail", "--insecure",
                                    "--noproxy", "*", "--resolve", f"{domain}:{port}:127.0.0.1",
                                    f"https://{domain}:{port}{path}"], stderr=subprocess.DEVNULL)


def restore_drill(args) -> None:
    bundle, target = safe_path(args.bundle), safe_path(args.target_root)
    separate(bundle, target)
    manifest = verify(bundle)
    empty_target(target)
    if not PROJECT.fullmatch(args.project):
        fail("Choose a named throwaway production project")
    domain = manifest["domain"]
    config = checked_config(bundle)
    globals_sql = (bundle / "globals.sql").read_text(encoding="utf-8")
    roles = set(re.findall(r'^CREATE ROLE ([A-Za-z_][A-Za-z0-9_]*);$', globals_sql, re.MULTILINE))
    if roles - {"postgres"}:
        fail("Backup has extra PostgreSQL roles; review globals.sql before this standard Compose drill")
    target.mkdir(parents=True, exist_ok=True, mode=0o700)
    for name in (*DATA_DIRS, "postgres"):
        (target / name).mkdir()
    if os.name != "nt":
        target.chmod(0o700)
        for name in ("config", "tls", "postgres"):
            (target / name).chmod(0o700)
    for name in DATA_DIRS:
        copy_tree(bundle / name, target / name)
    (target / ROOT_MARKER).write_text(ROOT_MARKER_VALUE + "\n", encoding="utf-8")
    logs = target / "logs"
    logs.mkdir()
    override = target / "restore.compose.yml"
    override.write_text("services:\n  nginx:\n    ports: !override\n" +
                        f"      - '127.0.0.1:{args.http_port}:80'\n" +
                        f"      - '127.0.0.1:{args.https_port}:443'\n", encoding="utf-8")
    environment = os.environ | {"PROD_DATA_DIR": str(target), "PROD_DB_PASSWORD": config["POSTGRES_PASSWORD"],
                                "DOMAIN_NAME": domain}
    command = compose(args.project, override)
    started = False
    try:
        # Compose can create containers before reporting a failed startup.
        started = True
        run("Start empty restore PostgreSQL", command + ["up", "-d", "postgres"], logs, env=environment)
        pg = f"{args.project}-postgres-1"
        wait_healthy(pg)
        inspect(args.project, "postgres", {"/var/lib/postgresql/data": target / "postgres"})
        verify(bundle)
        run("Restore custom dump", ["docker", "exec", "-i", pg, "pg_restore", "-U", "postgres",
                                    "-d", "tibiknini", "--single-transaction", "--no-owner", "--no-acl"],
            logs, input_file=bundle / "database.dump")
        if snapshot(pg, logs, "Restored row counts") != manifest["counts"]:
            fail("Restored database counts differ from the backup")
        run("Start restored gateway", command + ["up", "-d", "nginx"], logs, env=environment)
        inspect(args.project, "frontend", {"/config": target / "config", "/var/www/media": target / "media"})
        inspect(args.project, "nginx", {"/etc/nginx/tls": target / "tls", "/var/www/media": target / "media"})
        wait_healthy(f"{args.project}-frontend-1")
        for attempt in range(90):
            try:
                state = json.loads(gateway(domain, args.https_port, "/setup/status"))
                if state.get("status") == "complete":
                    break
            except (subprocess.CalledProcessError, ValueError):
                pass
            time.sleep(2)
        else:
            fail("Restored HTTPS setup status did not become complete")
        media_files = [path for path in (bundle / "media").rglob("*") if path.is_file()]
        if media_files:
            selected = min(media_files, key=lambda path: path.stat().st_size)
            relative = selected.relative_to(bundle / "media").as_posix()
            if gateway(domain, args.https_port, "/media/" + relative) != selected.read_bytes():
                fail("Restored media route differs from the backed-up file")
        print("[prod-backup] PASS restore: rows, bind mounts, HTTPS setup and media", flush=True)
    finally:
        if started:
            run("Stop restored stack preserving binds", command + ["down"], logs, env=environment)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    take = sub.add_parser("capture", help="Pause writers, make a checked bundle, resume writers")
    take.add_argument("--data-dir", required=True, type=Path)
    take.add_argument("--project", required=True)
    take.add_argument("--backup-root", required=True, type=Path)
    take.add_argument("--mirror-root", type=Path, help="Optional separate second-copy root")
    take.add_argument("--mirror-mount", type=Path,
                      help="Existing mounted filesystem containing --mirror-root; required with it")
    take.add_argument("--keep", type=int, default=14, help="Retain this many marked bundles in each backup root")
    check = sub.add_parser("verify", help="Check a saved bundle's marker and every SHA-256")
    check.add_argument("--bundle", required=True, type=Path)
    restore = sub.add_parser("restore-drill", help="Restore into a new marked production bind root")
    restore.add_argument("--bundle", required=True, type=Path)
    restore.add_argument("--target-root", required=True, type=Path)
    restore.add_argument("--project", required=True)
    restore.add_argument("--http-port", type=int, default=19080)
    restore.add_argument("--https-port", type=int, default=19443)
    args = parser.parse_args()
    if args.action == "capture":
        capture(args)
    elif args.action == "verify":
        verify(safe_path(args.bundle))
    else:
        restore_drill(args)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, subprocess.CalledProcessError, OSError, ValueError) as error:
        print(f"[prod-backup] ERROR: {error}", file=sys.stderr)
        raise SystemExit(1)
