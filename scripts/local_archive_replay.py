#!/usr/bin/env python3
"""Replay both pinned September archives into isolated bind-mounted PostgreSQL 15 clones.

No source archive is modified and no replay SQL is written to disk. Each run
keeps its PostgreSQL bind directory and private logs for inspection.
"""

import argparse
import hashlib
import re
import secrets
import subprocess
import tarfile
import time
from datetime import datetime, timezone
from pathlib import Path

from build_2024_replay import IMPORTED_ID_TABLES, ROOT, build


SOURCES = (
    ("repo", ROOT / "dumps" / "backup-sql-20240912-1542.sql",
     "bb9336ed4393738abad7a738ce543bf8a04c5ef6f4adb7e3075da2e7816a413b"),
    ("parent", ROOT.parent / "backup-sql-20240912-1542.sql",
     "d27a783e9eea5d0abafe4b2339f93054608f71cb4f6f4efd72ce3ea4dcb6d25f"),
)
EXPECTED_COUNTS = {
    "users_customuser": 3,
    "users_profile": 3,
    "blog_blogpost": 10,
    "blog_tag": 2,
    "blog_blogpost_tags": 2,
    "blog_like": 5,
    "users_follow": 4,
    "core_siteinfo": 1,
    "core_privacypolicy": 1,
    "core_termsofservice": 1,
    "django_content_type": 33,
    "auth_permission": 132,
}
AUTH_TABLES = ('"user"', "account", '"session"', "verification", "auth_legacy_user_map", '"rateLimit"')
MARKER = ".allow-local-archive-replay"
MARKER_VALUE = "tibiknini-local-archive-replay-v1"


