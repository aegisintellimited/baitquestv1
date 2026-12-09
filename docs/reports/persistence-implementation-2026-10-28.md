# Mission Attempt Persistence Implementation Report

## 1. Metadata & Scope

- **Title:** BaitQuest Lightweight SQLite Attempt & Idempotency Persistence Report
- **Date:** 2026-10-28
- **Timezone:** UTC / 13:33 UTC (14:33 WAT)
- **Baseline Git Commit:** `9b6a8b2e9618420420ebaf7f3f27ec7a2bc2488b` (PR #5 merge commit on `main`)
- **Feature Branch:** `feat/sqlite-persistence`
- **Scope:** Implementation and verification of SQLite-backed attempt persistence, idempotency deduplication across application restarts, cryptographic attempt-package hash binding, and storage repository abstraction.

---

## 2. PR #5 Review Findings & Merge Outcome

1. **Review Verification:**
   - Evaluated `spot-the-bait` (inspect + single_choice) and `sort-the-signals` (drag_and_drop); verified server-authoritative scoring and feedback.
   - Verified that client attempts to supply `score`, `points`, or tamper with options are rejected by the schema validator.
   - Verified that `get_player_mission_view()` strips all server secrets and answer keys.
   - Verified safe ZIP extraction limits (archive size, decompressed size, file count, and compression ratio ceilings).
   - Verified attempt isolation and browser simulation flow.
2. **Merge Decision:**
   - All criteria met, CI checks green, no secrets or material defects.
   - **PR #5 successfully merged into `main`** at commit `9b6a8b2e9618420420ebaf7f3f27ec7a2bc2488b`.

---

## 3. Persistence Design & Architecture

```text
runtime/
├── storage.py         # Abstract AttemptStorage protocol and SQLiteAttemptStorage implementation
├── service.py         # Coordinates registry lookups and delegates attempt ACID lifecycle to storage
├── data/              # Default SQLite storage directory (runtime/data/baitquest.db; gitignored)
└── tests/
    └── test_storage.py # Dedicated restart recovery, idempotency, and concurrency test suite
```

### Rationale for SQLite & Repository Pattern
- **Simplicity & Zero Infrastructure:** Eliminates the operational overhead and risk of running additional external database containers on the VPS. Uses Python's standard `sqlite3` engine with zero external C-dependencies.
- **ACID Integrity:** Uses `BEGIN IMMEDIATE` transactions to prevent race conditions during submission processing.
- **Relational Constraints:**
  - `UNIQUE(attempt_id, interaction_id)`: Enforces at the database engine level that an official interaction can only be submitted once per attempt.
  - `UNIQUE(attempt_id, idempotency_key)`: Enforces at the database engine level that duplicate idempotency keys cannot be inserted simultaneously.
  - Foreign key constraints with `ON DELETE CASCADE`.
- **WAL Mode:** Write-Ahead Logging (`PRAGMA journal_mode=WAL;`) allows concurrent readers while a write transaction is executing.
- **Cryptographic Version Binding:** Attempts store the mission's `canonical_hash`. If a package is re-imported or altered, loading or submitting against an incompatible version raises `MissionIntegrityError`, preserving attempt contract integrity.
- **Pluggable Abstraction:** All operations sit behind the `AttemptStorage` protocol, allowing migration to PostgreSQL in the future without modifying evaluation or API logic.

---

## 4. Components Changed

1. **`runtime/storage.py` (New):**
   - Implements `AttemptStorage` abstract base class.
   - Implements `SQLiteAttemptStorage` with table schemas (`attempts`, `submissions`, `idempotency_records`).
   - Implements atomic transaction method `submit_interaction` with idempotency replay, conflict checking, scoring, and attempt updates.
2. **`runtime/service.py` (Updated):**
   - Refactored `MissionRuntimeService` to use pluggable `AttemptStorage`.
   - Defaults to `runtime/data/baitquest.db` (or `BAITQUEST_DB_PATH` environment variable).
3. **`runtime/api.py` (Updated):**
   - Added exception handling for `MissionIntegrityError` (mapped to `HTTP 409 Conflict`).
4. **`.gitignore` (Updated):**
   - Excluded `*.db`, `*.sqlite`, `*.sqlite3`, `*.db-journal`, `*.db-wal`, `*.db-shm`, and `runtime/data/` from Git.
5. **`runtime/README.md` (Updated):**
   - Documented persistence architecture, database paths, WAL backup considerations, and updated test commands.
6. **`runtime/tests/test_storage.py` (New):**
   - Added 4 comprehensive test cases covering restart recovery, idempotency replay across process restarts, hash mismatch rejection, and multi-threaded SQLite concurrency.

---

## 5. Test Execution & Coverage

### Runtime Test Suite (37/37 Tests Passed)
- **Command:** `python -m unittest discover -s runtime/tests -v`
- **Duration:** 2.27s
- **Outcomes:** 37 Passed, 0 Failures, 0 Errors.
- **Key Storage Tests:**
  - `test_attempt_survives_storage_restart`: Confirmed attempt state, intermediate score, and completed status survive closing and recreating the storage instance. Confirmed repeated submissions after restart return cached results without double-scoring.
  - `test_conflicting_idempotency_payload_after_restart_fails`: Confirmed submitting a mutated payload with the same key after restart raises `IdempotencyConflictError`.
  - `test_hash_mismatch_prevents_evaluating_incompatible_attempt`: Confirmed loading an attempt tied to an incompatible package hash raises `MissionIntegrityError`.
  - `test_concurrent_sqlite_submissions_safe`: Confirmed multi-threaded parallel submissions to the SQLite database maintain consistency with zero double-scoring.

### Validator Regression Suite (27/27 Tests Passed)
- **Command:** `python -m unittest discover -s tools/mission-validator/tests -v`
- **Duration:** 0.83s
- **Outcomes:** 27 Passed, 0 Failures, 0 Errors.

**Total Automated Coverage: 64 passing automated tests.**

---

## 6. Quantivis Non-Interference Verification

Inspected before and after test execution:
- All 4 Quantivis production containers (`aeg8-portal-frontend-1`, `aeg8-portal-backend-1`, `aeg8-portal-db-1`, `aeg8-portal-caddy-1`) maintained uninterrupted uptime (5–7 weeks) with zero restarts.
- Quantivis database, volumes, Caddy configuration, and networks were completely untouched.

---

## 7. Known Limitations & Next Steps

- **Authentication:** Sessions are tracked by attempt UUIDs; user accounts and organization tenancy will be introduced in subsequent production milestones.
- **Recommended Next Milestone:** Add mission packaging CLI tools (archive creation, manifest hashing helper) and mission authoring validation workflows.
