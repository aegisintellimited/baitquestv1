# BaitQuest mission validator

A local command-line validator for unpacked BaitQuest mission packages using contract v0.1. This tool does **not** import packages into the game engine and is not a network service.

## Requirements

- Python 3.11 or newer (Python 3.12 recommended)
- pip
- Read access to the BaitQuest repository and mission package files
- No database, Redis, web server, inbound port, or external service is required

The validator is intentionally offline after its Python dependencies have been installed.

## Run locally

From the repository root:

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r tools/mission-validator/requirements.txt

python tools/mission-validator/validate_mission.py examples/missions/spot-the-bait
python tools/mission-validator/validate_mission.py examples/missions/sort-the-signals
python tools/mission-validator/validate_mission.py examples/missions/spot-the-bait --json
```

Exit code `0` means valid; `1` means the package was rejected. JSON mode is suitable for CI or future Mission Studio integration.

## Run tests

```bash
python -m unittest discover -s tools/mission-validator/tests -v
```

The tests include both reference packages, negative cases for score-total mismatch, changed asset bytes, answer-key leakage, path traversal and unsafe SVG, plus canonical-hash checks for repeatability and sensitivity to content/path changes. Successful validation reports the package SHA-256; the digest identifies the exact accepted directory contents, not the ZIP archive metadata.

## Docker option

Build from the repository root:

```bash
docker build -f tools/mission-validator/Dockerfile -t baitquest-mission-validator:dev .
docker run --rm -v "$PWD/examples/missions/spot-the-bait:/mission:ro" baitquest-mission-validator:dev /mission
docker run --rm -v "$PWD/examples/missions/sort-the-signals:/mission:ro" baitquest-mission-validator:dev /mission
```

The container runs as a non-root user, has no published ports and mounts each package read-only. The image includes the validator and schema, not a running BaitQuest application.

## Testing on the Quantivis VPS

Use a separate working directory or container. Do not install these dependencies into Quantivis's Python environment, modify its Compose project, or attach the validator to its production database or networks.

Recommended sequence:

1. Confirm the host OS, CPU/RAM, disk headroom and Docker availability.
2. Pull the private BaitQuest repository using a deploy key or another least-privilege GitHub credential. Do not place tokens in shell history or committed files.
3. Run the validator in Docker, or create a dedicated virtual environment if Docker is unavailable.
4. Validate both reference packages and run the test suite.
5. Keep package directories read-only during validation and retain the JSON result with the commit SHA.
6. Remove the temporary container/image or environment when the test is complete if it is no longer needed.

For this validator-only milestone, a small VPS allocation (approximately 1 vCPU and 1 GB RAM available to the task) should be ample. This is a planning estimate, not a measured minimum. The full BaitQuest application will have separate resource and deployment requirements.

**No inbound port is required.** Do not add a Caddy route, DNS record, firewall opening or systemd service for this CLI tool.

## Current limitations

- This validates an unpacked directory, not a ZIP upload or an API import request.
- The package JSON Schema validates mission structure and type-specific interaction definitions; semantic checks in Python supplement it. A separate `interaction-response-0.1.schema.json` defines the four client response body shapes. It does not replace server-side checks that IDs belong to the current mission or determine scoring.
- SVG checks are a defensive allowlist-based first pass, not a claim that every possible SVG threat is eliminated.
- No browser renderer, live API payload isolation, database import or scoring transaction exists in this milestone.
- The package contract and validator are still v0.1 and should not be treated as a production content publishing gate until CI and review pass.
