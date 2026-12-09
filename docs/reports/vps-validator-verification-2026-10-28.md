# VPS Mission Validator Verification Report — 2026-10-28 (Run 2)

## 1. Title, Date, Timezone, and Report Purpose

- **Title:** BaitQuest Mission Package Validator & Reference Mission Verification Report
- **Execution Date:** 2026-10-28
- **Timezone:** UTC / 12:58 UTC (13:58 WAT)
- **Report Purpose:** Record the end-to-end verification of the BaitQuest mission package validator, test suite, and reference packages on the Melbicom VPS in an isolated environment, following the resolution of the checkout authentication blocker documented in `docs/reports/vps-validation-2026-10-28.md`.

> [!NOTE]
> An earlier report (`docs/reports/vps-validation-2026-10-28.md`) documented host discovery and recorded that checkout was blocked by SSH authentication. This report (Run 2) documents the subsequent successful unblocking, checkout, isolated virtual environment setup, full test suite execution, reference package validation, and non-interference verification.

---

## 2. Executive Summary

1. **Authentication Blocker Resolved:** Read-only access was confirmed using authorized HTTPS credentials via the GitHub CLI (`gh`). Commit `9b0cb5faa2b7ba7fd1f3d10d65be591db748d3ff` was cloned cleanly into `/home/oluleke/baitquest-test`.
2. **Isolated Environment Established:** A dedicated Python 3.12 virtual environment (`/home/oluleke/baitquest-test/.venv`) was initialized with exact dependencies (`PyYAML==6.0.3`, `jsonschema==4.25.1`), with zero modification to host or system packages.
3. **Automated Test Suite Passed:** All 27 unit tests passed with exit code `0` (0 failures, 0 errors in 0.81s).
4. **Reference Missions Validated:** Both reference mission packages (`spot-the-bait` and `sort-the-signals`) validated with exit code `0`, reporting deterministic canonical package hashes.
5. **Negative & Integrity Tests Confirmed:** Validator rejected undeclared files, missing scenes, tampered assets, SVG CSS URLs, path traversal, and malicious elements.
6. **Quantivis Non-Interference:** Verified before and after. All 4 production containers maintained uninterrupted uptime (5–7 weeks) with zero restarts.
7. **Runtime Boundary:** Verified that no backend evaluation engine, API service, or player frontend currently exists in the codebase.

---

## 3. Repository & Commit Tested

- **Repository:** `https://github.com/aegisintellimited/baitquest`
- **Target & Checked Out Commit:** `9b0cb5faa2b7ba7fd1f3d10d65be591db748d3ff`
- **Commit Headline:** `Merge pull request #3 from aegisintellimited/docs/vps-validation-2026-10-28`
- **Branch / Head State:** Clean checkout of `main` at commit `9b0cb5fa`.

---

## 4. Environment & Isolation Details

- **Host OS:** Ubuntu 24.04.4 LTS (Noble Numbat), Linux 6.8.0-138-generic x86_64
- **Host Python:** Python 3.12.3 (`/usr/bin/python3`)
- **Isolation Directory:** `/home/oluleke/baitquest-test` (pre-verified non-existent prior to clone)
- **Virtual Environment:** `/home/oluleke/baitquest-test/.venv`
- **Installed Packages in `.venv`:**
  - `attrs==26.1.0`
  - `jsonschema==4.25.1`
  - `jsonschema-specifications==2025.9.1`
  - `PyYAML==6.0.3`
  - `referencing==0.37.0`
  - `rpds-py==2026.9.1`
  - `typing-extensions==4.16.0`
  - `pip==26.2.2`

---

## 5. Test Commands & Exit Codes

| Step | Command Executed | Exit Code | Outcome |
|---|---|:---:|:---:|
| 1 | `git clone https://github.com/aegisintellimited/baitquest.git /home/oluleke/baitquest-test` | 0 | Clean clone at `9b0cb5fa` |
| 2 | `python3 -m venv --without-pip .venv` + bootstrapped pip in `.venv` | 0 | Isolated venv created |
| 3 | `.venv/bin/pip install -r tools/mission-validator/requirements.txt` | 0 | Exact requirements installed |
| 4 | `.venv/bin/python -m unittest discover -s tools/mission-validator/tests -v` | 0 | Test suite passed (27/27) |
| 5 | `.venv/bin/python tools/mission-validator/validate_mission.py examples/missions/spot-the-bait` | 0 | Package valid |
| 6 | `.venv/bin/python tools/mission-validator/validate_mission.py examples/missions/spot-the-bait --json` | 0 | Structured JSON output emitted |
| 7 | `.venv/bin/python tools/mission-validator/validate_mission.py examples/missions/sort-the-signals` | 0 | Package valid |
| 8 | `.venv/bin/python tools/mission-validator/validate_mission.py examples/missions/sort-the-signals --json` | 0 | Structured JSON output emitted |
| 9 | Ad-hoc negative test on mutated package copy (`malicious.sh` injected) | 1 | Rejected: `undeclared package file` |

---

## 6. Test Counts & Outcomes

- **Test Suite Command:** `python -m unittest discover -s tools/mission-validator/tests -v`
- **Tests Run:** 27
- **Failures:** 0
- **Errors:** 0
- **Duration:** 0.806s
- **Result:** `OK`

---

## 7. Reference Mission Package Validation Results

