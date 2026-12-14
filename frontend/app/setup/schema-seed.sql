--
-- PostgreSQL database dump
--


-- Dumped from database version 15.20
-- Dumped by pg_dump version 15.20

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Data for Name: django_content_type; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.django_content_type (id, app_label, model) VALUES (1, 'blog', 'blogpost');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (2, 'blog', 'tag');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (3, 'blog', 'comment');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (4, 'blog', 'like');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (5, 'core', 'siteinfo');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (6, 'core', 'privacypolicy');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (7, 'core', 'termsofservice');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (8, 'core', 'smtpsettings');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (9, 'site_messages', 'contactmessage');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (10, 'moderation', 'contentreport');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (11, 'moderation', 'reportreason');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (12, 'moderation', 'moderationaction');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (13, 'moderation', 'userwarning');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (14, 'moderation', 'badword');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (15, 'moderation', 'contentanalysisresult');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (16, 'navbar', 'navbaritem');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (17, 'notifications', 'notificationpreference');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (18, 'notifications', 'notification');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (19, 'users', 'customuser');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (20, 'users', 'follow');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (21, 'users', 'profile');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (22, 'presence', 'userpresence');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (23, 'admin', 'logentry');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (24, 'auth', 'permission');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (25, 'auth', 'group');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (26, 'contenttypes', 'contenttype');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (27, 'sessions', 'session');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (28, 'django_celery_beat', 'crontabschedule');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (29, 'django_celery_beat', 'intervalschedule');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (30, 'django_celery_beat', 'periodictask');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (31, 'django_celery_beat', 'periodictasks');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (32, 'django_celery_beat', 'solarschedule');
INSERT INTO public.django_content_type (id, app_label, model) VALUES (33, 'django_celery_beat', 'clockedschedule');


