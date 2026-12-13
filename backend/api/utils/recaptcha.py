import requests
from django.conf import settings
from django.http import JsonResponse
from core.models import SiteInfo


def get_captcha_mode():
    site_info = SiteInfo.objects.first()
    return site_info.captcha_mode if site_info else "recaptcha"


def verify_recaptcha(recaptcha_token):
    """
    Applies the CAPTCHA mode selected during site setup.
    Returns a tuple (success, response).
    """
    if get_captcha_mode() == "none":
        return True, None

    if not settings.RECAPTCHA_SECRET_KEY:
        return False, JsonResponse(
            {"recaptcha": ["reCAPTCHA is not configured."]}, status=503
        )

    if not recaptcha_token:
        return False, JsonResponse(
            {"recaptcha": ["This field is required."]}, status=400
        )

    try:
        recaptcha_response = requests.post(
            "https://www.google.com/recaptcha/api/siteverify",
            data={"secret": settings.RECAPTCHA_SECRET_KEY, "response": recaptcha_token},
            timeout=5,
        ).json()
    except (requests.RequestException, ValueError):
        return False, JsonResponse(
            {"recaptcha": ["reCAPTCHA verification is unavailable."]}, status=503
        )

    if not recaptcha_response.get("success"):
        return False, JsonResponse(
            {"recaptcha": ["reCAPTCHA verification failed."]}, status=400
        )

    return True, None
