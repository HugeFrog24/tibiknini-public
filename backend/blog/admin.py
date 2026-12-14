from django.contrib import admin
from django.conf import settings

from .models import BlogPost, Comment, Like, Tag


@admin.register(BlogPost)
class BlogPostAdmin(admin.ModelAdmin):
    # Keep archived posts inspectable without another publication path.
    actions = None
    list_display = ("id", "title", "author", "is_draft", "hidden", "pub_date")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(Like)
class LikeAdmin(admin.ModelAdmin):
    actions = None
    list_display = ("id", "user", "post", "created")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(Tag)
class TagAdmin(admin.ModelAdmin):
    list_display = ("name", "color")
    search_fields = ("name",)

    def has_add_permission(self, request):
        return not settings.BETTER_AUTH_CUTOVER and super().has_add_permission(request)

    def has_change_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_change_permission(request, obj)

    def has_delete_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_delete_permission(request, obj)


@admin.register(Comment)
class CommentAdmin(admin.ModelAdmin):
    actions = None
    list_display = ("blog_post", "author", "content", "hidden", "pinned", "pub_date")
    search_fields = ("content",)
    list_filter = ("blog_post", "author", "hidden", "pub_date")
    date_hierarchy = "pub_date"
    ordering = ("-pub_date",)
    readonly_fields = ("blog_post", "author", "content", "pub_date")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return not settings.BETTER_AUTH_CUTOVER and super().has_change_permission(request, obj)

    def has_delete_permission(self, request, obj=None):
        return False
