FROM postgres:15-alpine3.25 AS prepare

# The upstream entrypoint invokes "gosu postgres" once to drop root privileges.
# Alpine's su-exec 0.3 has the same positional invocation for this use. Remove
# the bundled Go gosu binary, which otherwise carries stale Go stdlib CVEs.
RUN apk upgrade --no-cache && apk add --no-cache su-exec \
    && rm -f /usr/local/bin/gosu /usr/local/bin/su-exec \
    && ln -s /sbin/su-exec /usr/local/bin/gosu \
    && ln -s /sbin/su-exec /usr/local/bin/su-exec \
    && gosu postgres true

# Flatten the prepared filesystem so the retired Go binary is absent from
# every layer of the shipped image, not just hidden by a whiteout entry.
FROM alpine:3.25.0
COPY --from=prepare / /
ENV LANG=en_US.utf8 PG_MAJOR=15 PGDATA=/var/lib/postgresql/data
EXPOSE 5432
STOPSIGNAL SIGINT
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["postgres"]
