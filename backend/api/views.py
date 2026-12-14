import logging
import os
import re
import smtplib
from datetime import datetime
from email.mime.text import MIMEText

from celery import shared_task
from django.conf import settings
from django.contrib.auth import authenticate, get_user_model
from django.contrib.auth import login as auth_login
from django.core.management import call_command
from django.db import OperationalError, connections, transaction
from django.http import HttpResponse, JsonResponse
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import generics, status
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from core.models import SiteInfo, SMTPSettings
from core.tasks import send_scheduled_email
from navbar.models import NavbarItem

from .serializers import NavbarItemSerializer
from .utils import get_setup_status
from .utils.setup import setup_write_lock, update_setup_env
from .utils.recaptcha import verify_recaptcha

User = get_user_model()


class SetupWriteGuard:
    setup_step = None

    def dispatch(self, request, *args, **kwargs):
        if request.method != "POST":
            return super().dispatch(request, *args, **kwargs)
        if settings.BETTER_AUTH_CUTOVER:
            return JsonResponse({"detail": "Use the React Router setup wizard."}, status=410)
        try:
            with setup_write_lock():
                return super().dispatch(request, *args, **kwargs)
        except BlockingIOError:
            return JsonResponse({"detail": "A setup step is already running."}, status=409)

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        setup_status = get_setup_status()
        if all(setup_status.values()):
            raise PermissionDenied("Setup is already complete.")
        if self.setup_step and setup_status[self.setup_step]:
            raise PermissionDenied("This setup step is already complete.")
        prerequisites = {
            "superuser_exists": ("database_configured",),
            "site_title_set": ("database_configured", "superuser_exists"),
            "email_configured": ("database_configured", "superuser_exists", "site_title_set"),
        }
        if self.setup_step and not all(
            setup_status[step] for step in prerequisites.get(self.setup_step, ())
        ):
            raise PermissionDenied("Complete earlier setup steps first.")


@ensure_csrf_cookie
def set_csrf_token(request):
    """
    This view sets the CSRF cookie on the client.
    """
    return HttpResponse(status=200)


class NavbarItemList(generics.ListAPIView):
    queryset = NavbarItem.objects.all()
    serializer_class = NavbarItemSerializer


class ReCaptchaLoginView(APIView):
    def post(self, request, *args, **kwargs):
        if settings.BETTER_AUTH_CUTOVER:
            return JsonResponse({"detail": "Use Better Auth login."}, status=410)
        username = request.data.get("username")
        password = request.data.get("password")
        recaptcha_token = request.data.get("recaptcha")

        is_valid, response = verify_recaptcha(recaptcha_token)
        if not is_valid:
            return response

        user = authenticate(request, username=username, password=password)

        if user is not None:
            auth_login(request, user)
            return JsonResponse({
                "detail": "Successfully logged in.",
                "user": {
                    "id": user.id,
                    "username": user.username,
                    "email": user.email,
                    "is_staff": user.is_staff,
                    "is_superuser": user.is_superuser,
                },
            })
        else:
            return JsonResponse(
                {"detail": "Invalid login credentials."},
                status=status.HTTP_400_BAD_REQUEST,
            )


class LegacyAuthLogoutView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        return JsonResponse({"detail": "Use Better Auth logout."}, status=410)


class CaptchaConfigView(APIView):
    throttle_classes = []

    def get(self, request):
        site_info = SiteInfo.objects.first()
        mode = site_info.captcha_mode if site_info else "recaptcha"
        site_key = site_info.recaptcha_site_key if site_info else ""
        return JsonResponse({"mode": mode, "site_key": site_key if mode == "recaptcha" else ""})


