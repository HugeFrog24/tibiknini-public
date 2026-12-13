import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from core.models import SiteInfo


class CaptchaRecoveryTests(TestCase):
    def setUp(self):
        self.directory = TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.config = Path(self.directory.name)
        (self.config / "auth-bridge-secret").write_text("disposable-bridge-secret")
        (self.config / "backend.env").write_text("RECAPTCHA_SECRET_KEY=\n")
        self.settings = override_settings(
            SETUP_CONFIG_DIR=self.directory.name,
            BETTER_AUTH_CUTOVER=True,
            RECAPTCHA_SECRET_KEY=None,
        )
        self.settings.enable()
        self.addCleanup(self.settings.disable)
        self.site = SiteInfo.objects.create(site_title="Restored site", captcha_mode="recaptcha")
        self.admin = get_user_model().objects.create_superuser(
            username="recoveryadmin", email="admin@example.test", password="Disposable123!"
        )
        self.credential = "pbkdf2_sha256$123$fixture$hash"
        self.complete = dict.fromkeys(
            ("database_configured", "superuser_exists", "site_title_set", "email_configured"), True
        )
        self.client = APIClient()

    def submit(self, choice="none", secret="disposable-bridge-secret", **changes):
        body = {
            "admin_uuid": str(self.admin.uuid),
            "credential_fingerprint": hashlib.sha256(self.credential.encode()).hexdigest(),
            "captcha_mode": choice,
            "recaptcha_site_key": "site_key_123" if choice == "recaptcha" else "",
            "recaptcha_secret_key": "secret_key_123" if choice == "recaptcha" else "",
            **changes,
        }
        headers = {"HTTP_X_AUTH_BRIDGE_SECRET": secret} if secret else {}
        with patch("backend.middleware.get_setup_status", return_value=self.complete), patch(
            "api.views.get_setup_status", return_value=self.complete
        ), patch("api.views.connections") as connections:
            connections.__getitem__.return_value.cursor.return_value.__enter__.return_value.fetchone.return_value = (
                self.credential,
            )
            return self.client.post("/internal/setup/captcha-recovery/", body, format="json", **headers)

    def test_requires_bridge_secret(self):
        self.assertEqual(self.submit(secret="").status_code, 404)
        self.site.refresh_from_db()
        self.assertEqual(self.site.captcha_mode, "recaptcha")

    def test_rejects_non_admin_or_stale_credential(self):
        self.admin.is_superuser = False
        self.admin.save(update_fields=["is_superuser"])
        self.assertEqual(self.submit().status_code, 403)
        self.admin.is_superuser = True
        self.admin.save(update_fields=["is_superuser"])
        self.assertEqual(self.submit(credential_fingerprint="0" * 64).status_code, 403)

    def test_explicit_opt_out_persists_and_closes_recovery(self):
        self.assertEqual(self.submit().status_code, 200)
        self.site.refresh_from_db()
        self.assertEqual((self.site.captcha_mode, self.site.recaptcha_site_key), ("none", ""))
        self.assertNotIn("RECAPTCHA_SECRET_KEY", (self.config / "backend.env").read_text())
        self.assertEqual(self.submit().status_code, 409)

    def test_can_save_keys_and_requires_both(self):
        self.assertEqual(self.submit(choice="recaptcha", recaptcha_secret_key="").status_code, 400)
        self.assertEqual(self.submit(choice="recaptcha").status_code, 200)
        self.site.refresh_from_db()
        self.assertEqual(self.site.recaptcha_site_key, "site_key_123")
        self.assertIn("RECAPTCHA_SECRET_KEY=secret_key_123", (self.config / "backend.env").read_text())
        self.assertEqual(self.submit().status_code, 409)

    def test_config_write_failure_rolls_back_site_choice(self):
        with patch("api.views.update_setup_env", side_effect=OSError("config unavailable")):
            self.assertEqual(self.submit().status_code, 503)
        self.site.refresh_from_db()
        self.assertEqual(self.site.captcha_mode, "recaptcha")
