#!/usr/bin/env python3
"""Run the offline release gates on one marked, bind-mounted Compose project.

No database or bind directory is deleted. A failed run leaves its data for review.
"""

import argparse
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PROBES = [
    "e2e_comment_read_matrix.mjs",
    "e2e_comment_write_matrix.mjs",
    "e2e_comment_browser.mjs",
    "e2e_report_matrix.mjs",
    "e2e_report_browser.mjs",
    "e2e_moderation_matrix.mjs",
    "e2e_moderation_browser.mjs",
    "e2e_notifications_matrix.mjs",
    "e2e_notifications_browser.mjs",
    "e2e_profile_follow_matrix.mjs",
    "e2e_profile_follow_browser.mjs",
    "e2e_post_editor_media.mjs",
    "e2e_admin_content_browser.mjs",
    "e2e_admin_users_browser.mjs",
    "e2e_post_race_matrix.mjs",
    "e2e_like_race_matrix.mjs",
    "e2e_auth_rate_limit.mjs",
    "e2e_reflow_320.mjs",
]
CONTAINER_PROBES = {
    "account-deletion.integration.mjs": ("ACCOUNT_DELETE_TEST", r"^del(victim|survivor)[0-9a-f]{10}$"),
    "presence.integration.mjs": ("PRESENCE_TEST", r"^presence(alice|bob)[0-9a-f]{10}$"),
}
PROBES.extend(CONTAINER_PROBES)