def command(label: str, args: list[str], log_dir: Path, *, input_bytes: bytes | None = None) -> str:
    log_path = log_dir / (re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-") + ".log")
    result = subprocess.run(args, input=input_bytes, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, check=False)
    log_path.write_bytes(result.stdout)
    if result.returncode:
        raise RuntimeError(f"{label} failed ({result.returncode}); private details in {log_path}")
    return result.stdout.decode("utf-8", errors="replace").strip()


def query(container: str, database: str, sql: str, logs: Path, label: str) -> str:
    return command(label, ["docker", "exec", container, "psql", "-X", "-v", "ON_ERROR_STOP=1",
                           "-U", "postgres", "-d", database, "-Atc", sql], logs)


def wait_postgres(container: str) -> None:
    for _ in range(60):
        # The entrypoint briefly runs a socket-only server while initializing.
        # TCP readiness distinguishes the final server from that transient one.
        result = subprocess.run(["docker", "exec", container, "pg_isready", "-h", "127.0.0.1",
                                 "-U", "postgres"],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
        if result.returncode == 0:
            return
        time.sleep(1)
    raise RuntimeError("Archive PostgreSQL did not become ready")


def media_members(path: Path) -> set[str]:
    with tarfile.open(path, "r:gz") as archive:
        return {member.name.replace("\\", "/").removeprefix("./").lstrip("/")
                for member in archive.getmembers() if member.isfile()}


def check_media(container: str, database: str, members: set[str], logs: Path, label: str) -> int:
    refs = query(container, database, "SELECT image FROM users_profile WHERE image IS NOT NULL AND image <> '' "
                 "UNION SELECT image FROM blog_blogpost WHERE image IS NOT NULL AND image <> ''",
                 logs, f"{label} media references").splitlines()
    if not refs:
        raise RuntimeError(f"{label}: expected archived media references")
    for ref in refs:
        normalized = ref.replace("\\", "/").lstrip("/")
        if not any(member == normalized or member.endswith("/" + normalized) for member in members):
            raise RuntimeError(f"{label}: an archived media reference is missing from the media tarball")
    return len(refs)


def check_database(container: str, database: str, members: set[str], logs: Path, label: str) -> int:
    for table, expected in EXPECTED_COUNTS.items():
        actual = int(query(container, database, f"SELECT count(*) FROM public.{table}",
                           logs, f"{label} count {table}"))
        if actual != expected:
            raise RuntimeError(f"{label}: {table} count {actual}, expected {expected}")
    for table in AUTH_TABLES:
        if not query(container, database, f"SELECT to_regclass('public.{table}')", logs,
                     f"{label} auth table {table}"):
            raise RuntimeError(f"{label}: missing Better Auth table {table}")
    unvalidated = int(query(container, database,
                            "SELECT count(*) FROM pg_constraint WHERE contype = 'f' AND NOT convalidated",
                            logs, f"{label} foreign keys"))
    if unvalidated:
        raise RuntimeError(f"{label}: {unvalidated} unvalidated foreign keys")
    for table in IMPORTED_ID_TABLES:
        sequence = query(container, database,
                         f"SELECT pg_get_serial_sequence('public.{table}', 'id')",
                         logs, f"{label} sequence name {table}")
        if not sequence:
            raise RuntimeError(f"{label}: missing ID sequence for {table}")
        maximum = int(query(container, database, f"SELECT COALESCE(MAX(id), 0) FROM public.{table}",
                            logs, f"{label} max ID {table}"))
        last_value, is_called = query(container, database, f"SELECT last_value, is_called FROM {sequence}",
                                      logs, f"{label} sequence value {table}").split("|")
        if int(last_value) < maximum or (maximum and is_called != "t"):
            raise RuntimeError(f"{label}: ID sequence is behind {table}")
    return check_media(container, database, members, logs, label)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", required=True, type=Path,
                        help="Absolute bind root outside the checkout; existing roots need the matching marker")
    parser.add_argument("--repo-sql", type=Path, default=SOURCES[0][1])
    parser.add_argument("--parent-sql", type=Path, default=SOURCES[1][1])
    parser.add_argument("--media-archive", type=Path,
                        default=ROOT / "dumps" / "backup-media-20231214-1550.tar.gz")
    args = parser.parse_args()
    if not args.data_dir.is_absolute():
        parser.error("--data-dir must be absolute")
    data_dir = args.data_dir.resolve()
    if data_dir == ROOT or ROOT in data_dir.parents:
        parser.error("Keep archive bind data outside the repository checkout")
    marker = data_dir / MARKER
    if data_dir.exists() and any(data_dir.iterdir()):
        if not marker.is_file() or marker.read_text(encoding="utf-8").strip() != MARKER_VALUE:
            parser.error("Existing archive data root has no matching marker")

    sources = (("repo", args.repo_sql, SOURCES[0][2]),
               ("parent", args.parent_sql, SOURCES[1][2]))
    replays = []
    for label, path, expected_hash in sources:
        if not path.is_file():
            parser.error(f"Missing {label} September SQL archive: {path}")
        original = path.read_bytes()
        actual_hash = hashlib.sha256(original).hexdigest()
        if actual_hash != expected_hash:
            parser.error(f"Unexpected checksum for {label} September SQL archive")
        replays.append((label, actual_hash, build(original)))
    if not args.media_archive.is_file():
        parser.error(f"Missing media archive: {args.media_archive}")
    members = media_members(args.media_archive)

    data_dir.mkdir(parents=True, exist_ok=True)
    marker.write_text(MARKER_VALUE + "\n", encoding="utf-8")
    run_id = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ") + "-" + secrets.token_hex(4)
    run_dir = data_dir / "runs" / run_id
    postgres_dir = run_dir / "postgres"
    logs = run_dir / "logs"
    postgres_dir.mkdir(parents=True)
    logs.mkdir()
    (run_dir / MARKER).write_text(MARKER_VALUE + "\n", encoding="utf-8")

    suffix = secrets.token_hex(4)
    network = f"tibiknini-archive-replay-{suffix}"
    container = f"tibiknini-archive-postgres-{suffix}"
    postgres_image = "tibiknini-archive-replay-postgres"
    check_image = "tibiknini-archive-replay-check"
    password = secrets.token_urlsafe(36)
    auth_secret = secrets.token_urlsafe(48)
    network_created = False
    container_started = False
    print(f"[archive] Bind data and private logs: {run_dir}", flush=True)
    try:
        command("Build PostgreSQL image", ["docker", "build", "-t", postgres_image,
                                           "-f", str(ROOT / "postgres" / "Dockerfile"), str(ROOT)], logs)
        command("Build auth check image", ["docker", "build", "--target", "build", "-t", check_image,
                                           "-f", str(ROOT / "frontend" / "Dockerfile"),
                                           str(ROOT / "frontend")], logs)
        command("Create archive network", ["docker", "network", "create", "--label",
                                           "tibiknini.audit=archive-replay", network], logs)
        network_created = True
        command("Start archive PostgreSQL", ["docker", "run", "--rm", "-d", "--name", container,
                                             "--label", "tibiknini.audit=archive-replay", "--network", network,
                                             "--network-alias", "archive-db", "--mount",
                                             f"type=bind,source={postgres_dir},target=/var/lib/postgresql/data",
                                             "-e", f"POSTGRES_PASSWORD={password}", postgres_image], logs)
        container_started = True
        wait_postgres(container)
        for label, source_hash, replay in replays:
            database = f"replay_{label}"
            command(f"Create {label} database", ["docker", "exec", container, "createdb", "-U", "postgres",
                                                 database], logs)
            command(f"Load {label} archive", ["docker", "exec", "-i", container, "psql", "-X", "-1",
                                              "-q", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", database,
                                              "-f", "/dev/stdin"], logs, input_bytes=replay)
            media_count = check_database(container, database, members, logs, label)
            command(f"Check {label} Better Auth schema", ["docker", "run", "--rm", "--network", network,
                "-e", "POSTGRES_HOST=archive-db", "-e", "POSTGRES_PORT=5432",
                "-e", f"POSTGRES_DB={database}", "-e", "POSTGRES_USER=postgres",
                "-e", f"POSTGRES_PASSWORD={password}", "-e", f"BETTER_AUTH_SECRET={auth_secret}",
                "-e", "SETUP_CONFIG_DIR=/tmp/tibiknini-archive-config", check_image,
                "npm", "run", "auth:schema-check"], logs)
            print(f"[archive] PASS {label}: sha256={source_hash}, users=3, posts=10, "
                  f"media references={media_count}, foreign keys and ID sequences valid", flush=True)
    finally:
        if container_started:
            subprocess.run(["docker", "stop", "--time", "20", container], stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, check=False)
        if network_created:
            subprocess.run(["docker", "network", "rm", network], stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, check=False)
    if container_started:
        control = command("Check PostgreSQL shutdown", ["docker", "run", "--rm", "--mount",
            f"type=bind,source={postgres_dir},target=/data,readonly", "--entrypoint", "pg_controldata",
            postgres_image, "/data"], logs)
        if "Database cluster state:               shut down" not in control:
            raise RuntimeError("Archive PostgreSQL did not shut down cleanly")
    print("[archive] PASS: both September archives replayed; bind data retained", flush=True)


if __name__ == "__main__":
    main()