class SetupView(SetupWriteGuard, APIView):
    setup_step = "database_configured"

    @transaction.non_atomic_requests
    def post(self, request, *args, **kwargs):
        db_host = request.data.get("db_host")
        db_port = request.data.get("db_port")
        db_name = request.data.get("db_name")
        db_user = request.data.get("db_user")
        db_password = request.data.get("db_password")

        db_settings = {
            "POSTGRES_HOST": db_host,
            "POSTGRES_PORT": db_port,
            "POSTGRES_DB": db_name,
            "POSTGRES_USER": db_user,
            "POSTGRES_PASSWORD": db_password,
        }

        previous_settings = settings.DATABASES["default"].copy()
        try:
            # Update Django's database configuration
            database_settings = {
                "NAME": db_name,
                "USER": db_user,
                "PASSWORD": db_password,
                "HOST": db_host,
                "PORT": db_port,
            }
            # Keep Django's normalized connection options. Replacing the whole
            # dictionary drops defaults such as OPTIONS and breaks migrations.
            settings.DATABASES["default"].update(database_settings)
            connection = connections["default"]
            connection.close()
            connection.settings_dict.update(database_settings)

            # Run migrations
            call_command("migrate")

            # Initialize default report reasons
            call_command("init_report_reasons")

            update_setup_env(db_settings)

            setup_status = get_setup_status()

            return JsonResponse(
                {"detail": "Database setup complete", **setup_status},
                status=status.HTTP_200_OK,
            )
        except Exception as e:
            settings.DATABASES["default"].update(previous_settings)
            connection = connections["default"]
            connection.close()
            connection.settings_dict.update(previous_settings)
            logging.error(f"Error during database setup: {str(e)}", exc_info=True)
            if isinstance(e, OperationalError):
                return JsonResponse(
                    {"detail": "Could not connect to the database. Check the connection details."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            return JsonResponse(
                {"error": "An internal server error occurred. Please try again later."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )


class SetupSiteInfoView(SetupWriteGuard, APIView):
    setup_step = "site_title_set"

    def post(self, request, *args, **kwargs):
        site_title = request.data.get("site_title")
        captcha_mode = request.data.get("captcha_mode", "recaptcha")
        site_key = request.data.get("recaptcha_site_key", "")
        secret_key = request.data.get("recaptcha_secret_key", "")

        if captcha_mode not in ("none", "recaptcha"):
            return JsonResponse({"detail": "Invalid CAPTCHA mode."}, status=400)
        if captcha_mode == "recaptcha" and not all(
            re.fullmatch(r"[A-Za-z0-9_-]{1,255}", key or "")
            for key in (site_key, secret_key)
        ):
            return JsonResponse(
                {"detail": "Valid reCAPTCHA site and secret keys are required."},
                status=400,
            )

        try:
            with transaction.atomic():
                # The fixture command writes several rows; roll them back if
                # the config bind mount cannot accept the CAPTCHA setting.
                call_command("load_site_info")
                site_info = SiteInfo.objects.first()
                if site_info:
                    site_info.site_title = site_title
                    site_info.captcha_mode = captcha_mode
                    site_info.recaptcha_site_key = site_key if captcha_mode == "recaptcha" else ""
                    site_info.save()
                update_setup_env({"RECAPTCHA_SECRET_KEY": secret_key if captcha_mode == "recaptcha" else None})
            settings.RECAPTCHA_SECRET_KEY = secret_key if captcha_mode == "recaptcha" else None

            setup_status = get_setup_status()

            return JsonResponse(
                {"detail": "Site info setup complete", **setup_status},
                status=status.HTTP_200_OK,
            )
        except Exception as e:
            logging.error(f"Error during site info setup: {str(e)}", exc_info=True)
            return JsonResponse(
                {"error": "An internal server error occurred. Please try again later."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )


class CreateSuperUserView(SetupWriteGuard, APIView):
    setup_step = "superuser_exists"

    def post(self, request, *args, **kwargs):
        admin_username = request.data.get("admin_username")
        admin_email = request.data.get("admin_email")
        admin_password = request.data.get("admin_password")

        try:
            with transaction.atomic():
                if not User.objects.filter(is_superuser=True).exists():
                    User.objects.create_superuser(
                        username=admin_username,
                        email=admin_email,
                        password=admin_password,
                    )

                    setup_status = get_setup_status()

                    return JsonResponse(
                        {"detail": "Superuser created successfully", **setup_status},
                        status=status.HTTP_201_CREATED,
                    )
                else:
                    setup_status = get_setup_status()

                    return JsonResponse(
                        {"detail": "Superuser already exists", **setup_status},
                        status=status.HTTP_200_OK,
                    )
        except Exception as e:
            logging.error(f"Error during superuser creation: {str(e)}", exc_info=True)
            return JsonResponse(
                {"error": "An internal server error occurred. Please try again later."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )


class SetupEmailView(SetupWriteGuard, APIView):
    setup_step = "email_configured"

    def post(self, request, *args, **kwargs):
        host = request.data.get("host")
        port = request.data.get("port")
        username = request.data.get("username")
        password = request.data.get("password")
        use_tls = request.data.get("use_tls", True)
        from_email = request.data.get("from_email")

        if not all([host, port, from_email]) or bool(username) != bool(password):
            return JsonResponse(
                {"detail": "SMTP host, port and from email are required. Supply both username and password, or neither."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            # Test SMTP connection
            server = smtplib.SMTP(host, int(port))
            if use_tls:
                server.starttls()
            if username and password:
                server.login(username, password)

            # Send test email
            msg = MIMEText("This is a test email from your application setup.")
            msg["Subject"] = "Test Email"
            msg["From"] = from_email
            msg["To"] = from_email
            server.send_message(msg)
            server.quit()

            # Save settings
            smtp_settings = SMTPSettings.objects.first()
            if not smtp_settings:
                smtp_settings = SMTPSettings()

            smtp_settings.host = host
            smtp_settings.port = port
            smtp_settings.username = username or ""
            smtp_settings.password = password or ""
            smtp_settings.use_tls = use_tls
            smtp_settings.from_email = from_email
            smtp_settings.save()

            setup_status = get_setup_status()
            return JsonResponse(
                {"detail": "Email configuration successful!", **setup_status},
                status=status.HTTP_200_OK,
            )

        except Exception as e:
            logging.error(f"Error during email setup: {str(e)}", exc_info=True)
            return JsonResponse(
                {"detail": "Failed to configure email settings. Please check your configuration."},
                status=status.HTTP_400_BAD_REQUEST,
            )


@api_view(["POST"])
def send_test_email(request):
    """Send a test email using the current SMTP configuration"""
    if settings.BETTER_AUTH_CUTOVER:
        return Response({"detail": "Use the React Router setup wizard."}, status=410)
    if all(get_setup_status().values()):
        return Response({"detail": "Setup is already complete."}, status=403)
    try:
        recipient = request.data.get("email")
        if not recipient:
            return Response({"detail": "Email address is required"}, status=400)

        send_scheduled_email.delay(
            subject="Test Email from Your Application",
            recipient_list=[recipient],
            template_name="email/test_email.html",
            context={
                "recipient": recipient,
                "timestamp": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            },
        )
        return Response({"detail": "Test email has been queued"}, status=200)
    except Exception as e:
        logger = logging.getLogger(__name__)
        logger.error(f"Failed to send test email: {str(e)}")
        return Response(
            {"detail": "Failed to send test email. Please check your email configuration."}, 
            status=500
        )


class SetupStatusView(APIView):
    throttle_classes = []

    def get(self, request):
        setup_status = get_setup_status()
        overall_status = "complete" if all(setup_status.values()) else "incomplete"
        status_code = (
            status.HTTP_200_OK
            if overall_status == "complete"
            else status.HTTP_503_SERVICE_UNAVAILABLE
        )

        return JsonResponse(
            {**setup_status, "status": overall_status}, status=status_code
        )
