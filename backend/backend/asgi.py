"""
ASGI config for tibiknini project.

It exposes the ASGI callable as a module-level variable named ``application``.

For more information on this file, see
https://docs.djangoproject.com/en/4.2/howto/deployment/asgi/
"""

import os

from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "backend.settings")
django_asgi_app = get_asgi_application()

from channels.auth import AuthMiddlewareStack
from channels.routing import ProtocolTypeRouter, URLRouter
from django.conf import settings

from api.websocket_auth import BetterAuthWebSocketMiddleware

from presence.routing import websocket_urlpatterns

application = ProtocolTypeRouter(
    {
        "http": django_asgi_app,
        "websocket": (
            BetterAuthWebSocketMiddleware(URLRouter(websocket_urlpatterns))
            if settings.BETTER_AUTH_CUTOVER
            else AuthMiddlewareStack(URLRouter(websocket_urlpatterns))
        ),
    }
)
