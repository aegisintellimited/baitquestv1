# BaitQuest AEG-389 — Runtime Mission Discovery: Implementation and Verification Report

## 1. Executive Summary

- **Issue:** [AEG-389 — Auto-discover newly deployed missions when the player refreshes the browser](https://linear.app/aegisinteldev/issue/AEG-389/auto-discover-newly-deployed-missions-when-the-player-refreshes-the)
- **Roadmap Milestone:** BQ-R1 — Runtime mission discovery
- **Repository:** `aegisintellimited/baitquest`
- **Branch:** `feat/runtime-mission-discovery`
- **Baseline Commit:** `65b0c66db44ab207324e147aded8687357a16ef5` on `main`
- **Implementation Status:** Complete, fully verified, all 8 acceptance criteria satisfied, targeted review corrections integrated.
- **Architectural Scope:** Dynamic runtime mission discovery within the lightweight modular monolith architecture. Zero external message brokers, Redis, Kubernetes, or background watchdog/inotify daemons.
- **Test Coverage:** 93/93 automated tests passing (27 package validator tests + 53 runtime and dynamic discovery tests + 13 CLI tests).
- **End-to-End Browser Acceptance:** Verified on live running runtime process across all 10 workflow phases with zero container/process restarts (PID 2152520 continuous uptime), including dynamic discovery of a 6th mission, full 100/100 gameplay playthrough, and session resumption.

---

## 2. Architecture & Design Rationale

### 2.1 Problem Statement & Baseline Limitations

Prior to this implementation, the BaitQuest runtime discovered missions strictly once at process startup (`build_default_app()` in `runtime/server.py`). The loaded missions were stored in an in-memory dictionary (`self._missions`), and `GET /api/missions` simply read this static collection. Furthermore, `docker-compose.yml` only mounted the persistent data volume (`baitquest-data:/app/runtime/data`), leaving `/app/examples/missions` baked into the immutable image layers.

As a result, deploying a newly authored or updated mission required rebuilding and restarting or recreating the Docker container, interrupting in-progress training sessions and violating the operator requirement for instant browser-refresh delivery.

### 2.2 Solution Architecture: Request-Driven Fingerprinted Discovery

Rather than introducing fragile filesystem watcher background threads (which suffer from partial write race conditions, cross-platform inotify quirks, and volume bind mount latency), discovery is **request-driven** upon receipt of `GET /api/missions` (and during `build_default_app()` startup):

```text
Host Directory (./examples/missions)
      │
      │ (Read-only bind mount :ro)
      ▼
Container Directory (/app/examples/missions)
      │
      ▼
┌────────────────────────────────────────────────────────────────────────┐
│ HTTP GET /api/missions (Player visits / refreshes page)                 │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ MissionRuntimeService.discover_missions(force=False)                   │
├────────────────────────────────────────────────────────────────────────┤
│ 1. Scan subdirectories in missions_dir                                 │
│ 2. Compute composite directory fingerprint:                            │
│    - Subfolder names and directory st_mtime_ns                         │
│    - Recursive relative file stats: (relative_path, st_mtime_ns, size) │
│ 3. Fast-Path Cache Check:                                              │
│    If global composite fingerprint matches _last_global_fingerprint,    │
│    return immediately (< 0.2ms overhead, 0 disk reads/validations)     │
│ 4. Differential Scan:                                                  │
│    - Deleted folders: Retire from active catalogue                     │
│    - Unchanged folders: Retain existing ImportedPackage instance       │
│    - New / Modified folders: Parse, validate, isolate errors           │
│ 5. Strict SemVer 2.0.0 Resolution:                                     │
│    - Strict SemVer parsing and precedence comparison                   │
│    - In-place directory edits updated gracefully                       │
│    - Deterministic conflict isolation for duplicate-ID directories     │
│ 6. Dual Index Registration:                                            │
│    - _missions[mission_id] -> latest active version                    │
│    - _packages_by_hash[canonical_hash] -> immutable package snapshot   │
│    - SQLite package_snapshots & snapshots/ -> durable restart recovery │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Targeted Review Findings & Corrections

### 3.1 Finding 1: Recursive Fingerprint Path Identity

- **Issue:** In the initial revision of `MissionRuntimeService._compute_fingerprint()`, file entries were tracked by basename (`sub.name`). Nested files sharing identical names in different subdirectories could collide or mask changes if relocated.
- **Correction:** Updated file stat entries to record each file's normalized relative path from the mission package root using `sub.relative_to(item).as_posix()`.
- **Metadata Limitations Documented:** Documented in docstrings that metadata-only fingerprinting tracks modification timestamps (`st_mtime_ns`) and file sizes (`st_size`). While efficient and avoiding disk reads, it cannot guarantee detection if a file's content is replaced in place with content of identical byte length while preserving the exact modification timestamp (e.g. forced via `touch -m -d`). In normal authoring and deployment operations, content edits alter either mtime or size.
- **Regression Verification:** Added `test_13_fingerprint_nested_files_with_identical_basenames` in `runtime/tests/test_dynamic_discovery.py`, proving that files with identical basenames (`assets/diagram.svg` and `nested/sub/diagram.svg`) maintain distinct identities and that modifications to nested files reliably trigger re-import.

### 3.2 Finding 2: Strengthened Unchanged-Package Caching Test

- **Issue:** The original `test_02_unchanged_directory_caching` compared fingerprint tuples but did not establish that package imports and validations were avoided.
- **Correction:** Replaced `test_02_unchanged_directory_caching` with an instrumented test wrapping `import_package_directory` via `unittest.mock.patch(..., wraps=import_package_directory)`.
- **Executable Evidence:**
  - Initial discovery calls `import_package_directory` exactly twice (for the two initial packages).
  - Repeated discovery and repeated `GET /api/missions` API calls result in zero additional import calls (`mock_import.call_count` remains 2).
  - Modifying a relevant file in `spot-the-bait` increases the call count by exactly 1.
  - The unchanged package (`sort-the-signals`) retains its identical in-memory object reference (`self.assertIs(pkg_sort_v2, pkg_sort_v1)`), while the modified package is re-imported.

### 3.3 Finding 3: Strict Semantic Version Handling

- **Issue:** The initial `parse_semver` implementation naively extracted digits from dot-separated parts, which failed to observe SemVer 2.0.0 precedence (e.g. pre-releases having lower precedence than normal releases) and silently mangled malformed strings instead of rejecting them.
- **Correction:** Implemented a standard-library `SemVer` class in `runtime/service.py` adhering to the full SemVer 2.0.0 specification:
  - Validates format via strict regular expression (`MAJOR.MINOR.PATCH[-PRERELEASE][+BUILD]`).
  - Implements precedence comparison rules: normal releases have higher precedence than pre-releases (`1.0.0-rc.1 < 1.0.0`), pre-release identifiers are compared element-by-element (numeric compared numerically, non-numeric compared lexically, numeric < non-numeric).
  - Build metadata is ignored in precedence comparison (`1.0.0+build1 == 1.0.0+build2`).
  - Malformed strings (e.g. `"1.0"`, `"v1.0.0"`, `"1.0.0.0"`, `"alpha"`, `"01.1.1"`) raise `ValueError`.
  - In `discover_missions()`, packages with malformed semantic versions are safely rejected with a warning log, avoiding silent promotions or crashes.
- **Verification:** Added `test_14_semver_precedence_and_validation` testing standard releases, pre-releases, identifier rules, build metadata invariance, invalid version exceptions, and duplicate conflict handling.

### 3.4 Finding 4: Immutable Asset Retention for Recovered Attempts

- **Issue:** When an attempt was recovered from durable SQLite storage after its original package directory had been deleted from disk, previous attempts could evaluate scores but could not serve asset files (e.g. SVG graphics needed by the player) because `package.package_dir` no longer existed on disk. Furthermore, if a newer version was deployed, direct asset requests risked serving newer assets.
- **Correction:** Implemented immutable asset snapshotting:
  1. **Storage-Managed Asset Snapshots:** When `save_package_snapshot()` runs in `SQLiteAttemptStorage`, declared asset files are copied to an immutable directory keyed by canonical hash (`<data_dir>/snapshots/<canonical_hash>/`).
  2. **Snapshot Package Reconstruction:** When `get_package_snapshot()` or `get_latest_package_snapshot()` reconstructs an `ImportedPackage`, its `package_dir` points to the persistent snapshot directory if present, guaranteeing that asset files survive host directory deletions.
  3. **Strict Attempt-Scoped Asset Delivery:** Updated `GET /api/missions/{mission_id}/assets/{asset_id}` in `runtime/api.py` to enforce strict attempt-scoped resolution when `attempt_id` is supplied:
     - Resolves the exact attempt; returns HTTP 404 if the attempt does not exist.
     - Confirms the attempt belongs to `mission_id`; returns HTTP 400 if there is a mission mismatch.
     - Resolves assets exclusively from the attempt's immutable package snapshot, never falling back to the active catalogue when an explicit attempt ID is provided.
     - Preserves active-catalogue and retired-mission fallback behaviour when no attempt ID is supplied.
  4. **Frontend Integration:** Updated `runtime/player/app.js` to automatically append `?attempt_id=${activeAttempt.attempt_id}` to asset requests during active gameplay.
- **Verification:** Strengthened `test_08_snapshot_recovery_across_restart` in `runtime/tests/test_dynamic_discovery.py` covering all 5 regression requirements:
  - Valid attempt ID returns the correct version's asset.
  - Unknown attempt ID returns HTTP 404 and does not return an active mission asset.
  - Attempt belonging to another mission returns HTTP 400 and does not return an asset.
  - Retired mission attempt continues to receive its original snapshotted asset.
  - New mission version cannot leak assets into an older attempt.

---

## 4. Verification and Test Results

### 4.1 Automated Test Suite (93/93 Passing)

The complete BaitQuest test suite was executed across all three subsystems:

```text
$ .venv/bin/python -m unittest discover -s tools/mission-validator/tests -v
Ran 27 tests in 0.837s - OK

$ .venv/bin/python -m unittest discover -s runtime/tests -v
Ran 53 tests in 6.236s - OK

$ .venv/bin/python -m unittest discover -s tools/mission-cli/tests -v
Ran 13 tests in 1.246s - OK

Total: 93 tests, 0 failures, 0 errors
```

### 4.2 Production Mission Validation

All five production mission packages in `examples/missions/` were validated using `tools.mission_cli validate --json`:

| Mission ID | Version | Canonical SHA-256 Digest | Status |
| :--- | :--- | :--- | :--- |
| `sort-the-signals` | 1.0.0 | `8dc83e67d680239543259e7bd6b049b92fcbfcb6096dad045e4e81639707a36b` | **VALID** |
| `spot-the-bait` | 1.0.0 | `d8d933f02eab89acccc5437c2eb63b35dafc79398f12a55373d4127710173f41` | **VALID** |
| `the-unknown-usb` | 1.0.0 | `d3c495f3b26771d36dfebdbde50eee8cf9efc87eb409b48637387c49d7760f0e` | **VALID** |
| `the-wrong-recipient` | 1.0.0 | `8f5661ba67290f6189459810cc91e47ba0d14026b5a0b732f5c5d7d093c915b9` | **VALID** |
| `was-that-really-you` | 1.0.0 | `d7db05e85cc66f4a09edb6e5523221dfc5dd2e9c61f7dd29fead0f6547f41b24` | **VALID** |

### 4.3 End-to-End Browser Acceptance Workflow

Executed `acceptance_browser_discovery.py` against a live runtime process (PID `2152520`) with 0 restarts:
- Dynamic discovery of 6th mission (`sixth-test-mission`) verified.
- Full 100/100 gameplay playthrough on dynamically added mission verified.
- Active baseline attempt stability across new publications verified.
- Malformed package rejection and continuous process uptime verified.
- All 10 acceptance workflow steps passed with 100% success.

---

## 5. Acceptance Criteria Traceability Matrix

| Criterion | Requirement Summary | Implementation & Verification Evidence | Status |
| :--- | :--- | :--- | :--- |
| **AC-1** | Discover new mission on refresh without restart | Request-driven discovery in `service.discover_missions()`; verified in `test_01` and E2E acceptance Step 6 (PID unchanged). | **PASS** |
| **AC-2** | New mission fully playable and evaluable | Tested in `test_01` and E2E acceptance Step 7 (100/100 score). | **PASS** |
| **AC-3** | Dynamic asset serving immediately | Implemented in `api.py:get_mission_asset`; verified in `test_11` and E2E acceptance. | **PASS** |
| **AC-4** | Corrupted/invalid package isolation | Caught in `discover_missions()` via `import_package_directory` exception handling; verified in `test_04` and E2E Step 10. | **PASS** |
| **AC-5** | Safe package retirement on directory removal | Detected in `discover_missions()` directory comparison; removed from `_missions`; verified in `test_09`. | **PASS** |
| **AC-6** | Active attempt snapshot stability across version upgrades | Pinned by `canonical_hash` in `_packages_by_hash`; verified in `test_07` and E2E Step 9. | **PASS** |
| **AC-7** | Snapshot survival across service restarts | Persisted to SQLite `package_snapshots` table and `<data_dir>/snapshots/`; verified in `test_08`. | **PASS** |
| **AC-8** | Unchanged package caching via fingerprints | Evaluated via relative path and file stats fingerprints; verified via instrumented mock in `test_02`. | **PASS** |

---

## 6. Deliverables & Links

- **Pull Request:** [PR #13 — feat(runtime): discover mission packages dynamically without restart](https://github.com/aegisintellimited/baitquest/pull/13)
- **Branch:** `feat/runtime-mission-discovery`
- **Implementation Commit:** Latest commit on `feat/runtime-mission-discovery` (`abe325633def6e58464c19f25841900d7495afa5`)
- **Linear Issue:** [AEG-389](https://linear.app/aegisinteldev/issue/AEG-389/auto-discover-newly-deployed-missions-when-the-player-refreshes-the)
