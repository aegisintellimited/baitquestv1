# BaitQuest Minimal Mission Evaluation Runtime

A lightweight, server-authoritative mission evaluation engine, package importer, submission idempotency service, and interactive player prototype implementing the BaitQuest Mission Package Contract v0.1.

## Architecture

```text
runtime/
├── importer.py        # Safe ZIP unpacker, resource ceiling enforcement, and validator gate
├── evaluator.py       # Framework-independent scoring, feedback resolution, and player-safe sanitization
├── storage.py         # Storage abstraction and SQLite ACID persistence for attempts and idempotency
├── service.py         # Thread-safe attempt state management, submission isolation, and idempotency
├── api.py             # Thin FastAPI REST interface exposing player routes and asset streaming
├── server.py          # Application entrypoint auto-loading registered reference missions
├── player/            # Accessible, responsive, client-side simulation player (HTML/CSS/JS)
│   ├── index.html
│   ├── app.js
│   └── styles.css
└── tests/             # Automated test suite (importer, evaluator, storage, service, API, E2E journey)
```

## Security & Architectural Principles

1. **Server-Authoritative Evaluation:** The client submits player choices and identifiers only. Correctness, raw scores, normalized scores, and feedback strings are calculated strictly on the server using `server.yaml`.
2. **Player Payload Sanitization:** `get_player_mission_view()` strips all server assessment rules, answer keys, scoring weights, and private feedback before mission content is returned to the client.
3. **Safe Package Importer:** 
   - Rejects path traversal (`..`), absolute paths, backslashes, and archive symlinks.
   - Enforces configurable ceilings: compressed archive size (10 MB), total decompressed size (25 MB), individual file size (10 MB), file count (100 entries), and maximum compression ratio (100:1).
   - Extracts safely into restricted temporary directories (`0700`) and executes the full static validator before admitting a package.
4. **Deterministic Submission Idempotency:** Repeated requests carrying the same `idempotency_key` return the exact previous result without duplicating score or advancing attempt state. Reusing a key with a conflicting payload is rejected with `HTTP 409 Conflict`.
5. **Session Isolation & ACID Persistence:** 
   - Attempts and official submission records are stored in an ACID-compliant SQLite database (defaulting to `runtime/data/baitquest.db`, configurable via `BAITQUEST_DB_PATH`).
   - SQLite WAL mode and foreign key constraints enforce relational integrity.
   - Database uniqueness constraints (`UNIQUE(attempt_id, interaction_id)` and `UNIQUE(attempt_id, idempotency_key)`) guarantee that race conditions and concurrent replays cannot double-score or corrupt attempt states.
   - Attempts are cryptographically bound to the mission's immutable `canonical_hash`. Loading or submitting against an altered or incompatible mission version is rejected.

## Persistence & Database Administration

- **Default Location:** `runtime/data/baitquest.db` (auto-created on startup; excluded from version control).
- **Environment Override:** Set `BAITQUEST_DB_PATH=/path/to/database.db` to customize location or use `:memory:` in tests.
- **Backup Considerations:** Back up `baitquest.db` alongside its WAL file `baitquest.db-wal` (or execute `sqlite3 baitquest.db ".backup backup.db"`).
- **Storage Abstraction:** The storage layer adheres to the `AttemptStorage` abstract protocol, enabling seamless future migration to PostgreSQL without altering mission evaluation logic.

## Getting Started

### Installation

From the repository root using Python 3.12:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r tools/mission-validator/requirements.txt
pip install -r runtime/requirements.txt
```

### Running Tests

Run the full runtime test suite:

```bash
python -m unittest discover -s runtime/tests -v
```

Run the validator regression test suite:

```bash
python -m unittest discover -s tools/mission-validator/tests -v
```

### Launching the Evaluation Server Locally

```bash
python runtime/server.py --host 127.0.0.1 --port 8000
```

Open `http://127.0.0.1:8000/player/` in any desktop or mobile browser to interactively play:
- **Spot the Bait:** Phishing email investigation and single-choice verification action.
- **Sort the Signals:** Drag-and-drop / click-to-assign message classification.

## Prototype Boundaries

- **State Persistence:** Attempts and official submissions are persisted via SQLite and survive server process restarts.
- **Single-Tenant / Isolated Testing:** Authentication infrastructure and multi-tenant persistence will be introduced in subsequent production milestones.
