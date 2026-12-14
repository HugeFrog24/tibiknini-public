#!/usr/bin/env python3
"""Build a PostgreSQL 15 replay for the two pinned September 2024 archives.

The source archive is read only. The output contains private production data;
keep it outside the repository and delete it after a successful rehearsal.
"""

import argparse
import hashlib
import re
from pathlib import Path

from normalize_2024_backup import normalize


ROOT = Path(__file__).resolve().parents[1]
SCHEMA = ROOT / "frontend/app/setup/schema.sql"
SEED = ROOT / "frontend/app/setup/schema-seed.sql"
METADATA_TABLES = (b"django_content_type", b"auth_permission")
IMPORTED_ID_TABLES = (
    "users_customuser",
    "users_profile",
    "blog_tag",
    "blog_blogpost",
    "blog_blogpost_tags",
    "blog_like",
    "users_follow",
    "core_siteinfo",
    "core_privacypolicy",
    "core_termsofservice",
)


def build(source: bytes) -> bytes:
    archive = normalize(source)
    # The archive was written to replace data in its original database. Its
    # TRUNCATE/CASCADE prelude would erase the current schema seed.
    archive, truncate_count = re.subn(
        rb"(?m)^TRUNCATE TABLE public\.[a-z_]+ RESTART IDENTITY CASCADE;\r?\n",
        b"",
        archive,
    )
    if truncate_count != 20:
        raise ValueError(f"Expected 20 archived TRUNCATE statements, got {truncate_count}")
    archive, setval_count = re.subn(
        rb"(?m)^SELECT setval\('public\.[a-z_]+_id_seq', \(SELECT MAX\(id\) FROM public\.[a-z_]+\)\);\r?\n",
        b"",
        archive,
    )
    if setval_count != 12:
        raise ValueError(f"Expected 12 archived sequence resets, got {setval_count}")
    for table in METADATA_TABLES:
        # These rows are generated Django metadata. The archived IDs conflict
        # with today's seed, and no archived table refers to them.
        pattern = rb"(?ms)^INSERT INTO public\." + table + rb" VALUES\s*.*?;\r?\n"
        archive, count = re.subn(pattern, b"", archive, count=1)
        if count != 1:
            raise ValueError(f"Expected one {table.decode()} metadata statement")

    old_siteinfo = b"INSERT INTO public.core_siteinfo VALUES"
    new_siteinfo = (
        b"INSERT INTO public.core_siteinfo "
        b"(id, site_title, site_description, last_updated) VALUES"
    )
    if archive.count(old_siteinfo) != 1:
        raise ValueError("Unexpected core_siteinfo statement")
    archive = archive.replace(old_siteinfo, new_siteinfo, 1)

    # Match the values supplied by the historical core.0017 migration. The
    # missing reCAPTCHA key requires explicit web recovery before sign-in.
    before = b"""\nALTER TABLE public.core_siteinfo ALTER COLUMN captcha_mode SET DEFAULT 'recaptcha';
ALTER TABLE public.core_siteinfo ALTER COLUMN recaptcha_site_key SET DEFAULT '';
"""
    after = b"""\nALTER TABLE public.core_siteinfo ALTER COLUMN captcha_mode DROP DEFAULT;
ALTER TABLE public.core_siteinfo ALTER COLUMN recaptcha_site_key DROP DEFAULT;
"""
    sequences = "\n".join(
        "SELECT pg_catalog.setval(pg_get_serial_sequence('public.{0}', 'id'), "
        "COALESCE((SELECT MAX(id) FROM public.{0}), 1), "
        "EXISTS (SELECT 1 FROM public.{0}));".format(table)
        for table in IMPORTED_ID_TABLES
    ).encode("ascii")
    return b"\n".join(
        (SCHEMA.read_bytes(), SEED.read_bytes(), before, archive, after, sequences)
    ) + b"\n"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.source.resolve() == args.output.resolve():
        parser.error("Source and output must be different files")
    original = args.source.read_bytes()
    replay = build(original)
    with args.output.open("xb") as output:
        output.write(replay)
    print(f"source_sha256={hashlib.sha256(original).hexdigest()}")
    print(f"replay_sha256={hashlib.sha256(replay).hexdigest()}")
    print("Load only into a new empty PostgreSQL 15 database with psql -X -1 -v ON_ERROR_STOP=1")


if __name__ == "__main__":
    main()
