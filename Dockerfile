# BaitQuest Evaluation Runtime Container
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

# Create dedicated non-root application user and group (UID/GID 10001)
RUN groupadd -g 10001 appgroup && \
    useradd -u 10001 -g appgroup -s /bin/sh -d /app appuser

WORKDIR /app

# Install dependencies first for efficient Docker layer caching
COPY runtime/requirements.txt /app/runtime-requirements.txt
COPY tools/mission-validator/requirements.txt /app/validator-requirements.txt
RUN pip install --no-cache-dir -r /app/runtime-requirements.txt -r /app/validator-requirements.txt

# Copy application runtime, validator tools, and reference missions
COPY runtime /app/runtime
COPY tools /app/tools
COPY examples /app/examples

# Ensure data and backup directories exist and are owned by appuser
RUN mkdir -p /app/runtime/data /app/runtime/data/backups && \
    chown -R appuser:appgroup /app

ENV PYTHONPATH=/app
ENV BAITQUEST_DB_PATH=/app/runtime/data/baitquest.db
ENV BAITQUEST_BACKUP_DIR=/app/runtime/data/backups

# Switch to non-root application user
USER appuser:appgroup

# Runtime listens internally on 8000 (accessible only via reverse proxy within container network)
EXPOSE 8000

CMD ["python", "runtime/server.py", "--host", "0.0.0.0", "--port", "8000"]
