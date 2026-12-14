from django.contrib import admin
from django.conf import settings

from .models import PrivacyPolicy, SiteInfo, TermsOfService


@admin.register(SiteInfo)
class SiteInfoAdmin(admin.ModelAdmin):
    list_display = ("site_title", "site_description", "last_updated")
    fields = ("site_title", "site_description")

    def has_add_permission(self, request):
        return not settings.BETTER_AUTH_CUTOVER and super().has_add_permission(request)

    def has_change_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_change_permission(request, obj)

    def has_delete_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_delete_permission(request, obj)


@admin.register(PrivacyPolicy)
class PrivacyPolicyAdmin(admin.ModelAdmin):
    list_display = ("title", "version", "last_updated")
    fields = ("title", "content", "version")

    def has_add_permission(self, request):
        return not settings.BETTER_AUTH_CUTOVER and super().has_add_permission(request)

    def has_change_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_change_permission(request, obj)

    def has_delete_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_delete_permission(request, obj)


@admin.register(TermsOfService)
class TermsOfServiceAdmin(admin.ModelAdmin):
    list_display = ("title", "version", "last_updated")
    fields = ("title", "content", "version")

    def has_add_permission(self, request):
        return not settings.BETTER_AUTH_CUTOVER and super().has_add_permission(request)

    def has_change_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_change_permission(request, obj)

    def has_delete_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_delete_permission(request, obj)
