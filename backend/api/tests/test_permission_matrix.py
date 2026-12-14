import time
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.contrib.contenttypes.models import ContentType
from django.conf import settings
from django.test import Client, TestCase
from rest_framework.test import APIClient

from blog.models import BlogPost, Comment, Like
from blog.task_receipts import issue_task_receipt, resolve_task_receipt
from core.models import SiteInfo
from moderation.models import ContentReport, ReportReason
from notifications.models import Notification
from notifications.tasks import create_comment_notification, create_notification


COMPLETE_SETUP = {
    "database_configured": True,
    "superuser_exists": True,
    "site_title_set": True,
    "email_configured": True,
}


class PermissionMatrixTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        User = get_user_model()
        cls.reader = User.objects.create_user("reader", "reader@example.test", "TestPass9876!")
        cls.author = User.objects.create_user("author", "author@example.test", "TestPass9876!")
        cls.staff = User.objects.create_user("staff", "staff@example.test", "TestPass9876!", is_staff=True)
        cls.superuser = User.objects.create_superuser("superuser", "super@example.test", "TestPass9876!")
        cls.site = SiteInfo.objects.create(site_title="Original", site_description="Original description")
        cls.post = BlogPost.objects.create(
            author=cls.author, title="Published", content="Public body", is_draft=False
        )
        cls.draft = BlogPost.objects.create(
            author=cls.author, title="Draft", content="Private body", is_draft=True
        )
        cls.hidden = BlogPost.objects.create(
            author=cls.author, title="Hidden", content="Hidden body", hidden=True, is_draft=False
        )
        Comment.objects.create(blog_post=cls.draft, author=cls.author, content="Draft comment")
        Comment.objects.create(blog_post=cls.hidden, author=cls.author, content="Hidden post comment")
        cls.comment = Comment.objects.create(
            blog_post=cls.post, author=cls.author, content="Public comment"
        )
        cls.reason = ReportReason.objects.create(name="Spam")
        content_type = ContentType.objects.get_for_model(BlogPost)
        cls.reader_report = ContentReport.objects.create(
            reporter=cls.reader, content_type=content_type, object_id=cls.post.id,
            reason=cls.reason,
        )
        cls.author_report = ContentReport.objects.create(
            reporter=cls.author, content_type=content_type, object_id=cls.post.id,
            reason=cls.reason,
        )

    def setUp(self):
        setup = patch("backend.middleware.get_setup_status", return_value=COMPLETE_SETUP)
        setup.start()
        self.addCleanup(setup.stop)

    @staticmethod
    def client_for(user=None):
        client = APIClient()
        if user is not None:
            client.force_authenticate(user=user)
        return client

    def test_site_settings_write_matrix(self):
        for method in ("put", "patch"):
            for role, user, expected in (
                ("anonymous", None, 401),
                ("reader", self.reader, 403),
                ("staff", self.staff, 403),
                ("superuser", self.superuser, 410 if settings.BETTER_AUTH_CUTOVER else 200),
            ):
                with self.subTest(method=method, role=role):
                    value = f"{method}-{role}"
                    response = getattr(self.client_for(user), method)(
                        "/api/core/site-info/", {"site_description": value}, format="json"
                    )
                    self.assertEqual(response.status_code, expected)
                    self.site.refresh_from_db()
                    self.assertEqual(
                        self.site.site_description,
                        value if expected == 200 else "Original description",
                    )
                    if expected == 200:
                        self.site.site_description = "Original description"
                        self.site.save(update_fields=["site_description"])

    def test_site_title_write_matrix(self):
        self.assertEqual(self.client_for().get("/api/core/site-title/").status_code, 200)
        for role, user, expected in (
            ("anonymous", None, 401),
            ("reader", self.reader, 403),
            ("staff", self.staff, 403),
            ("superuser", self.superuser, 410 if settings.BETTER_AUTH_CUTOVER else 200),
        ):
            with self.subTest(role=role):
                response = self.client_for(user).put(
                    "/api/core/site-title/", {"site_name": role}, format="json"
                )
                self.assertEqual(response.status_code, expected)
                self.site.refresh_from_db()
                self.assertEqual(self.site.site_title, role if expected == 200 else "Original")
                if expected == 200:
                    self.site.site_title = "Original"
                    self.site.save(update_fields=["site_title"])
        for role, user, expected in (
            ("anonymous", None, 401),
            ("reader", self.reader, 403),
            ("staff", self.staff, 403),
            ("superuser", self.superuser, 405),
        ):
            with self.subTest(method="patch", role=role):
                response = self.client_for(user).patch(
                    "/api/core/site-title/", {"site_name": "Not applied"}, format="json"
                )
                self.assertEqual(response.status_code, expected)
                self.site.refresh_from_db()
                self.assertEqual(self.site.site_title, "Original")

    def test_post_visibility_matrix(self):
        for post, expected in (
            (self.post, {"anonymous": 200, "reader": 200, "author": 200, "staff": 200, "superuser": 200}),
            (self.draft, {"anonymous": 401, "reader": 403, "author": 200, "staff": 200, "superuser": 200}),
            (self.hidden, {"anonymous": 401, "reader": 403, "author": 200, "staff": 200, "superuser": 200}),
        ):
            for role, user in (
                ("anonymous", None), ("reader", self.reader),
                ("author", self.author), ("staff", self.staff),
                ("superuser", self.superuser),
            ):
                with self.subTest(post=post.title, role=role):
                    response = self.client_for(user).get(f"/api/blog/posts/id/{post.id}/")
                    self.assertEqual(response.status_code, expected[role])

    def test_retired_post_write_matrix(self):
        original_count = BlogPost.objects.count()
        original_title = self.post.title
        with patch("blog.tasks.process_blog_post_update.delay") as update_task, patch(
            "blog.tasks.process_blog_post_deletion.delay"
        ) as delete_task, patch("blog.tasks.process_blog_post_creation.delay") as create_task:
            for method, path, body in (
                ("post", "/api/blog/posts/", {"title": "New", "content": "Body", "is_draft": True}),
                ("put", f"/api/blog/posts/id/{self.post.id}/", {"title": "Edited", "content": "Body", "is_draft": False}),
                ("patch", f"/api/blog/posts/id/{self.post.id}/", {"title": "Edited"}),
                ("delete", f"/api/blog/posts/id/{self.post.id}/", None),
            ):
                for role, user in (
                    ("anonymous", None), ("reader", self.reader),
                    ("author", self.author), ("staff", self.staff),
                    ("superuser", self.superuser),
                ):
                    with self.subTest(method=method, role=role):
                        client = self.client_for(user)
                        response = getattr(client, method)(path, body, format="json") if body is not None else client.delete(path)
                        self.assertEqual(response.status_code, 405)
                        self.assertEqual(response["Allow"], "GET, HEAD, OPTIONS")
            update_task.assert_not_called()
            delete_task.assert_not_called()
            create_task.assert_not_called()
        self.assertEqual(BlogPost.objects.count(), original_count)
        self.post.refresh_from_db()
        self.assertEqual(self.post.title, original_title)

    def test_blog_post_admin_is_read_only(self):
        client = Client()
        client.force_login(self.superuser)
        base = "/admin/blog/blogpost/"
        self.assertEqual(client.get(base).status_code, 200)
        detail = client.get(f"{base}{self.post.id}/change/")
        self.assertEqual(detail.status_code, 200)
        self.assertNotContains(detail, 'name="_save"')
        self.assertEqual(client.post(f"{base}add/", {
            "title": "Admin bypass", "content": "Body", "author": self.author.id,
        }).status_code, 403)
        self.assertEqual(client.post(f"{base}{self.post.id}/change/", {
            "title": "Admin bypass", "content": "Body", "author": self.author.id,
        }).status_code, 403)
        self.assertEqual(client.post(f"{base}{self.post.id}/delete/", {"post": "yes"}).status_code, 403)
        self.post.refresh_from_db()
        self.assertEqual(self.post.title, "Published")
        self.assertFalse(BlogPost.objects.filter(title="Admin bypass").exists())

    def test_draft_and_hidden_interaction_matrix(self):
        for post in (self.draft, self.hidden):
            path = f"/api/blog/posts/id/{post.id}/comments/"
            for role, user, expected in (
                ("anonymous", None, 401),
                ("reader", self.reader, 403),
                ("author", self.author, 200),
                ("staff", self.staff, 200),
                ("superuser", self.superuser, 200),
            ):
                with self.subTest(post=post.title, role=role, action="list comments"):
                    response = self.client_for(user).get(path)
                    self.assertEqual(response.status_code, expected)
            for role, user in (
                ("anonymous", None), ("reader", self.reader),
                ("author", self.author), ("staff", self.staff),
                ("superuser", self.superuser),
            ):
                with self.subTest(post=post.title, role=role, action="retired create"):
                    response = self.client_for(user).post(
                        path, {"content": "New comment"}, format="json"
                    )
                    self.assertEqual(response.status_code, 405)

    def test_retired_django_like_endpoint_and_admin(self):
        like = Like.objects.create(user=self.reader, post=self.post)
        for post in (self.post, self.draft, self.hidden):
            path = f"/api/blog/posts/id/{post.id}/like/"
            for user in (None, self.reader, self.author, self.staff, self.superuser):
                with self.subTest(post=post.id, user=user):
                    self.assertEqual(self.client_for(user).post(path, {}, format="json").status_code, 404)
                    self.assertEqual(self.client_for(user).delete(path).status_code, 404)
        self.assertEqual(Like.objects.count(), 1)

        client = Client()
        client.force_login(self.superuser)
        base = "/admin/blog/like/"
        self.assertEqual(client.get(base).status_code, 200)
        self.assertEqual(client.get(f"{base}{like.id}/change/").status_code, 200)
        self.assertEqual(client.post(f"{base}add/", {
            "user": self.author.id, "post": self.post.id,
        }).status_code, 403)
        self.assertEqual(client.post(f"{base}{like.id}/change/", {
            "user": self.author.id, "post": self.post.id,
        }).status_code, 403)
        self.assertEqual(client.post(f"{base}{like.id}/delete/", {"post": "yes"}).status_code, 403)
        self.assertEqual(Like.objects.count(), 1)

    def test_moderation_report_matrix(self):
        self.assertEqual(self.client_for().get("/api/moderation/reasons/").status_code, 401)
        self.assertEqual(self.client_for(self.reader).get("/api/moderation/reasons/").status_code, 200)
        for role, user, expected_ids in (
            ("reader", self.reader, {self.reader_report.id}),
            ("author", self.author, {self.author_report.id}),
            ("staff", self.staff, {self.reader_report.id, self.author_report.id}),
            ("superuser", self.superuser, {self.reader_report.id, self.author_report.id}),
        ):
            with self.subTest(role=role):
                response = self.client_for(user).get("/api/moderation/reports/")
                self.assertEqual(response.status_code, 200)
                self.assertEqual({item["id"] for item in response.data["results"]}, expected_ids)
        self.assertEqual(self.client_for().get("/api/moderation/reports/").status_code, 401)
        for user, expected in ((None, 401), (self.reader, 405), (self.staff, 405)):
            with self.subTest(action="retired report creation", user=user):
                response = self.client_for(user).post(
                    "/api/moderation/reports/",
                    {"content_type": ContentType.objects.get_for_model(BlogPost).id,
                     "object_id": self.post.id, "reason_id": self.reason.id},
                    format="json",
                )
                self.assertEqual(response.status_code, expected)
        admin_client = Client()
        admin_client.force_login(self.superuser)
        self.assertEqual(admin_client.post("/admin/moderation/contentreport/add/", {
            "content_type": ContentType.objects.get_for_model(BlogPost).id,
            "object_id": self.post.id, "reason": self.reason.id,
        }).status_code, 403)

        with patch("moderation.tasks.process_moderation_review.delay") as task:
            for role, user, expected in (
                ("anonymous", None, 401),
                ("reader", self.reader, 405),
                ("staff", self.staff, 405),
                ("superuser", self.superuser, 405),
            ):
                with self.subTest(action="review", role=role):
                    response = self.client_for(user).post(
                        f"/api/moderation/reports/{self.reader_report.id}/review/",
                        {"verdict": "rejected"}, format="json",
                    )
                    self.assertEqual(response.status_code, expected)
            task.assert_not_called()

        from moderation.tasks import process_moderation_review
        result = process_moderation_review.run(self.reader_report.id, self.staff.id, "upheld_hidden")
        self.assertFalse(result["success"])
        self.reader_report.refresh_from_db()
        self.assertEqual(self.reader_report.verdict, "pending")

        for model in ("contentreport", "reportreason", "userwarning", "moderationaction"):
            with self.subTest(admin_model=model):
                base = f"/admin/moderation/{model}/"
                self.assertEqual(admin_client.get(base).status_code, 200)
                self.assertEqual(admin_client.post(f"{base}add/", {}).status_code, 403)
        self.assertEqual(admin_client.post(
            f"/admin/moderation/contentreport/{self.reader_report.id}/change/",
            {"verdict": "upheld_hidden", "_save": "Save"},
        ).status_code, 403)
        self.assertEqual(admin_client.post(
            f"/admin/moderation/reportreason/{self.reason.id}/change/",
            {"name": "Admin bypass", "_save": "Save"},
        ).status_code, 403)

        for method in ("put", "patch", "delete"):
            for role, user, expected in (
                ("anonymous", None, 401),
                ("reader", self.reader, 405),
                ("staff", self.staff, 405),
            ):
                with self.subTest(method=method, role=role):
                    path = f"/api/moderation/reports/{self.reader_report.id}/"
                    body = {"description": "Changed"} if method != "delete" else None
                    client = self.client_for(user)
                    response = getattr(client, method)(path, body, format="json") if body is not None else client.delete(path)
                    self.assertEqual(response.status_code, expected)

    def test_blog_task_status_rejects_unsigned_ids(self):
        paths = (
            "/api/blog/posts/task-status/old-task-id/",
            f"/api/blog/posts/id/{self.post.id}/task-status/old-task-id/",
            f"/api/blog/posts/id/{self.post.id}/delete-task-status/old-task-id/",
            f"/api/blog/posts/id/{self.post.id}/comments/task-status/old-task-id/",
        )
        with patch("blog.views.AsyncResult") as result:
            result.return_value.ready.return_value = False
            for path in paths:
                with self.subTest(path=path):
                    self.assertEqual(self.client_for(self.author).get(path).status_code, 404)
            result.assert_not_called()

    def test_blog_task_receipts_follow_requester_and_route_scope(self):
        cases = (
            ("post-create", None, "/api/blog/posts/task-status/{receipt}/"),
            ("post-update", self.post.id, f"/api/blog/posts/id/{self.post.id}/task-status/{{receipt}}/"),
            ("post-delete", self.post.id, f"/api/blog/posts/id/{self.post.id}/delete-task-status/{{receipt}}/"),
            ("comment", self.post.id, f"/api/blog/posts/id/{self.post.id}/comments/task-status/{{receipt}}/"),
        )
        with patch("blog.views.AsyncResult") as result:
            result.return_value.ready.return_value = True
            result.return_value.successful.return_value = True
            result.return_value.get.return_value = {"success": True, "marker": "private result"}
            for kind, post_id, path_template in cases:
                receipt = issue_task_receipt(f"{kind}-celery-id", self.author.id, kind, post_id)
                path = path_template.format(receipt=receipt)
                for role, user, expected in (
                    ("anonymous", None, 401),
                    ("reader", self.reader, 404),
                    ("requester", self.author, 200),
                    ("staff", self.staff, 200),
                    ("superuser", self.superuser, 200),
                ):
                    with self.subTest(kind=kind, role=role):
                        response = self.client_for(user).get(path)
                        self.assertEqual(response.status_code, expected)
                        if expected == 200:
                            self.assertEqual(response.data["result"]["marker"], "private result")
            self.assertEqual(result.call_count, 12)

    def test_blog_task_receipt_rejects_wrong_scope_tampering_and_expiry(self):
        receipt = issue_task_receipt("celery-id", self.author.id, "post-update", self.post.id)
        wrong_post = f"/api/blog/posts/id/{self.draft.id}/task-status/{receipt}/"
        wrong_kind = f"/api/blog/posts/id/{self.post.id}/delete-task-status/{receipt}/"
        altered_last_character = "X" if receipt[-1] != "X" else "Y"
        tampered = f"/api/blog/posts/id/{self.post.id}/task-status/{receipt[:-1]}{altered_last_character}/"
        with patch("blog.views.AsyncResult") as result:
            for path in (wrong_post, wrong_kind, tampered):
                with self.subTest(path=path):
                    self.assertEqual(self.client_for(self.author).get(path).status_code, 404)
            now = time.time()
            with patch("django.core.signing.time.time", return_value=now + settings.CELERY_RESULT_EXPIRES + 1):
                path = f"/api/blog/posts/id/{self.post.id}/task-status/{receipt}/"
                self.assertEqual(self.client_for(self.author).get(path).status_code, 404)
            result.assert_not_called()

    def test_comment_task_receipt_belongs_to_commenter_not_post_author(self):
        receipt = issue_task_receipt("reader-comment-task", self.reader.id, "comment", self.post.id)
        path = f"/api/blog/posts/id/{self.post.id}/comments/task-status/{receipt}/"
        with patch("blog.views.AsyncResult") as result:
            result.return_value.ready.return_value = False
            self.assertEqual(self.client_for(self.author).get(path).status_code, 404)
            self.assertEqual(self.client_for(self.reader).get(path).status_code, 200)
            result.assert_called_once_with("reader-comment-task")

    def test_delete_task_status_survives_post_deletion(self):
        post_id = self.post.id
        receipt = issue_task_receipt("delete-celery-id", self.author.id, "post-delete", post_id)
        self.post.delete()
        with patch("blog.views.AsyncResult") as result:
            result.return_value.ready.return_value = True
            result.return_value.successful.return_value = True
            result.return_value.get.return_value = {"success": True, "post_id": post_id}
            response = self.client_for(self.author).get(
                f"/api/blog/posts/id/{post_id}/delete-task-status/{receipt}/"
            )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.data["result"]["post_id"], post_id)

    def test_django_comment_write_methods_are_retired(self):
        comment_path = f"/api/blog/posts/id/{self.post.id}/comments/"
        cases = (
            ("post", comment_path, {"content": "New"}),
            ("put", f"{comment_path}{self.comment.id}/", {"content": "Edited"}),
            ("patch", f"{comment_path}{self.comment.id}/", {"content": "Edited"}),
            ("delete", f"{comment_path}{self.comment.id}/", None),
        )
        for method, path, body in cases:
            with self.subTest(method=method, path=path):
                client = self.client_for(self.author)
                response = getattr(client, method)(path, body, format="json") if body is not None else client.delete(path)
                self.assertEqual(response.status_code, 405)
        self.assertEqual(Comment.objects.filter(blog_post=self.post).count(), 1)
        self.comment.refresh_from_db()
        self.assertEqual(self.comment.content, "Public comment")

    def test_retired_comment_notification_tasks_do_not_duplicate(self):
        result = create_comment_notification.run(self.comment.id, self.author.id, self.reader.id)
        self.assertFalse(result["success"])
        result = create_notification.run(
            recipient_id=self.author.id, actor_id=self.reader.id,
            notification_type="comment_on_post", title="Old comment", message="Old comment",
            content_type_id=ContentType.objects.get_for_model(Comment).id,
            object_id=self.comment.id,
        )
        self.assertFalse(result["success"])
        self.assertFalse(Notification.objects.exists())

    def test_comment_admin_only_edits_moderation_fields(self):
        client = Client()
        client.force_login(self.superuser)
        base = "/admin/blog/comment/"
        self.assertEqual(client.get(base).status_code, 200)
        self.assertEqual(client.get(f"{base}{self.comment.id}/change/").status_code, 200)
        self.assertEqual(client.post(f"{base}add/", {
            "blog_post": self.post.id, "author": self.author.id, "content": "Bypass",
        }).status_code, 403)
        self.assertEqual(client.post(f"{base}{self.comment.id}/delete/", {"post": "yes"}).status_code, 403)
        response = client.post(f"{base}{self.comment.id}/change/", {
            "content": "Bypass", "hidden": "on", "_save": "Save",
        })
        self.assertEqual(response.status_code, 302)
        self.comment.refresh_from_db()
        self.assertEqual(self.comment.content, "Public comment")
        self.assertTrue(self.comment.hidden)
