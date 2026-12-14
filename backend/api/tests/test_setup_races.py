import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.test import SimpleTestCase, TestCase, override_settings
from rest_framework.test import APIClient

from api.utils.setup import get_setup_status, setup_write_lock, update_setup_env


class SetupConfigRaceTests(SimpleTestCase):
    def test_setup_lock_rejects_overlapping_writes(self):
        with TemporaryDirectory() as directory, override_settings(SETUP_CONFIG_DIR=directory):
            with setup_write_lock():
                with self.assertRaises(BlockingIOError):
                    with setup_write_lock():
                        pass

    def test_config_update_preserves_other_keys_and_removes_old_secret(self):
        with TemporaryDirectory() as directory, override_settings(SETUP_CONFIG_DIR=directory):
            path = Path(directory) / "backend.env"
            path.write_text("POSTGRES_DB=original\nRECAPTCHA_SECRET_KEY=old\n")
            update_setup_env({"POSTGRES_DB": "new", "RECAPTCHA_SECRET_KEY": None})
            self.assertEqual(path.read_text(), "POSTGRES_DB=new\n")
            self.assertFalse(list(Path(directory).glob(".backend-env-*")))


class SetupStateRaceTests(TestCase):
    def test_status_read_does_not_change_process_environment(self):
        with TemporaryDirectory() as directory, override_settings(SETUP_CONFIG_DIR=directory):
            (Path(directory) / "backend.env").write_text(
                "POSTGRES_HOST=other\nPOSTGRES_PORT=5432\nPOSTGRES_DB=other\n"
                "POSTGRES_USER=other\nPOSTGRES_PASSWORD=other\n"
            )
            with patch.dict(os.environ, {"POSTGRES_DB": "original"}):
                get_setup_status()
                self.assertEqual(os.environ["POSTGRES_DB"], "original")

    @override_settings(BETTER_AUTH_CUTOVER=False)
    def test_site_step_requires_admin_step(self):
        setup_status = {
            "database_configured": True,
            "superuser_exists": False,
            "site_title_set": False,
            "email_configured": False,
        }
        with TemporaryDirectory() as directory, override_settings(SETUP_CONFIG_DIR=directory):
            with patch("api.views.get_setup_status", return_value=setup_status):
                response = APIClient().post(
                    "/api/setup/site-info/",
                    {"site_title": "Too early", "captcha_mode": "none"},
                    format="json",
                )
        self.assertEqual(response.status_code, 403)
