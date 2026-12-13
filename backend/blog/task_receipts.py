"""Short-lived, requester-bound handles for public Celery result polling."""

from django.conf import settings
from django.core import signing
from rest_framework.exceptions import NotFound


SALT = "blog.task-status.v1"


def issue_task_receipt(task_id, requester_id, kind, post_id=None):
    return signing.dumps(
        {"task": task_id, "requester": requester_id, "kind": kind, "post": post_id},
        salt=SALT,
    )


def resolve_task_receipt(receipt, user, kind, post_id=None):
    if len(receipt) > 512:
        raise NotFound()
    try:
        claims = signing.loads(
            receipt, salt=SALT, max_age=settings.CELERY_RESULT_EXPIRES
        )
    except signing.BadSignature as error:
        raise NotFound() from error

    if (
        not isinstance(claims, dict)
        or not isinstance(claims.get("task"), str)
        or not claims["task"]
        or type(claims.get("requester")) is not int
        or claims.get("kind") != kind
        or claims.get("post") != post_id
        or (user.pk != claims["requester"] and not user.is_staff)
    ):
        raise NotFound()
    return claims["task"]
