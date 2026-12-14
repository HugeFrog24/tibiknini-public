from django.conf import settings
from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin
from django.contrib.auth.forms import UserChangeForm
from django.core.exceptions import ValidationError

from .models import CustomUser, Follow, Profile
from .validators import validate_unique_username


class CustomUserChangeForm(UserChangeForm):
    class Meta(UserChangeForm.Meta):
        model = CustomUser
        fields = "__all__"

    def clean_username(self):
        username = self.cleaned_data["username"]

        try:
            validate_unique_username(username, user_instance=self.instance)
        except ValidationError as e:
            self.add_error("username", e)

        return username

    def clean(self):
        cleaned_data = super().clean()
        return cleaned_data


@admin.register(CustomUser)
class CustomUserAdmin(BaseUserAdmin):
    form = CustomUserChangeForm
    list_display = ("username", "email", "first_name", "last_name", "is_staff")
    search_fields = ("username", "email", "first_name", "last_name")
    ordering = ("username",)

    def has_add_permission(self, request):
        return not settings.BETTER_AUTH_CUTOVER and super().has_add_permission(request)

    def has_change_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_change_permission(request, obj)

    def has_delete_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_delete_permission(request, obj)


@admin.register(Profile)
class ProfileAdmin(admin.ModelAdmin):
    def has_add_permission(self, request):
        return not settings.BETTER_AUTH_CUTOVER and super().has_add_permission(request)

    def has_change_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_change_permission(request, obj)

    def has_delete_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_delete_permission(request, obj)


@admin.register(Follow)
class FollowAdmin(admin.ModelAdmin):
    actions = None

    def has_add_permission(self, request):
        return not settings.BETTER_AUTH_CUTOVER and super().has_add_permission(request)

    def has_change_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_change_permission(request, obj)

    def has_delete_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_delete_permission(request, obj)
