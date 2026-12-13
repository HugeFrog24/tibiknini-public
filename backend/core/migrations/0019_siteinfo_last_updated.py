from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0018_smtp_optional_auth")]

    operations = [
        migrations.AlterField(
            model_name="siteinfo",
            name="last_updated",
            field=models.DateTimeField(auto_now=True, null=True),
        ),
    ]
