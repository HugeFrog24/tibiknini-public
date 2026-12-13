from unittest.mock import patch


class NoOutboundTasksMixin:
    """Keep user model tests from enqueueing mail into a running Redis stack."""

    def setUp(self):
        super().setUp()
        patcher = patch("users.signals.send_scheduled_email.delay")
        patcher.start()
        self.addCleanup(patcher.stop)
