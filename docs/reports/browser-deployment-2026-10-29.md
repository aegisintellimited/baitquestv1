# BaitQuest Browser-Accessible Test Deployment & Final Acceptance Report

## 1. Metadata & Scope

- **Title:** BaitQuest Test Deployment via Caddy Reverse Proxy & Final Acceptance Review
- **Date:** 2026-10-29
- **Timezone:** UTC / 22:25 UTC (23:25 WAT)
- **Baseline Git Commit:** `8d72fc641cb5dc8f918ee08518ce273fdb26a11e` (PR #8 merge commit on `main`)
- **Feature Branch:** `feat/browser-deployment`
- **Scope:** Delivery of a containerized test deployment pattern (`Browser → Caddy → Runtime → SQLite`), exposing port 8080 without domain/DNS dependencies, securing internal runtime ports, ensuring SQLite persistence across container lifecycle events, verifying full player interactive journey without touching Quantivis production services, and conducting the PR #9 acceptance review.

---

## 2. Architecture & Player/API Integration

### System Architecture
```text
Client Browser (http://213.111.130.14:8080/)
      │
      ▼
┌──────────────┐
│ Caddy Proxy  │  Listens on 0.0.0.0:8080 (Published)
└──────┬───────┘
       │  (Internal Docker Bridge: baitquest-net)
       ▼
┌──────────────┐
│  FastAPI /   │  Port 8000 (Internal Only; Unmapped on Host)
│   Uvicorn    │  Auto-loads examples/missions/
└──────┬───────┘
       │
       ▼
┌──────────────┐
│ SQLite ACID  │  Volume: baitquest-data -> /app/runtime/data/baitquest.db
└──────────────┘
```

### Player & API Integration
1. **Entrypoint & Routing:**
   - Root URL `http://213.111.130.14:8080/` triggers a `307 Temporary Redirect` to `/player/`.
   - `/player/` serves `runtime/player/index.html`, which loads `styles.css` and `app.js` via relative paths.
2. **Dynamic Missions & Assets:**
   - Client queries `/api/missions`, receiving sanitized player views of registered missions (`spot-the-bait` and `sort-the-signals`) with server scoring secrets stripped.
   - Scenario visual assets are streamed directly from `/api/missions/{mission_id}/assets/{asset_id}`.
3. **Interactive Evaluation & Idempotency:**
   - Submissions are evaluated server-authoritatively at `/api/attempts/{attempt_id}/interactions/{interaction_id}/submit`.
   - Idempotent replays carrying identical payloads return cached results without double-scoring.

---

## 3. Configuration & Files Added / Modified

1. **`Dockerfile`:**
   - Multi-layer lightweight container based on `python:3.12-slim`.
   - Pre-installs runtime and validator dependencies.
   - Sets `BAITQUEST_DB_PATH=/app/runtime/data/baitquest.db`.
   - Exposes internal port `8000` (unmapped to host).
2. **`deploy/Caddyfile`:**
   - Listens on `:8080`.
   - Applies security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer-when-downgrade`).
   - Reverse proxies to `runtime:8000`.
   - Formatted with standard Caddy tab indentation (zero formatting warnings).
3. **`docker-compose.yml`:**
   - Defines `runtime` and `caddy` services.
   - Configures `baitquest-net` isolated bridge network.
   - Configures `baitquest-data` persistent volume.
   - Adds container healthcheck verifying `/health` endpoint before Caddy routes traffic.
4. **`deploy/README.md`:**
   - Quick start commands, network security rules, HTTPS assessment, and rollback procedures.
5. **`.github/workflows/mission-validator.yml`:**
   - Added automated `docker compose config -q` validation step to CI pipeline.

---

## 4. Verification Results & Acceptance Evidence

| Requirement | Test Performed | Result | Details |
|---|---|---|---|
| **1. Browser Interface Load** | `curl -i http://213.111.130.14:8080/` | **PASS** | 307 Redirect to `/player/`; `200 OK` on `index.html`, `styles.css`, and `app.js`. |
| **2. API Route Handling** | `GET /api/missions` | **PASS** | Returns active missions list with canonical hashes. |
| **3. Mission Attempt Initialization** | `POST /api/missions/spot-the-bait/attempts` | **PASS** | Attempt `30099f3b-c4ed-438e-a268-00d122c17a7f` created in SQLite. |
| **4. Submission & Server Scoring** | Submissions to `identify-red-flags` & `choose-response` | **PASS** | Raw score `100.0/100.0`, status `completed`, detailed feedback returned. |
| **5. Manual Reference Mission Play** | Manual test of *Spot the Bait* & *Sort the Signals* | **PASS** | Both missions work interactively in desktop browser with satisfactory scoring. |
| **6. Idempotent Replay** | Replay `choose-response` with duplicate `Idempotency-Key` | **PASS** | `replayed: true`, score maintained at 100, no duplicate score awarded. |
| **7. Persistence Across Restart** | `docker compose down && docker compose up -d` | **PASS** | Attempt state, status, and scores fetched intact from persistent volume. |
| **8. Safe Error Responses** | Invalid routes, missions, and attempt IDs | **PASS** | Standard `404 Not Found` with safe JSON errors; no trace leaks. |
| **9. Internal Port Inaccessibility** | `curl http://127.0.0.1:8000` & `curl http://213.111.130.14:8000` | **PASS** | Connection refused; port 8000 is internal to Docker network only. |
| **10. Server-Secret Sanitization** | Live payload analysis for answer key leakage | **PASS** | `correct_option_id`, `correct_mapping`, `feedback`, and `points` stripped from client views. |
| **11. Auto-Restart Policy** | Inspected `docker-compose.yml` configuration | **PASS** | `restart: unless-stopped` configured on both services. |
| **12. Compose CI Validation** | `docker compose config -q` in local shell & CI | **PASS** | Syntactically valid Compose configuration; passing in GitHub Actions. |
| **13. Regression Test Suite** | Full Python unittest run on host | **PASS** | All 78 tests passed (27 validator + 38 runtime + 13 CLI). |
| **14. Quantivis Non-Interference** | Inspected `docker ps` | **PASS** | All 4 Quantivis containers maintained 5–7 weeks continuous uptime. |

---

## 5. Security & Transport Assessment

1. **Bare IP vs. Domain Name:**
   - Public WebPKI Certificate Authorities (e.g. Let's Encrypt) do not issue automated SSL certificates for raw IP addresses.
   - Caddy supports `tls internal` for self-signed certificates on bare IPs, but standard web browsers flag self-signed certificates with severe security warnings.
   - Plain HTTP on port `8080` provides immediate, zero-friction browser access for isolated test evaluations.
2. **Recommendations for External Testing / Production:**
   - Map a domain or subdomain (e.g. `baitquest.aegisintel.ca`) to `213.111.130.14`.
   - Update Caddyfile to include the domain name for automatic, trusted HTTPS via Let's Encrypt.
   - Restrict port 8080 via cloud firewall / security group to authorized tester IP addresses.

---

## 6. PR #9 Closure Recommendation

- **PR Status:** Open, mergeable, all checks passing.
- **Merge Recommendation:** **MERGE**.
- **Rationale:** All technical, architectural, security, and isolation constraints have been verified against the live environment. There are zero blocking defects.
