ARG REDIS_BASE=redis:7-alpine
FROM ${REDIS_BASE}

# The Redis 7 official Alpine image can lag behind fixed distro packages.
# This image is only used for supervised inspection of archived bind data.
RUN apk upgrade --no-cache
