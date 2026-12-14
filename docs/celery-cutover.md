# Celery and Redis cutover

The normal `dev` and `prod` Compose profiles do not start Redis, Celery, or
Django. The public legacy API returns `410`. Archived Redis queues are retained
for read-only inspection; the Node mail worker does not consume Celery jobs.
Do not start a worker from an old checkout against an archived broker until its
tasks and target database have been reviewed.

| Former Celery work | Current owner |
| --- | --- |
| Post/comment writes, moderation analysis and review | React Router transactions and the moderation editor's manual reanalysis |
| In-app notifications, password and account mail, policy and contact mail | React Router writes and the PostgreSQL `mail_outbox` worker |
| Daily moderation report | Live counts at `/manage/maintenance` |
| Old read-notification and moderation-action cleanup | Retired; records remain until a retention policy is chosen |
| `celery.backend_cleanup` | Retired with the Redis result backend |

The former schedule dictionaries were never loaded by Celery; they were not
evidence of live periodic jobs. The development database at cutover contained only the built-in
`celery.backend_cleanup` beat entry. The restored September SQL clone contains
no periodic task rows. SQL backups do **not** contain Redis messages.

## Read-only broker audit

The standalone `scripts/audit_celery_redis.py` image uses Redis `SCAN` and
reports queue lengths, unacknowledged counts, task names, and result-key
counts. It does not print arguments, email addresses, or message bodies, and
it does not acknowledge, delete, or execute tasks. A nonzero exit from
`--require-empty-broker` blocks cutover of that broker.

The current production Compose profile uses
`PROD_DATA_DIR/redis-archive`, not the old named volume. Before starting it,
identify the exact old volume, copy it while stopped, and activate the bind
root using
[production-storage-deployment.md](production-storage-deployment.md). An empty
new bind directory would produce a false pass. Audit the copied queue before
starting any worker. Start **only Redis** if needed:

```sh
docker compose --profile legacy-redis-prod up -d --build redis
docker build -f scripts/redis-audit.Dockerfile -t tibiknini-redis-audit .
docker run --rm --network YOUR_COMPOSE_PROJECT_app_network \
  tibiknini-redis-audit \
  --url redis://redis:6379/0 --require-empty-broker
```

Use the same Compose project name as the old deployment and verify the Redis
container's `/data` bind mount with `docker inspect` before trusting an empty
report. Use a Redis
version able to read the archive's RDB/AOF format; an older Redis image may
exit before the audit can run. Set `LEGACY_REDIS_IMAGE=redis:8-alpine` for an
archive that needs Redis 8, then rebuild the opt-in Redis service. The
`scripts/redis-archive.Dockerfile` applies current Alpine package updates to
the selected base image. Revert to the version expected by that store's owner
after inspection. The normal profiles do not start Redis.

For the bind-mounted development broker, use `legacy-redis-dev` and
`redis-dev` with `redis://redis-dev:6379/0`. Run the audit image on the dev
Compose network. Inspect the old worker's
`active`, `reserved`, and `scheduled` states before shutting it down; stop beat
first so it cannot enqueue more tasks. Use a warm worker shutdown. Do not start
an old worker against a restored broker until the queued task types and their
effects have been reviewed. Workers are absent from this Compose file.

An empty SQL schedule or an empty `celery` list alone is insufficient:
Celery's Redis transport can hold unacknowledged messages separately, and
ETA tasks can be reserved by a worker. Preserve the Redis bind mount or old
named volume after cutover. Never flush the broker or prune volumes to make an
audit pass. If tasks remain, decide whether to discard each stale action,
reconcile its effect against PostgreSQL, or requeue it under a supervised
worker from the old checkout after checking its code and target database. Do
not replay old email blindly.

Changing a Compose profile does not stop containers already running under an
older Compose file. After the broker and worker states pass the cutover check,
stop the old beat and worker explicitly and remove only those two containers
without `-v`. Check `docker ps` afterward; the old production worker had an
`always` restart policy. Keep Redis and its data available for the archived
queue audit until its disposition has been recorded.

## Local findings, December 2026

- The active development Redis bind mount had no queue lists, no unacknowledged
  messages, and no active, reserved, or scheduled worker tasks. It retained
  roughly 400 expiring result keys and Kombu bindings. The development beat
  and worker were stopped gracefully, followed by Redis; Django passed its
  system check and served a legacy GET with Redis stopped. Unified moderation,
  notification, profile/follow mail, and admin content clickthroughs passed in
  that state.
- Two older throwaway OOBE bind mounts are **not empty**. One contains one
  `core.tasks.send_scheduled_email` message. The other contains 48 such mail
  messages and five `notifications.tasks.create_password_change_notification`
  messages. Their `--require-empty-broker` audits correctly failed. These
  test messages and their bind mounts were left intact, with no worker started.
- Three stopped bind mounts were audited from copies, leaving their originals
  unchanged. `oobe-empty-data` was empty. `auth-fresh-data` held 14 old mail
  tasks. `deployment-rehearsal-202409` held 54 messages: 38 mail tasks, seven
  `blog.tasks.process_blog_post_update` tasks, and nine
  `moderation.tasks.process_moderation_review` tasks. Their empty-broker checks
  failed. The deployment rehearsal AOF base used a newer RDB format than
  Redis 7 could read; Redis 8 loaded the copy for inspection.
- No production Docker volume or live production Redis host was available to
  inspect. A future host or restored Redis archive needs its own audit before
  the legacy services are retired there.

Upstream references: [Celery's Redis transport and visibility timeout](https://docs.celeryq.dev/en/stable/getting-started/backends-and-brokers/redis.html),
[worker inspection and task states](https://docs.celeryq.dev/en/stable/userguide/monitoring.html),
[warm worker shutdown](https://docs.celeryq.dev/en/stable/userguide/workers.html),
[django-celery-beat's database scheduler](https://github.com/celery/django-celery-beat),
and [Redis SCAN](https://redis.io/docs/latest/commands/scan/).
