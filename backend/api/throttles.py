from rest_framework.permissions import SAFE_METHODS
from rest_framework.throttling import AnonRateThrottle, UserRateThrottle


class WriteOnlyThrottle:
    def allow_request(self, request, view):
        if request.method in SAFE_METHODS:
            return True
        return super().allow_request(request, view)


class AnonWriteRateThrottle(WriteOnlyThrottle, AnonRateThrottle):
    scope = "anon_write"


class UserWriteRateThrottle(WriteOnlyThrottle, UserRateThrottle):
    scope = "user_write"
