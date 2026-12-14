from unittest.mock import patch

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from core.models import SMTPSettings


@override_settings(BETTER_AUTH_CUTOVER=False)
class EmailSetupTests(TestCase):
    setup_status = {"database_configured": True, "superuser_exists": True, "site_title_set": True, "email_configured": False}

    @patch("api.views.smtplib.SMTP")
    def test_local_smtp_without_auth_completes_setup(self, smtp):
        with patch("api.views.get_setup_status", return_value=self.setup_status):
            response = APIClient().post(
                "/api/setup/email/",
                {
                    "host": "mailpit",
                    "port": 1025,
                    "username": "",
                    "password": "",
                    "from_email": "audit@example.test",
                    "use_tls": False,
                },
                format="json",
            )

        self.assertEqual(response.status_code, 200)
        self.assertTrue(SMTPSettings.objects.first().is_configured)
        smtp.return_value.login.assert_not_called()
        smtp.return_value.send_message.assert_called_once()

    @patch("api.views.smtplib.SMTP")
    def test_partial_smtp_credentials_are_rejected(self, smtp):
        with patch("api.views.get_setup_status", return_value=self.setup_status):
            response = APIClient().post(
                "/api/setup/email/",
                {
                    "host": "mailpit",
                    "port": 1025,
                    "username": "partial",
                    "password": "",
                    "from_email": "audit@example.test",
                    "use_tls": False,
                },
                format="json",
            )

        self.assertEqual(response.status_code, 400)
        self.assertFalse(SMTPSettings.objects.exists())
        smtp.assert_not_called()


class CutoverSetupTests(TestCase):
    @override_settings(BETTER_AUTH_CUTOVER=True)
    def test_legacy_setup_writes_are_retired(self):
        client = APIClient()
        for path in ("/api/setup/", "/api/create-superuser/", "/api/setup/site-info/",
                     "/api/setup/email/", "/api/setup/test-email/"):
            self.assertEqual(client.post(path, {}, format="json").status_code, 410, path)
