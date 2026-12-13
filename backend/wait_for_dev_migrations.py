"""Keep the local Celery beat service idle until the web wizard migrates the DB."""

import os
import time
from pathlib import Path

import psycopg
from dotenv import dotenv_values


def database_config():
    config_dir = os.getenv("SETUP_CONFIG_DIR")
    saved = dotenv_values(Path(config_dir) / "backend.env") if config_dir else {}
    return {
        "host": saved.get("POSTGRES_HOST") or os.getenv("POSTGRES_HOST"),
        "port": saved.get("POSTGRES_PORT") or os.getenv("POSTGRES_PORT"),
        "dbname": saved.get("POSTGRES_DB") or os.getenv("POSTGRES_DB"),
        "user": saved.get("POSTGRES_USER") or os.getenv("POSTGRES_USER"),
        "password": saved.get("POSTGRES_PASSWORD") or os.getenv("POSTGRES_PASSWORD"),
        "connect_timeout": 2,
    }


print("Waiting for the web setup wizard to create Celery beat tables.", flush=True)
while True:
    try:
        with psycopg.connect(**database_config()) as connection:
            with connection.cursor() as cursor:
                cursor.execute("SELECT to_regclass('public.django_celery_beat_periodictask')")
                if cursor.fetchone()[0] is not None:
                    break
    except psycopg.Error:
        pass
    time.sleep(3)

print("Celery beat tables are ready.", flush=True)
