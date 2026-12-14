#!/bin/sh
set -e

# Replace environment variables in nginx config
envsubst '${SERVER_NAME}' < /etc/nginx/http.d/default.conf.template > /etc/nginx/http.d/default.conf

# Execute the CMD
exec "$@"
