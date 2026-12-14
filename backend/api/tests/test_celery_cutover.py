from types import SimpleNamespace
from unittest.mock import patch

from django.test import SimpleTestCase, override_settings


@override_settings(BETTER_AUTH_CUTOVER=True)
class CeleryCutoverTests(SimpleTestCase):
    def test_legacy_tasks_do_not_send_or_change_data(self):
        from blog.tasks import (
            process_blog_post_creation, process_blog_post_update,
            process_blog_post_deletion, process_comment_creation,
            process_comment_update, process_comment_deletion,
            process_comment_content_analysis, process_content_analysis,
            send_post_notifications,
        )
        from core.tasks import send_scheduled_email
        from moderation.tasks import (
            cleanup_old_moderation_actions, generate_moderation_report,
            process_moderation_review,
        )
        from notifications.tasks import (
            cleanup_old_notifications, create_comment_notification,
            create_follow_notification, create_notification,
            create_password_change_notification, mark_notifications_as_read,
            send_notification_email,
        )

        calls = [
            process_content_analysis.run(1),
            process_blog_post_creation.run(1, {}),
            process_blog_post_update.run(1, 1, {"title": "stale"}, "old-version"),
            process_blog_post_deletion.run(1),
            process_comment_creation.run(1),
            process_comment_update.run(1),
            process_comment_deletion.run(1),
            process_comment_content_analysis.run(1),
            send_post_notifications.run(1),
            process_moderation_review.run(1, 1, "upheld_hidden"),
            generate_moderation_report.run(),
            send_scheduled_email.run("subject", ["nobody@example.test"], "missing", {}),
            cleanup_old_moderation_actions.run(),
            cleanup_old_notifications.run(),
            create_notification.run(1, "system", "title", "message"),
            create_comment_notification.run(1, 1, 1),
            create_follow_notification.run(1, 1),
            create_password_change_notification.run(1, "today"),
            send_notification_email.run(1),
            mark_notifications_as_read.run(1),
        ]
        self.assertTrue(all(result.get("success") is False for result in calls))

    def test_django_signals_do_not_enqueue_tasks(self):
        from core.signals import schedule_policy_change_notifications
        from moderation.signals import send_moderation_notification, send_warning_notification
        from users.signals import send_password_change_notification, send_welcome_email

        placeholder = SimpleNamespace()
        with patch("users.signals.send_scheduled_email.delay") as user_mail, \
             patch("moderation.signals.send_scheduled_email.delay") as moderation_mail, \
             patch("core.signals.send_scheduled_email.apply_async") as policy_mail:
            send_welcome_email(None, placeholder, True)
            send_password_change_notification(None, placeholder, False)
            send_moderation_notification(None, placeholder, False)
            send_warning_notification(None, placeholder, True)
            schedule_policy_change_notifications(placeholder, "Privacy Policy")
            user_mail.assert_not_called()
            moderation_mail.assert_not_called()
            policy_mail.assert_not_called()

    def test_legacy_task_status_does_not_read_redis(self):
        from rest_framework.test import APIRequestFactory, force_authenticate
        from blog.views import BlogPostTaskStatusView
        from moderation.views import ContentReportViewSet

        user = SimpleNamespace(is_authenticated=True, is_staff=True)
        factory = APIRequestFactory()
        post_request = factory.get("/api/blog/posts/task-status/old-task/")
        force_authenticate(post_request, user=user)
        post_response = BlogPostTaskStatusView.as_view()(post_request, task_id="old-task")
        self.assertEqual(post_response.status_code, 410)

        report_request = factory.get("/api/moderation/reports/task-status/old-task/")
        force_authenticate(report_request, user=user)
        report_response = ContentReportViewSet.as_view({"get": "task_status"})(
            report_request, task_id="old-task"
        )
        self.assertEqual(report_response.status_code, 410)
