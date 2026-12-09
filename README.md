# BaitQuest

**Play Smart. Stay Secure.**

BaitQuest is an open-source, self-hostable cybersecurity, privacy and fraud-awareness game platform. It delivers short, interactive missions that help employees practise safer decisions through realistic workplace scenarios.

> **Project status:** The mission authoring, validation, packaging and evaluation runtime are implemented and available for controlled testing. The current deployment is an evaluation instance, not a production-ready organisational rollout. Authentication, organisation administration, player identity, official programme scheduling and broader operational controls remain future work.

## What is implemented

BaitQuest currently includes:

- A browser-based player interface for discovering and completing missions.
- A mission package contract (v0.1) separating player-facing content from server-authoritative answers and scoring.
- A command-line authoring workflow to scaffold, validate, package, hash and inspect missions.
- A runtime that validates and loads mission packages, serves assets, evaluates responses and persists attempts.
- Server-side scoring, partial-credit evaluation where configured, completion tracking and idempotent submission handling.
- A Docker Compose test deployment using FastAPI, SQLite and Caddy.

### Available missions

The current mission set includes:

1. **Sort the Signals** — classify fictional messages using available evidence.
2. **Spot the Bait** — investigate a suspicious bank notification and choose a safe response.
3. **The Unknown USB** — assess an unattended removable device and select the safe response.
4. **The Wrong Recipient** — respond to an accidental disclosure of customer information caused by email autocomplete.
5. **Was That Really You?** — independently verify executive payment directives and counter Business Email Compromise (BEC).

Mission packages are stored under `examples/missions/`.

## Mission authoring workflow

Mission content is added as a versioned package; the runtime does not require a new engine feature for every new mission.

A typical package contains:

```text
mission-name/
├── mission.yaml          # Player-facing mission content
├── server.yaml           # Answers, scoring and server-only evaluation
├── asset-manifest.yaml   # Declared mission assets
├── assets/
└── README.md
```

Use the mission CLI from the repository root:

```bash
# Scaffold a mission
python -m tools.mission_cli new payment-approval

# Validate a package
python -m tools.mission_cli validate examples/missions/payment-approval --json

# Package a mission
python -m tools.mission_cli package examples/missions/payment-approval -o dist/payment-approval-1.0.0.zip --json

# Inspect a package archive
python -m tools.mission_cli inspect dist/payment-approval-1.0.0.zip --json
```

Check `python -m tools.mission_cli --help` for the current command options. Keep correct answers, scoring rules and other authoritative evaluation data in `server.yaml`; they must not be exposed to the player before submission.

### Runtime Dynamic Discovery

The runtime supports **dynamic mission discovery** without restarting or recreating containers:

- **Delivery to Host:** When a new mission package is merged on GitHub, pulling the changes onto the deployment host (`git pull origin main`) delivers the package files into `./examples/missions/`.
- **Container Visibility:** The Docker Compose deployment mounts `./examples/missions:/app/examples/missions:ro` into the runtime container as a read-only bind mount.
- **Automatic Detection:** Whenever a player opens or refreshes the Available Missions page in their browser, the frontend calls `GET /api/missions`. The runtime performs a sub-millisecond metadata fingerprint check across the missions directory. If changes or new packages are detected, they are validated and dynamically registered into the in-memory catalogue.
- **Atomic Publication Best Practice:** To avoid partial reads during manual uploads, stage packages in a temporary folder and atomically move them into `examples/missions/` (`mv staging-dir examples/missions/new-mission`).
- **Snapshot Stability & Persistence:** Older mission versions and historical attempts remain bound to their immutable canonical package hash in SQLite (`package_snapshots` table), ensuring active player sessions are never corrupted when newer mission versions are published.
- **Conflict & Error Isolation:** Invalid packages are safely rejected and logged without interrupting running services; duplicate mission IDs are deterministically resolved by semver promotion or conflict rejection.

## Deployment

BaitQuest is served via the AegisIntel Product Lab shared gateway:

- **HTTPS entry point:** `https://play.baitcheck.io/`
- **Gateway:** shared Caddy instance (`aeg8-portal-caddy-1`), ports 80/443
- **Runtime:** `baitquest-runtime` container, internal port 8000 (not published)
- **Persistent storage:** named Docker volume `baitquest-data` (SQLite)
- **Mission packages:** mounted read-only from `./examples/missions/` into `/app/examples/missions:ro`
- **Network:** `baitquest-net` (external, shared with the gateway)

From the repository root on the deployment host:

```bash
docker compose config -q
docker compose up -d --build runtime
docker compose ps
docker compose logs --tail=100 runtime
```

The runtime startup logs should show each successfully loaded mission. Verify the API at `/api/missions` and the health endpoint at `/health`.

**Data preservation:** Do not use `docker compose down -v` for routine deployments. The `-v` option removes named volumes and can delete persisted player attempts and scores. Rebuild/recreate only the runtime service when updating mission content. Do not modify unrelated production services or their data.

See [deployment-and-recovery.md](docs/operations/deployment-and-recovery.md) for full operational procedures and gateway change guidance.

See [the deployment guide](deploy/README.md) for the current topology, access and operational details.

## Current design direction and future work

The longer-term product direction includes weekly missions, organisation-specific schedules and content packs, participation-focused progression, aliases on leaderboards, and privacy-conscious analytics. These are product goals, not all implemented runtime capabilities.

Key areas still to be designed or implemented include:

- Player and administrator authentication and organisation access controls.
- Organisation setup, branding and administration.
- Official weekly sessions, attempt eligibility and competition rules.
- Mission discovery updates without requiring a runtime restart.
- Trusted HTTPS and production deployment hardening.
- Additional mission content and browser acceptance coverage.

## Technology

The current evaluation runtime uses:

- Python 3.12
- FastAPI / Uvicorn
- SQLite for persistent attempt data
- Docker Compose
- Caddy as the browser-facing reverse proxy
- YAML mission packages and the BaitQuest mission validator
- Pytest-based automated tests

The repository is licensed under the [Apache License 2.0](LICENSE). Mission content carries its own package-level licence declaration; check each mission's `mission.yaml` and README for its applicable terms.

## Contributing

Please read [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and [SECURITY.md](SECURITY.md) before contributing.
