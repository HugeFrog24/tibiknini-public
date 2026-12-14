FROM python:3.13-alpine

WORKDIR /audit
COPY scripts/redis-audit-requirements.txt /audit/requirements.txt
RUN pip install --no-cache-dir -r /audit/requirements.txt
COPY scripts/audit_celery_redis.py /audit/audit_celery_redis.py

ENTRYPOINT ["python", "/audit/audit_celery_redis.py"]
