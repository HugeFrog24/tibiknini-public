FROM alpine:3.25.0
ARG ENVIRONMENT=prod

# Alpine 3.25 ships the same stable Nginx release as the former official
# nginx:stable-alpine base, with newer patched system packages.
RUN apk upgrade --no-cache && apk add --no-cache nginx gettext \
    && rm -f /etc/nginx/http.d/default.conf

# Copy nginx config template
COPY nginx/nginx.conf.${ENVIRONMENT} /etc/nginx/http.d/default.conf.template

# Copy static files
COPY frontend/public/ /var/www/html/
COPY nginx/gateway-error.html /var/www/html/_gateway-error.html

# Use entrypoint script to substitute environment variables
COPY nginx/docker-entrypoint.sh /
RUN chmod +x /docker-entrypoint.sh
ENTRYPOINT ["/docker-entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]
