from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.contrib.contenttypes.models import ContentType
from django.test import TestCase
from rest_framework.test import APIClient

from blog.models import BlogPost, Comment
from core.models import SiteInfo
from moderation.models import ContentReport, ReportReason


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
                ("superuser", self.superuser, 200),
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
            ("superuser", self.superuser, 200),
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

    def test_post_write_matrix(self):
        with patch("blog.views.process_blog_post_update.delay") as update_task, patch(
            "blog.views.process_blog_post_deletion.delay"
        ) as delete_task, patch("blog.views.process_blog_post_creation.delay") as create_task:
            update_task.return_value.id = "update-task"
            delete_task.return_value.id = "delete-task"
            create_task.return_value.id = "create-task"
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
                    expected = 401 if user is None else (
                        403 if role == "reader" and method != "post" else 202
                    )
                    with self.subTest(method=method, role=role):
                        client = self.client_for(user)
                        response = getattr(client, method)(path, body, format="json") if body is not None else client.delete(path)
                        self.assertEqual(response.status_code, expected)
            self.assertEqual(update_task.call_count, 6)
            self.assertEqual(delete_task.call_count, 3)
            self.assertEqual(create_task.call_count, 4)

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
            with patch("blog.views.process_comment_creation.delay") as create_task:
                create_task.return_value.id = "comment-task"
                for role, user, expected in (
                    ("anonymous", None, 401),
                    ("reader", self.reader, 403),
                    ("author", self.author, 202),
                    ("staff", self.staff, 202),
                    ("superuser", self.superuser, 202),
                ):
                    with self.subTest(post=post.title, role=role, action="create comment"):
                        response = self.client_for(user).post(
                            path, {"content": "New comment"}, format="json"
                        )
                        self.assertEqual(response.status_code, expected)
                self.assertEqual(create_task.call_count, 3)
            for role, user, expected in (
                ("anonymous", None, 401),
                ("reader", self.reader, 403),
                ("author", self.author, 201),
                ("staff", self.staff, 201),
                ("superuser", self.superuser, 201),
            ):
                with self.subTest(post=post.title, role=role, action="like"):
                    response = self.client_for(user).post(
                        f"/api/blog/posts/id/{post.id}/like/", {}, format="json"
                    )
                    self.assertEqual(response.status_code, expected)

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

        with patch("moderation.tasks.process_moderation_review.delay") as task:
            task.return_value.id = "review-task"
            for role, user, expected in (
                ("anonymous", None, 401),
                ("reader", self.reader, 403),
                ("staff", self.staff, 200),
                ("superuser", self.superuser, 200),
            ):
                with self.subTest(action="review", role=role):
                    response = self.client_for(user).post(
                        f"/api/moderation/reports/{self.reader_report.id}/review/",
                        {"verdict": "rejected"}, format="json",
                    )
                    self.assertEqual(response.status_code, expected)
            self.assertEqual(task.call_count, 2)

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
