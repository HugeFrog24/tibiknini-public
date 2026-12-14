"""Read-only Celery Redis broker inventory; never prints task arguments or payloads.

Run inside a Python environment with redis-py and access to the broker:
    python audit_celery_redis.py --require-empty-broker
The exit code is 2 if messages remain or their format cannot be inspected.
"""

import argparse
import json
import os
import re
import sys
from collections import Counter

import redis


KNOWN_QUEUES = {
    "celery", "blog_posts", "content_analysis", "notifications",
    "moderation_high", "moderation_medium", "moderation_low",
}
TASK_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_.]{0,127}\Z")


def task_name(raw):
    try:
        value = json.loads(raw)
        if isinstance(value, list) and value:
            value = value[0]  # Kombu's unacked entry wraps the original message.
        if not isinstance(value, dict):
            return "[unparsed]"
        headers = value.get("headers")
        name = headers.get("task") if isinstance(headers, dict) else value.get("task")
        return name if isinstance(name, str) and TASK_NAME.fullmatch(name) else "[unparsed]"
    except (UnicodeDecodeError, ValueError, TypeError):
        return "[unparsed]"


def inventory(client, max_messages):
    result = {
        "broker_queues": {}, "unacked": 0, "unacked_index": 0,
        "result_keys": 0, "binding_keys": 0, "other_keys": 0,
        "task_names": {}, "inspected_messages": 0, "truncated": False,
    }
    tasks = Counter()
    for key in client.scan_iter(count=100):
        if key.startswith((b"celery-task-meta-", b"celery-task-set-meta-")):
            result["result_keys"] += 1
            continue
        if key.startswith(b"_kombu.binding"):
            result["binding_keys"] += 1
            continue
        if key == b"unacked":
            result["unacked"] = client.hlen(key)
            for _, value in client.hscan_iter(key, count=100):
                if result["inspected_messages"] >= max_messages:
                    result["truncated"] = True
                    break
                tasks[task_name(value)] += 1
                result["inspected_messages"] += 1
            continue
        if key == b"unacked_index":
            result["unacked_index"] = client.zcard(key)
            continue
        if client.type(key) == b"list":
            name = key.decode("utf-8", "replace")
            label = name if name in KNOWN_QUEUES else "[other-list]"
            length = client.llen(key)
            result["broker_queues"][label] = result["broker_queues"].get(label, 0) + length
            remaining = max(0, max_messages - result["inspected_messages"])
            for start in range(0, min(length, remaining), 100):
                for value in client.lrange(key, start, min(start + 99, length - 1, remaining - 1)):
                    tasks[task_name(value)] += 1
                    result["inspected_messages"] += 1
            if length > remaining:
                result["truncated"] = True
            continue
        result["other_keys"] += 1
    result["task_names"] = dict(sorted(tasks.items()))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default=os.environ.get("CELERY_BROKER_URL", "redis://redis:6379/0"))
    parser.add_argument("--max-messages", type=int, default=10000)
    parser.add_argument("--require-empty-broker", action="store_true")
    args = parser.parse_args()
    if args.max_messages < 1:
        parser.error("--max-messages must be positive")
    client = redis.Redis.from_url(args.url, socket_timeout=5)
    report = inventory(client, args.max_messages)
    print(json.dumps(report, sort_keys=True))
    has_messages = sum(report["broker_queues"].values()) or report["unacked"] or report["unacked_index"]
    if args.require_empty_broker and (has_messages or report["truncated"]):
        print("Broker cutover blocked: queued or unacknowledged tasks remain.", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
