FROM python:3.13-alpine3.25 AS prepare

WORKDIR /audit
COPY scripts/redis-audit-requirements.txt /audit/requirements.txt
RUN pip install --no-cache-dir -r /audit/requirements.txt \
    && rm -rf /usr/local/lib/python3.13/site-packages/pip \
      /usr/local/lib/python3.13/site-packages/pip-*.dist-info \
      /usr/local/bin/pip /usr/local/bin/pip3 /usr/local/bin/pip3.13
COPY scripts/audit_celery_redis.py /audit/audit_celery_redis.py

FROM alpine:3.25.0
COPY --from=prepare / /
WORKDIR /audit
ENTRYPOINT ["python", "/audit/audit_celery_redis.py"]
