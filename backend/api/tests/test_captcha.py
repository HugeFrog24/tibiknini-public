import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from api.utils.recaptcha import verify_recaptcha
from api.throttles import AnonWriteRateThrottle
from core.models import SiteInfo


@override_settings(BETTER_AUTH_CUTOVER=False, SETUP_CONFIG_DIR=None)
class CaptchaModeTests(TestCase):
    # Legacy login behavior and setup-file writes must be independent of the
    # running stack's cutover flag and persistent /config bind mount.
    def setUp(self):
        self.site = SiteInfo.objects.create(
            site_title="Test site", site_description="Test description"
        )

    @patch("api.utils.recaptcha.requests.post")
    def test_no_captcha_mode_does_not_call_google(self, post):
        self.site.captcha_mode = "none"
        self.site.save(update_fields=["captcha_mode"])

        valid, response = verify_recaptcha(None)

        self.assertTrue(valid)
        self.assertIsNone(response)
        post.assert_not_called()

    @override_settings(RECAPTCHA_SECRET_KEY=None)
    @patch("api.utils.recaptcha.requests.post")
    def test_recaptcha_mode_fails_closed_without_secret(self, post):
        valid, response = verify_recaptcha(None)

        self.assertFalse(valid)
        self.assertEqual(response.status_code, 503)
        post.assert_not_called()

    @patch("api.utils.recaptcha.requests.post")
    def test_login_succeeds_without_google_in_no_captcha_mode(self, post):
        self.site.captcha_mode = "none"
        self.site.save(update_fields=["captcha_mode"])
        get_user_model().objects.create_user(
            username="audituser", email="audit@example.test", password="AuditPass2345!"
        )
        complete_status = {
            "database_configured": True,
            "superuser_exists": True,
            "site_title_set": True,
            "email_configured": True,
        }

        with patch("backend.middleware.get_setup_status", return_value=complete_status):
            response = APIClient().post(
                "/api/auth/login/",
                {"username": "audituser", "password": "AuditPass2345!"},
                format="json",
            )

        self.assertEqual(response.status_code, 200)
        post.assert_not_called()

    def test_site_setup_can_select_no_captcha(self):
        initial_updated = self.site.last_updated
        setup_status = {"database_configured": True, "superuser_exists": True, "site_title_set": False, "email_configured": False}
        with TemporaryDirectory() as directory:
            with override_settings(BASE_DIR=Path(directory)):
                with patch("api.views.call_command"), patch("api.views.get_setup_status", return_value=setup_status):
                    response = APIClient().post(
                        "/api/setup/site-info/",
                        {"site_title": "Demo", "captcha_mode": "none"},
                        format="json",
                    )

        self.assertEqual(response.status_code, 200)
        self.site.refresh_from_db()
        self.assertEqual(self.site.captcha_mode, "none")
        self.assertEqual(self.site.site_title, "Demo")
        self.assertGreater(self.site.last_updated, initial_updated)

    def test_site_setup_rejects_recaptcha_without_keys(self):
        setup_status = {"database_configured": True, "superuser_exists": True, "site_title_set": False, "email_configured": False}
        with TemporaryDirectory() as directory:
            with override_settings(BASE_DIR=Path(directory)):
                with patch("api.views.get_setup_status", return_value=setup_status):
                    response = APIClient().post(
                        "/api/setup/site-info/",
                        {"site_title": "Demo", "captcha_mode": "recaptcha"},
                        format="json",
                    )

        self.assertEqual(response.status_code, 400)
        self.site.refresh_from_db()
        self.assertEqual(self.site.captcha_mode, "recaptcha")

    def test_site_setup_persists_recaptcha_keys_from_web_form(self):
        setup_status = {"database_configured": True, "superuser_exists": True, "site_title_set": False, "email_configured": False}
        with TemporaryDirectory() as directory:
            with override_settings(BASE_DIR=Path(directory)):
                with patch("api.views.call_command"), patch("api.views.get_setup_status", return_value=setup_status), patch.dict(os.environ):
                    response = APIClient().post(
                        "/api/setup/site-info/",
                        {
                            "site_title": "Demo",
                            "captcha_mode": "recaptcha",
                            "recaptcha_site_key": "site_key_123",
                            "recaptcha_secret_key": "secret_key_123",
                        },
                        format="json",
                    )
                    saved_config = (Path(directory) / ".env").read_text()

        self.assertEqual(response.status_code, 200)
        self.site.refresh_from_db()
        self.assertEqual(self.site.recaptcha_site_key, "site_key_123")
        self.assertIn("RECAPTCHA_SECRET_KEY=secret_key_123", saved_config)

    def test_site_step_rolls_back_if_config_write_fails(self):
        setup_status = {"database_configured": True, "superuser_exists": True, "site_title_set": False, "email_configured": False}
        with TemporaryDirectory() as directory, override_settings(BASE_DIR=Path(directory)):
            with patch("api.views.get_setup_status", return_value=setup_status), patch(
                "api.views.call_command"
            ), patch("api.views.update_setup_env", side_effect=OSError("config unavailable")):
                response = APIClient().post(
                    "/api/setup/site-info/",
                    {"site_title": "Uncommitted", "captcha_mode": "none"},
                    format="json",
                )
        self.assertEqual(response.status_code, 500)
        self.site.refresh_from_db()
        self.assertEqual(self.site.site_title, "Test site")

    def test_public_metadata_reads_do_not_exhaust_login_quota(self):
        self.site.captcha_mode = "none"
        self.site.save(update_fields=["captcha_mode"])
        cache.clear()
        client = APIClient()
        complete_status = dict.fromkeys(
            ("database_configured", "superuser_exists", "site_title_set", "email_configured"),
            True,
        )
        with patch("backend.middleware.get_setup_status", return_value=complete_status), patch(
            "api.views.get_setup_status", return_value=complete_status
        ):
            for _ in range(110):
                self.assertEqual(client.get("/api/core/site-title/").status_code, 200)
                self.assertEqual(client.get("/api/auth/captcha-config/").status_code, 200)
                self.assertEqual(client.get("/api/setup/status/").status_code, 200)
            login = client.post(
                "/api/auth/login/",
                {"username": "missing", "password": "wrong"},
                format="json",
            )
        self.assertEqual(login.status_code, 400)

    def test_write_quota_still_limits_repeated_login_attempts(self):
        self.site.captcha_mode = "none"
        self.site.save(update_fields=["captcha_mode"])
        cache.clear()
        client = APIClient()
        complete_status = dict.fromkeys(
            ("database_configured", "superuser_exists", "site_title_set", "email_configured"),
            True,
        )
        with patch("backend.middleware.get_setup_status", return_value=complete_status), patch.object(
            AnonWriteRateThrottle, "get_rate", return_value="2/hour"
        ):
            self.assertEqual(client.post("/api/auth/login/", {}, format="json").status_code, 400)
            self.assertEqual(client.get("/api/core/site-title/").status_code, 200)
            self.assertEqual(client.post("/api/auth/login/", {}, format="json").status_code, 400)
            self.assertEqual(client.post("/api/auth/login/", {}, format="json").status_code, 429)

    def test_saved_title_is_visible_during_incomplete_email_setup(self):
        status = {
            "database_configured": True,
            "superuser_exists": True,
            "site_title_set": True,
            "email_configured": False,
        }
        with patch("backend.middleware.get_setup_status", return_value=status):
            response = APIClient().get("/api/core/site-title/")
            login = APIClient().post("/api/auth/login/", {}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["site_name"], "Test site")
        self.assertEqual(login.status_code, 503)

    def test_incomplete_email_step_does_not_reopen_completed_setup_steps(self):
        cache.clear()
        setup_status = {
            "database_configured": True,
            "superuser_exists": True,
            "site_title_set": True,
            "email_configured": False,
        }
        client = APIClient()
        with patch("api.views.get_setup_status", return_value=setup_status):
            database = client.post("/api/setup/", {}, format="json")
            admin = client.post("/api/create-superuser/", {}, format="json")
            site = client.post(
                "/api/setup/site-info/",
                {"site_title": "Hijacked", "captcha_mode": "none"},
                format="json",
            )

        self.assertEqual([database.status_code, admin.status_code, site.status_code], [403, 403, 403])
        self.site.refresh_from_db()
        self.assertEqual(self.site.site_title, "Test site")
        self.assertEqual(self.site.captcha_mode, "recaptcha")
