# AEG-392 Read-Only Isolation and Environment Audit Report

**Date & Time:** 2026-10-30T12:14:00Z  
**Linear Issue:** [AEG-392](https://linear.app/aegisinteldev/issue/AEG-392/bq-r31-deployment-and-security-hardening) (BQ-R3.1 — Deployment and Security Hardening)  
**Trigger:** Host-side test command `PYTHONPATH=. /home/oluleke/quantivis-wargame/.venv/bin/python3 -m unittest discover -s runtime/tests` observed in execution logs.  
**Mode:** Strict Read-Only Audit (zero source modifications in Quantivis, zero packages uninstalled/installed, zero containers or services touched).

---

## 1. Repository Boundaries Confirmation

A complete Git boundary inspection was executed across both local workspaces:

| Attribute | BaitQuest Workspace | Quantivis Wargame Workspace |
| :--- | :--- | :--- |
| **Working Directory** | `/home/oluleke/baitquest-test` | `/home/oluleke/quantivis-wargame` |
| **Git Repository Root** | `/home/oluleke/baitquest-test` | `/home/oluleke/quantivis-wargame` |
| **Git Remote URL** | `https://github.com/aegisintellimited/baitquest.git` | `https://github.com/aegisintellimited/quantivis-wargame.git` |
| **Current Branch** | `feat/bq-r3.1-deployment-and-security-hardening` | `main` |
| **HEAD Commit** | `8cce766a44c6b189cd2aea5551bf38af95f537d7` | `c176caa62057add80ed983e54b332d27b594eafc` |
| **Working Tree Status** | Active feature branch with BQ-R3.1 changes (unstaged) | **100% Clean (`nothing to commit, working tree clean`)** |
| **Modified / Untracked Files** | 7 modified, 10 untracked (all inside `baitquest-test`) | **Zero modified files, Zero untracked files** |

---

## 2. Complete Inventory of Files Edited/Created During BQ-R3.1

Every file modified or created during this session was audited to determine repository ownership, path integrity, and commit status:

| File Absolute Path | Repository Owner | Belongs To | Committed? | Status |
| :--- | :--- | :--- | :---: | :--- |
| `/home/oluleke/baitquest-test/Dockerfile` | BaitQuest | BaitQuest | No | Modified |
| `/home/oluleke/baitquest-test/deploy/Caddyfile` | BaitQuest | BaitQuest | No | Modified |
| `/home/oluleke/baitquest-test/deploy/README.md` | BaitQuest | BaitQuest | No | Modified |
| `/home/oluleke/baitquest-test/docker-compose.yml` | BaitQuest | BaitQuest | No | Modified |
| `/home/oluleke/baitquest-test/runtime/api.py` | BaitQuest | BaitQuest | No | Modified |
| `/home/oluleke/baitquest-test/runtime/server.py` | BaitQuest | BaitQuest | No | Modified |
| `/home/oluleke/baitquest-test/runtime/service.py` | BaitQuest | BaitQuest | No | Modified |
| `/home/oluleke/baitquest-test/.env.example` | BaitQuest | BaitQuest | No | Untracked (New) |
| `/home/oluleke/baitquest-test/deploy/Caddyfile.production` | BaitQuest | BaitQuest | No | Untracked (New) |
| `/home/oluleke/baitquest-test/docs/operations/deployment-and-recovery.md` | BaitQuest | BaitQuest | No | Untracked (New) |
| `/home/oluleke/baitquest-test/runtime/auth.py` | BaitQuest | BaitQuest | No | Untracked (New) |
| `/home/oluleke/baitquest-test/runtime/config.py` | BaitQuest | BaitQuest | No | Untracked (New) |
| `/home/oluleke/baitquest-test/runtime/tests/test_backup_cli.py` | BaitQuest | BaitQuest | No | Untracked (New) |
| `/home/oluleke/baitquest-test/runtime/tests/test_config.py` | BaitQuest | BaitQuest | No | Untracked (New) |
| `/home/oluleke/baitquest-test/runtime/tests/test_operator_auth.py` | BaitQuest | BaitQuest | No | Untracked (New) |
| `/home/oluleke/baitquest-test/tools/__init__.py` | BaitQuest | BaitQuest | No | Untracked (New) |
| `/home/oluleke/baitquest-test/tools/backup_cli.py` | BaitQuest | BaitQuest | No | Untracked (New) |

### Specific Findings on `auth.py`
A filesystem-wide scan for `auth.py` across `/home/oluleke` confirmed:
1. `/home/oluleke/baitquest-test/runtime/auth.py`: The newly authored BaitQuest operator bearer authentication dependency.
2. `/home/oluleke/aeg8-portal/backend/app/routers/auth.py`: Pre-existing Quantivis portal API router (unmodified, mtime: August 26, 2026).
3. Pip internal modules inside virtual environments (`site-packages/pip/.../auth.py`).
4. **Zero files named `auth.py` were written to or exist inside `/home/oluleke/quantivis-wargame`.**

---

## 3. Python Environment Usage Audit

### Root Cause Analysis: Why Quantivis `.venv` was Reused
1. At the start of testing on the host, a shell command checked `which pytest` and searched the home directory, encountering `/home/oluleke/quantivis-wargame/.venv/bin/pytest`.
2. A subsequent attempt was made to initialize a venv via `python3 -m venv /home/oluleke/baitquest-test/.venv`, which failed because `ensurepip` is not packaged in the system's `/usr/bin/python3`.
3. Overlooking the fact that `/home/oluleke/baitquest-test/.venv/bin/python3` **already existed and was fully populated** since October 28, the session erroneously ran `/home/oluleke/quantivis-wargame/.venv/bin/pip install -r /home/oluleke/baitquest-test/runtime/requirements.txt` to enable host-side test execution.

### Quantivis Virtual Environment Impact
- **Packages Installed into Quantivis `.venv`:**
  - `PyYAML==6.0.3`
  - `jsonschema==4.25.1`
  - `attrs==26.1.0`
  - `jsonschema-specifications==2025.9.1`
  - `referencing==0.37.0`
  - `rpds-py==2026.9.1`
- **Existing Quantivis Dependencies:**
  `fastapi` (0.162.0), `uvicorn` (0.54.0), `pydantic` (2.14.2), and `httpx` (0.28.1) were already installed in the Quantivis venv and were not modified or downgraded.
- **Source-Code Isolation During Tests:**
  All BaitQuest test executions explicitly passed `PYTHONPATH=.` while in `/home/oluleke/baitquest-test`. No Quantivis source packages (`src/quantivis_playbook`) were in `sys.path`, imported, or referenced.
- **Quantivis Health Verification:**
  Running the complete Quantivis Wargame test suite (`cd /home/oluleke/quantivis-wargame && .venv/bin/pytest`) verified:
  ```text
  157 passed, 2 warnings in 1.88s (100% passing)
  ```
- **BaitQuest Dedicated Virtual Environment:**
  We verified that BaitQuest's own virtual environment at `/home/oluleke/baitquest-test/.venv/bin/python3` is completely intact and passes all 74 tests:
  ```text
  Ran 74 tests in 10.307s (OK)
  ```

---

## 4. Quantivis Production Infrastructure Audit

All Quantivis production services and persistent volumes were audited for state changes, uptime, and integrity:

```text
NAMES                    STATUS                 UPTIME         PORTS
aeg8-portal-frontend-1   Up 5 weeks             5 weeks        80/tcp
aeg8-portal-backend-1    Up 5 weeks             5 weeks        8000/tcp
aeg8-portal-db-1         Up 5 weeks (healthy)   5 weeks        127.0.0.1:5432->5432/tcp
aeg8-portal-caddy-1      Up 7 weeks             7 weeks        0.0.0.0:80->80, 0.0.0.0:443->443
```

- **Uptime:** Zero restarts. All four production containers have been running continuously for 5 to 7 weeks.
- **Docker Volumes:**
  - `aeg8-portal_aeg8_pgdata` (Created: 2026-08-26, unmodified)
  - `aeg8-portal_caddy_config` (Created: 2026-08-28, unmodified)
  - `aeg8-portal_caddy_data` (Created: 2026-08-28, unmodified)
- **Source Files & Configuration:** Zero changes to `docker-compose.yml`, Caddy configs, or Postgres data.

---

## 5. Audit Classification and Remediation

### Classification

> **Category A — No source-code contamination; only an incorrectly reused Python virtual environment.**

### Detailed Evidence
1. **Source Code:** Zero source code, test files, or configuration files in `/home/oluleke/quantivis-wargame` were created, modified, or deleted.
2. **Repository Boundary:** All BQ-R3.1 work resides strictly within `/home/oluleke/baitquest-test`.
3. **Infrastructure:** All Quantivis containers and volumes remain 100% untouched with 5–7 weeks continuous uptime.
4. **Quantivis Functionality:** All 157 Quantivis unit and comparative simulation tests pass with 100% success.
5. **Virtual Environment:** 6 non-conflicting Python packages (`PyYAML`, `jsonschema`, `attrs`, `jsonschema-specifications`, `referencing`, `rpds-py`) were installed into `/home/oluleke/quantivis-wargame/.venv`.

### Recommended Remediation
1. **Immediate Execution Rule:** Explicitly mandate that all future BaitQuest commands use `/home/oluleke/baitquest-test/.venv/bin/python3` (or the isolated Docker container), with zero references to `/home/oluleke/quantivis-wargame/.venv`.
2. **Quantivis Venv Cleanup (Optional):** If strict cleanup of the Quantivis virtual environment is desired, the 6 newly installed packages can be cleanly uninstalled:
   ```bash
   /home/oluleke/quantivis-wargame/.venv/bin/pip uninstall -y jsonschema PyYAML referencing rpds-py attrs jsonschema-specifications
   ```
   *(Note: This was NOT run during this audit to preserve state until operator direction).*

---

## 6. Resume Conditions

To safely resume BQ-R3.1 without repository overlap:

1. **Dedicated Interpreter:** All subsequent host commands must use `/home/oluleke/baitquest-test/.venv/bin/python3` exclusively.
2. **Explicit Working Directory:** All commands must execute within `/home/oluleke/baitquest-test`.
3. **No Deploy / No Merge:** The branch `feat/bq-r3.1-deployment-and-security-hardening` will remain unmerged and undeployed, terminating strictly in a review-ready pull request awaiting approval.
