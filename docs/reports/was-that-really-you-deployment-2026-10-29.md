# BaitQuest — Mission 5 Deployment Report: Was That Really You?

## 1. Metadata & Scope

- **Mission ID:** `was-that-really-you`
- **Version:** `1.0.0`
- **Deployment URL:** `http://213.111.130.14:8080/`
- **Repository:** `aegisintellimited/baitquest`
- **Deployed Commit SHA:** `bb055fdacc34222de04ee6ce0c917dab7f4fdd1a`
- **Branch:** `main`
- **Date & Timestamp:** 2026-10-29 23:28 UTC
- **Scope:** Deployment of Mission 5 (*Was That Really You?*) to the existing test environment with runtime container refresh, health verification, multi-mission discovery, asset delivery, browser acceptance playthrough, and database/container preservation verification.

---

## 2. Synchronisation & Ancestor Verification

The working copy on the deployment server was synchronized directly with `origin/main`:

```bash
git fetch origin
git checkout main
git pull --ff-only origin main
git merge-base --is-ancestor bb055fdacc34222de04ee6ce0c917dab7f4fdd1a HEAD
```

- **Ancestor Status:** `PASS` (Commit `bb055fdacc34222de04ee6ce0c917dab7f4fdd1a` confirmed as ancestor of `HEAD`).
- **Working Tree:** Clean, no uncommitted changes.

---

## 3. Package Validation & Hash Verification

Prior to container build, the mission package was verified and packaged deterministically using the BaitQuest CLI tools:

```bash
python -m tools.mission_cli validate examples/missions/was-that-really-you --json
python -m tools.mission_cli package examples/missions/was-that-really-you -o dist/was-that-really-you-1.0.0.zip -f --json
python -m tools.mission_cli inspect dist/was-that-really-you-1.0.0.zip --json
```

- **Validation:** `valid: true` (0 errors)
- **Canonical Package SHA-256:** `d7db05e85cc66f4a09edb6e5523221dfc5dd2e9c61f7dd29fead0f6547f41b24`
- **Archive File SHA-256:** `5875297216ee06eb4b370fbd9064ed583b630209a718ab2c0ec72952136e93fc`
- **Package Inventory:** 5 files (mission manifest, server answers/scoring, asset manifest, vector illustration SVG, scenario documentation).

---

## 4. Runtime Rebuild & Service Status

- **Compose Configuration Validation:** `docker compose config -q` passed with exit code 0.
- **Service Recreation:** Recreated only the `runtime` container without touching Caddy or persistence volumes:
  ```bash
  docker compose up -d --build runtime
  ```
- **Container Health (`docker compose ps`):**
  - `baitquest-runtime`: `Up (healthy)`, port `8000/tcp` (internal only, unexposed to public network).
  - `baitquest-caddy`: `Up About an hour`, public port `0.0.0.0:8080->8080/tcp`.

---

## 5. Mission Startup Log Evidence

Startup logs from `docker compose logs --tail=50 runtime` confirm automatic discovery and registration of all five missions:

```text
Loaded mission: sort-the-signals (1.0.0) [hash: 8dc83e67d680...]
Loaded mission: spot-the-bait (1.0.0) [hash: d8d933f02eab...]
Loaded mission: the-unknown-usb (1.0.0) [hash: d3c495f3b267...]
Loaded mission: the-wrong-recipient (1.0.0) [hash: 8f5661ba6729...]
Loaded mission: was-that-really-you (1.0.0) [hash: d7db05e85cc6...]
Starting BaitQuest Evaluation Runtime at http://0.0.0.0:8000/player/
INFO:     Started server process [1]
INFO:     Application startup complete.
INFO:     Uvicorn running on http://0.0.0.0:8000
```

---

## 6. Health, Discovery & Asset Streaming Results

- **Health Check (`GET http://127.0.0.1:8080/health`):**
  ```json
  {"status":"ok","service":"baitquest-runtime"}
  ```

- **Five-Mission API Discovery (`GET http://127.0.0.1:8080/api/missions`):**
  Returned all 5 missions with sanitized client metadata:
  1. `sort-the-signals` (Sort the Signals, v1.0.0)
  2. `spot-the-bait` (Spot the Bait, v1.0.0)
  3. `the-unknown-usb` (The Unknown USB, v1.0.0)
  4. `the-wrong-recipient` (The Wrong Recipient, v1.0.0)
  5. `was-that-really-you` (Was That Really You?, v1.0.0)

- **Asset Streaming (`GET /api/missions/was-that-really-you/assets/executive-impersonation-email`):**
  - HTTP Status: `200 OK`
  - Content-Type: `image/svg+xml`
  - Asset Size: 5,681 bytes

---

## 7. Browser Acceptance Playthrough

A complete browser acceptance journey was conducted against the live Caddy entrypoint:

1. **Attempt Creation:** `POST /api/missions/was-that-really-you/attempts` initialized attempt `7e01bd8b-8c9c-4830-9106-7c816f9fdf48` (`status: active`).
2. **Interaction 1 (`inspect`):** Submitted hotspots `spoofed-sender-domain`, `unverified-beneficiary-change`, and `bypass-approval-directive` &rarr; awarded 30.0 / 30.0 raw points (`is_correct: true`).
3. **Interaction 2 (`single_choice`):** Submitted identity verification option `independent-corporate-verification` &rarr; awarded 35.0 / 35.0 raw points (`is_correct: true`).
4. **Interaction 3 (`single_choice`):** Submitted payment containment option `withhold-and-report-incident` &rarr; awarded 35.0 / 35.0 raw points (`is_correct: true`).
5. **Final Evaluation State:**
   - **Status:** `completed`
   - **Raw Score:** `100.0`
   - **Normalized Score:** `100.0 / 100.0`
6. **Existing Missions Availability:** Verified attempt creation for all four pre-existing missions (`sort-the-signals`, `spot-the-bait`, `the-unknown-usb`, and `the-wrong-recipient`). All returned status `active` with isolated attempt IDs.

---

## 8. Persistence & Infrastructure Isolation Verification

- **Persistent Volume:** Volume `baitquest-data` remained mounted at `/app/runtime/data`.
- **Database Preserved:** Confirmed all 109 stored attempts across all missions remain intact in `/app/runtime/data/baitquest.db`:
  - `payment-approval`: 1 attempt
  - `sort-the-signals`: 15 attempts
  - `spot-the-bait`: 86 attempts
  - `the-unknown-usb`: 3 attempts
  - `the-wrong-recipient`: 3 attempts
  - `was-that-really-you`: 1 attempt
- **Quantivis Production Containers:** All 4 production containers (`aeg8-portal-frontend-1`, `aeg8-portal-backend-1`, `aeg8-portal-db-1`, `aeg8-portal-caddy-1`) remained untouched with 5–7 weeks continuous uptime.
- **Port Security:** Internal port 8000 remains unmapped on host interfaces and accessible only through Caddy over the Docker bridge network.
