from django.contrib.admin.sites import AdminSite
from django.test import RequestFactory, SimpleTestCase, override_settings
from rest_framework.test import APIRequestFactory

from core.admin import PrivacyPolicyAdmin, SiteInfoAdmin, TermsOfServiceAdmin
from core.models import PrivacyPolicy, SiteInfo, TermsOfService

from .admin import ContactMessageAdmin
from .models import ContactMessage
from .views import ContactMessageView


class RetiredContactWriteTests(SimpleTestCase):
    @override_settings(BETTER_AUTH_CUTOVER=True)
    def test_old_contact_write_and_admin_edits_are_closed(self):
        request = APIRequestFactory().post(
            "/api/messages/contact/",
            {"name": "Test", "email": "test@example.test", "subject": "Hello", "message": "Hello"},
            format="json",
        )
        response = ContactMessageView.as_view()(request)
        self.assertEqual(response.status_code, 410)

        admin_request = RequestFactory().get("/admin/")
        site = AdminSite()
        for model, admin_class in (
            (ContactMessage, ContactMessageAdmin),
            (SiteInfo, SiteInfoAdmin),
            (PrivacyPolicy, PrivacyPolicyAdmin),
            (TermsOfService, TermsOfServiceAdmin),
        ):
            admin = admin_class(model, site)
            self.assertFalse(admin.has_add_permission(admin_request))
            self.assertFalse(admin.has_change_permission(admin_request))
            self.assertFalse(admin.has_delete_permission(admin_request))
