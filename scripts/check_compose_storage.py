#!/usr/bin/env python3
"""Check resolved Compose mounts before a production image is published."""

import json
import os
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DATA_ROOT = os.environ.get("PROD_DATA_DIR") or "/srv/tibiknini-data"


def compose(profile: str) -> dict:
    result = subprocess.run(
        ["docker", "compose", "--profile", profile, "config", "--format", "json"],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(result.stdout)


def source(path: str) -> str:
    return os.path.normcase(path.replace("\\", "/").rstrip("/"))


def check_mounts(config: dict, expected: dict[str, dict[str, tuple[str, bool]]]) -> None:
    assert not config.get("volumes"), "Production Compose declares Docker volumes"
    services = config["services"]
    for service, targets in expected.items():
        actual = {mount["target"]: mount for mount in services[service].get("volumes", [])}
        assert set(actual) == set(targets), (service, set(actual), set(targets))
        for target, (suffix, read_only) in targets.items():
            mount = actual[target]
            wanted = DATA_ROOT.rstrip("/\\") + suffix
            assert mount["type"] == "bind", (service, target, mount)
            assert source(mount["source"]) == source(wanted), (service, target, mount["source"])
            assert mount.get("read_only", False) is read_only, (service, target, mount)
            assert mount["bind"]["create_host_path"] is False, (service, target, mount)
    for service in services.values():
        assert all(mount["type"] == "bind" for mount in service.get("volumes", []))


def main() -> None:
    prod = compose("prod")
    check_mounts(prod, {
        "nginx": {"/var/www/media": ("/media", True), "/etc/nginx/tls": ("/tls", True)},
        "frontend": {"/config": ("/config", False), "/var/www/media": ("/media", False)},
        "presence": {"/config": ("/config", False)},
        "mail-worker": {"/config": ("/config", False)},
        "postgres": {"/var/lib/postgresql/data": ("/postgres", False)},
        "prod-storage-check": {"/storage": ("", True)},
    })
    assert prod["services"]["postgres"]["depends_on"]["prod-storage-check"]["condition"] == "service_completed_successfully"
    assert prod["services"]["postgres"]["depends_on"]["prod-db-check"]["condition"] == "service_completed_successfully"
    assert prod["services"]["postgres"]["build"]["dockerfile"] == "postgres/Dockerfile"
    assert prod["services"]["nginx"]["build"]["dockerfile"] == "nginx/Dockerfile"

    legacy = compose("legacy-redis-prod")
    check_mounts(legacy, {
        "redis": {"/data": ("/redis-archive", False)},
        "prod-storage-check": {"/storage": ("", True)},
    })
    assert legacy["services"]["redis"]["depends_on"]["prod-storage-check"]["condition"] == "service_completed_successfully"
    assert legacy["services"]["redis"]["build"]["dockerfile"] == "scripts/redis-archive.Dockerfile"
    assert "prod-db-check" not in legacy["services"]

    dev = compose("dev")
    assert "prod-storage-check" not in dev["services"]
    print("Compose production mounts are explicit bind mounts; dev remains separate")


if __name__ == "__main__":
    main()
