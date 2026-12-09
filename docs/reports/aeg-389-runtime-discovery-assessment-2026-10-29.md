# BaitQuest AEG-389 — Runtime Mission Discovery: Pre-Implementation Assessment Report

## 1. Executive Summary

- **Issue:** [AEG-389 — Auto-discover newly deployed missions when the player refreshes the browser](https://linear.app/aegisinteldev/issue/AEG-389/auto-discover-newly-deployed-missions-when-the-player-refreshes-the)
- **Roadmap Milestone:** BQ-R1 (Runtime mission discovery)
- **Repository:** `aegisintellimited/baitquest`
- **Current Baseline Git Commit:** `7627f697fe923e147001ba623407ae38676bcdd6` on `main`
- **Assessment Scope:** Evaluation of the current startup-only mission discovery mechanism, analysis of Docker/Compose content delivery mechanics, evaluation of dynamic discovery options, security and concurrency assessment, test plan formulation, and definition of the minimal viable implementation.
- **Key Finding:** The player browser interface ([`runtime/player/app.js:336`](file:///home/oluleke/baitquest-test/runtime/player/app.js#L336)) *already* calls `GET /api/missions` whenever the page is loaded or refreshed. The current limitation is exclusively on the backend: mission discovery is hardcoded to run exactly once during Uvicorn server startup ([`runtime/server.py:17-28`](file:///home/oluleke/baitquest-test/runtime/server.py#L17-L28)), and the Docker container currently bakes `examples/missions` into image layers ([`Dockerfile:17`](file:///home/oluleke/baitquest-test/Dockerfile#L17)) without a runtime host bind mount in [`docker-compose.yml`](file:///home/oluleke/baitquest-test/docker-compose.yml#L12-L13).
- **Core Recommendation:** Implement lightweight directory-fingerprinted (mtime/entry-cached) dynamic discovery inside `MissionRuntimeService`, triggered on `GET /api/missions`, indexing packages by both `mission_id` (latest) and `canonical_hash` (immutable attempt snapshots), paired with a read-only bind mount for the missions directory in Docker Compose.

---

## 2. Current Implementation and Discovery Flow

The journey from disk to browser currently proceeds as follows:

```text
[Disk: examples/missions/]
         │
         │ (Executed once at process boot: runtime/server.py:build_default_app)
         ▼
[import_package_directory()] ──► [validate_package() + canonical_package_hash()]
         │
         ▼
[MissionRuntimeService.register_mission()] ──► stored in memory: self._missions[mission_id]
         │
         ▼
[Uvicorn listens on 0.0.0.0:8000]
         │
         ▼
[GET /api/missions] ──► Reads static self._missions in-memory dict (Never re-scans disk)
         │
         ▼
[Browser: app.js:loadMissions()] ──► Renders Available Missions list
```

### Specific Operational Details:
1. **Discovery Location:** [`runtime/server.py:13-14`](file:///home/oluleke/baitquest-test/runtime/server.py#L13-L14) defines `DEFAULT_MISSIONS_DIR = REPO_ROOT / "examples" / "missions"`.
2. **Execution Timing:** Discovery occurs strictly once inside `build_default_app()` ([`runtime/server.py:17-28`](file:///home/oluleke/baitquest-test/runtime/server.py#L17-L28)) before Uvicorn starts serving requests.
3. **Package Loading & Validation:** Iterates over directory entries. For every subdirectory containing `mission.yaml`, it invokes [`import_package_directory(item)`](file:///home/oluleke/baitquest-test/runtime/importer.py#L67-L91), which calls `validate_package()`, computes `canonical_package_hash()`, loads YAML manifests, and returns an `ImportedPackage` dataclass.
4. **Registry Storage:** Stored in [`MissionRuntimeService._missions`](file:///home/oluleke/baitquest-test/runtime/service.py#L35) as a `dict[str, ImportedPackage]` guarded by `self._missions_lock = threading.Lock()`.
5. **API Serving:** [`GET /api/missions`](file:///home/oluleke/baitquest-test/runtime/api.py#L60-L62) calls [`service.list_missions()`](file:///home/oluleke/baitquest-test/runtime/service.py#L61-L74), returning public metadata (id, version, title, description, duration, objectives, canonical_hash).
6. **Active Attempt Binding:** [`service.create_attempt()`](file:///home/oluleke/baitquest-test/runtime/service.py#L76-L91) creates an attempt record in SQLite storing `attempt_id`, `mission_id`, `mission_version`, and `canonical_hash`.
7. **Attempt Integrity Check:** When an attempt is resumed or submitted, [`SQLiteAttemptStorage.get_attempt()`](file:///home/oluleke/baitquest-test/runtime/storage.py#L184-L199) compares `row["canonical_hash"]` against `package.canonical_hash`. If mismatched, it raises `MissionIntegrityError`.
8. **Asset Serving:** [`GET /api/missions/{mission_id}/assets/{asset_id}`](file:///home/oluleke/baitquest-test/runtime/api.py#L108-L138) looks up `package = service.get_mission(mission_id)`, validates that the relative path does not escape `package.package_dir`, and returns `FileResponse`.

---

## 3. Relevant Source Files and Components

| Component / Layer | Source File | Relevant Classes / Functions | Role in Discovery |
| :--- | :--- | :--- | :--- |
| **Server Startup** | [`runtime/server.py`](file:///home/oluleke/baitquest-test/runtime/server.py#L17-L28) | `build_default_app()` | Currently executes startup scan and populates service. |
| **Runtime Service** | [`runtime/service.py`](file:///home/oluleke/baitquest-test/runtime/service.py#L31-L74) | `MissionRuntimeService`, `register_mission()`, `list_missions()`, `get_mission()` | Maintains in-memory registry of missions and provides thread-safe access. |
| **HTTP API Layer** | [`runtime/api.py`](file:///home/oluleke/baitquest-test/runtime/api.py#L60-L62) | `list_missions()`, `get_mission_asset()` | Endpoints for mission discovery and asset streaming. |
| **Package Importer** | [`runtime/importer.py`](file:///home/oluleke/baitquest-test/runtime/importer.py#L67-L91) | `import_package_directory()`, `ImportedPackage` | Validates package schemas, computes canonical SHA-256 hash, and constructs package object. |
| **Persistence / Storage** | [`runtime/storage.py`](file:///home/oluleke/baitquest-test/runtime/storage.py#L184-L199) | `SQLiteAttemptStorage`, `get_attempt()`, `submit_interaction()` | Persists attempt sessions and enforces canonical package hash integrity. |
| **Client Application** | [`runtime/player/app.js`](file:///home/oluleke/baitquest-test/runtime/player/app.js#L26-L62) | `loadMissions()`, `startMission()` | Invokes `GET /api/missions` on browser load/refresh. |
| **Container Build** | [`Dockerfile`](file:///home/oluleke/baitquest-test/Dockerfile#L14-L17) | `COPY examples /app/examples` | Copies static mission content into Docker image layer. |
| **Compose Orchestration** | [`docker-compose.yml`](file:///home/oluleke/baitquest-test/docker-compose.yml#L12-L13) | `services.runtime.volumes` | Currently mounts only `baitquest-data:/app/runtime/data`. |

---

## 4. Deployment and Content Delivery Findings

A critical distinction must be drawn between code commits, host delivery, container filesystem visibility, and runtime in-memory registration:

```text
Step 1: Git Merge on GitHub
           │  (New mission package merged into main)
           ▼
Step 2: Host Delivery
           │  (git pull on VPS updates /home/oluleke/baitquest-test/examples/missions/)
           ▼
Step 3: Container Filesystem Exposure
           │  (Container must be able to read host files)
           ▼
Step 4: Runtime Discovery
           │  (Runtime detects new directory and updates in-memory registry)
           ▼
Step 5: Browser Display
           │  (Player refreshes browser -> app.js fetch("/api/missions") displays new card)
```

### Analysis of Current Gap in Deployment:
1. **Container Filesystem Isolation:** In the current `Dockerfile` ([`line 17`](file:///home/oluleke/baitquest-test/Dockerfile#L17)), `/app/examples` is copied during `docker build`. In `docker-compose.yml`, the only volume mounted is `baitquest-data:/app/runtime/data`.
2. **Consequence:** If a new mission is pulled onto the host via `git pull`, the running container's `/app/examples/missions` directory does *not* receive the new files unless:
   - A bind mount (`./examples/missions:/app/examples/missions:ro`) or shared volume is declared in `docker-compose.yml`, OR
   - The container image is rebuilt and recreated.
3. **Operational Requirement for AEG-389:**
   To satisfy the user requirement ("When an authorised new mission package is added to the configured mission content directory and made available to the running deployment, a normal browser refresh should be sufficient"), the deployment configuration must provide a read-only bind mount for the missions directory, or define an environment variable `BAITQUEST_MISSIONS_DIR` pointing to an accessible directory. When the deployment server pulls new content into that directory, the running runtime container can immediately inspect it upon the next browser request.

---

## 5. Technical Options Evaluated

| Option | Description | Complexity | Overhead | Concurrency Safety | Active Attempts Safety | Suitability & Recommendation |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Option 1: Unconditional Scan on every `GET /api/missions`** | Re-scan and re-import all subdirectories via `import_package_directory` on every incoming API request. | Low | **High** (Runs JSON Schema validation, YAML parsing, and SHA-256 hashing across all files on every refresh; 100–300ms per request). | Moderate (Requires locking during full import). | Fragile if in-memory registry is cleared or overwritten. | **Rejected:** Excessive CPU/IO overhead and poor scalability as mission count grows. |
| **Option 2: Directory Fingerprinting (Mtime Cache)** *(Recommended)* | Service tracks `missions_dir` mtime and subfolder modification timestamps. Re-scan only when timestamps or directory entries change. | Low–Moderate | **Near zero** (Single `stat()` check; sub-millisecond when no changes occur). | **High** (Guarded by a thread lock; reads happen from cached memory). | **High** (Preserves existing instances and indexes historical snapshots by hash). | **Recommended:** Meets all AEG-389 acceptance criteria, zero added dependencies, lightweight, robust. |
| **Option 3: Filesystem Watcher (`watchdog` / `inotify`)** | Background daemon thread running an inotify loop monitoring filesystem events. | High | Low | Moderate (Thread coordination and race windows during file copy). | Moderate | **Rejected:** Adds external dependencies, fragile across Docker bind mounts/overlayfs, violates modular-monolith simplicity. |
| **Option 4: Explicit Admin Refresh Webhook (`POST /api/admin/refresh`)** | An authenticated API endpoint that triggers re-scan when invoked by deployment scripts. | Low | Zero | High | High | **Rejected as sole solution:** Fails acceptance criterion 2 (browser refresh must automatically show new missions without external webhook calls). Could exist as an optional utility, but cannot replace automatic discovery. |

---

## 6. Recommended Implementation and Rationale

### Recommendation: Directory-Fingerprinted In-Memory Discovery in `MissionRuntimeService`

1. **Configurable Missions Directory:**
   Introduce `missions_dir: Path` parameter into `MissionRuntimeService` (configurable via `BAITQUEST_MISSIONS_DIR` environment variable, defaulting to `REPO_ROOT / "examples" / "missions"`).
2. **Fingerprint Verification:**
   Before returning `list_missions()`, the service computes a fast fingerprint of `missions_dir`:
   - Parent directory `stat().st_mtime`
   - Sorted list of subdirectory names and their individual `st_mtime` values.
   - If fingerprint matches `self._last_fingerprint`, return cached `self._missions.values()` immediately (0ms penalty).
3. **Selective Dynamic Import:**
   If fingerprint changed:
   - Acquire `self._discovery_lock`.
   - Scan subdirectories: if a directory is newly added or its timestamp changed, validate and import via `import_package_directory(item)`.
   - If valid, register in `self._missions[pkg.mission_id] = pkg` and `self._packages_by_hash[pkg.canonical_hash] = pkg`.
   - If invalid, catch `PackageImportError`, log warning, and continue without disturbing already-registered valid missions.
4. **Preservation of Active Attempt Snapshots:**
   Maintain a secondary index: `self._packages_by_hash: dict[str, ImportedPackage] = {}`.
   When `get_attempt(attempt_id)` or `submit_interaction(attempt_id)` resolves an attempt:
   - Look up attempt's `canonical_hash` and `mission_id` from SQLite.
   - Retrieve package via `self._packages_by_hash.get(canonical_hash) or self._missions.get(mission_id)`.
   - Ensures an active attempt bound to version `1.0.0` continues using its original package snapshot even if version `1.1.0` is subsequently discovered.
5. **Docker Compose Bind Mount:**
   Update `docker-compose.yml` to include `./examples/missions:/app/examples/missions:ro` on the `runtime` service, allowing host `git pull` updates to be immediately visible inside the container.

---

## 7. Security, Concurrency and Data-Integrity Assessment

1. **Path Traversal & Filesystem Boundary:**
   - Discovery is strictly bounded to child directories of the configured `missions_dir`.
   - Subdirectories are verified with `item.is_dir()`, `item.resolve()`, and relative path verification against `missions_dir.resolve()`.
   - The browser API accepts no path arguments; `GET /api/missions` has no query/path inputs.
2. **Server Secret Sanitization:**
   - `list_missions()` continues to return exclusively sanitized player fields (`id`, `version`, `title`, `description`, `estimated_minutes`, `learning_objectives`, `canonical_hash`).
   - `server.yaml` data (`correct_option_id`, `required_evidence_ids`, scoring weights) is never serialized to the player discovery payload.
3. **Registry Integrity & Error Isolation:**
   - An invalid or partially uploaded package directory raises `PackageImportError` inside `import_package_directory()`.
   - The error is trapped, logged, and isolated. It does *not* throw an HTTP 500 error to the client, does *not* crash the Uvicorn process, and does *not* evict valid missions.
4. **Duplicate Mission IDs:**
   - If two directories declare the same `mission_id`, the system applies a deterministic rule: if versions differ, the higher semantic version becomes the active entry in `_missions[id]`; if versions match, the earlier directory alphabetically is retained, logging a warning. Both snapshots remain registered in `_packages_by_hash`.
5. **Concurrency & Thread Safety:**
   - Reading `list_missions()` and updating the registry are protected by `_missions_lock`.
   - Discovery re-import runs under `_discovery_lock` so multiple concurrent browser refreshes share the same single re-scan operation without redundant disk thrashing.
6. **Zero Disruption to Persistence & Production Services:**
   - SQLite attempt storage and `baitquest.db` schema remain completely untouched.
   - Quantivis containers and networks remain completely outside BaitQuest configuration.

---

## 8. Test Coverage Assessment

### Existing Tests Reusable:
- `test_validate_mission.py` (27 tests): Continues to guarantee package validation rules.
- `test_api.py` (6 tests): Validates health, mission listing, secret stripping, and asset delivery.
- `test_service.py` (6 tests): Validates attempt creation, idempotency, and isolation.
- `test_storage.py` (6 tests): Validates SQLite ACID properties, restart resilience, and hash mismatch integrity.
- `test_e2e_journey.py` (2 tests): Validates full multi-interaction playthroughs.

### Proposed New Automated Tests for AEG-389:
1. **`test_dynamic_discovery_new_mission_without_restart`:** Create a new valid temporary mission directory in `missions_dir` after service initialization; assert `GET /api/missions` returns it on next call without server recreation.
2. **`test_dynamic_discovery_ignores_invalid_package`:** Place a corrupt mission directory (e.g. invalid YAML or missing asset) alongside valid missions; assert valid missions remain discoverable, invalid package is logged, and API returns HTTP 200.
3. **`test_dynamic_discovery_duplicate_mission_id_handling`:** Place two directories with the same mission ID; assert deterministic selection and no crash.
4. **`test_active_attempt_survives_mission_update`:** Start an attempt on mission version A; update the directory to version B (different hash); assert active attempt can still retrieve state and submit interactions against version A snapshot without `MissionIntegrityError`.
5. **`test_concurrent_discovery_and_attempt_creation`:** Spawn 20 concurrent threads calling `list_missions` and `create_attempt` while a new mission package is added; assert no race conditions, deadlocks, or partial states.
6. **`test_asset_serving_for_dynamically_discovered_mission`:** Request an SVG asset from a newly discovered mission immediately after discovery; assert HTTP 200 and correct mime type.

---

## 9. Files and Components Expected to Change

When implementation is authorised:

| File | Change Type | Expected Modifications |
| :--- | :--- | :--- |
| `runtime/service.py` | Core Logic | Add `missions_dir`, `discover_missions()`, fingerprint caching, `_packages_by_hash` mapping, and snapshot lookup in `get_attempt`. |
| `runtime/server.py` | Integration | Pass `DEFAULT_MISSIONS_DIR` into `MissionRuntimeService(missions_dir=...)` and delegate initial scan to service. |
| `runtime/api.py` | Minor Hook | Ensure `GET /api/missions` triggers `service.discover_missions()` before serializing. |
| `docker-compose.yml` | Deployment | Add read-only bind mount `./examples/missions:/app/examples/missions:ro` to `runtime` service. |
| `runtime/tests/test_service.py` | Test Addition | Add unit tests for dynamic discovery, invalid package handling, and version snapshot retention. |
| `runtime/tests/test_api.py` | Test Addition | Add API test verifying newly added package appears via `GET /api/missions`. |
| `docs/reports/` | Documentation | Add completion report and updated deployment guide for runtime mission additions. |

---

## 10. Risks, Dependencies and Unresolved Decisions

1. **Filesystem Mount Latency:**
   - *Risk:* In certain virtualized environments (e.g. Docker Desktop on macOS/Windows), bind mount file propagation can have small sub-second synchronization delays.
   - *Resolution:* On Linux production/VPS hosts, bind mounts are direct kernel filesystem mounts with zero sync lag.
2. **File Transfer Race Conditions:**
   - *Risk:* If a user copies a large mission package slowly file-by-file into the directory, `import_package_directory` might read half-written files.
   - *Resolution:* Safe authoring practice should copy to a temporary directory and atomically move/rename (`mv temp-mission/ examples/missions/new-mission/`), or package discovery should verify `mission.yaml` and `asset-manifest.yaml` completeness before attempting validation.
3. **Unresolved Product Decision on Deleted Missions:**
   - *Question:* If an existing mission folder is removed from disk, should it be removed from the player's Available Missions list?
   - *Recommendation:* Yes, remove from `_missions` so new attempts cannot be started, but retain in `_packages_by_hash` so historical/active attempts in the database can still be inspected.

---

## 11. Implementation Sequence

When implementation begins, execute in the following disciplined sequence:

1. **Phase 1: Service Layer Core**
   - Implement `missions_dir`, fingerprint cache, and `discover_missions()` in `runtime/service.py`.
   - Implement `_packages_by_hash` snapshot retention.
   - Add unit tests in `runtime/tests/test_service.py`.
2. **Phase 2: API & Server Wiring**
   - Connect `runtime/server.py` and `runtime/api.py` to use the dynamic discovery mechanism.
   - Add API integration tests in `runtime/tests/test_api.py`.
3. **Phase 3: Deployment Configuration**
   - Update `docker-compose.yml` with the read-only bind mount for `examples/missions`.
   - Validate with `docker compose config -q`.
4. **Phase 4: Verification & Playthrough**
   - Run complete 78+ automated tests.
   - Execute playthrough in test runtime adding a new mission dynamically.
   - Document completion in `docs/reports/`.

---

## 12. Estimated Complexity and Verification Effort

- **Implementation Complexity:** Low–Moderate (~60–90 lines of Python, ~2 lines of YAML in `docker-compose.yml`).
- **Risk Level:** Very Low (no database schema changes, no player UI modifications, isolated to discovery service).
- **Estimated Verification Effort:** ~30–45 minutes of automated testing and isolated live playthrough.

---

## 13. Explicit Confirmation of AEG-389 Acceptance Criteria

| AEG-389 Acceptance Criterion | Satisfied by Proposed Design? | Concrete Mechanism |
| :--- | :---: | :--- |
| **1. Valid new mission package placed in directory becomes visible through `GET /api/missions` without container restart** | **YES** | Fingerprint check on `GET /api/missions` detects new directory and validates/registers package into memory on demand. |
| **2. Refreshing browser's Available Missions page displays newly available mission** | **YES** | Browser `app.js` runs `loadMissions()` on page load/refresh, fetching `GET /api/missions` which executes the discovery check. |
| **3. Existing missions remain discoverable and playable** | **YES** | Discovery only adds new entries; existing in-memory registry entries and attempts remain undisturbed. |
| **4. Invalid packages are rejected and logged without taking down runtime or hiding valid missions** | **YES** | `import_package_directory()` errors are caught per-directory, logged as warnings, and bypassed. |
| **5. Active attempts continue using exact mission package/version with which they were created** | **YES** | `_packages_by_hash` retains immutable snapshots matching the attempt's SQLite `canonical_hash`. |
| **6. Player API responses continue to omit answers, scoring rules and server-only fields** | **YES** | `list_missions()` and `get_player_mission_view()` continue stripping all `server.yaml` fields. |
| **7. Automated tests cover discovery, invalid packages, duplicate/version handling, concurrent access and active-attempt stability** | **YES** | 6 targeted new automated test cases planned in `test_service.py` and `test_api.py`. |
| **8. Document deployment workflow and limits on how mission files are delivered to running host/container** | **YES** | Clear documentation of the bind mount and atomic directory deployment pattern in reports. |

---

*Assessment completed on 2026-10-29. No code, configuration, or database modifications were applied during this assessment.*
