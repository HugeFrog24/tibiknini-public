#!/usr/bin/env python3
"""Package exact production images and rehearse image promotion and rollback.

Each package contains a tracked Git source snapshot, saved images, their IDs,
and Scout results. A drill uses only those images and an already marked cloned
production bind root; it stops its exact Compose project without deleting data.
"""

import argparse
import json
import os
import secrets
import subprocess
import sys
import tarfile
import time
from datetime import datetime, timezone
from pathlib import Path

from prod_backup import (ROOT, PROJECT, checked_config,
                         digest, gateway, inspect, marked_source, run, safe_path, snapshot,
                         wait_healthy, separate)


MARKER = ".tibiknini-image-package"
FORMAT = "tibiknini-image-package-v1"
ROLES = ("frontend", "nginx", "postgres", "gate")


def fail(message: str) -> None:
    raise RuntimeError(message)


def image_id(tag: str) -> str:
    return subprocess.check_output(["docker", "image", "inspect", "--format", "{{.Id}}", tag],
                                   text=True).strip()


def package(args) -> None:
    output = safe_path(args.output_dir)
    if output.exists() and any(output.iterdir()):
        fail("Image package directory must be absent or empty")
    revision = subprocess.check_output(["git", "rev-parse", "--verify", f"{args.revision}^{{commit}}"],
                                       cwd=ROOT, text=True).strip()
    output.mkdir(parents=True, exist_ok=True, mode=0o700)
    if os.name != "nt":
        output.chmod(0o700)
    (output / MARKER).write_text(FORMAT + "\n", encoding="utf-8")
    logs = output / "logs"
    logs.mkdir()
    source_tar = output / "source.tar"
    run("Archive tracked image sources", ["git", "archive", "--format=tar", "-o", str(source_tar),
                                          revision, "docker-compose.yml", "frontend", "nginx", "postgres"], logs)
    source = output / "source"
    source.mkdir()
    with tarfile.open(source_tar) as archive:
        archive.extractall(source, filter="data")
    prefix = f"tibiknini-release-{revision[:12]}"
    tags = {role: f"{prefix}-{role}:local" for role in ROLES}
    for role, context, dockerfile in (
            ("frontend", source / "frontend", source / "frontend" / "Dockerfile"),
            ("nginx", source, source / "nginx" / "Dockerfile"),
            ("postgres", source, source / "postgres" / "Dockerfile")):
        build = ["docker", "build", "--progress=plain", "-t", tags[role], "-f", str(dockerfile)]
        if role == "nginx":
            build += ["--build-arg", "ENVIRONMENT=prod"]
        run(f"Build {role} release image", build + [str(context)], logs)
        run(f"Scout {role} release image", ["docker", "scout", "cves", "--exit-code",
                                             "--only-severity", "critical,high,medium", tags[role]], logs)
    run("Tag release gate image", ["docker", "tag", "alpine:3.25.0", tags["gate"]], logs)
    run("Scout gate image", ["docker", "scout", "cves", "--exit-code",
                               "--only-severity", "critical,high,medium", tags["gate"]], logs)
    ids = {role: image_id(tags[role]) for role in ROLES}
    images_tar = output / "images.tar"
    run("Save release images", ["docker", "image", "save", "-o", str(images_tar),
                                *(tags[role] for role in ROLES)], logs)
    manifest = {"format": FORMAT, "revision": revision, "created_at": datetime.now(timezone.utc).isoformat(),
                "tags": tags, "image_ids": ids, "source_sha256": digest(source_tar),
                "images_sha256": digest(images_tar)}
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    verify(output, load=True)
    print(f"[prod-release] PASS package {revision[:12]} at {output}", flush=True)


