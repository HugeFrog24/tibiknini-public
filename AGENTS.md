# Repository operating rules

- Treat the web setup wizard as the primary first-run configuration path. Do not make site setup depend on prefilled application `.env` values or Docker secrets; keep only framework or infrastructure bootstrap settings outside the wizard when unavoidable.
- Keep first-run login and registration usable without a Google account or reCAPTCHA keys. CAPTCHA must be an explicit web-setup choice; missing keys must not silently turn off a protection that was enabled.
- Let a local demo finish setup without an external SMTP provider; make email configuration optional or offer an explicit local mail sink.
- Store persistent PostgreSQL, Redis, media, static, and other application state on explicit host bind mounts. Do not use anonymous or named Docker volumes for production data.
- Never use `docker system prune -af --volumes` or equivalent broad volume deletion as project cleanup. Identify the specific throwaway stack and its bind-mount paths before removing anything.
- The production Compose file uses bind mounts under `PROD_DATA_DIR`. Before pointing an existing installation at them, inventory, back up, stop, copy, and verify its old named-volume data using `docs/production-storage-deployment.md`. Never activate an empty data root over an existing installation.
- Keep Celery workers and beat absent from normal Compose profiles. Inspect a persistent Redis queue before starting any archived worker after a restore; do not blindly flush it.
- Redis Compose profiles are audit-only and opt-in; Celery workers are absent from the current Compose file. Before starting a worker from an older checkout, inventory queued, unacknowledged, reserved, and scheduled tasks; preserve archived Redis bind mounts and named volumes for reconciliation.
