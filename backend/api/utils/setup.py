import os
import fcntl
import tempfile
from contextlib import contextmanager
from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import DatabaseError, connections
from dotenv import dotenv_values

from core.models import SiteInfo, SMTPSettings


def get_setup_env_path():
    config_dir = getattr(settings, "SETUP_CONFIG_DIR", None)
    return Path(config_dir) / "backend.env" if config_dir else Path(settings.BASE_DIR) / ".env"


@contextmanager
def setup_write_lock():
    """Serialize web setup writes across requests and Django workers."""
    path = get_setup_env_path().parent / ".setup.lock"
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+") as lock_file:
        fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            yield
        finally:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)


def update_setup_env(values):
    """Publish a complete setup config without exposing partial writes to readers."""
    path = get_setup_env_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    lines = path.read_text().splitlines() if path.exists() else []
    keys = set(values)
    lines = [line for line in lines if line.partition("=")[0] not in keys]
    for key, value in values.items():
        if value is not None:
            value = str(value)
            if "\n" in value or "\r" in value:
                raise ValueError(f"Invalid newline in {key}")
            lines.append(f"{key}={value}")
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, prefix=".backend-env-", delete=False) as file:
            temporary = Path(file.name)
            file.write("\n".join(lines) + "\n")
        os.replace(temporary, path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def get_setup_status():
    env_path = get_setup_env_path()
    database_configured = False
    superuser_exists = False
    site_title_set = False
    email_configured = False

    credentials_present = False
    email_skipped = False
    if env_path.exists():
        config = dotenv_values(env_path)
        email_skipped = config.get("EMAIL_SETUP_SKIPPED") == "true"
        required_settings = [
            "POSTGRES_DB",
            "POSTGRES_USER",
            "POSTGRES_PASSWORD",
            "POSTGRES_HOST",
            "POSTGRES_PORT",
        ]
        credentials_present = all(config.get(setting) for setting in required_settings)

    try:
        connection = connections["default"]
        with connection.cursor() as cursor:
            tables = set(connection.introspection.table_names(cursor))
        required_tables = {
            get_user_model()._meta.db_table,
            SiteInfo._meta.db_table,
            SMTPSettings._meta.db_table,
        }
        database_configured = credentials_present and required_tables.issubset(tables)
        if database_configured:
            superuser_exists = (
                get_user_model().objects.filter(is_superuser=True).exists()
            )
            site_info = SiteInfo.objects.first()
            site_title_set = bool(site_info and site_info.site_title)
            smtp_settings = SMTPSettings.objects.first()
            email_configured = email_skipped or bool(
                smtp_settings and smtp_settings.is_configured
            )
    except DatabaseError:
        pass

    return {
        "database_configured": database_configured,
        "superuser_exists": superuser_exists,
        "site_title_set": site_title_set,
        "email_configured": email_configured,
    }
