# Base stage for shared dependencies
FROM python:3.11-slim AS base
WORKDIR /usr/src/app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH=/usr/local/bin:$PATH

# Install system dependencies
RUN apt-get update && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends libpq5 \
    && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir --upgrade \
    pip==26.3.1 setuptools==84.1.0 wheel==0.46.2 jaraco-context==6.1.0

# Create non-root user
RUN groupadd -r -g 999 celery && useradd -r -u 999 -g celery celery
RUN mkdir -p /usr/src/app && chown celery:celery /usr/src/app

# Builder stage
FROM base AS builder
COPY backend/requirements.lock .
RUN pip install --no-cache-dir --require-hashes -r requirements.lock

# Development stage
FROM base AS development
COPY --from=builder /usr/local /usr/local
COPY backend/ .
RUN python manage.py collectstatic --noinput
RUN chown -R celery:celery /usr/src/app
USER celery
CMD ["daphne", "-b", "0.0.0.0", "-p", "8000", "backend.asgi:application"]

# Production stage
FROM base AS production
COPY --from=builder /usr/local /usr/local
RUN python -m pip uninstall -y pip
COPY backend/ .
RUN python manage.py collectstatic --noinput
RUN chown -R celery:celery /usr/src/app
USER celery
CMD ["daphne", "-b", "0.0.0.0", "-p", "8000", "backend.asgi:application"]
