# BQ-R3.1 — Deployment and Security Hardening: Engineering Specification

## 1. Executive Summary

- **Milestone:** BQ-R3.1 — Deployment and Security Hardening
- **Linear Issue:** [AEG-392](https://linear.app/aegisinteldev/issue/AEG-392/bq-r31-deployment-and-security-hardening)
- **Status:** Specification Ready
- **Priority:** Critical (Foundational milestone for BQ-R3)
- **Target Audience:** Platform engineers, enterprise sysadmins, information security officers.
- **Scope:** Hardening the self-hosted single-organisation deployment baseline: non-root runtime containerization, externalised secret configuration, Caddy automated/custom HTTPS, operational bearer token authentication, non-blocking online SQLite backup/restore routines, and structured audit logging.

---

## 2. Current Deployment Baseline & Architectural Inspection

### 2.1 Current Architecture

The existing deployment consists of two Docker containers running within a private Docker bridge network (`baitquest-net`):

```text
Host Network (Public / Internal LAN)
      │
      ▼ Port 8080 (Published to host)
┌────────────────────────────────────────────────────────┐
│ baitquest-caddy (Caddy 2 Reverse Proxy)                │
│ - Security headers: nosniff, DENY, Referrer-Policy     │
│ - Cleartext HTTP on :8080                              │
└───────────────────────────┬────────────────────────────┘
                            │ baitquest-net (Internal Docker Bridge)
                            ▼ Port 8000 (Unmapped on host)
┌────────────────────────────────────────────────────────┐
│ baitquest-runtime (FastAPI / Uvicorn Modular Monolith) │
│ - User: root (Default in base image)                   │
│ - Env: PYTHONUNBUFFERED=1, BAITQUEST_DB_PATH           │
│ - Volume: baitquest-data -> /app/runtime/data (rw)     │
│ - Volume: ./examples/missions -> /app/examples/missions:ro
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│ SQLite Database (baitquest-data/_data/baitquest.db)    │
│ - Mode: WAL (Write-Ahead Logging), PRAGMA foreign_keys │
│ - Content: 116 historical attempts, package snapshots  │
└────────────────────────────────────────────────────────┘
```

### 2.2 Existing Limitations to Resolve in BQ-R3.1

1. **Process Privilege:** `baitquest-runtime` executes as root inside the container.
2. **Cleartext Entrypoint:** Port 8080 is currently bare HTTP without TLS/HTTPS termination.
3. **Unprotected Operational Endpoints:** All `/api/*` endpoints are publicly accessible without authentication.
4. **No Automated Backup Facility:** No script or procedure exists to create atomic SQLite snapshots while the server is active.
5. **Configuration Hardcoding:** Environment configuration lacks an externalized `.env` template and validation on boot.

---

## 3. Configuration & Secret Management

### 3.1 Externalised Configuration Architecture

All deployment settings and security secrets will be externalised using Docker Compose environment variables and `.env` files. Zero credentials will be baked into container images or committed to git.

### 3.2 Environment Variable Specification

| Variable Name | Required | Default in Dev | Production Pilot Specification | Description |
| :--- | :---: | :--- | :--- | :--- |
| `BAITQUEST_ENV` | Yes | `development` | `production` | Enforces production security defaults when set to `production`. |
| `BAITQUEST_DOMAIN` | Yes | `localhost` | `awareness.bank.com.ng` | Fully qualified domain name used by Caddy for TLS and routing. |
| `BAITQUEST_ADMIN_API_KEY` | Yes | `dev-admin-key-insecure` | High-entropy random secret (32+ chars) | Shared bearer token for operational and administrative endpoints. |
| `BAITQUEST_DB_PATH` | No | `/app/runtime/data/baitquest.db` | `/app/runtime/data/baitquest.db` | Absolute path to primary SQLite database. |
| `BAITQUEST_BACKUP_DIR` | No | `/app/runtime/data/backups` | `/app/runtime/data/backups` | Dedicated directory for atomic database backup files. |
| `BAITQUEST_LOG_LEVEL` | No | `info` | `info` | Logging verbosity (`debug`, `info`, `warning`, `error`). |
| `CADDY_TLS_MODE` | No | `internal` | `acme` or `custom` | TLS provisioning strategy: `acme` (Let's Encrypt), `internal` (Self-signed), or `custom`. |

### 3.3 Production Secret Handling Runbook

1. A template file `.env.example` will be provided with explicit placeholders.
2. Operator copies `.env.example` to `.env` with filesystem permissions `chmod 600 .env`.
3. Generate the administrative key using cryptographically secure random bytes:
   ```bash
   openssl rand -hex 32
   ```
4. Git configuration `.gitignore` strictly excludes `.env`, `*.db`, `*.db-wal`, `*.db-shm`, and `backups/`.

---

## 4. HTTPS and Caddy TLS Configuration

### 4.1 Caddy Reverse Proxy Architecture

Caddy 2 will handle TLS termination natively. Three operational TLS modes will be supported:

```mermaid
flowchart TD
    Client["Browser / Enterprise Client"]
    Caddy["Caddy 2 Reverse Proxy (Ports 80 & 443)"]
    Runtime["FastAPI Runtime (Port 8000 internal)"]

    Client -->|HTTPS:443| Caddy
    Client -.->|HTTP:80 Redirect| Caddy
    Caddy -->|HTTP Cleartext within Docker Bridge| Runtime

    subgraph TLS_Modes["TLS Mode Selection"]
        ACME["ACME / Let's Encrypt (Public DNS)"]
        Internal["Internal CA (Internal Testing)"]
        Custom["Custom Org Certs (Enterprise PKI)"]
    end

    Caddy -.-> TLS_Modes
```

### 4.2 Caddyfile Production Template (`deploy/Caddyfile.production`)

```caddyfile
{$BAITQUEST_DOMAIN} {
    # TLS Configuration based on CADDY_TLS_MODE
    # Default: automatic public Let's Encrypt / ZeroSSL
    # For internal testing: tls internal
    # For enterprise custom certificates: tls /etc/caddy/certs/cert.pem /etc/caddy/certs/key.pem

    encode gzip zstd

    # Enhanced Enterprise Security Headers
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "DENY"
        Referrer-Policy "strict-origin-when-cross-origin"
        Content-Security-Policy "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; connect-src 'self';"
        Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=()"
    }

    # Proxy all traffic to internal runtime
    reverse_proxy runtime:8000 {
        header_up Host {host}
        header_up X-Real-IP {remote_host}
        header_up X-Forwarded-For {remote_host}
        header_up X-Forwarded-Proto {scheme}
    }

    log {
        output stdout
        format json
    }
}
```

---

## 5. Access Protection & Endpoint Segregation

### 5.1 Route Access Control Matrix

Endpoints are segregated into three clear security tiers:

| Route Path | Method | Access Tier | Authentication Requirement | Purpose |
| :--- | :---: | :--- | :--- | :--- |
| `/health` | `GET` | **Public / Monitored** | None | Container healthchecks and load balancer probes. |
| `/player/*` | `GET` | **Public** | None | Static HTML/CSS/JS frontend application assets. |
| `/api/missions` | `GET` | **Participant** | None (Optional participant token) | Player catalogue discovery (server secrets sanitized). |
| `/api/missions/{id}/assets/{asset_id}` | `GET` | **Participant** | Optional `?attempt_id=` / `?token=` | Media streaming; strictly scoped to bound package snapshots. |
| `/api/missions/{id}/attempts` | `POST` | **Participant** | Valid participant token (`?token=` or Header) | Initializing player attempt session. |
| `/api/attempts/{id}` | `GET` | **Participant** | Active session bound | Retrieving player-safe attempt state. |
| `/api/attempts/{id}/interactions/{iid}/submit` | `POST` | **Participant** | Active session bound | Submitting player answers with idempotency. |
| `/api/admin/*` | `*` | **Operational Admin** | `Authorization: Bearer <BAITQUEST_ADMIN_API_KEY>` | Administrative operations, CSV imports, exports, audit logs. |

### 5.2 Admin Authentication Implementation

- FastAPI security dependency: `HTTPBearer(auto_error=False)`.
- Compares bearer token against `os.environ["BAITQUEST_ADMIN_API_KEY"]` using constant-time comparison (`hmac.compare_digest`) to prevent timing attacks.
- Missing or invalid credentials return `HTTP 401 Unauthorized`.
- Non-admin participants attempting administrative actions return `HTTP 403 Forbidden`.

---

## 6. Health Checks & Operational Logging

### 6.1 Structured JSON Logging

- Python logging configured with a structured JSON formatter in production mode.
- Log entries include ISO-8601 timestamp, log level, logger name, request ID, client IP, route, response status, and duration.
- Secrets and tokens are redacted (`token=***`) before writing to standard out.

### 6.2 Health Probing (`GET /health`)

Returns comprehensive operational status without leaking system internals:

```json
{
  "status": "healthy",
  "version": "0.1.0",
  "database": "connected",
  "database_wal": true,
  "registered_missions": 5,
  "timestamp": "2026-10-30T08:30:00Z"
}
```

---

## 7. SQLite Backup & Recovery Strategy

### 7.1 Consistency Mechanism: Online Backup API

Because SQLite operates in Write-Ahead Logging (WAL) mode, standard filesystem copy (`cp`) of `baitquest.db` risks capturing an inconsistent state or torn pages if writes occur concurrently.

**Approved Mechanism:** Use SQLite's native `VACUUM INTO` command or the Python `sqlite3.Connection.backup()` API:
- Thread-safe and non-blocking: concurrent readers and writers continue uninterrupted.
- Produces a single, standalone, fully checkpointed, non-WAL database file.

### 7.2 Backup Script Architecture (`tools/backup_db.py`)

A command-line tool executed on the host or inside the container:

```bash
docker compose exec runtime python -m tools.backup_db --output-dir /app/runtime/data/backups
```

**Operational Steps:**
1. Connects to `baitquest.db`.
2. Generates timestamped destination path: `baitquest-backup-YYYYMMDD-HHMMSS.db`.
3. Executes `conn.execute(f"VACUUM INTO '{temp_file}';")`.
4. Computes and records SHA-256 digest in `baitquest-backup-YYYYMMDD-HHMMSS.sha256`.
5. Verifies integrity by executing `PRAGMA integrity_check;` on the backup file.
6. Atomically renames temporary file to target backup name.
7. Sets restrictive permissions (`chmod 600`).

### 7.3 Restore Procedure (Zero Data-Volume Deletion)

**Critical Safety Requirement:** Restoring a database must **never** require running `docker compose down -v` or recreating Docker volumes, which permanently destroys unbacked-up snapshots and historical attempts.

**Restore Runbook:**
1. Stop the runtime service gracefully:
   ```bash
   docker compose stop runtime
   ```
2. On the host, verify the backup SHA-256 checksum:
   ```bash
   sha256sum -c baitquest-backup-20261030-080000.sha256
   ```
3. Locate the volume mount directory on host (`/var/lib/docker/volumes/baitquest-data/_data` or via temporary recovery container):
   ```bash
   # Archive current database as safety fallback before overwriting
   cp /var/lib/docker/volumes/baitquest-data/_data/baitquest.db /var/lib/docker/volumes/baitquest-data/_data/baitquest.db.pre-restore
   ```
4. Copy the verified backup over `baitquest.db`:
   ```bash
   cp baitquest-backup-20261030-080000.db /var/lib/docker/volumes/baitquest-data/_data/baitquest.db
   # Clean up stale WAL and SHM files to force clean startup from restored snapshot
   rm -f /var/lib/docker/volumes/baitquest-data/_data/baitquest.db-wal /var/lib/docker/volumes/baitquest-data/_data/baitquest.db-shm
   ```
5. Restart the runtime service:
   ```bash
   docker compose up -d runtime
   ```
6. Check health and attempt count:
   ```bash
   curl -fsS http://127.0.0.1:8080/health
   ```

---

## 8. Failure Scenarios & Recovery Behaviour

| Failure Scenario | Immediate System Impact | Automated Recovery / Operator Action |
| :--- | :--- | :--- |
| **Container crash / OOM** | Docker restarts container automatically (`restart: unless-stopped`). | SQLite WAL recovers automatically on reconnect; zero transaction corruption. |
| **Host power loss** | System reboots; containers resume via Docker daemon. | SQLite WAL roll-forward/roll-back guarantees transactional ACID recovery. |
| **Corrupt mission package on disk** | Discovery catches schema or YAML exception. | Broken package is logged with warning and isolated; active catalogue remains 100% available. |
| **Database write contention** | SQLite busy timeout set to 20.0s. | Requests queue safely; WAL mode allows concurrent readers while single writer commits. |
| **Invalid backup file** | Integrity check fails during backup validation. | Backup script aborts, removes corrupt file, and alerts operator; live database unaffected. |

---

## 9. Required Code Changes & Files Affected

| File Path | Nature of Change | Description of Changes |
| :--- | :--- | :--- |
| `Dockerfile` | Hardening | Create non-root user `baitquest` (UID 10001); assign ownership of `/app/runtime/data`. |
| `docker-compose.yml` | Hardening | Add resource limits (CPU/Memory), reference `.env`, mount backup directory, secure user mode. |
| `deploy/Caddyfile` | Security | Add TLS termination directives, strict CSP/HSTS security headers, JSON access logging. |
| `runtime/config.py` | New file | Centralized settings parser reading environment variables with production validation. |
| `runtime/auth.py` | New file | Bearer token authentication dependency and constant-time API key verification. |
| `runtime/api.py` | Hardening | Attach auth dependencies to `/api/admin/*`, enhance `/health` endpoint, enforce security headers. |
| `tools/backup_db.py` | New tool | CLI tool executing atomic non-blocking online backup with SHA-256 and integrity checks. |
| `tools/restore_db.py` | New tool | Safe restore validation utility verifying checksum and schema consistency. |
| `deploy/README.md` | Documentation | Comprehensive operator deployment, TLS configuration, and backup/restore runbook. |

---

## 10. Automated & Manual Test Plan

1. **Unit & API Tests:**
   - Unauthenticated requests to `/api/admin/*` return HTTP 401.
   - Requests with invalid API keys return HTTP 401.
   - Requests with valid API keys return HTTP 200.
   - Non-root container permissions verification: ensure application process UID != 0.
2. **Backup & Restore Integration Tests:**
   - Test executing `backup_db.py` under simulated concurrent write load.
   - Verify generated backup passes `PRAGMA integrity_check`.
   - Verify backup SHA-256 matches file.
   - Verify restoring into an empty database directory recovers exact attempt count, scores, and package snapshots.
3. **Caddy Security Headers:**
   - `curl -I https://<domain>` verifies presence of HSTS, CSP, nosniff, and frame options.

---

## 11. Acceptance Criteria & Definition of Done

- [ ] Clean deployment is reproducible from scratch using documentation and `.env` template.
- [ ] Runtime container runs as non-root user.
- [ ] No production credentials or secret keys are committed to version control.
- [ ] Administrative routes require valid bearer token authorization.
- [ ] Caddyfile provides automated HTTPS with standard compliance security headers.
- [ ] Online backup utility creates consistent, validated snapshots without runtime downtime.
- [ ] Restore procedure successfully recovers attempts without volume deletion.
- [ ] All automated tests pass in CI.