def command(label, args, *, cwd=ROOT, env=None, log_dir=None):
    print(f"[release] {label}", flush=True)
    log_path = log_dir / (re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-") + ".log")
    with log_path.open("w", encoding="utf-8") as log:
        result = subprocess.run(args, cwd=cwd, env=env, stdout=log, stderr=subprocess.STDOUT,
                                text=True, errors="replace", check=False)
    if result.returncode:
        tail = log_path.read_text(encoding="utf-8", errors="replace").splitlines()[-35:]
        print("\n".join(tail), file=sys.stderr, flush=True)
        raise RuntimeError(f"{label} failed ({result.returncode}); see {log_path}")
    return log_path


def docker_json(*args):
    return json.loads(subprocess.check_output(["docker", *args], text=True))


def verify_container(project, service, data_dir, destination, source):
    name = f"{project}-{service}-1"
    containers = docker_json("inspect", name)
    assert len(containers) == 1, name
    container = containers[0]
    labels = container["Config"]["Labels"]
    assert labels["com.docker.compose.project"] == project, name
    assert labels["com.docker.compose.service"] == service, name
    assert container["State"]["Running"], name
    mount = next(item for item in container["Mounts"] if item["Destination"] == destination)
    assert mount["Type"] == "bind", name
    assert Path(mount["Source"]).resolve() == (data_dir / source).resolve(), name


def verify_existing_project(project, data_dir):
    names = subprocess.check_output(
        ["docker", "ps", "-a", "--filter", f"label=com.docker.compose.project={project}",
         "--format", "{{.Names}}"], text=True).splitlines()
    for name in names:
        container = docker_json("inspect", name)[0]
        for mount in container["Mounts"]:
            if mount["Type"] == "bind":
                source = Path(mount["Source"]).resolve()
                assert source == data_dir or data_dir in source.parents, (
                    f"Existing {project} container {name} uses a different bind directory: {source}")


def request(base, path, body=None):
    payload = None if body is None else json.dumps(body).encode()
    headers = {"Origin": base}
    if payload is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(base + path, data=payload, headers=headers,
                                 method="POST" if payload is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=15) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        body = error.read().decode(errors="replace")
        try:
            return error.code, json.loads(body)
        except ValueError:
            return error.code, body[:300]


def wait_ready(base):
    for _ in range(90):
        try:
            status, state = request(base, "/setup/status")
            if status in (200, 503) and isinstance(state, dict) and state.get("status") in ("complete", "incomplete"):
                return state
        except (OSError, ValueError):
            pass
        time.sleep(2)
    raise RuntimeError("Gateway/setup did not become ready")


def setup(base):
    state = wait_ready(base)
    if not state["database_configured"]:
        status, state = request(base, "/setup/database", {
            "db_host": "postgres-dev", "db_port": 5432, "db_name": "tibiknini_dev",
            "db_user": "tibiknini_dev", "db_password": "dev-only-password",
        })
        assert status == 200, ("database setup", status, state)
    if not state["superuser_exists"]:
        password = secrets.token_urlsafe(26) + "A9!"
        status, state = request(base, "/setup/admin", {
            "admin_username": "localrelease", "admin_email": "localrelease@example.test",
            "admin_password": password, "admin_password2": password,
        })
        assert status == 200, ("admin setup", status, state)
    if not state["site_title_set"]:
        status, state = request(base, "/setup/site", {
            "site_title": "Local Release Test", "site_description": "Disposable release checks",
            "captcha_mode": "none", "recaptcha_site_key": "", "recaptcha_secret_key": "",
        })
        assert status == 200, ("site setup", status, state)
    if not state["email_configured"]:
        status, state = request(base, "/setup/email", {
            "host": "mailpit-dev", "port": 1025, "username": "", "password": "",
            "from_email": "localrelease@example.test", "use_tls": False,
        })
        assert status == 200, ("email setup", status, state)
    assert state["status"] == "complete", state


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", required=True, type=Path, help="New or already marked absolute bind-data directory")
    parser.add_argument("--project", default="tibiknini-local-release")
    parser.add_argument("--web-port", type=int, default=18100)
    parser.add_argument("--app-port", type=int, default=18101)
    parser.add_argument("--mail-port", type=int, default=18102)
    parser.add_argument("--db-port", type=int, default=18103)
    parser.add_argument("--probes-only", action="store_true", help="Reuse built images and setup during probe debugging")
    parser.add_argument("--archive-replay", action="store_true",
                        help="Also replay both pinned September SQL archives into isolated bind-mounted clones")
    parser.add_argument("--archive-browser", action="store_true",
                        help="Replay the September archives and run a production-image browser smoke on the repo clone")
    parser.add_argument("--probe", action="append", choices=PROBES, help="Run only the named probe; repeat as needed")
    parser.add_argument("--keep-running", action="store_true", help="Leave this marked stack up for debugging")
    args = parser.parse_args()
    if not re.fullmatch(r"tibiknini-local-release(?:-[a-z0-9]+)?", args.project):
        parser.error("Project name must identify a local-release stack")
    if not args.data_dir.is_absolute():
        parser.error("--data-dir must be absolute")
    data_dir = args.data_dir.resolve()
    if data_dir == ROOT or ROOT in data_dir.parents:
        parser.error("Keep bind data outside the repository checkout")
    marker = data_dir / "config" / ".allow-local-release"
    if data_dir.exists() and any(data_dir.iterdir()):
        if not marker.is_file() or marker.read_text(encoding="utf-8").strip() != args.project:
            parser.error("Existing data directory has no matching local-release marker")
    for name in ("config", "media", "postgres", "mailpit", "logs", "audit"):
        (data_dir / name).mkdir(parents=True, exist_ok=True)
    marker.write_text(args.project + "\n", encoding="utf-8")
    logs = data_dir / "logs"
    verify_existing_project(args.project, data_dir)
    override = data_dir / "local-release.compose.yml"
    override.write_text("services:\n  postgres-dev:\n    ports:\n" +
                        f"      - '127.0.0.1:{args.db_port}:5432'\n", encoding="utf-8")
    env = os.environ.copy()
    env.update(DEV_DATA_DIR=str(data_dir), DEV_WEB_PORT=str(args.web_port),
               DEV_APP_PORT=str(args.app_port), DEV_MAIL_PORT=str(args.mail_port))
    compose = ["docker", "compose", "-f", str(ROOT / "docker-compose.yml"),
               "-f", str(override), "-p", args.project, "--profile", "dev"]
    base = f"http://127.0.0.1:{args.web_port}"
    image = args.project + "-build"
    started = False
    try:
        command("Compose bind mounts", [sys.executable, "scripts/check_compose_storage.py"], env=env, log_dir=logs)
        command("Compose config", compose + ["config", "--quiet"], env=env, log_dir=logs)
        if not args.probes_only:
            command("Frontend build image", ["docker", "build", "--target", "build", "-t", image,
                                             "-f", "frontend/Dockerfile", "frontend"], log_dir=logs)
            for label, script in (("Typecheck", "typecheck"), ("Permission tests", "test:permissions"),
                                  ("Password tests", "test:password")):
                command(label, ["docker", "run", "--rm", image, "npm", "run", script], log_dir=logs)
            command("Frontend production build", ["docker", "build", "-t", args.project + "-frontend",
                                                    "-f", "frontend/Dockerfile", "frontend"], log_dir=logs)
            for name, dockerfile in (("nginx", "nginx/Dockerfile"),
                                     ("postgres", "postgres/Dockerfile"),
                                     ("redis-audit", "scripts/redis-audit.Dockerfile")):
                command(f"Build {name} image", ["docker", "build", "-t", args.project + "-" + name,
                                                "-f", dockerfile, "."], log_dir=logs)
            command("Full npm audit", ["docker", "run", "--rm", image, "npm", "audit",
                                       "--audit-level=moderate"], log_dir=logs)
            command("Production npm audit", ["docker", "run", "--rm", image, "npm", "audit",
                                             "--omit=dev", "--audit-level=moderate"], log_dir=logs)
            shutil.copyfile(ROOT / "scripts" / "redis-audit-requirements.txt",
                            data_dir / "audit" / "redis-audit-requirements.txt")
            command("Redis Python audit", ["docker", "run", "--rm", "-v",
                                           f"{data_dir / 'audit'}:/audit:ro", "python:3.13-alpine",
                                           "sh", "-ec", "python -m pip install --quiet pip-audit && "
                                           "python -m pip_audit -r /audit/redis-audit-requirements.txt "
                                           "--no-deps --disable-pip"], log_dir=logs)
            for name in ("frontend", "nginx", "postgres", "redis-audit"):
                command(f"Scout {name} image", ["docker", "scout", "cves", "--exit-code",
                                                "--only-severity", "critical,high,medium",
                                                "local://" + args.project + "-" + name], log_dir=logs)
        started = True
        command("Start disposable dev stack", compose + ["up", "-d"] + ([] if args.probes_only else ["--build"]), env=env, log_dir=logs)
        verify_container(args.project, "postgres-dev", data_dir, "/var/lib/postgresql/data", "postgres")
        verify_container(args.project, "frontend-dev", data_dir, "/config", "config")
        verify_container(args.project, "nginx-dev", data_dir, "/var/www/media", "media")
        verify_container(args.project, "presence-dev", data_dir, "/config", "config")
        verify_container(args.project, "mail-worker-dev", data_dir, "/config", "config")
        verify_container(args.project, "mailpit-dev", data_dir, "/data", "mailpit")
        reflow_env = env | {
            "E2E_BASE_URL": base, "E2E_REFLOW_PROJECT": args.project,
            "E2E_REFLOW_DATA_DIR": str(data_dir),
            "E2E_FIXTURE_CONTAINER": f"{args.project}-frontend-dev-1",
        }
        if not wait_ready(base)["database_configured"]:
            command("Fresh setup 320px reflow", ["node", str(ROOT / "scripts" / "e2e_reflow_320.mjs"), "--setup"],
                    env=reflow_env, log_dir=logs)
        print("[release] Complete web setup through setup routes", flush=True)
        setup(base)
        command("Better Auth schema check", ["docker", "exec", f"{args.project}-frontend-dev-1",
                                             "npm", "run", "auth:schema-check"], log_dir=logs)
        probe_env = env | {
            "E2E_BASE_URL": base, "E2E_FIXTURE_CONTAINER": f"{args.project}-frontend-dev-1",
            "E2E_POSTGRES_CONTAINER": f"{args.project}-postgres-dev-1",
            "E2E_MAILPIT_URL": f"http://127.0.0.1:{args.mail_port}",
            "E2E_DB_NAME": "tibiknini_dev", "E2E_DB_USER": "tibiknini_dev",
            "E2E_DB_HOST": "127.0.0.1", "E2E_DB_PORT": str(args.db_port),
            "E2E_DB_PASSWORD": "dev-only-password", "E2E_RELEASE_PROJECT": args.project,
            "E2E_RELEASE_DATA_DIR": str(data_dir),
            "E2E_RATE_LIMIT_PROJECT": args.project, "E2E_RATE_LIMIT_DATA_DIR": str(data_dir),
            "E2E_RATE_LIMIT_MODE": "dev",
            "E2E_REFLOW_PROJECT": args.project, "E2E_REFLOW_DATA_DIR": str(data_dir),
        }
        for probe in (args.probe or PROBES):
            # Each suite starts with its own login allowance on this disposable IP.
            command("Reset disposable login bucket", ["docker", "exec", f"{args.project}-postgres-dev-1",
                "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", "tibiknini_dev", "-d", "tibiknini_dev",
                "-c", "DELETE FROM public.\"rateLimit\" WHERE key LIKE '%/sign-in/username'"], log_dir=logs)
            if probe in CONTAINER_PROBES:
                flag, username_pattern = CONTAINER_PROBES[probe]
                try:
                    command(probe, ["docker", "exec", "-e", f"{flag}=1",
                                    f"{args.project}-frontend-dev-1", "node", f"tests/{probe}"],
                            env=probe_env, log_dir=logs)
                finally:
                    cleanup_sql = ("DO $$ BEGIN IF EXISTS (SELECT 1 FROM users_customuser "
                                   f"WHERE username ~ '{username_pattern}') OR EXISTS "
                                   "(SELECT 1 FROM public.\"user\" WHERE email ~ "
                                   f"'{username_pattern.removesuffix('$')}@example[.]test$') THEN "
                                   "RAISE EXCEPTION 'Integration probe fixture users remain'; "
                                   "END IF; END $$;")
                    command(f"{probe} fixture cleanup", ["docker", "exec", f"{args.project}-postgres-dev-1",
                            "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", "tibiknini_dev", "-d", "tibiknini_dev",
                            "-c", cleanup_sql], log_dir=logs)
            else:
                command(probe, ["node", str(ROOT / "scripts" / probe)], env=probe_env, log_dir=logs)
        scope = "selected probes" if args.probes_only or args.probe else "all local gates"
    finally:
        if started:
            command("Capture disposable stack logs", compose + ["logs", "--no-color", "--tail", "250"],
                    env=env, log_dir=logs)
            if not args.keep_running:
                command("Stop disposable stack, preserving bind data", compose + ["down"], env=env, log_dir=logs)
    if args.archive_replay or args.archive_browser:
        replay = [sys.executable, str(ROOT / "scripts" / "local_archive_replay.py"),
                  "--data-dir", str(data_dir / "archive-replay")]
        if args.archive_browser:
            replay.append("--browser-smoke")
        command("September archive replay", replay, log_dir=logs)
    print(f"[release] PASS: {scope}; logs in {logs}", flush=True)


if __name__ == "__main__":
    main()
