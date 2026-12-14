from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import Client, TestCase
from rest_framework.test import APIClient

from .models import Notification, NotificationPreference
from .tasks import create_follow_notification, create_notification, mark_notifications_as_read

COMPLETE_SETUP = {
    "database_configured": True,
    "superuser_exists": True,
    "site_title_set": True,
    "email_configured": True,
}


class RetiredInboxWriteTests(TestCase):
    def setUp(self):
        setup = patch("backend.middleware.get_setup_status", return_value=COMPLETE_SETUP)
        setup.start()
        self.addCleanup(setup.stop)
        User = get_user_model()
        with patch("users.signals.send_scheduled_email.delay"):
            self.reader = User.objects.create_user("notice_reader", "reader@example.test", "password")
            self.other = User.objects.create_user("notice_other", "other@example.test", "password")
            self.admin = User.objects.create_superuser("notice_admin", "admin@example.test", "password")
        self.notification = Notification.objects.create(
            recipient=self.reader, actor=self.other, notification_type="security_alert",
            title="Test alert", message="Test message",
        )

    def test_legacy_read_paths_remain_available_and_writes_are_closed(self):
        client = APIClient()
        client.force_authenticate(user=self.reader)
        self.assertEqual(client.get("/api/notifications/").status_code, 200)
        self.assertEqual(client.get(f"/api/notifications/{self.notification.id}/").status_code, 200)
        self.assertEqual(client.get("/api/notifications/preferences/").status_code, 200)
        self.assertEqual(client.patch(f"/api/notifications/{self.notification.id}/",
                                      '{"is_read":true}', content_type="application/json").status_code, 405)
        self.assertEqual(client.delete(f"/api/notifications/{self.notification.id}/").status_code, 405)
        self.assertEqual(client.post("/api/notifications/mark-read/", {}).status_code, 405)
        self.assertEqual(client.delete("/api/notifications/clear-all/").status_code, 405)
        self.assertEqual(client.delete("/api/notifications/clear-read/").status_code, 405)
        self.assertEqual(client.patch("/api/notifications/preferences/",
                                      '{"email_comments":false}', content_type="application/json").status_code, 405)
        self.notification.refresh_from_db()
        self.assertFalse(self.notification.is_read)
        self.assertTrue(NotificationPreference.objects.get(user=self.reader).email_comments)

    def test_queued_mark_read_task_is_inert(self):
        result = mark_notifications_as_read.run(self.reader.id, [self.notification.id])
        self.assertFalse(result["success"])
        self.notification.refresh_from_db()
        self.assertFalse(self.notification.is_read)

    def test_queued_follow_notification_tasks_are_inert(self):
        self.assertFalse(create_follow_notification.run(self.other.id, self.reader.id)["success"])
        self.assertFalse(create_notification.run(
            recipient_id=self.reader.id, actor_id=self.other.id,
            notification_type="new_follower", title="Duplicate follow", message="Old queue",
        )["success"])
        self.assertEqual(Notification.objects.filter(notification_type="new_follower").count(), 0)

    def test_admin_inbox_and_preferences_are_read_only(self):
        client = Client()
        client.force_login(self.admin)
        preference = NotificationPreference.objects.get(user=self.reader)
        for model, obj in (("notification", self.notification),
                           ("notificationpreference", preference)):
            with self.subTest(model=model):
                base = f"/admin/notifications/{model}/"
                self.assertEqual(client.get(base).status_code, 200)
                self.assertEqual(client.get(f"{base}{obj.id}/change/").status_code, 200)
                self.assertEqual(client.post(f"{base}add/", {}).status_code, 403)
                self.assertEqual(client.post(f"{base}{obj.id}/change/", {}).status_code, 403)
                self.assertEqual(client.post(f"{base}{obj.id}/delete/", {"post": "yes"}).status_code, 403)
