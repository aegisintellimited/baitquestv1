# BaitQuest Deployment Guide

This directory contains the reverse-proxy configuration and operational guidelines for deploying BaitQuest using Docker Compose and Caddy 2.

For the exhaustive step-by-step sysadmin runbook (including non-root permissions, externalised secrets, operator authentication, disaster recovery, and FQDN transition), see:
👉 [**Deployment, Operations, and Recovery Runbook**](../docs/operations/deployment-and-recovery.md)

---

## Architecture

```text
Browser (http://213.111.130.14:8080/ or https://DOMAIN)
      │
      ▼ Port 8080 (or 443 in production FQDN)
┌────────────────────────────────────────────────────────┐
│ Caddy Reverse Proxy (baitquest-caddy)                  │
│ - Enterprise HTTP security headers                     │
│ - Strict CSP, nosniff, frame options                   │
│ - Cleartext on :8080 for test IP / Automated TLS on FQDN│
└───────────────────────────┬────────────────────────────┘
                            │ baitquest-net (Docker Bridge)
                            ▼ Port 8000 (Internal Only)
┌────────────────────────────────────────────────────────┐
│ FastAPI Evaluation Runtime (baitquest-runtime)         │
│ - Non-root execution: appuser:10001                    │
│ - Operator API key bearer authentication               │
│ - Dynamic mission discovery & immutable snapshots      │
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│ Persistent SQLite Database (baitquest-data volume)     │
│ - Mode: WAL (Write-Ahead Logging)                      │
│ - Online backup via tools.backup_cli (VACUUM INTO)     │
└────────────────────────────────────────────────────────┘
```

---

## Quick Start (Current Raw-IP Controlled Testing)

### 1. Provision Environment
```bash
cp .env.example .env
chmod 600 .env
```

### 2. Launch Services
```bash
docker compose up -d --build
```

### 3. Verify Health
```bash
docker compose ps
curl -fsS http://127.0.0.1:8080/health | jq .
```

### 4. Create an Atomic Online Backup
```bash
docker compose exec runtime python -m tools.backup_cli backup --json
```

---

## Security Specifications

1. **Non-Root Execution:** The runtime runs under dedicated UID `10001` (`appuser`). Root execution inside the container is disabled.
2. **Operator Access Protection:** All operational endpoints (`/api/operator/*` and `/api/admin/*`) require `Authorization: Bearer <BAITQUEST_OPERATOR_API_KEY>`, compared with `hmac.compare_digest`. The full route-by-route access tier table is in [Runbook §8.1 — Protected Endpoint Inventory](../docs/operations/deployment-and-recovery.md#81-protected-endpoint-inventory).
3. **Public Player Access:** Mission evaluation (`/api/missions/*`, `/player/*`) remains decoupled from operator keys.
4. **Backup Safety:** SQLite backups use `VACUUM INTO` to produce consistent non-WAL standalone snapshots without service interruption.
5. **Zero-Volume-Deletion:** Restores are performed in-place on the volume mount; running `docker compose down -v` is strictly prohibited.
6. **Same-Origin by Default:** No `Access-Control-*` headers are emitted unless `BAITQUEST_CORS_ALLOW_ORIGINS` is set. A wildcard origin is rejected in production and never grants credentialed access.
7. **Schema Withheld in Production:** `/api/docs` and `/openapi.json` return HTTP 404 when `BAITQUEST_ENV=production`.