--
-- Data for Name: auth_permission; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (1, 'Can add blog post', 1, 'add_blogpost');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (2, 'Can change blog post', 1, 'change_blogpost');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (3, 'Can delete blog post', 1, 'delete_blogpost');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (4, 'Can view blog post', 1, 'view_blogpost');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (5, 'Can add tag', 2, 'add_tag');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (6, 'Can change tag', 2, 'change_tag');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (7, 'Can delete tag', 2, 'delete_tag');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (8, 'Can view tag', 2, 'view_tag');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (9, 'Can add comment', 3, 'add_comment');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (10, 'Can change comment', 3, 'change_comment');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (11, 'Can delete comment', 3, 'delete_comment');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (12, 'Can view comment', 3, 'view_comment');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (13, 'Can add like', 4, 'add_like');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (14, 'Can change like', 4, 'change_like');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (15, 'Can delete like', 4, 'delete_like');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (16, 'Can view like', 4, 'view_like');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (17, 'Can add site info', 5, 'add_siteinfo');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (18, 'Can change site info', 5, 'change_siteinfo');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (19, 'Can delete site info', 5, 'delete_siteinfo');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (20, 'Can view site info', 5, 'view_siteinfo');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (21, 'Can add privacy policy', 6, 'add_privacypolicy');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (22, 'Can change privacy policy', 6, 'change_privacypolicy');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (23, 'Can delete privacy policy', 6, 'delete_privacypolicy');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (24, 'Can view privacy policy', 6, 'view_privacypolicy');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (25, 'Can add terms of service', 7, 'add_termsofservice');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (26, 'Can change terms of service', 7, 'change_termsofservice');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (27, 'Can delete terms of service', 7, 'delete_termsofservice');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (28, 'Can view terms of service', 7, 'view_termsofservice');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (29, 'Can add SMTP Settings', 8, 'add_smtpsettings');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (30, 'Can change SMTP Settings', 8, 'change_smtpsettings');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (31, 'Can delete SMTP Settings', 8, 'delete_smtpsettings');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (32, 'Can view SMTP Settings', 8, 'view_smtpsettings');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (33, 'Can add contact message', 9, 'add_contactmessage');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (34, 'Can change contact message', 9, 'change_contactmessage');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (35, 'Can delete contact message', 9, 'delete_contactmessage');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (36, 'Can view contact message', 9, 'view_contactmessage');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (37, 'Can add Content Report', 10, 'add_contentreport');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (38, 'Can change Content Report', 10, 'change_contentreport');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (39, 'Can delete Content Report', 10, 'delete_contentreport');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (40, 'Can view Content Report', 10, 'view_contentreport');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (41, 'Can add Report Reason', 11, 'add_reportreason');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (42, 'Can change Report Reason', 11, 'change_reportreason');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (43, 'Can delete Report Reason', 11, 'delete_reportreason');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (44, 'Can view Report Reason', 11, 'view_reportreason');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (45, 'Can add Moderation Action', 12, 'add_moderationaction');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (46, 'Can change Moderation Action', 12, 'change_moderationaction');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (47, 'Can delete Moderation Action', 12, 'delete_moderationaction');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (48, 'Can view Moderation Action', 12, 'view_moderationaction');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (49, 'Can add user warning', 13, 'add_userwarning');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (50, 'Can change user warning', 13, 'change_userwarning');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (51, 'Can delete user warning', 13, 'delete_userwarning');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (52, 'Can view user warning', 13, 'view_userwarning');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (53, 'Can add Bad Word', 14, 'add_badword');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (54, 'Can change Bad Word', 14, 'change_badword');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (55, 'Can delete Bad Word', 14, 'delete_badword');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (56, 'Can view Bad Word', 14, 'view_badword');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (57, 'Can add Content Analysis Result', 15, 'add_contentanalysisresult');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (58, 'Can change Content Analysis Result', 15, 'change_contentanalysisresult');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (59, 'Can delete Content Analysis Result', 15, 'delete_contentanalysisresult');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (60, 'Can view Content Analysis Result', 15, 'view_contentanalysisresult');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (61, 'Can add navbar item', 16, 'add_navbaritem');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (62, 'Can change navbar item', 16, 'change_navbaritem');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (63, 'Can delete navbar item', 16, 'delete_navbaritem');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (64, 'Can view navbar item', 16, 'view_navbaritem');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (65, 'Can add notification preference', 17, 'add_notificationpreference');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (66, 'Can change notification preference', 17, 'change_notificationpreference');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (67, 'Can delete notification preference', 17, 'delete_notificationpreference');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (68, 'Can view notification preference', 17, 'view_notificationpreference');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (69, 'Can add notification', 18, 'add_notification');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (70, 'Can change notification', 18, 'change_notification');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (71, 'Can delete notification', 18, 'delete_notification');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (72, 'Can view notification', 18, 'view_notification');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (73, 'Can add user', 19, 'add_customuser');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (74, 'Can change user', 19, 'change_customuser');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (75, 'Can delete user', 19, 'delete_customuser');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (76, 'Can view user', 19, 'view_customuser');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (77, 'Can add follow', 20, 'add_follow');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (78, 'Can change follow', 20, 'change_follow');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (79, 'Can delete follow', 20, 'delete_follow');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (80, 'Can view follow', 20, 'view_follow');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (81, 'Can add profile', 21, 'add_profile');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (82, 'Can change profile', 21, 'change_profile');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (83, 'Can delete profile', 21, 'delete_profile');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (84, 'Can view profile', 21, 'view_profile');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (85, 'Can add User Presence', 22, 'add_userpresence');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (86, 'Can change User Presence', 22, 'change_userpresence');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (87, 'Can delete User Presence', 22, 'delete_userpresence');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (88, 'Can view User Presence', 22, 'view_userpresence');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (89, 'Can add log entry', 23, 'add_logentry');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (90, 'Can change log entry', 23, 'change_logentry');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (91, 'Can delete log entry', 23, 'delete_logentry');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (92, 'Can view log entry', 23, 'view_logentry');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (93, 'Can add permission', 24, 'add_permission');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (94, 'Can change permission', 24, 'change_permission');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (95, 'Can delete permission', 24, 'delete_permission');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (96, 'Can view permission', 24, 'view_permission');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (97, 'Can add group', 25, 'add_group');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (98, 'Can change group', 25, 'change_group');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (99, 'Can delete group', 25, 'delete_group');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (100, 'Can view group', 25, 'view_group');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (101, 'Can add content type', 26, 'add_contenttype');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (102, 'Can change content type', 26, 'change_contenttype');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (103, 'Can delete content type', 26, 'delete_contenttype');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (104, 'Can view content type', 26, 'view_contenttype');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (105, 'Can add session', 27, 'add_session');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (106, 'Can change session', 27, 'change_session');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (107, 'Can delete session', 27, 'delete_session');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (108, 'Can view session', 27, 'view_session');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (109, 'Can add crontab', 28, 'add_crontabschedule');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (110, 'Can change crontab', 28, 'change_crontabschedule');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (111, 'Can delete crontab', 28, 'delete_crontabschedule');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (112, 'Can view crontab', 28, 'view_crontabschedule');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (113, 'Can add interval', 29, 'add_intervalschedule');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (114, 'Can change interval', 29, 'change_intervalschedule');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (115, 'Can delete interval', 29, 'delete_intervalschedule');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (116, 'Can view interval', 29, 'view_intervalschedule');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (117, 'Can add periodic task', 30, 'add_periodictask');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (118, 'Can change periodic task', 30, 'change_periodictask');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (119, 'Can delete periodic task', 30, 'delete_periodictask');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (120, 'Can view periodic task', 30, 'view_periodictask');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (121, 'Can add periodic task track', 31, 'add_periodictasks');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (122, 'Can change periodic task track', 31, 'change_periodictasks');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (123, 'Can delete periodic task track', 31, 'delete_periodictasks');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (124, 'Can view periodic task track', 31, 'view_periodictasks');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (125, 'Can add solar event', 32, 'add_solarschedule');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (126, 'Can change solar event', 32, 'change_solarschedule');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (127, 'Can delete solar event', 32, 'delete_solarschedule');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (128, 'Can view solar event', 32, 'view_solarschedule');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (129, 'Can add clocked', 33, 'add_clockedschedule');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (130, 'Can change clocked', 33, 'change_clockedschedule');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (131, 'Can delete clocked', 33, 'delete_clockedschedule');
INSERT INTO public.auth_permission (id, name, content_type_id, codename) VALUES (132, 'Can view clocked', 33, 'view_clockedschedule');


