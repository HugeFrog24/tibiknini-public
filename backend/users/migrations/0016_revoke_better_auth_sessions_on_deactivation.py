from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("users", "0015_remove_customuser_profile_alter_profile_user"),
    ]

    operations = [
        migrations.RunSQL(
            sql="""
                CREATE FUNCTION public.users_revoke_better_auth_sessions_on_deactivation()
                RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    -- Fresh web setup runs Django migrations before Better Auth
                    -- creates its session table.
                    IF to_regclass('public.session') IS NOT NULL THEN
                        DELETE FROM public."session" WHERE "userId" = NEW.uuid::text;
                    END IF;
                    RETURN NEW;
                END;
                $$;

                CREATE TRIGGER users_revoke_better_auth_sessions_on_deactivation
                AFTER UPDATE OF is_active ON public.users_customuser
                FOR EACH ROW WHEN (OLD.is_active AND NOT NEW.is_active)
                EXECUTE FUNCTION public.users_revoke_better_auth_sessions_on_deactivation();
            """,
            reverse_sql="""
                DROP TRIGGER users_revoke_better_auth_sessions_on_deactivation
                    ON public.users_customuser;
                DROP FUNCTION public.users_revoke_better_auth_sessions_on_deactivation();
            """,
        ),
    ]
