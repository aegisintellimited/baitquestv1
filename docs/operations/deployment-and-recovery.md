# BaitQuest — Deployment, Operations, and Recovery Runbook

**Milestone:** BQ-R3.1 — Deployment and Security Hardening  
**Target Architecture:** Python 3.12 / FastAPI Modular Monolith, SQLite WAL, Caddy 2 Reverse Proxy, Docker Compose  
**Security Model:** Unprivileged non-root execution (`appuser:10001`), externalised secrets, constant-time bearer token authentication, online `VACUUM INTO` backups, zero-volume-deletion restore.

---

## 1. Prerequisites

### System Requirements
- **Host OS:** Linux (Debian 12+, Ubuntu 22.04 LTS+, RHEL 9+, or Rocky Linux 9+).
- **Architecture:** `x86_64` (amd64) or `aarch64` (arm64).
- **Resources:** Minimum 1 vCPU, 1 GB RAM, 10 GB persistent disk space.
- **Software:**
  - Docker Engine v24.0+
  - Docker Compose v2.20+
  - Python 3.12+ (for running host-side operational CLI scripts directly, optional if using container commands)

### Network Requirements
- Inbound TCP ports `80` and `443` (handled by the shared AegisIntel Product Lab gateway, `aeg8-portal-caddy-1`).
- Unrestricted internal bridge networking (`baitquest-net`). Port `8000` (FastAPI) must remain internal and unmapped on host interfaces.
- Port `8080` is no longer used. The standalone BaitQuest Caddy was retired when ingress moved to the shared gateway (2026-10-30).

---

## 2. Environment Configuration

BaitQuest separates configuration from code. All environment variables are supplied via `.env`:

```bash
# Clone or locate repository
cd /path/to/baitquest

# Copy configuration template
cp .env.example .env
chmod 600 .env
```

### Configuration Variables Reference

| Variable | Required in Prod | Default | Purpose |
| :--- | :---: | :--- | :--- |
| `BAITQUEST_ENV` | Yes | `development` | Setting to `production` enforces strict secret validation and disables debug documentation. |
| `BAITQUEST_OPERATOR_API_KEY` | Yes | `dev-operator-key-insecure` | High-entropy bearer secret for administrative and operational routes. |
| `BAITQUEST_DB_PATH` | No | `/app/runtime/data/baitquest.db` | Absolute path to primary SQLite database inside container. |
| `BAITQUEST_BACKUP_DIR` | No | `/app/runtime/data/backups` | Target directory for online atomic backups. |
| `BAITQUEST_MISSIONS_DIR` | No | `/app/examples/missions` | Directory containing active mission packages. |
| `BAITQUEST_LOG_LEVEL` | No | `info` | Operational logging verbosity (`debug`, `info`, `warning`, `error`). |
| `BAITQUEST_DOMAIN` | No | `:8080` | Caddy site binding in the standalone BaitQuest Caddy (`deploy/Caddyfile`). Not used in production; public ingress is now via the shared gateway at `https://play.baitcheck.io/`. |
| `CADDY_TLS_MODE` | No | `disabled` | TLS provisioning strategy (`disabled`, `acme`, `internal`, `custom`). |
| `BAITQUEST_CORS_ALLOW_ORIGINS` | No | *(empty)* | Comma-separated cross-origin allow-list. Empty means same-origin only and no `Access-Control-*` headers are emitted. `*` is rejected in production and never grants credentialed access. |

---

## 3. Secret Provisioning

### Generating the Operator API Key
Never use default or predictable passwords in production. Generate a 256-bit cryptographically secure key:

```bash
# Generate high-entropy 64-character hexadecimal key
openssl rand -hex 32
```

Configure in `.env`:
```bash
BAITQUEST_ENV=production
BAITQUEST_OPERATOR_API_KEY=7c8d9e2a1b3f405162738495a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5
```

Ensure file permissions are restricted to the deploying user:
```bash
chmod 600 .env
```

---

## 4. Docker Compose Installation

Validate compose configuration before launching:

```bash
docker compose config -q
```
If no output is returned, configuration syntax and environment variable interpolation are valid.

Build the hardened, non-root application image:
```bash
docker compose build runtime
```

Verify that the image executes as UID 10001:
```bash
docker run --rm baitquest-runtime:latest id
# Expected output: uid=10001(appuser) gid=10001(appgroup) groups=10001(appgroup)
```

### 4.1 Verifying Non-Root Execution of the Running Container

Building the image is not sufficient: a container started from an earlier image
keeps running as root until it is recreated. Always confirm the *running*
process identity after deploying:

```bash
docker exec baitquest-runtime id
# Required output: uid=10001(appuser) gid=10001(appgroup) groups=10001(appgroup)
```

If this reports `uid=0(root)`, the container predates the hardened image and
must be recreated to pick up the `user: "10001:10001"` directive:

```bash
docker compose up -d --no-deps --force-recreate runtime
```

> [!CAUTION]
> Recreating the runtime container is a deployment action. It does not touch the
> `baitquest-data` volume, but it does interrupt in-flight attempts, so schedule
> it and take a backup (Section 9) first.

### 4.2 Verifying Data Volume Ownership

The unprivileged runtime can only write to the database if the volume contents
are owned by UID 10001. Check before the first non-root start:

```bash
docker run --rm -v baitquest-data:/data alpine ls -lan /data
# Required: baitquest.db and snapshots/ owned by 10001 10001
```

If any entry is owned by `0 0` (a legacy root-era file), correct ownership
without deleting data:

```bash
docker run --rm -v baitquest-data:/data alpine chown -R 10001:10001 /data
```

This changes ownership metadata only; no database content is modified. The
`backups/` subdirectory does not need to pre-exist — the backup utility creates
it on first use, inheriting the volume's ownership.

---

## 5. Starting and Stopping Services Safely

### Starting Services
```bash
docker compose up -d
```

### Verifying Service Health
```bash
docker compose ps
```
Both `baitquest-runtime` and `baitquest-caddy` must show `Up` and `(healthy)`.

### Stopping Services Gracefully
```bash
docker compose stop
```
*Note:* Standard `docker compose stop` or `docker compose down` stops containers gracefully. Named volumes (`baitquest-data`) remain completely preserved.

> [!CAUTION]
> **NEVER USE `docker compose down -v`.**  
> Running `docker compose down -v` permanently destroys the Docker named volume, deleting all participant attempts, mission completion records, and package snapshots.

---

## 6. Current Production Deployment (HTTPS via Shared Gateway)

Public access is via HTTPS through the shared AegisIntel Product Lab gateway:

- **URL:** `https://play.baitcheck.io/`
- **Gateway:** `aeg8-portal-caddy-1` (shared Caddy instance, ports 80 and 443)
- **Runtime:** `baitquest-runtime` on `baitquest-net`, internal port 8000
- **TLS:** Let's Encrypt, automatically managed by the shared gateway
- **Security headers active:**
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Content-Security-Policy: default-src 'self' ...`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`
  - Server banner disclosure suppressed (`-Server`).

> **Historical note:** Prior to 2026-10-30, access was via `http://213.111.130.14:8080/` through
> a standalone BaitQuest Caddy on port 8080. That service was retired when ingress moved to the
> shared gateway. Port 8080 is no longer published.

---

## 8. Operator API Key Authentication

All administrative and operational routes under `/api/operator/*` and `/api/admin/*` require the `Authorization: Bearer <key>` header:

### 8.1 Protected Endpoint Inventory

Every route the runtime serves, and the access tier enforced on it. Operator
routes are protected by a router-level dependency, so any route added under
these prefixes inherits authentication automatically.

| Route | Method | Tier | Authentication |
| :--- | :---: | :--- | :--- |
| `/health` | `GET` | Public / monitored | None — container and load-balancer probes |
| `/` | `GET` | Public | None — redirect to `/player/` |
| `/player/*` | `GET` | Public | None — static front-end assets |
| `/api/docs`, `/openapi.json` | `GET` | Non-production only | Withheld (HTTP 404) when `BAITQUEST_ENV=production` |
| `/api/missions` | `GET` | Participant | None — catalogue discovery (server-side answer keys sanitised) |
| `/api/missions/{id}/assets/{asset_id}` | `GET` | Participant | None — strictly scoped to the bound package snapshot |
| `/api/missions/{id}/attempts` | `POST` | Participant | None in BQ-R3.1 — participant tokens arrive in BQ-R3.2 |
| `/api/attempts/{id}` | `GET` | Participant | Attempt-scoped |
| `/api/attempts/{id}/interactions/{iid}/submit` | `POST` | Participant | Attempt-scoped, idempotency-keyed |
| `/api/operator/status` | `GET` | **Operator** | **`Authorization: Bearer <BAITQUEST_OPERATOR_API_KEY>`** |
| `/api/operator/missions/discover` | `POST` | **Operator** | **`Authorization: Bearer <BAITQUEST_OPERATOR_API_KEY>`** |
| `/api/admin/status` | `GET` | **Operator** | **`Authorization: Bearer <BAITQUEST_OPERATOR_API_KEY>`** (compatibility alias) |
| `/api/admin/missions/discover` | `POST` | **Operator** | **`Authorization: Bearer <BAITQUEST_OPERATOR_API_KEY>`** (compatibility alias) |