--
-- Data for Name: django_migrations; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.django_migrations (id, app, name, applied) VALUES (1, 'contenttypes', '0001_initial', '2026-12-13 19:29:49.177607+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (2, 'contenttypes', '0002_remove_content_type_name', '2026-12-13 19:29:49.188791+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (3, 'auth', '0001_initial', '2026-12-13 19:29:49.292502+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (4, 'auth', '0002_alter_permission_name_max_length', '2026-12-13 19:29:49.309563+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (5, 'auth', '0003_alter_user_email_max_length', '2026-12-13 19:29:49.315781+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (6, 'auth', '0004_alter_user_username_opts', '2026-12-13 19:29:49.321837+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (7, 'auth', '0005_alter_user_last_login_null', '2026-12-13 19:29:49.327512+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (8, 'auth', '0006_require_contenttypes_0002', '2026-12-13 19:29:49.331891+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (9, 'auth', '0007_alter_validators_add_error_messages', '2026-12-13 19:29:49.338563+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (10, 'auth', '0008_alter_user_username_max_length', '2026-12-13 19:29:49.343919+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (11, 'auth', '0009_alter_user_last_name_max_length', '2026-12-13 19:29:49.350653+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (12, 'auth', '0010_alter_group_name_max_length', '2026-12-13 19:29:49.360572+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (13, 'auth', '0011_update_proxy_permissions', '2026-12-13 19:29:49.366452+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (14, 'auth', '0012_alter_user_first_name_max_length', '2026-12-13 19:29:49.372365+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (15, 'users', '0001_initial', '2026-12-13 19:29:49.615168+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (16, 'users', '0002_alter_profile_image', '2026-12-13 19:29:49.622305+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (17, 'users', '0003_customuser_agreed_tos_version_and_more', '2026-12-13 19:29:49.625477+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (18, 'users', '0004_alter_profile_image', '2026-12-13 19:29:49.628572+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (19, 'users', '0005_customuser_password_changed_date_customuser_uuid', '2026-12-13 19:29:49.631689+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (20, 'users', '0006_alter_customuser_username', '2026-12-13 19:29:49.635493+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (21, 'users', '0007_alter_customuser_username', '2026-12-13 19:29:49.639023+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (22, 'users', '0008_alter_customuser_username', '2026-12-13 19:29:49.650763+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (23, 'admin', '0001_initial', '2026-12-13 19:29:49.728904+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (24, 'admin', '0002_logentry_remove_auto_add', '2026-12-13 19:29:49.738728+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (25, 'admin', '0003_logentry_add_action_flag_choices', '2026-12-13 19:29:49.745118+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (26, 'api', '0001_initial', '2026-12-13 19:29:49.758465+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (27, 'api', '0002_delete_navbaritem', '2026-12-13 19:29:49.764293+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (28, 'blog', '0001_initial', '2026-12-13 19:29:49.962271+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (29, 'blog', '0002_blogpost_accent_color', '2026-12-13 19:29:49.98044+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (30, 'blog', '0003_rename_user_comment_author_and_more', '2026-12-13 19:29:50.031443+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (31, 'blog', '0004_comment_pinned_and_more', '2026-12-13 19:29:50.061295+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (32, 'blog', '0005_comment_hidden', '2026-12-13 19:29:50.071797+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (33, 'core', '0001_initial', '2026-12-13 19:29:50.137184+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (34, 'core', '0002_siteinfo_tos_version', '2026-12-13 19:29:50.137668+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (35, 'core', '0003_alter_siteinfo_tos_version', '2026-12-13 19:29:50.138041+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (36, 'core', '0004_siteinfo_type', '2026-12-13 19:29:50.138426+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (37, 'core', '0005_rename_privacy_policy_siteinfo_content_and_more', '2026-12-13 19:29:50.138716+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (38, 'core', '0006_siteinfo_last_updated', '2026-12-13 19:29:50.139047+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (39, 'core', '0007_privacypolicy_termsofservice_remove_siteinfo_content_and_more', '2026-12-13 19:29:50.139311+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (40, 'core', '0008_alter_siteinfo_last_updated', '2026-12-13 19:29:50.139568+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (41, 'core', '0009_alter_siteinfo_last_updated', '2026-12-13 19:29:50.13978+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (42, 'core', '0010_privacypolicy_document_type_termsofservice_title', '2026-12-13 19:29:50.139992+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (43, 'core', '0011_rename_document_type_privacypolicy_title', '2026-12-13 19:29:50.145189+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (44, 'core', '0012_alter_privacypolicy_title_alter_termsofservice_title', '2026-12-13 19:29:50.149491+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (45, 'core', '0013_alter_privacypolicy_options_and_more', '2026-12-13 19:29:50.299067+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (46, 'core', '0014_alter_privacypolicy_options_and_more', '2026-12-13 19:29:50.382572+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (47, 'core', '0015_smtpsettings', '2026-12-13 19:29:50.441866+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (48, 'core', '0016_remove_is_configured_field', '2026-12-13 19:29:50.448585+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (49, 'core', '0017_siteinfo_captcha_mode', '2026-12-13 19:29:50.455397+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (50, 'core', '0018_smtp_optional_auth', '2026-12-13 19:29:50.460128+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (51, 'core', '0019_siteinfo_last_updated', '2026-12-13 19:29:50.464548+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (52, 'django_celery_beat', '0001_initial', '2026-12-13 19:29:50.610765+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (53, 'django_celery_beat', '0002_auto_20161118_0346', '2026-12-13 19:29:50.660422+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (54, 'django_celery_beat', '0003_auto_20161209_0049', '2026-12-13 19:29:50.676995+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (55, 'django_celery_beat', '0004_auto_20170221_0000', '2026-12-13 19:29:50.681877+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (56, 'django_celery_beat', '0005_add_solarschedule_events_choices', '2026-12-13 19:29:50.68634+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (57, 'django_celery_beat', '0006_auto_20180322_0932', '2026-12-13 19:29:50.711786+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (58, 'django_celery_beat', '0007_auto_20180521_0826', '2026-12-13 19:29:50.723018+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (59, 'django_celery_beat', '0008_auto_20180914_1922', '2026-12-13 19:29:50.739371+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (60, 'django_celery_beat', '0006_auto_20180210_1226', '2026-12-13 19:29:50.750868+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (61, 'django_celery_beat', '0006_periodictask_priority', '2026-12-13 19:29:50.763577+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (62, 'django_celery_beat', '0009_periodictask_headers', '2026-12-13 19:29:50.775047+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (63, 'django_celery_beat', '0010_auto_20190429_0326', '2026-12-13 19:29:50.86054+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (64, 'django_celery_beat', '0011_auto_20190508_0153', '2026-12-13 19:29:50.890226+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (65, 'django_celery_beat', '0012_periodictask_expire_seconds', '2026-12-13 19:29:50.898918+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (66, 'django_celery_beat', '0013_auto_20200609_0727', '2026-12-13 19:29:50.906285+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (67, 'django_celery_beat', '0014_remove_clockedschedule_enabled', '2026-12-13 19:29:50.912582+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (68, 'django_celery_beat', '0015_edit_solarschedule_events_choices', '2026-12-13 19:29:50.917086+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (69, 'django_celery_beat', '0016_alter_crontabschedule_timezone', '2026-12-13 19:29:50.924206+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (70, 'django_celery_beat', '0017_alter_crontabschedule_month_of_year', '2026-12-13 19:29:50.932003+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (71, 'django_celery_beat', '0018_improve_crontab_helptext', '2026-12-13 19:29:50.939184+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (72, 'django_celery_beat', '0019_alter_periodictasks_options', '2026-12-13 19:29:50.943885+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (73, 'moderation', '0001_initial', '2026-12-13 19:29:51.26125+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (74, 'moderation', '0002_badword_contentanalysisresult', '2026-12-13 19:29:51.459325+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (75, 'navbar', '0001_initial', '2026-12-13 19:29:51.484064+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (76, 'notifications', '0001_initial', '2026-12-13 19:29:51.711534+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (77, 'presence', '0001_initial', '2026-12-13 19:29:51.756807+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (78, 'sessions', '0001_initial', '2026-12-13 19:29:51.817222+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (79, 'site_messages', '0001_initial', '2026-12-13 19:29:51.848624+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (80, 'users', '0009_alter_customuser_password_changed_date', '2026-12-13 19:29:51.901315+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (81, 'users', '0010_alter_customuser_username', '2026-12-13 19:29:51.913259+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (82, 'users', '0011_alter_customuser_username', '2026-12-13 19:29:51.925395+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (83, 'users', '0012_alter_profile_image', '2026-12-13 19:29:51.935972+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (84, 'users', '0013_alter_customuser_email_alter_customuser_username', '2026-12-13 19:29:52.087847+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (85, 'users', '0014_customuser_profile_alter_profile_user', '2026-12-13 19:29:52.207844+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (86, 'users', '0015_remove_customuser_profile_alter_profile_user', '2026-12-13 19:29:52.237786+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (87, 'core', '0001_squashed_0010_privacypolicy_document_type_termsofservice_title', '2026-12-13 19:29:52.249083+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (88, 'users', '0001_initial_squashed_0008_alter_customuser_username', '2026-12-13 19:29:52.252251+00');
INSERT INTO public.django_migrations (id, app, name, applied) VALUES (89, 'users', '0016_revoke_better_auth_sessions_on_deactivation', CURRENT_TIMESTAMP);


--
-- Name: auth_permission_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.auth_permission_id_seq', 132, true);


--
-- Name: django_content_type_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.django_content_type_id_seq', 33, true);


--
-- Name: django_migrations_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.django_migrations_id_seq', 89, true);


--
-- PostgreSQL database dump complete
--
