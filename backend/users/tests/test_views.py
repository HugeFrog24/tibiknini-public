from io import BytesIO
from tempfile import TemporaryDirectory

from django.conf import settings
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse
from PIL import Image
from rest_framework import status
from rest_framework.test import APIClient, APITestCase

from ..models import CustomUser, Follow
from . import NoOutboundTasksMixin


class ProfileAPITests(NoOutboundTasksMixin, APITestCase):
    def setUp(self):
        super().setUp()
        media_root = TemporaryDirectory()
        self.addCleanup(media_root.cleanup)
        media_override = override_settings(MEDIA_ROOT=media_root.name)
        media_override.enable()
        self.addCleanup(media_override.disable)
        # These view tests use an isolated test database without the web setup
        # wizard. SetupMiddleware is covered by its own setup tests.
        middleware_override = override_settings(MIDDLEWARE=[
            name for name in settings.MIDDLEWARE if name != "backend.middleware.SetupMiddleware"
        ])
        middleware_override.enable()
        self.addCleanup(middleware_override.disable)
        self.client = APIClient()
        self.user1 = CustomUser.objects.create_user(
            username="user1", email="user1@example.com", password="testpassword"
        )
        self.user2 = CustomUser.objects.create_user(
            username="user2", email="user2@example.com", password="testpassword"
        )

    def image_upload(self):
        image_bytes = BytesIO()
        Image.new("RGB", (1, 1)).save(image_bytes, format="JPEG")
        return SimpleUploadedFile(
            name="test_image.jpg", content=image_bytes.getvalue(), content_type="image/jpeg"
        )

    def test_profile_detail_by_id_view(self):
        response = self.client.get(
            reverse("api:users:profile_detail_by_id", kwargs={"user_id": self.user1.id})
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["username"], self.user1.username)

    def test_profile_detail_view(self):
        response = self.client.get(
            reverse("api:users:profile_detail", kwargs={"username": self.user1.username})
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["username"], self.user1.username)

    def test_current_user_view(self):
        self.client.force_authenticate(user=self.user1)
        response = self.client.get(reverse("api:users:current_user"))
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["username"], self.user1.username)

    @override_settings(BETTER_AUTH_CUTOVER=False)
    def test_profile_image_update_view(self):
        self.client.force_authenticate(user=self.user1)
        response = self.client.patch(
            reverse("api:users:profile-image-update"),
            {"image": self.image_upload()},
            format="multipart",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIsNotNone(response.data["image"])

    @override_settings(BETTER_AUTH_CUTOVER=False)
    def test_profile_image_delete_view(self):
        self.client.force_authenticate(user=self.user1)
        self.user1.profile.image = self.image_upload()
        self.user1.profile.save()
        image_name = self.user1.profile.image.name
        self.assertTrue(self.user1.profile.image.storage.exists(image_name))
        response = self.client.delete(reverse("api:users:profile-image-delete"))
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.user1.profile.refresh_from_db()
        self.assertFalse(self.user1.profile.image)
        self.assertFalse(self.user1.profile.image.storage.exists(image_name))

    @override_settings(BETTER_AUTH_CUTOVER=True)
    def test_legacy_image_writes_rejected_after_cutover(self):
        self.client.force_authenticate(user=self.user1)
        self.assertEqual(
            self.client.patch(
                reverse("api:users:profile-image-update"),
                {"image": self.image_upload()},
                format="multipart",
            ).status_code,
            status.HTTP_410_GONE,
        )
        self.assertEqual(
            self.client.delete(reverse("api:users:profile-image-delete")).status_code,
            status.HTTP_410_GONE,
        )

    @override_settings(BETTER_AUTH_CUTOVER=True)
    def test_legacy_account_deletion_rejected_after_cutover(self):
        self.client.force_authenticate(user=self.user1)
        response = self.client.delete(
            reverse("api:users:profile-delete"),
            HTTP_X_ACCOUNT_DELETE_SECRET="old-bridge-secret",
        )
        self.assertEqual(response.status_code, status.HTTP_410_GONE)
        self.assertTrue(CustomUser.objects.filter(pk=self.user1.pk).exists())

    @override_settings(BETTER_AUTH_CUTOVER=False)
    def test_follow_create_get_delete_view(self):
        self.client.force_authenticate(user=self.user1)
        url = reverse("api:users:follow-detail", kwargs={
            "follower_username": self.user1.username,
            "following_username": self.user2.username,
        })
        response = self.client.post(url)
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertTrue(Follow.objects.filter(follower=self.user1, following=self.user2).exists())
        self.assertEqual(self.client.get(url).status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.post(url).status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.client.delete(url).status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(Follow.objects.filter(follower=self.user1, following=self.user2).exists())

    @override_settings(BETTER_AUTH_CUTOVER=False)
    def test_follow_cannot_impersonate_another_user(self):
        self.client.force_authenticate(user=self.user2)
        url = reverse("api:users:follow-detail", kwargs={
            "follower_username": self.user1.username,
            "following_username": self.user2.username,
        })
        response = self.client.post(
            url
        )
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertFalse(Follow.objects.filter(follower=self.user1, following=self.user2).exists())

    @override_settings(BETTER_AUTH_CUTOVER=True)
    def test_legacy_follow_writes_rejected_after_cutover(self):
        self.client.force_authenticate(user=self.user1)
        url = reverse("api:users:follow-detail", kwargs={
            "follower_username": self.user1.username,
            "following_username": self.user2.username,
        })
        self.assertEqual(self.client.post(url).status_code, status.HTTP_405_METHOD_NOT_ALLOWED)
        Follow.objects.create(follower=self.user1, following=self.user2)
        self.assertEqual(self.client.get(url).status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.delete(url).status_code, status.HTTP_405_METHOD_NOT_ALLOWED)
        self.assertTrue(Follow.objects.filter(follower=self.user1, following=self.user2).exists())

    @override_settings(BETTER_AUTH_CUTOVER=True)
    def test_follow_admin_is_read_only_after_cutover(self):
        self.user1.is_staff = True
        self.user1.is_superuser = True
        self.user1.save(update_fields=["is_staff", "is_superuser"])
        self.client.force_login(self.user1)
        follow = Follow.objects.create(follower=self.user1, following=self.user2)
        base = "/admin/users/follow/"
        self.assertEqual(self.client.get(base).status_code, 200)
        self.assertEqual(self.client.post(f"{base}add/", {}).status_code, 403)
        self.assertEqual(self.client.post(f"{base}{follow.id}/change/", {}).status_code, 403)
        self.assertEqual(self.client.post(f"{base}{follow.id}/delete/", {"post": "yes"}).status_code, 403)
        self.assertTrue(Follow.objects.filter(pk=follow.id).exists())