Comparison of the presented bearer token against the configured key uses
`hmac.compare_digest`, so rejection time does not vary with how many leading
characters matched.

> [!NOTE]
> Participant authentication is deliberately **out of scope** for BQ-R3.1 and is
> delivered in BQ-R3.2 (Organisation and Participant Management). Until then the
> participant tier remains open, which is why the deployment must not carry real
> employee data over plain HTTP.

### 8.2 Example Request

Operator endpoints are restricted by source IP at the gateway layer — requests must originate
from a trusted address (loopback, the server's own public IP, or an approved CIDR). The standard
approach is to SSH into the server first, then make the request locally:

```bash
# From the server (via SSH), or from a trusted source IP:
curl -i -H "Authorization: Bearer $BAITQUEST_OPERATOR_API_KEY" \
     https://play.baitcheck.io/api/operator/status
```

### Response
```json
{
  "status": "ok",
  "environment": "production",
  "database": {
    "status": "connected",
    "mode": "wal",
    "attempts_count": 127,
    "snapshots_count": 6
  },
  "missions_count": 5,
  "timestamp": "2026-10-30T12:00:00Z"
}
```

### Error Responses
- **Missing Header:** HTTP `401 Unauthorized` with `WWW-Authenticate: Bearer`
- **Invalid Key:** HTTP `401 Unauthorized` with `{"detail": "Invalid operator credentials"}`

### 8.3 Rotating the Operator Key

The key lives only in `.env`; it is never baked into an image, written to the
database, or echoed in a response or log line. Rotation is therefore a
configuration change plus a runtime restart:

```bash
# 1. Generate the replacement secret
openssl rand -hex 32

# 2. Update BAITQUEST_OPERATOR_API_KEY in .env (keep permissions at 600)
chmod 600 .env

# 3. Recreate only the runtime container; the data volume is untouched
docker compose up -d --no-deps --force-recreate runtime

# 4. Confirm the new key is live and the old one is rejected
# (Run from the server or another trusted source IP — gateway source-IP restriction applies)
curl -s -o /dev/null -w '%{http_code}\n' \
     -H "Authorization: Bearer $NEW_KEY" https://play.baitcheck.io/api/operator/status   # 200
curl -s -o /dev/null -w '%{http_code}\n' \
     -H "Authorization: Bearer $OLD_KEY" https://play.baitcheck.io/api/operator/status   # 401
```

Rotate immediately if the key was ever sent over plain HTTP to the raw-IP
deployment, shared in a ticket or chat, or held by a departing operator.

---

## 9. Backup Creation (`tools.backup_cli`)

BaitQuest uses SQLite's native `VACUUM INTO` command, guaranteeing consistent point-in-time snapshots without locking out concurrent players or interrupting active attempts.

### Creating a Backup inside the Container
```bash
docker compose exec runtime python -m tools.backup_cli backup --json
```

### Creating a Backup from Host (or Scheduled Cron)
```bash
docker run --rm \
    -v baitquest-data:/data:ro \
    -v /var/backups/baitquest:/backups \
    -w /app \
    baitquest-runtime:latest \
    python -m tools.backup_cli backup \
        --db-path /data/baitquest.db \
        --output-dir /backups \
        --json
```

### Backup Artifacts Produced
- **Database Backup:** `baitquest-backup-YYYYMMDD-HHMMSS.db` (permissions `0600`)
- **Checksum Companion:** `baitquest-backup-YYYYMMDD-HHMMSS.db.sha256` (permissions `0600`)

---

## 10. Backup Verification

Always verify backup integrity before storing offsite:

```bash
docker run --rm \
    -v /var/backups/baitquest:/backups:ro \
    -w /app \
    baitquest-runtime:latest \
    python -m tools.backup_cli verify \
        /backups/baitquest-backup-20261030-120000.db \
        --json
```

The verification routine executes:
1. SHA-256 cryptographic checksum matching against the `.sha256` file.
2. `PRAGMA integrity_check;` verifying SQLite B-tree page consistency.
3. `PRAGMA foreign_key_check;` verifying referential integrity.
4. Record census across `attempts`, `submissions`, and `package_snapshots`.

---

## 11. Restore and Disaster Recovery Procedure

> [!IMPORTANT]
> **Zero-Volume-Deletion Guarantee:** Restoring a database must **never** involve deleting Docker volumes or running `docker compose down -v`.

### Step 1: Gracefully Stop the Runtime
Stop the runtime container to ensure no active connections or in-flight writes:
```bash
docker compose stop runtime
```

### Step 2: Verify the Candidate Backup File
```bash
docker run --rm \
    -v /var/backups/baitquest:/backups:ro \
    -w /app \
    baitquest-runtime:latest \
    python -m tools.backup_cli verify \
        /backups/baitquest-backup-20261030-120000.db
```

### Step 3: Execute the Safe Restore Operation
Run the restore utility targeting the volume mount. The utility automatically archives the existing database before replacing it and cleans up stale `-wal` and `-shm` companion files:

```bash
docker run --rm \
    -v baitquest-data:/data \
    -v /var/backups/baitquest:/backups:ro \
    -w /app \
    baitquest-runtime:latest \
    python -m tools.backup_cli restore \
        /backups/baitquest-backup-20261030-120000.db \
        --target-db /data/baitquest.db \
        --force \
        --json
```

### Step 4: Restart Runtime and Confirm Health
```bash
docker compose up -d runtime
docker compose logs --tail=50 runtime
curl -fsS https://play.baitcheck.io/health
```

---

## 12. Upgrade Procedure

When deploying new BaitQuest versions:

1. **Perform Online Backup:**
   ```bash
   docker compose exec runtime python -m tools.backup_cli backup
   ```
2. **Fetch and Inspect Code Updates:**
   ```bash
   git fetch origin
   git checkout <target-tag-or-commit>
   ```
3. **Rebuild Runtime Container:**
   ```bash
   docker compose build runtime
   ```
4. **Deploy with Zero Downtime for Database:**
   ```bash
   docker compose up -d --no-deps runtime
   ```
5. **Verify Operational Status:**
   ```bash
   curl -fsS https://play.baitcheck.io/health | jq .
   ```

---

## 13. Health Checks and Monitoring

### Public Endpoint: `GET /health`
Used by Docker Compose and external load balancers. Returns HTTP 200 when healthy:
```bash
curl -s https://play.baitcheck.io/health | jq .
```
```json
{
  "status": "ok",
  "service": "baitquest-runtime",
  "version": "0.1.0",
  "database": {
    "status": "connected",
    "mode": "wal",
    "attempts_count": 127
  },
  "registered_missions": 5
}
```
If database connectivity is lost, returns HTTP `503 Service Unavailable`. No secrets, credentials, or filesystem paths are disclosed.

---

## 14. Log Inspection

View formatted operational logs:

```bash
# Stream runtime logs
docker compose logs -f runtime

# View last 100 entries
docker compose logs --tail=100 runtime

# Gateway logs (shared Caddy — run from aeg8-portal directory)
docker logs -f aeg8-portal-caddy-1
```

All requests record HTTP method, path, response status, duration in milliseconds, and client IP. All `Authorization` headers and sensitive parameters are masked.

---

## 15. Troubleshooting

| Symptom | Probable Cause | Corrective Action |
| :--- | :--- | :--- |
| Runtime container exits with error on boot | `BAITQUEST_OPERATOR_API_KEY` missing or weak in production mode. | Configure a valid 32+ character key in `.env`. |
| `sqlite3.OperationalError: attempt to write a readonly database` | Volume permissions mismatch from legacy root container. | Run: `docker run --rm -v baitquest-data:/data alpine chown -R 10001:10001 /data` |
| HTTP 401 on `/api/operator/*` | Bearer token missing or mismatched. | Confirm request header: `Authorization: Bearer <key>`. |
| Gateway routing fails for `play.baitcheck.io` | Caddy container not on `baitquest-net`, or runtime unhealthy. | Check `docker network inspect baitquest-net`; confirm `baitquest-runtime` is healthy; reload gateway config from `aeg8-portal/`. |
| In-progress mission assets fail to load | Snapshot missing or corrupted. | Pinned snapshots are preserved in SQLite `package_snapshots`. Run `tools.backup_cli inspect`. |

---

## 16. Recovery from Failed Deployment

If a newly deployed version fails post-deployment verification:

1. **Roll back container image:**
   ```bash
   git checkout HEAD~1
   docker compose build runtime
   docker compose up -d runtime
   ```
2. **If database corruption is suspected:**
   Restore the pre-upgrade snapshot using Section 11 without destroying the `baitquest-data` volume.
3. **Verify running containers:**
   ```bash
   docker compose ps
   curl -fsS https://play.baitcheck.io/health
   ```
