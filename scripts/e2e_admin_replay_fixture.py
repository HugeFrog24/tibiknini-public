"""Disposable administrator for the September backup's isolated setup clone."""

import json
import os
import sys
from unittest.mock import patch

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import connection, transaction


data = json.load(sys.stdin)
if not (
    settings.DEBUG
    and connection.settings_dict["NAME"] == "tibiknini_setup_restore_scratch"
    and os.getenv("E2E_ADMIN_REPLAY") == "1"
):
    raise RuntimeError("Admin replay fixture requires the isolated September clone")

User = get_user_model()
username = data["username"]
if not username.startswith("e2ereplay") or len(username) > 30:
    raise RuntimeError("Unexpected fixture username")

if data["action"] == "create":
    if User.objects.count() != 3:
        raise RuntimeError("Archived user count changed; inspect the clone first")
    from blog.models import BlogPost
    if BlogPost.objects.count() != 10:
        raise RuntimeError("Archived post count changed; inspect the clone first")
    with patch("users.signals.send_scheduled_email.delay"), transaction.atomic():
        user = User.objects.create_superuser(
            username=username, email=f"{username}@example.test", password=data["password"]
        )
    print("E2E_JSON=" + json.dumps({"id": user.id}))
elif data["action"] == "cleanup":
    with transaction.atomic():
        user = User.objects.select_for_update().filter(username=username).first()
        if user:
            with connection.cursor() as cursor:
                cursor.execute('DELETE FROM "user" WHERE id = %s', [str(user.uuid)])
            user.delete()
        from core.models import SiteInfo
        SiteInfo.objects.update(captcha_mode="recaptcha", recaptcha_site_key="")
    print("E2E_JSON=" + json.dumps({"cleaned": True}))
else:
    raise RuntimeError("Unknown fixture action")
