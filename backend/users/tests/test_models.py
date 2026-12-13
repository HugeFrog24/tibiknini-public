from io import BytesIO
from tempfile import TemporaryDirectory

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import TestCase, TransactionTestCase, override_settings
from PIL import Image

from ..models import CustomUser, Follow
from . import NoOutboundTasksMixin


class CustomUserModelTests(NoOutboundTasksMixin, TestCase):
    def test_create_custom_user(self):
        User = get_user_model()
        user = User.objects.create_user(
            username="testuser", email="testuser@example.com", password="testpassword"
        )
        self.assertEqual(user.username, "testuser")
        self.assertEqual(user.email, "testuser@example.com")
        self.assertTrue(user.check_password("testpassword"))
        self.assertFalse(user.is_staff)
        self.assertFalse(user.is_superuser)

    def test_create_custom_superuser(self):
        User = get_user_model()
        user = User.objects.create_superuser(
            username="testadmin", email="testadmin@example.com", password="testpassword"
        )
        self.assertEqual(user.username, "testadmin")
        self.assertEqual(user.email, "testadmin@example.com")
        self.assertTrue(user.check_password("testpassword"))
        self.assertTrue(user.is_staff)
        self.assertTrue(user.is_superuser)


class ProfileModelTests(NoOutboundTasksMixin, TestCase):
    def setUp(self):
        super().setUp()
        self.user = CustomUser.objects.create_user(
            username="testuser", email="testuser@example.com", password="testpassword"
        )

    def test_profile_created(self):
        self.assertIsNotNone(self.user.profile)

    def test_profile_delete_image(self):
        with TemporaryDirectory() as media_root, override_settings(MEDIA_ROOT=media_root):
            image_bytes = BytesIO()
            Image.new("RGB", (1, 1)).save(image_bytes, format="JPEG")
            profile = self.user.profile
            profile.image = SimpleUploadedFile(
                name="test_image.jpg", content=image_bytes.getvalue(), content_type="image/jpeg"
            )
            profile.save()
            image_name = profile.image.name
            self.assertTrue(profile.image.storage.exists(image_name))

            profile.delete_image()
            profile.refresh_from_db()
            self.assertFalse(profile.image)
            self.assertFalse(profile.image.storage.exists(image_name))

    def test_profile_str(self):
        self.assertEqual(str(self.user.profile), "testuser Profile")


class FollowModelTests(NoOutboundTasksMixin, TestCase):
    def setUp(self):
        super().setUp()
        self.user1 = CustomUser.objects.create_user(
            username="user1", email="user1@example.com", password="testpassword"
        )
        self.user2 = CustomUser.objects.create_user(
            username="user2", email="user2@example.com", password="testpassword"
        )

    def test_follow_created(self):
        follow = Follow.objects.create(
            follower=self.user1, following=self.user2
        )
        self.assertEqual(follow.follower, self.user1)
        self.assertEqual(follow.following, self.user2)

    def test_follow_str(self):
        follow = Follow.objects.create(
            follower=self.user1, following=self.user2
        )
        self.assertEqual(str(follow), "user1 follows user2")


class RawDeactivationTests(NoOutboundTasksMixin, TransactionTestCase):
    def test_sql_deactivation_revokes_better_auth_session(self):
        user = CustomUser.objects.create_user(
            username="rawdeactivate", email="rawdeactivate@example.test", password="testpassword"
        )
        # Better Auth creates this table after Django migrations in a new site.
        with connection.cursor() as cursor:
            cursor.execute('CREATE TABLE public."session" (id text PRIMARY KEY, "userId" text NOT NULL)')
            try:
                cursor.execute(
                    'INSERT INTO public."session" (id, "userId") VALUES (%s, %s)',
                    ["disposable-session", str(user.uuid)],
                )
                cursor.execute("UPDATE users_customuser SET is_active = false WHERE id = %s", [user.id])
                cursor.execute('SELECT count(*) FROM public."session" WHERE "userId" = %s', [str(user.uuid)])
                self.assertEqual(cursor.fetchone()[0], 0)
                cursor.execute("UPDATE users_customuser SET is_active = true WHERE id = %s", [user.id])
                cursor.execute('SELECT count(*) FROM public."session" WHERE "userId" = %s', [str(user.uuid)])
                self.assertEqual(cursor.fetchone()[0], 0)
            finally:
                cursor.execute('DROP TABLE public."session"')