### Mission 1: `spot-the-bait`
- **Path:** `examples/missions/spot-the-bait`
- **Title:** "Spot the Bait" (v1.0.0, Schema v0.1)
- **Validation Result:** `VALID` (Exit code `0`)
- **Errors / Warnings:** None (`[]`)
- **Canonical Package SHA-256:**  
  `d8d933f02eab89acccc5437c2eb63b35dafc79398f12a55373d4127710173f41`
- **Package Contents Verified:** `mission.yaml`, `server.yaml`, `asset-manifest.yaml`, `README.md`, `assets/suspicious-email.svg`.

### Mission 2: `sort-the-signals`
- **Path:** `examples/missions/sort-the-signals`
- **Title:** "Sort the Signals" (v1.0.0, Schema v0.1)
- **Validation Result:** `VALID` (Exit code `0`)
- **Errors / Warnings:** None (`[]`)
- **Canonical Package SHA-256:**  
  `8dc83e67d680239543259e7bd6b049b92fcbfcb6096dad045e4e81639707a36b`
- **Package Contents Verified:** `mission.yaml`, `server.yaml`, `asset-manifest.yaml`, `README.md`, `assets/message-cards.svg`.

---

## 8. Package Integrity & Negative Tests

The test suite and live negative checks confirmed rejection of invalid packages:

| Category | Tested Condition | Observed Behaviour | Result |
|---|---|---|:---:|
| **Undeclared Files** | Injecting unexpected file into package | Rejected with exit code 1 (`undeclared package file`) | Pass |
| **Path Traversal** | Relative path escaping package root (`../`) | Rejected: path unsafe or outside package | Pass |
| **Symlinks** | Symlinked file or directory | Rejected: symlink detected | Pass |
| **Tampered Asset** | Altered byte in SVG asset | Rejected: SHA-256 digest mismatch | Pass |
| **SVG Scripts** | `<script>` element inside SVG | Rejected: forbidden SVG element | Pass |
| **SVG HTML Embedding** | `<foreignObject>` inside SVG | Rejected: forbidden SVG element | Pass |
| **SVG Styles** | `<style>` element inside SVG | Rejected: forbidden SVG element | Pass |
| **SVG CSS URLs** | Mixed internal/external `url(...)` | Rejected: CSS url() must refer only to internal fragments | Pass |
| **Answer-Key Leakage** | `correct_answer` placed in `mission.yaml` | Rejected: player content contains forbidden assessment field | Pass |
| **Score Mismatch** | Declared `max_raw_score` ≠ calculated sum | Rejected: calculated maximum mismatch | Pass |
| **Invalid Schema** | Unknown hotspot, scene, or options | Rejected by schema / semantic check | Pass |
| **Hash Stability** | File ordering and copy independence | Canonical hash identical across identical directory copies | Pass |
| **Hash Sensitivity** | Modifying any accepted file content or path | Canonical hash changes immediately | Pass |

---

## 9. Quantivis Non-Interference Verification

Quantivis production services were inspected before and after testing.

| Container Name | Status Before | Status After | Created At | Restart Detected? |
|---|---|---|---|:---:|
| `aeg8-portal-frontend-1` | Up 5 weeks | Up 5 weeks | 2026-09-23 11:14:20 UTC | **No** |
| `aeg8-portal-backend-1` | Up 5 weeks | Up 5 weeks | 2026-09-18 20:18:16 UTC | **No** |
| `aeg8-portal-db-1` | Up 5 weeks (healthy) | Up 5 weeks (healthy) | 2026-09-18 20:13:31 UTC | **No** |
| `aeg8-portal-caddy-1` | Up 7 weeks | Up 7 weeks | 2026-09-05 06:20:31 UTC | **No** |

- **Storage / Config:** No files in `/home/oluleke/aeg8-portal` or Quantivis volumes were touched.
- **Ports / Network:** No ports opened, no Caddy rules added, no Docker networks connected.

---

## 10. Failures, Warnings, and Limitations

1. **ZIP Extraction Boundary:** The validator currently inspects uncompressed directories. ZIP extraction limits (compression ratios, file count ceiling, decompression bombs) specified in the contract remain to be implemented at the import boundary.
2. **Offline Dependency Bootstrapping:** Ubuntu 24.04 minimal server did not include `python3-pip` or `python3-venv` system packages. The test safely created a virtual environment with `--without-pip` and bootstrapped pip locally within `.venv`, leaving host packages intact.

---

## 11. Distinction: Validator Verification vs. Gameplay Readiness

> [!IMPORTANT]
> **The validator and mission packages have been tested to the extent demonstrated by the evidence. End-to-end gameplay remains unverified because the evaluation runtime and player are not yet implemented.**

The validator CLI is a static linting, schema-enforcement, and cryptographic integrity tool. It does not by itself prove that an interactive API endpoint preserves isolation under concurrent load, enforces submission idempotency, or renders accessible UI in a web browser.

---

## 12. Prioritised Remediation & Next Milestone Recommendation

### Next Milestone: Minimal Evaluation Runtime

With the static package contract, schema, and reference missions proven sound, the recommended next milestone is to build a minimal evaluation runtime service:

1. **Package Importer:** Safe ZIP archive unpacker enforcing file-count and size guardrails, followed by validator invocation.
2. **Response Evaluator:** A stateless Python library/API service that loads `server.yaml` and evaluates player submissions according to `interaction-response-0.1.schema.json`.
3. **Idempotency & Scoring Service:** Server-authoritative calculation of raw scores, normalisation, and feedback release without trusting client assertions.
