from channels.db import database_sync_to_async
from django.contrib.auth.models import AnonymousUser

from .authentication import AuthBridgeUnavailable, resolve_better_auth_cookie


class BetterAuthWebSocketMiddleware:
    def __init__(self, inner):
        self.inner = inner

    async def __call__(self, scope, receive, send):
        headers = dict(scope.get("headers", []))
        cookie = headers.get(b"cookie", b"").decode("latin1")
        try:
            user = await database_sync_to_async(resolve_better_auth_cookie)(cookie)
        except AuthBridgeUnavailable:
            user = None
        scope = dict(scope)
        scope["user"] = user or AnonymousUser()
        return await self.inner(scope, receive, send)
