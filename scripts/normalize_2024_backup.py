#!/usr/bin/env python3
"""Make the 2024 data-only SQL dumps independent of one legacy column order.

The original backup is read only. The output must be a new file.
"""

import argparse
import hashlib
import re
from pathlib import Path


EXPECTED_TABLES = [
    b"django_content_type",
    b"auth_permission",
    b"users_customuser",
    b"users_profile",
    b"blog_tag",
    b"blog_blogpost",
    b"blog_blogpost_tags",
    b"blog_like",
    b"users_follow",
    b"core_siteinfo",
    b"core_privacypolicy",
    b"core_termsofservice",
]
SUPPORTED_SHA256 = {
    "bb9336ed4393738abad7a738ce543bf8a04c5ef6f4adb7e3075da2e7816a413b",
    "d27a783e9eea5d0abafe4b2339f93054608f71cb4f6f4efd72ce3ea4dcb6d25f",
}
OLD_HEADER = b"INSERT INTO public.core_privacypolicy VALUES"
NEW_HEADER = (
    b"INSERT INTO public.core_privacypolicy "
    b"(id, content, version, last_updated, title) VALUES"
)


def normalize(data: bytes) -> bytes:
    if hashlib.sha256(data).hexdigest() not in SUPPORTED_SHA256:
        raise ValueError("Unsupported backup checksum; inspect its schema before replaying")
    tables = re.findall(rb"(?m)^INSERT INTO public\.([a-z_]+) VALUES", data)
    if tables != EXPECTED_TABLES or data.count(OLD_HEADER) != 1:
        raise ValueError("Unexpected dump shape; inspect this backup before replaying it")
    if re.search(rb"(?m)^CREATE TABLE ", data):
        raise ValueError("Expected a data-only dump")
    return data.replace(OLD_HEADER, NEW_HEADER, 1)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()

    original = args.source.read_bytes()
    normalized = normalize(original)
    with args.output.open("xb") as output:
        output.write(normalized)
    print(f"source_sha256={hashlib.sha256(original).hexdigest()}")
    print(f"output_sha256={hashlib.sha256(normalized).hexdigest()}")
    print("normalized=core_privacypolicy column order")


if __name__ == "__main__":
    main()
