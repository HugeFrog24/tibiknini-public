from rest_framework import permissions


class IsSuperuserForWrites(permissions.BasePermission):
    def has_permission(self, request, view):
        return request.method in permissions.SAFE_METHODS or bool(
            request.user and request.user.is_superuser
        )


class IsVisibleOrAuthorOrStaff(permissions.BasePermission):
    def has_object_permission(self, request, view, obj):
        return (
            request.user == obj.author
            or request.user.is_staff
            or (not obj.hidden and not getattr(obj, "is_draft", False))
        )


class IsAuthorOrAdmin(permissions.BasePermission):
    def has_object_permission(self, request, view, obj):
        return request.user == obj.author or request.user.is_staff
