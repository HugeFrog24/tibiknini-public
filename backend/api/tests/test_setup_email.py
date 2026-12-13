from unittest.mock import patch

from django.test import TestCase
from rest_framework.test import APIClient

from core.models import SMTPSettings


class EmailSetupTests(TestCase):
    @patch("api.views.smtplib.SMTP")
    def test_local_smtp_without_auth_completes_setup(self, smtp):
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
