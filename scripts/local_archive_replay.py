#!/usr/bin/env python3
"""Replay both pinned September archives into isolated bind-mounted PostgreSQL 15 clones.

No source archive is modified and no replay SQL is written to disk. Each run
keeps its PostgreSQL bind directory and private logs for inspection.
"""

import argparse
import hashlib
import json
import os
import re
import secrets
import ssl
import subprocess
import tarfile
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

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


def command(label: str, args: list[str], log_dir: Path, *, input_bytes: bytes | None = None,
            env: dict[str, str] | None = None) -> str:
    log_path = log_dir / (re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-") + ".log")
    result = subprocess.run(args, input=input_bytes, env=env, stdout=subprocess.PIPE,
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


def extract_media(archive_path: Path, media_dir: Path) -> None:
    with tarfile.open(archive_path, "r:gz") as archive:
        for member in archive:
            parts = PurePosixPath(member.name).parts
            if not parts or parts[0] != "media" or any(part in ("", ".", "..") for part in parts):
                raise RuntimeError("Media archive has an unexpected path")
            if member.isdir():
                continue
            if not member.isfile() or len(parts) < 2:
                raise RuntimeError("Media archive has an unexpected member type")
            target = media_dir.joinpath(*parts[1:])
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.exists():
                raise RuntimeError("Media archive has a duplicate file path")
            with archive.extractfile(member) as source, target.open("xb") as output:
                while chunk := source.read(1024 * 1024):
                    output.write(chunk)


def create_local_certificate(tls_dir: Path) -> None:
    from datetime import timedelta
    from ipaddress import ip_address
    try:
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        from cryptography.x509.oid import NameOID
    except ImportError as error:
        raise RuntimeError("The optional browser smoke needs Python cryptography") from error
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    now = datetime.now(timezone.utc)
    certificate = (x509.CertificateBuilder()
        .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "localhost")]))
        .issuer_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "localhost")]))
        .public_key(key.public_key()).serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5)).not_valid_after(now + timedelta(days=2))
        .add_extension(x509.SubjectAlternativeName([x509.DNSName("localhost"),
                                                    x509.IPAddress(ip_address("127.0.0.1"))]), critical=False)
        .sign(key, hashes.SHA256()))
    (tls_dir / "privkey.pem").write_bytes(key.private_bytes(serialization.Encoding.PEM,
        serialization.PrivateFormat.TraditionalOpenSSL, serialization.NoEncryption()))
    (tls_dir / "fullchain.pem").write_bytes(certificate.public_bytes(serialization.Encoding.PEM))


def published_port(container: str, internal: str, logs: Path, label: str) -> int:
    address = command(label, ["docker", "port", container, internal], logs)
    match = re.fullmatch(r"127\.0\.0\.1:(\d+)", address)
    if not match:
        raise RuntimeError(f"{label}: expected a loopback-only published port")
    return int(match.group(1))


def wait_https(base: str) -> None:
    context = ssl._create_unverified_context()
    for _ in range(60):
        try:
            with urllib.request.urlopen(base + "/setup", context=context, timeout=3) as response:
                if response.status == 200:
                    return
        except (urllib.error.URLError, TimeoutError):
            pass
        time.sleep(1)
    raise RuntimeError("Production image did not serve the setup page")


