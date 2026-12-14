from django.contrib import admin
from django.conf import settings

from .models import ContactMessage


@admin.register(ContactMessage)
class ContactMessageAdmin(admin.ModelAdmin):
    list_display = [
        "subject",
        "name",
        "email",
        "ip_address",
        "status",
        "created_at",
        "updated_at",
    ]
    list_filter = ["status", "created_at", "updated_at"]
    search_fields = ["subject", "message", "name", "email"]

    def has_add_permission(self, request):
        return not settings.BETTER_AUTH_CUTOVER and super().has_add_permission(request)

    def has_change_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_change_permission(request, obj)

    def has_delete_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_delete_permission(request, obj)
