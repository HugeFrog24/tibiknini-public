"""Resolve Better Auth sessions to the existing Django user model.

Django remains the owner of content IDs and staff permissions during migration.
The session token itself is verified by Better Auth, never parsed in Python.
"""

import uuid
from pathlib import Path

import requests
from django.conf import settings
from django.contrib.auth import get_user_model
from django.http import parse_cookie
from rest_framework.authentication import SessionAuthentication
from rest_framework.exceptions import APIException


class AuthBridgeUnavailable(APIException):
    status_code = 503
    default_detail = "Authentication service is unavailable."


def resolve_better_auth_cookie(cookie):
    cookies = parse_cookie(cookie)
    if not any(
        name in cookies
        for name in ("better-auth.session_token", "__Secure-better-auth.session_token")
    ):
        return None

    config_dir = getattr(settings, "SETUP_CONFIG_DIR", None)
    if not config_dir:
        raise AuthBridgeUnavailable()
    secret_path = Path(config_dir) / "auth-bridge-secret"
    try:
        secret = secret_path.read_text().strip()
        if len(secret) < 32:
            raise ValueError("Authentication secret is too short")
    except (OSError, ValueError) as error:
        raise AuthBridgeUnavailable() from error

    try:
        response = requests.get(
            settings.AUTH_BRIDGE_URL,
            headers={"Cookie": cookie, "x-auth-bridge-secret": secret},
            timeout=3,
        )
    except requests.RequestException as error:
        raise AuthBridgeUnavailable() from error

    if response.status_code == 401:
        return None
    if response.status_code != 200:
        raise AuthBridgeUnavailable()
    try:
        auth_id = uuid.UUID(response.json()["user_id"])
    except (ValueError, KeyError, TypeError) as error:
        raise AuthBridgeUnavailable() from error
    return get_user_model().objects.filter(uuid=auth_id, is_active=True).first()


class BetterAuthSessionAuthentication(SessionAuthentication):
    def authenticate_header(self, request):
        return "BetterAuth"

    def authenticate(self, request):
        user = resolve_better_auth_cookie(request.META.get("HTTP_COOKIE", ""))
        if user is None:
            return None
        self.enforce_csrf(request)
        return (user, None)
