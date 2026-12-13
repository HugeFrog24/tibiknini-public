from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0016_remove_is_configured_field")]

    operations = [
        migrations.AddField(
            model_name="siteinfo",
            name="captcha_mode",
            field=models.CharField(
                choices=[("none", "No CAPTCHA"), ("recaptcha", "Google reCAPTCHA")],
                default="recaptcha",
                max_length=16,
            ),
        ),
        migrations.AddField(
            model_name="siteinfo",
            name="recaptcha_site_key",
            field=models.CharField(blank=True, default="", max_length=255),
        ),
    ]
