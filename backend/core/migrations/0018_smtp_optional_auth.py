from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0017_siteinfo_captcha_mode")]

    operations = [
        migrations.AlterField(
            model_name="smtpsettings",
            name="username",
            field=models.CharField(blank=True, default="", max_length=255),
        ),
        migrations.AlterField(
            model_name="smtpsettings",
            name="password",
            field=models.CharField(blank=True, default="", max_length=255),
        ),
    ]
