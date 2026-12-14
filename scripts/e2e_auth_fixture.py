"""Django-side fixture operations for the disposable live auth matrix."""

import json
import os
import sys
from pathlib import Path
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.contrib.contenttypes.models import ContentType
from django.conf import settings
from django.db import connection, transaction

from blog.models import BlogPost, Comment, Like
from moderation.models import BadWord, ContentAnalysisResult, ContentReport, ReportReason
from users.models import Profile


data = json.load(sys.stdin)
action = data["action"]
User = get_user_model()

dev_stack = settings.DEBUG and connection.settings_dict["NAME"] == "tibiknini_dev"
release_clone = (
    not settings.DEBUG
    and connection.settings_dict["NAME"] == "restored_site"
    and settings.SETUP_CONFIG_DIR == "/config"
    and os.getenv("E2E_ISOLATED_STACK") == "tibiknini-restore-deploy"
    and (Path("/config") / ".allow-e2e-auth-matrix").read_text().strip() == "tibiknini-restore-deploy"
)
if not (dev_stack or release_clone):
    raise RuntimeError("Live auth fixtures require an explicitly marked disposable database")

if action == "create":
    with patch("users.signals.send_scheduled_email.delay"), transaction.atomic():
        users = {}
        for spec in data["users"]:
            if spec["role"] == "superuser":
                user = User.objects.create_superuser(
                    spec["username"], spec["email"], spec["password"]
                )
            else:
                user = User.objects.create_user(
                    spec["username"], spec["email"], spec["password"],
                    is_staff=spec["role"] == "staff",
                )
            users[spec["role"]] = user
        post = BlogPost.objects.create(
            author=users["author"], title=f"E2E permission post {data['tag']}",
            content="Disposable public post", is_draft=False,
        )
        for index in range(10):
            BlogPost.objects.create(
                author=users["author"], title=f"E2E public post {index} {data['tag']}",
                content="Disposable pagination post", is_draft=False,
            )
        draft = BlogPost.objects.create(
            author=users["author"], title=f"E2E draft {data['tag']}",
            content="Private draft", is_draft=True,
        )
        hidden = BlogPost.objects.create(
            author=users["author"], title=f"E2E hidden {data['tag']}",
            content="Hidden post", is_draft=False, hidden=True,
        )
        comment_ids = []
        hidden_comment_id = None
        if data.get("comment_read_fixture"):
            for index in range(12):
                comment_ids.append(Comment.objects.create(
                    blog_post=post, author=users["reader"],
                    content=f"E2E visible comment {index} {data['tag']}",
                ).id)
            hidden_comment_id = Comment.objects.create(
                blog_post=post, author=users["reader"],
                content=f"E2E hidden comment {data['tag']}", hidden=True,
            ).id
            Comment.objects.create(
                blog_post=draft, author=users["reader"],
                content=f"E2E draft comment {data['tag']}",
            )
            Comment.objects.create(
                blog_post=hidden, author=users["reader"],
                content=f"E2E private comment {data['tag']}",
            )
        Like.objects.create(user=users["reader"], post=post)
        reason = ReportReason.objects.create(name=f"E2E reason {data['tag']}")
        critical_word = f"e2ecritical{data['tag']}"
        BadWord.objects.create(
            word=critical_word, severity="critical", is_active=True,
            description="Disposable post moderation rule",
        )
    print("E2E_JSON=" + json.dumps({
        "post_id": post.id, "draft_id": draft.id, "hidden_id": hidden.id,
        "reason_id": reason.id, "critical_word": critical_word,
        "comment_ids": comment_ids, "hidden_comment_id": hidden_comment_id,
    }))

elif action == "analysis":
    result = ContentAnalysisResult.objects.filter(
        content_type=ContentType.objects.get_for_model(BlogPost),
        object_id=data["post_id"],
    ).order_by("-id").first()
    print("E2E_JSON=" + json.dumps({
        "exists": result is not None,
        "severity_score": result.severity_score if result else None,
        "auto_hidden": result.auto_hidden if result else None,
        "action_taken": result.action_taken if result else None,
    }))

elif action == "activate_python_regex":
    BadWord.objects.create(
        word=f"(?P<legacy>{data['tag']})", severity="high", is_active=True,
        is_regex=True, description="Disposable Python-only regex",
    )
    print("E2E_JSON=" + json.dumps({"active": True}))

elif action == "deactivate_python_regex":
    BadWord.objects.filter(word=f"(?P<legacy>{data['tag']})").delete()
    print("E2E_JSON=" + json.dumps({"active": False}))

elif action == "set_staff":
    user = User.objects.get(username=data["username"])
    user.is_staff = data["value"]
    user.save(update_fields=["is_staff"])
    print("E2E_JSON=" + json.dumps({"is_staff": user.is_staff}))

elif action == "deactivate":
    user = User.objects.get(username=data["username"])
    user.is_active = False
    user.save(update_fields=["is_active"])
    print("E2E_JSON=" + json.dumps({"is_active": user.is_active}))

elif action == "snapshot":
    user = User.objects.filter(username=data["username"]).first()
    if user is None:
        print("E2E_JSON=" + json.dumps({"django_exists": False}))
    else:
        with connection.cursor() as cursor:
            cursor.execute('SELECT count(*) FROM "user" WHERE id = %s', [str(user.uuid)])
            auth_count = cursor.fetchone()[0]
            cursor.execute('SELECT count(*) FROM "session" WHERE "userId" = %s', [str(user.uuid)])
            session_count = cursor.fetchone()[0]
        print("E2E_JSON=" + json.dumps({
            "django_exists": True, "auth_exists": bool(auth_count),
            "session_count": session_count, "is_active": user.is_active,
            "is_staff": user.is_staff, "password_usable": user.has_usable_password(),
        }))

elif action == "cleanup":
    reason_name = f"E2E reason {data['tag']}"
    ContentReport.objects.filter(reason__name=reason_name).delete()
    post_ids = list(BlogPost.objects.filter(
        author__username__in=data["usernames"]
    ).values_list("id", flat=True))
    comment_ids = list(Comment.objects.filter(
        blog_post_id__in=post_ids
    ).values_list("id", flat=True))
    ContentAnalysisResult.objects.filter(
        content_type=ContentType.objects.get_for_model(BlogPost),
        object_id__in=post_ids,
    ).delete()
    ContentAnalysisResult.objects.filter(
        content_type=ContentType.objects.get_for_model(Comment),
        object_id__in=comment_ids,
    ).delete()
    for username in data["usernames"]:
        with transaction.atomic():
            user = User.objects.select_for_update().filter(username=username).first()
            if user is None:
                continue
            profile = Profile.objects.filter(user=user).first()
            if profile and profile.image:
                # The legacy post_delete signal calls Profile.save() after the
                # user row is gone. Clear images before invoking that cascade.
                profile.image.delete(save=False)
                Profile.objects.filter(pk=profile.pk).update(image=None)
            with connection.cursor() as cursor:
                cursor.execute('DELETE FROM "user" WHERE id = %s', [str(user.uuid)])
            user.delete()
    ReportReason.objects.filter(name=reason_name).delete()
    BadWord.objects.filter(word=f"e2ecritical{data['tag']}").delete()
    BadWord.objects.filter(word=f"(?P<legacy>{data['tag']})").delete()
    print("E2E_JSON=" + json.dumps({"cleaned": True}))

else:
    raise ValueError(f"Unknown fixture action: {action}")
