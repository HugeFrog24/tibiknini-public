#!/usr/bin/env python3
"""Back up a marked local-release installation and restore it into a second bind root.

This is a disposable current-schema rehearsal. It retains the private backup
bundle and both bind roots, and never invokes Compose with -v.
"""

import argparse
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path
from http.cookiejar import CookieJar

from local_release import ROOT, verify_container, wait_ready


PROJECT = re.compile(r"tibiknini-local-release(?:-[a-z0-9]+)?\Z")
BACKUP_MARKER = ".allow-current-backup-rehearsal"
BACKUP_MARKER_VALUE = "tibiknini-current-backup-rehearsal-v1"


def command(label: str, args: list[str], logs: Path, *, env: dict[str, str] | None = None,
            input_bytes: bytes | None = None) -> str:
    path = logs / (re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-") + ".log")
    result = subprocess.run(args, cwd=ROOT, env=env, input=input_bytes,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, check=False)
    path.write_bytes(result.stdout)
    if result.returncode:
        raise RuntimeError(f"{label} failed ({result.returncode}); private details in {path}")
    return result.stdout.decode("utf-8", errors="replace").strip()


def compose_args(root: Path, project: str) -> list[str]:
    return ["docker", "compose", "-f", str(ROOT / "docker-compose.yml"),
            "-f", str(root / "local-release.compose.yml"), "-p", project, "--profile", "dev"]


def compose_env(root: Path, web: int, app: int, mail: int) -> dict[str, str]:
    return os.environ | {"DEV_DATA_DIR": str(root), "DEV_WEB_PORT": str(web),
                         "DEV_APP_PORT": str(app), "DEV_MAIL_PORT": str(mail)}


def wait_healthy(container: str) -> None:
    for _ in range(90):
        result = subprocess.run(["docker", "inspect", "--format", "{{json .State.Health.Status}}",
                                 container], capture_output=True, text=True, check=False)
        if result.returncode == 0 and result.stdout.strip() == '"healthy"':
            return
        time.sleep(2)
    raise RuntimeError(f"{container} did not become healthy")


def query(container: str, sql: str, logs: Path, label: str) -> str:
    return command(label, ["docker", "exec", container, "psql", "-X", "-v", "ON_ERROR_STOP=1",
                           "-U", "tibiknini_dev", "-d", "tibiknini_dev", "-Atc", sql], logs)


def http(opener, base: str, path: str, body: dict | None = None) -> tuple[int, bytes]:
    payload = None if body is None else json.dumps(body).encode("utf-8")
    headers = {"Origin": base}
    if payload is not None:
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(base + path, data=payload, headers=headers,
                                     method="POST" if payload is not None else "GET")
    try:
        with opener.open(request, timeout=30) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()


def login(opener, base: str, username: str, password: str) -> None:
    code, _ = http(opener, base, "/api/better-auth/sign-in/username",
                   {"username": username, "password": password})
    if code != 200:
        raise RuntimeError(f"Disposable account login failed ({code})")


def account(opener, base: str, username: str) -> None:
    code, body = http(opener, base, "/account/me")
    if code != 200:
        raise RuntimeError(f"Restored account session failed ({code})")
    data = json.loads(body)
    if data.get("username") != username or data.get("is_staff") is not False:
        raise RuntimeError("Restored account identity or role changed")


def safe_copy_tree(source: Path, destination: Path, *, exclude: set[str] = frozenset()) -> None:
    destination.mkdir(parents=True, exist_ok=True)
    for path in source.rglob("*"):
        if path.is_symlink():
            raise RuntimeError("Backup source contains a symlink")
        relative = path.relative_to(source)
        if relative.as_posix() in exclude:
            continue
        target = destination / relative
        if path.is_dir():
            target.mkdir(parents=True, exist_ok=True)
        elif path.is_file():
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.exists():
                raise RuntimeError("Backup destination already contains a file")
            shutil.copy2(path, target)
        else:
            raise RuntimeError("Backup source contains an unsupported file type")


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while chunk := source.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def snapshot(container: str, logs: Path, label: str) -> dict:
    result = query(container, "SELECT row_to_json(t) FROM (SELECT "
        "(SELECT count(*) FROM users_customuser) AS users, "
        "(SELECT count(*) FROM users_profile) AS profiles, "
        "(SELECT count(*) FROM blog_blogpost) AS posts, "
        "(SELECT count(*) FROM auth_legacy_user_map) AS auth_maps, "
        "(SELECT count(*) FROM core_smtpsettings) AS smtp, "
        "(SELECT site_title FROM core_siteinfo ORDER BY id LIMIT 1) AS site_title) t",
        logs, label)
    return json.loads(result)


def fixture(container: str, tag: str, password: str, logs: Path) -> dict:
    command("Copy fixture helper", ["docker", "cp", str(ROOT / "scripts" / "e2e_fixture.mjs"),
                                    f"{container}:/app/e2e_fixture.mjs"], logs)
    users = [{"role": role, "username": f"e2e{role[:3]}{tag}",
              "email": f"e2e-{role}-{tag}@example.test", "password": password}
             for role in ("reader", "author")]
    output = command("Seed current-schema writes", ["docker", "exec", "-i", container,
                                                    "node", "/app/e2e_fixture.mjs"], logs,
                     input_bytes=json.dumps({"action": "create", "tag": tag, "users": users}).encode())
    record = next((line[9:] for line in output.splitlines() if line.startswith("E2E_JSON=")), None)
    if not record:
        raise RuntimeError("Fixture helper did not return its post ID")
    return json.loads(record)


def verify_bundle(bundle: Path, manifest: dict) -> None:
    if manifest.get("format") != BACKUP_MARKER_VALUE:
        raise RuntimeError("Backup manifest format changed")
    expected = manifest["files"]
    actual = {path.relative_to(bundle).as_posix(): sha256(path) for path in bundle.rglob("*")
              if path.is_file()}
    if actual != expected:
        raise RuntimeError("Backup bundle checksum mismatch")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-data-dir", required=True, type=Path)
    parser.add_argument("--source-project", required=True)
    parser.add_argument("--backup-dir", required=True, type=Path)
    parser.add_argument("--restore-data-dir", required=True, type=Path)
    parser.add_argument("--restore-project", required=True)
    parser.add_argument("--source-web-port", type=int, default=18700)
    parser.add_argument("--source-app-port", type=int, default=18701)
    parser.add_argument("--source-mail-port", type=int, default=18702)
    parser.add_argument("--restore-web-port", type=int, default=18800)
    parser.add_argument("--restore-app-port", type=int, default=18801)
    parser.add_argument("--restore-mail-port", type=int, default=18802)
    parser.add_argument("--restore-db-port", type=int, default=18803)
    args = parser.parse_args()
    if not all(PROJECT.fullmatch(value) for value in (args.source_project, args.restore_project)) or \
            args.source_project == args.restore_project:
        parser.error("Use two distinct local-release project names")
    roots = [args.source_data_dir, args.backup_dir, args.restore_data_dir]
    if not all(path.is_absolute() for path in roots):
        parser.error("Every data path must be absolute")
    source, backup, restored = [path.resolve() for path in roots]
    if any(path == ROOT or ROOT in path.parents for path in (source, backup, restored)):
        parser.error("Keep all bind and backup data outside the checkout")
    if any(a == b or a in b.parents or b in a.parents for i, a in enumerate((source, backup, restored))
           for b in (source, backup, restored)[i + 1:]):
        parser.error("Source, backup and restore roots must be separate")
    marker = source / "config" / ".allow-local-release"
    if not marker.is_file() or marker.read_text(encoding="utf-8").strip() != args.source_project:
        parser.error("Source is not the selected marked local-release root")
    if not (source / "local-release.compose.yml").is_file():
        parser.error("Source local-release Compose override is missing")
    for path in (backup, restored):
        if path.exists() and any(path.iterdir()):
            parser.error(f"Destination must be absent or empty: {path}")
    backup.mkdir(parents=True, exist_ok=True)
    logs = backup / "logs"
    logs.mkdir()
    (backup / BACKUP_MARKER).write_text(BACKUP_MARKER_VALUE + "\n", encoding="utf-8")
    bundle = backup / "bundle"
    bundle.mkdir()
    source_compose = compose_args(source, args.source_project)
    source_env = compose_env(source, args.source_web_port, args.source_app_port, args.source_mail_port)
    source_base = f"http://127.0.0.1:{args.source_web_port}"
    source_pg = f"{args.source_project}-postgres-dev-1"
    source_frontend = f"{args.source_project}-frontend-dev-1"
    source_started = False
    target_started = False
    target_compose: list[str] = []
    target_env: dict[str, str] = {}
    print(f"[backup] Private bundle and logs: {backup}", flush=True)
    try:
        command("Start marked source", source_compose + ["up", "-d"], logs, env=source_env)
        source_started = True
        verify_container(args.source_project, "postgres-dev", source, "/var/lib/postgresql/data", "postgres")
        verify_container(args.source_project, "frontend-dev", source, "/config", "config")
        if wait_ready(source_base)["status"] != "complete":
            raise RuntimeError("Source installation is not configured")
        tag = secrets.token_hex(5)
        test_password = secrets.token_urlsafe(24) + "A9!"
        record = fixture(source_frontend, tag, test_password, logs)
        reader = f"e2erea{tag}"
        media_path = f"profile_pics/backup-{tag}.jpg"
        source_image = ROOT / "scripts" / "fixtures" / "editor-cover.jpg"
        destination_image = source / "media" / media_path
        destination_image.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source_image, destination_image)
        query(source_pg, "UPDATE users_profile SET image = '" + media_path + "' WHERE user_id = "
              "(SELECT id FROM users_customuser WHERE username = '" + reader + "')",
              logs, "Link backed-up profile image")
        query(source_pg, 'DELETE FROM public."rateLimit" WHERE key LIKE \'%/sign-in/username\'',
              logs, "Reset disposable login allowance")
        source_jar = CookieJar()
        source_client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(source_jar))
        login(source_client, source_base, reader, test_password)
        account(source_client, source_base, reader)
        if http(source_client, source_base, f"/media/{media_path}")[1] != source_image.read_bytes():
            raise RuntimeError("Source media route did not serve its profile image")
        before = snapshot(source_pg, logs, "Source current-schema counts")
        if before["users"] < 3 or before["posts"] < 1 or before["auth_maps"] < 1:
            raise RuntimeError("Source fixture did not establish current-schema writes")

        # Stop all application writes, keeping PostgreSQL online for a portable logical dump.
        command("Quiesce source writes", source_compose + ["stop", "nginx-dev", "frontend-dev",
                                                   "presence-dev", "mail-worker-dev"], logs, env=source_env)
        dump = bundle / "database.dump"
        with dump.open("xb") as output, (logs / "pg-dump.log").open("wb") as stderr:
            result = subprocess.run(["docker", "exec", source_pg, "pg_dump", "-Fc", "-U",
                                     "tibiknini_dev", "-d", "tibiknini_dev"],
                                    stdout=output, stderr=stderr, check=False)
        if result.returncode or dump.stat().st_size == 0:
            raise RuntimeError("pg_dump failed; private details in pg-dump.log")
        safe_copy_tree(source / "config", bundle / "config", exclude={".allow-local-release"})
        safe_copy_tree(source / "media", bundle / "media")
        manifest = {"format": BACKUP_MARKER_VALUE, "source_project": args.source_project,
                    "counts": before, "fixture": {"reader": reader, "post_id": record["post_id"],
                                                    "media": media_path},
                    "files": {path.relative_to(bundle).as_posix(): sha256(path)
                              for path in bundle.rglob("*") if path.is_file()}}
        (backup / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        verify_bundle(bundle, manifest)
        command("Stop source, retaining binds", source_compose + ["down"], logs, env=source_env)
        source_started = False
        print("[backup] PASS: current-schema bundle created and checksummed", flush=True)

        restored.mkdir(parents=True, exist_ok=True)
        for name in ("config", "media", "postgres", "mailpit", "logs", "audit"):
            (restored / name).mkdir()
        safe_copy_tree(bundle / "config", restored / "config")
        safe_copy_tree(bundle / "media", restored / "media")
        (restored / "config" / ".allow-local-release").write_text(args.restore_project + "\n", encoding="utf-8")
        (restored / "local-release.compose.yml").write_text(
            "services:\n  postgres-dev:\n    ports:\n" +
            f"      - '127.0.0.1:{args.restore_db_port}:5432'\n", encoding="utf-8")
        target_compose = compose_args(restored, args.restore_project)
        target_env = compose_env(restored, args.restore_web_port, args.restore_app_port,
                                 args.restore_mail_port)
        command("Start empty restore PostgreSQL", target_compose + ["up", "-d", "postgres-dev"],
                logs, env=target_env)
        target_started = True
        target_pg = f"{args.restore_project}-postgres-dev-1"
        wait_healthy(target_pg)
        verify_container(args.restore_project, "postgres-dev", restored,
                         "/var/lib/postgresql/data", "postgres")
        verify_bundle(bundle, manifest)
        with dump.open("rb") as source_dump, (logs / "pg-restore.log").open("wb") as restore_log:
            result = subprocess.run(["docker", "exec", "-i", target_pg, "pg_restore", "-U",
                                     "tibiknini_dev", "-d", "tibiknini_dev", "--single-transaction",
                                     "--no-owner", "--no-acl"], stdin=source_dump,
                                    stdout=restore_log, stderr=subprocess.STDOUT, check=False)
        if result.returncode:
            raise RuntimeError("pg_restore failed; private details in pg-restore.log")
        target_counts = snapshot(target_pg, logs, "Restored current-schema counts")
        if target_counts != before:
            raise RuntimeError("Restored current-schema counts differ from source")
        if query(target_pg, "SELECT image FROM users_profile WHERE user_id = "
                 "(SELECT id FROM users_customuser WHERE username = '" + reader + "')",
                 logs, "Restored profile image path") != media_path:
            raise RuntimeError("Restored profile image relation changed")
        command("Start restored stack", target_compose + ["up", "-d"], logs, env=target_env)
        verify_container(args.restore_project, "frontend-dev", restored, "/config", "config")
        verify_container(args.restore_project, "nginx-dev", restored, "/var/www/media", "media")
        target_base = f"http://127.0.0.1:{args.restore_web_port}"
        if wait_ready(target_base)["status"] != "complete":
            raise RuntimeError("Restored setup did not remain complete")
        if http(source_client, target_base, "/account/me")[0] != 200:
            raise RuntimeError("Source session did not survive logical restore")
        account(source_client, target_base, reader)
        restored_jar = CookieJar()
        restored_client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(restored_jar))
        login(restored_client, target_base, reader, test_password)
        account(restored_client, target_base, reader)
        post_path = f"/blog/posts/{record['post_id']}/e2e-permission-post-{tag}"
        post_code, post_body = http(restored_client, target_base, post_path)
        if post_code != 200 or f"E2E permission post {tag}".encode() not in post_body:
            raise RuntimeError("Restored post did not load")
        media_code, media_body = http(restored_client, target_base, f"/media/{media_path}")
        if media_code != 200 or media_body != source_image.read_bytes():
            raise RuntimeError("Restored profile image did not match backup")
        command("Restored Better Auth schema", ["docker", "exec",
                f"{args.restore_project}-frontend-dev-1", "npm", "run", "auth:schema-check"], logs)
        command("Restart restored PostgreSQL", ["docker", "restart", "--time", "120", target_pg], logs)
        wait_healthy(target_pg)
        command("Restart restored frontend", ["docker", "restart", "--time", "30",
                                               f"{args.restore_project}-frontend-dev-1"], logs)
        wait_healthy(f"{args.restore_project}-frontend-dev-1")
        if wait_ready(target_base)["status"] != "complete":
            raise RuntimeError("Restored setup changed after restart")
        account(restored_client, target_base, reader)
        if http(restored_client, target_base, post_path)[0] != 200 or \
                http(restored_client, target_base, f"/media/{media_path}")[0] != 200:
            raise RuntimeError("Restored content did not survive restart")
        print("[backup] PASS: restored users, posts, media, session, schema and restart", flush=True)
    finally:
        for label, args_list, env in (("Restore", target_compose, target_env),
                                      ("Source", source_compose, source_env)):
            if (label == "Restore" and target_started) or (label == "Source" and source_started):
                result = subprocess.run(args_list + ["down"], cwd=ROOT, env=env,
                                        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, check=False)
                (logs / f"stop-{label.lower()}-preserving-binds.log").write_bytes(result.stdout)


if __name__ == "__main__":
    main()
