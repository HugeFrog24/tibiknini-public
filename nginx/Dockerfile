FROM nginx:stable-alpine
ARG ENVIRONMENT=prod

# Install envsubst
RUN apk upgrade --no-cache && apk add --no-cache gettext

# Copy nginx config template
COPY nginx/nginx.conf.${ENVIRONMENT} /etc/nginx/conf.d/default.conf.template

# Copy static files
COPY frontend/public/ /var/www/html/
COPY nginx/gateway-error.html /var/www/html/_gateway-error.html

# Use entrypoint script to substitute environment variables
COPY nginx/docker-entrypoint.sh /
RUN chmod +x /docker-entrypoint.sh
ENTRYPOINT ["/docker-entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]