def verify(output: Path, *, load: bool) -> dict:
    if not (output / MARKER).is_file() or (output / MARKER).read_text(encoding="utf-8").strip() != FORMAT:
        fail("Image package marker is missing or different")
    manifest = json.loads((output / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("format") != FORMAT or manifest.get("source_sha256") != digest(output / "source.tar") or \
            manifest.get("images_sha256") != digest(output / "images.tar"):
        fail("Image package checksums differ")
    if load:
        run("Load saved release images", ["docker", "image", "load", "-i", str(output / "images.tar")],
            output / "logs")
    for role in ROLES:
        if image_id(manifest["tags"][role]) != manifest["image_ids"][role]:
            fail(f"Image ID changed for {role}")
    print(f"[prod-release] PASS verified {manifest['revision'][:12]} image IDs and tar checksums", flush=True)
    return manifest


def base_compose(package_dir: Path, manifest: dict) -> bytes:
    with tarfile.open(package_dir / "source.tar") as archive:
        try:
            member = archive.extractfile("docker-compose.yml")
        except KeyError:
            member = None
        if member:
            return member.read()
    # Packages made before the Compose snapshot was included need the exact
    # revision in the local Git checkout. Newly built packages are portable.
    return subprocess.check_output(["git", "show", f"{manifest['revision']}:docker-compose.yml"], cwd=ROOT)


def override_file(path: Path, manifest: dict) -> None:
    tags = manifest["tags"]
    path.write_text("services:\n" +
                    "  nginx:\n    build: !reset null\n    image: " + tags["nginx"] + "\n" +
                    "  frontend:\n    build: !reset null\n    image: " + tags["frontend"] + "\n" +
                    "  presence:\n    build: !reset null\n    image: " + tags["frontend"] + "\n" +
                    "  mail-worker:\n    build: !reset null\n    image: " + tags["frontend"] + "\n" +
                    "  postgres:\n    build: !reset null\n    image: " + tags["postgres"] + "\n" +
                    "  prod-storage-check:\n    image: " + tags["gate"] + "\n" +
                    "  prod-db-check:\n    image: " + tags["gate"] + "\n", encoding="utf-8")


def render_files(package_dir: Path, manifest: dict, output: Path) -> tuple[Path, Path]:
    if output.exists() and any(output.iterdir()):
        fail(f"Rendered deployment directory must be absent or empty: {output}")
    output.mkdir(parents=True, exist_ok=True, mode=0o700)
    if os.name != "nt":
        output.chmod(0o700)
    base, override = output / "docker-compose.yml", output / "release.compose.yml"
    base.write_bytes(base_compose(package_dir, manifest))
    override_file(override, manifest)
    (output / "release-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return base, override


def compose(project: str, base: Path, override: Path) -> list[str]:
    return ["docker", "compose", "-f", str(base), "-f", str(override),
            "-p", project, "--profile", "prod"]


def check_compose(project: str, base: Path, override: Path, manifest: dict, env: dict, logs: Path) -> None:
    config = json.loads(run("Resolve release Compose", compose(project, base, override) + ["config", "--format", "json"],
                            logs, env=env))
    for service, role in (("frontend", "frontend"), ("presence", "frontend"),
                          ("mail-worker", "frontend"), ("nginx", "nginx"), ("postgres", "postgres"),
                          ("prod-storage-check", "gate"), ("prod-db-check", "gate")):
        item = config["services"][service]
        if "build" in item or item.get("image") != manifest["tags"][role]:
            fail(f"{service} would build or pull an unexpected image")


def render(args) -> None:
    package_dir, output = safe_path(args.package), safe_path(args.output_dir)
    separate(package_dir, output)
    manifest = verify(package_dir, load=args.load)
    base, override = render_files(package_dir, manifest, output)
    env = os.environ | {"PROD_DATA_DIR": str(output / "example-data"),
                        "PROD_DB_PASSWORD": "render-check-only", "DOMAIN_NAME": "localhost",
                        "PROD_HTTP_BIND": "127.0.0.1:19089:80", "PROD_HTTPS_BIND": "127.0.0.1:19449:443"}
    check_compose("tibiknini-render-check", base, override, manifest, env, output / "logs")
    print(f"[prod-release] PASS rendered {manifest['revision'][:12]} deployment at {output}", flush=True)


def verify_running(project: str, data: Path, manifest: dict) -> None:
    mounts = {"frontend": {"/config": data / "config", "/var/www/media": data / "media"},
              "presence": {"/config": data / "config"},
              "nginx": {"/etc/nginx/tls": data / "tls", "/var/www/media": data / "media"},
              "postgres": {"/var/lib/postgresql/data": data / "postgres"}}
    for service, role in (("frontend", "frontend"), ("presence", "frontend"),
                          ("nginx", "nginx"), ("postgres", "postgres")):
        container = inspect(project, service, mounts[service])
        if container["Image"] != manifest["image_ids"][role]:
            fail(f"{service} is not running the saved release image")
    wait_healthy(f"{project}-frontend-1")


def drill(args) -> None:
    previous, current, data = (safe_path(args.previous_package), safe_path(args.current_package),
                               safe_path(args.data_dir))
    if not PROJECT.fullmatch(args.project) or len({previous, current, data}) != 3:
        fail("Use distinct packages, a marked clone, and a named throwaway project")
    marked_source(data)
    config = checked_config(data)
    old = verify(previous, load=True)
    new = verify(current, load=True)
    if old["revision"] == new["revision"]:
        fail("Promotion and rollback need two different revisions")
    logs = data / "release-drill-logs"
    logs.mkdir(exist_ok=True)
    env = os.environ | {"PROD_DATA_DIR": str(data), "PROD_DB_PASSWORD": config["POSTGRES_PASSWORD"],
                        "DOMAIN_NAME": args.domain,
                        "PROD_HTTP_BIND": f"127.0.0.1:{args.http_port}:80",
                        "PROD_HTTPS_BIND": f"127.0.0.1:{args.https_port}:443"}
    baseline = None
    started = False
    files = None
    run_dir = data / ("release-drill-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ") +
                      "-" + secrets.token_hex(4))
    try:
        for label, package_dir, manifest in (("previous", previous, old), ("current", current, new),
                                             ("rollback", previous, old), ("current-final", current, new)):
            files = render_files(package_dir, manifest, run_dir / label)
            base, override = files
            check_compose(args.project, base, override, manifest, env, run_dir / label / "logs")
            # A failed Compose up may already have created part of the stack.
            started = True
            run(f"Deploy {label} saved images", compose(args.project, base, override) +
                ["up", "-d", "--no-build", "--pull", "never", "nginx"], logs, env=env)
            verify_running(args.project, data, manifest)
            for attempt in range(90):
                try:
                    status = json.loads(gateway(args.domain, args.https_port, "/setup/status"))
                    if status.get("status") == "complete":
                        break
                except (subprocess.CalledProcessError, ValueError):
                    pass
                time.sleep(2)
            else:
                fail(f"{label} release did not recover its HTTPS setup route")
            counts = snapshot(f"{args.project}-postgres-1", logs, f"{label} database counts")
            if baseline is None:
                baseline = counts
            elif counts != baseline:
                fail(f"Database contents changed during {label} release")
            media = [path for path in (data / "media").rglob("*") if path.is_file()]
            if media:
                selected = min(media, key=lambda path: path.stat().st_size)
                relative = selected.relative_to(data / "media").as_posix()
                if gateway(args.domain, args.https_port, "/media/" + relative) != selected.read_bytes():
                    fail(f"Media changed during {label} release")
            print(f"[prod-release] PASS {label}: exact images, HTTPS, database and media", flush=True)
    finally:
        if started and files:
            run("Stop release drill preserving binds", compose(args.project, *files) + ["down"],
                logs, env=env)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    build = sub.add_parser("package", help="Build, scan, save, load and verify one tracked revision")
    build.add_argument("--revision", required=True)
    build.add_argument("--output-dir", required=True, type=Path)
    check = sub.add_parser("verify", help="Verify saved image tar and loaded image IDs")
    check.add_argument("--package", required=True, type=Path)
    check.add_argument("--load", action="store_true", help="Load the tar before checking image IDs")
    output = sub.add_parser("render", help="Verify a package and render its production Compose files")
    output.add_argument("--package", required=True, type=Path)
    output.add_argument("--output-dir", required=True, type=Path)
    output.add_argument("--load", action="store_true", help="Load the package images before rendering")
    test = sub.add_parser("drill", help="Deploy previous, promote current, roll back, re-promote")
    test.add_argument("--previous-package", required=True, type=Path)
    test.add_argument("--current-package", required=True, type=Path)
    test.add_argument("--data-dir", required=True, type=Path)
    test.add_argument("--project", required=True)
    test.add_argument("--domain", default="localhost")
    test.add_argument("--http-port", type=int, default=19081)
    test.add_argument("--https-port", type=int, default=19444)
    args = parser.parse_args()
    if args.action == "package":
        package(args)
    elif args.action == "verify":
        verify(safe_path(args.package), load=args.load)
    elif args.action == "render":
        render(args)
    else:
        drill(args)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, subprocess.CalledProcessError, OSError, ValueError, tarfile.TarError) as error:
        print(f"[prod-release] ERROR: {error}", file=sys.stderr)
        raise SystemExit(1)