def run_browser_smoke(container: str, database: str, password: str, network: str, suffix: str,
                      run_dir: Path, media_archive: Path, logs: Path) -> None:
    config_dir, media_dir = run_dir / "config", run_dir / "media"
    tls_dir, mailpit_dir = run_dir / "tls", run_dir / "mailpit"
    for path in (config_dir, media_dir, tls_dir, mailpit_dir):
        path.mkdir()
    extract_media(media_archive, media_dir)
    create_local_certificate(tls_dir)
    expected = json.loads(query(container, database, "SELECT row_to_json(t) FROM ("
        "SELECT site_title, site_description FROM core_siteinfo ORDER BY id LIMIT 1) t",
        logs, "Browser expected site"))
    admin = json.loads(query(container, database, "SELECT row_to_json(t) FROM ("
        "SELECT username, email FROM users_customuser WHERE is_superuser AND is_active ORDER BY id LIMIT 1) t",
        logs, "Browser expected admin"))
    reader = json.loads(query(container, database, "SELECT row_to_json(t) FROM ("
        "SELECT username, email FROM users_customuser WHERE NOT is_staff AND is_active ORDER BY id LIMIT 1) t",
        logs, "Browser expected reader"))
    post = json.loads(query(container, database, "SELECT row_to_json(t) FROM ("
        "SELECT id, title FROM blog_blogpost WHERE NOT is_draft AND NOT hidden ORDER BY id LIMIT 1) t",
        logs, "Browser expected post"))
    image = query(container, database, "SELECT image FROM users_profile WHERE image <> '' "
                  "ORDER BY id LIMIT 1", logs, "Browser expected image")
    if not expected or not admin or not reader or not post or not image:
        raise RuntimeError("Archived site, admin, reader, public post, or image is missing")

    frontend_image = f"tibiknini-archive-frontend-{suffix}"
    nginx_image = f"tibiknini-archive-nginx-{suffix}"
    command("Build production frontend", ["docker", "build", "-t", frontend_image, "-f",
            str(ROOT / "frontend" / "Dockerfile"), str(ROOT / "frontend")], logs)
    command("Build production gateway", ["docker", "build", "-t", nginx_image,
            "--build-arg", "ENVIRONMENT=prod", "-f", str(ROOT / "nginx" / "Dockerfile"),
            str(ROOT)], logs)
    prefix = f"tibiknini-archive-{suffix}"
    names = {role: f"{prefix}-{role}" for role in ("frontend", "presence", "worker", "mailpit", "nginx")}
    label = ["--label", "tibiknini.audit=archive-replay"]
    db_env = ["-e", "POSTGRES_HOST=archive-db", "-e", "POSTGRES_PORT=5432",
              "-e", f"POSTGRES_DB={database}", "-e", "POSTGRES_USER=postgres",
              "-e", f"POSTGRES_PASSWORD={password}"]
    started: list[str] = []
    def start(role: str, args: list[str]) -> None:
        command(f"Start browser {role}", ["docker", "run", "--rm", "-d", "--name", names[role],
                "--network", network, "--network-alias", role, *label, *args], logs)
        started.append(names[role])
    try:
        start("mailpit", ["-p", "127.0.0.1::8025", "--mount",
            f"type=bind,source={mailpit_dir},target=/data", "-e", "MP_DATABASE=/data/mailpit.db",
            "axllent/mailpit:latest"])
        start("frontend", ["--mount", f"type=bind,source={config_dir},target=/config",
            "--mount", f"type=bind,source={media_dir},target=/var/www/media",
            "-e", "NODE_ENV=production", "-e", "DOMAIN_NAME=localhost", "-e", "SETUP_CONFIG_DIR=/config",
            "-e", "MEDIA_PATH=/var/www/media", *db_env, frontend_image])
        start("presence", ["--mount", f"type=bind,source={config_dir},target=/config",
            "-e", "NODE_ENV=production", "-e", "DOMAIN_NAME=localhost", "-e", "SETUP_CONFIG_DIR=/config",
            frontend_image, "node", "presence/server.mjs"])
        start("worker", ["--mount", f"type=bind,source={config_dir},target=/config",
            "-e", "NODE_ENV=production", "-e", "SETUP_CONFIG_DIR=/config", *db_env,
            frontend_image, "node", "mail/worker.mjs"])
        start("nginx", ["-p", "127.0.0.1::443", "--mount",
            f"type=bind,source={tls_dir},target=/etc/nginx/tls,readonly", "--mount",
            f"type=bind,source={media_dir},target=/var/www/media,readonly", "-e", "SERVER_NAME=localhost",
            nginx_image])
        web_port = published_port(names["nginx"], "443/tcp", logs, "Browser HTTPS port")
        mail_port = published_port(names["mailpit"], "8025/tcp", logs, "Browser Mailpit port")
        base = f"https://localhost:{web_port}"
        wait_https(base)
        browser_env = os.environ | {
            "E2E_ARCHIVE_BASE_URL": base, "E2E_ARCHIVE_MAILPIT_URL": f"http://127.0.0.1:{mail_port}",
            "E2E_ARCHIVE_DATA_DIR": str(run_dir), "E2E_ARCHIVE_PREFIX": prefix,
            "E2E_ARCHIVE_DB_PASSWORD": password, "E2E_ARCHIVE_DB_NAME": database,
            "E2E_ARCHIVE_ADMIN_USERNAME": admin["username"], "E2E_ARCHIVE_ADMIN_EMAIL": admin["email"],
            "E2E_ARCHIVE_READER_USERNAME": reader["username"], "E2E_ARCHIVE_READER_EMAIL": reader["email"],
            "E2E_ARCHIVE_SITE_TITLE": expected["site_title"],
            "E2E_ARCHIVE_SITE_DESCRIPTION": expected["site_description"],
            "E2E_ARCHIVE_POST_ID": str(post["id"]), "E2E_ARCHIVE_POST_TITLE": post["title"],
            "E2E_ARCHIVE_IMAGE": image,
        }
        command("Production browser smoke", ["node", str(ROOT / "scripts" / "e2e_archive_browser.mjs")],
                logs, env=browser_env)
        after = query(container, database,
            "SELECT (SELECT count(*) FROM users_customuser), "
            "(SELECT count(*) FROM blog_blogpost), "
            "(SELECT count(*) FROM core_smtpsettings), "
            "(SELECT count(*) FROM auth_legacy_user_map), "
            "(SELECT captcha_mode FROM core_siteinfo ORDER BY id LIMIT 1)",
            logs, "Browser final clone state")
        if after != "3|10|1|2|none":
            raise RuntimeError("Browser smoke changed archived counts or did not complete recovery")
        print("[archive] PASS: production-image browser smoke on restored site, media, both users and restart",
              flush=True)
    finally:
        for role, name in reversed(list(names.items())):
            if name in started:
                result = subprocess.run(["docker", "logs", name], stdout=subprocess.PIPE,
                                        stderr=subprocess.STDOUT, check=False)
                (logs / f"browser-{role}-container.log").write_bytes(result.stdout)
                subprocess.run(["docker", "stop", "--time", "20", name], stdout=subprocess.DEVNULL,
                               stderr=subprocess.DEVNULL, check=False)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", required=True, type=Path,
                        help="Absolute bind root outside the checkout; existing roots need the matching marker")
    parser.add_argument("--repo-sql", type=Path, default=SOURCES[0][1])
    parser.add_argument("--parent-sql", type=Path, default=SOURCES[1][1])
    parser.add_argument("--media-archive", type=Path,
                        default=ROOT / "dumps" / "backup-media-20231214-1550.tar.gz")
    parser.add_argument("--browser-smoke", action="store_true",
                        help="Also exercise the restored repo clone through production images and a browser")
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
        if args.browser_smoke:
            run_browser_smoke(container, "replay_repo", password, network, suffix,
                              run_dir, args.media_archive, logs)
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
