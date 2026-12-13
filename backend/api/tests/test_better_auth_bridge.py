from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import requests
from django.test import TestCase, override_settings
from rest_framework.request import Request
from rest_framework.test import APIRequestFactory

from api.authentication import AuthBridgeUnavailable, BetterAuthSessionAuthentication
from users.models import CustomUser


class BetterAuthBridgeTests(TestCase):
    def setUp(self):
        self.directory = TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        Path(self.directory.name, "auth-bridge-secret").write_text("disposable-bridge-secret-longer-than-32-characters")
        self.settings = override_settings(
            SETUP_CONFIG_DIR=self.directory.name,
            AUTH_BRIDGE_URL="http://auth-internal.test/internal/auth/session",
        )
        self.settings.enable()
        self.addCleanup(self.settings.disable)
        self.user = CustomUser.objects.create_user(
            username="stafffixture", email="stafffixture@example.test", password="Disposable123!",
            is_staff=True,
        )
        self.authenticator = BetterAuthSessionAuthentication()

    def request(self):
        return Request(APIRequestFactory().get(
            "/api/users/me/", HTTP_COOKIE="better-auth.session_token=opaque-fixture-token",
        ))

    @patch("api.authentication.requests.get")
    def test_verified_session_uses_django_staff_flags(self, get):
        get.return_value = Mock(status_code=200)
        get.return_value.json.return_value = {"user_id": str(self.user.uuid)}
        user, token = self.authenticator.authenticate(self.request())
        self.assertEqual(user.pk, self.user.pk)
        self.assertTrue(user.is_staff)
        self.assertIsNone(token)
        self.assertEqual(get.call_args.kwargs["timeout"], 3)

    @patch("api.authentication.requests.get")
    def test_revoked_or_inactive_session_is_rejected(self, get):
        get.return_value = Mock(status_code=401)
        self.assertIsNone(self.authenticator.authenticate(self.request()))
        self.user.is_active = False
        self.user.save(update_fields=["is_active"])
        get.return_value = Mock(status_code=200)
        get.return_value.json.return_value = {"user_id": str(self.user.uuid)}
        self.assertIsNone(self.authenticator.authenticate(self.request()))

    @patch("api.authentication.requests.get", side_effect=requests.ConnectionError())
    def test_bridge_outage_fails_closed(self, get):
        with self.assertRaises(AuthBridgeUnavailable):
            self.authenticator.authenticate(self.request())
