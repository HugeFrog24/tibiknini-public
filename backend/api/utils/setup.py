import os
from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import DatabaseError, connections
from dotenv import load_dotenv

from core.models import SiteInfo, SMTPSettings


def get_setup_env_path():
    config_dir = getattr(settings, "SETUP_CONFIG_DIR", None)
    return Path(config_dir) / "backend.env" if config_dir else Path(settings.BASE_DIR) / ".env"


def get_setup_status():
    env_path = get_setup_env_path()
    database_configured = False
    superuser_exists = False
    site_title_set = False
    email_configured = False

    credentials_present = False
    if env_path.exists():
        load_dotenv(env_path, override=True)
        required_settings = [
            "POSTGRES_DB",
            "POSTGRES_USER",
            "POSTGRES_PASSWORD",
            "POSTGRES_HOST",
            "POSTGRES_PORT",
        ]
        credentials_present = all(os.getenv(setting) for setting in required_settings)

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
            email_configured = bool(
                smtp_settings
                and smtp_settings.is_configured
            )
    except DatabaseError:
        pass

    return {
        "database_configured": database_configured,
        "superuser_exists": superuser_exists,
        "site_title_set": site_title_set,
        "email_configured": email_configured,
    }
