# BaitQuest Mission Packaging CLI

Command-line utility for authoring, validating, packaging, and inspecting BaitQuest simulation missions (contract v0.1).

## Commands Overview

The CLI provides five subcommands:
1. `new`: Scaffold a new mission package conforming to contract v0.1 with valid boilerplate files and starter assets.
2. `validate`: Run static schema and semantic validation on an unpacked mission directory.
3. `package`: Build a byte-for-byte deterministic ZIP archive from a valid mission directory.
4. `hash`: Compute the canonical package SHA-256 digest (and archive file SHA-256 for ZIP files).
5. `inspect`: Safely inspect a mission ZIP archive without executing any code.

## Usage & Examples

### 1. Scaffold a New Mission (`new`)

```bash
python -m tools.mission_cli new payment-approval
```

Specify a custom destination directory:

```bash
python -m tools.mission_cli new payment-approval -o path/to/missions
```

Force overwrite existing directory:

```bash
python -m tools.mission_cli new payment-approval --overwrite
```

JSON output:

```bash
python -m tools.mission_cli new payment-approval --json
```

**What is generated:**
- `mission.yaml`: Starter player-facing scenario metadata, challenge scene, and single-choice interaction.
- `server.yaml`: Authoritative server evaluation rules, points (100), correct option key, and feedback text.
- `asset-manifest.yaml`: Declares all assets with strict licenses, attribution, and exact SHA-256 hashes.
- `assets/scenario-visual.svg`: Clean, compliant SVG graphic passing all strict contract v0.1 SVG rules.
- `README.md`: Mission documentation and authoring notes.

The generated scaffold is immediately valid under `validate_mission`. Authoring proceeds by editing `mission.yaml` and `server.yaml`, replacing or adding visual assets, and running `validate` to verify before packaging.

---

### 2. Validate a Mission Directory

```bash
python -m tools.mission_cli validate examples/missions/spot-the-bait
```

With structured JSON output:

```bash
python -m tools.mission_cli validate examples/missions/spot-the-bait --json
```

- Exit code `0`: Valid package.
- Exit code `1`: Validation failed; prints actionable errors to stderr.

---

### 3. Package a Mission into a Deterministic ZIP Archive

```bash
python -m tools.mission_cli package examples/missions/spot-the-bait -o dist/spot-the-bait-1.0.0.zip
```

Force overwrite existing archive:

```bash
python -m tools.mission_cli package examples/missions/spot-the-bait -o dist/spot-the-bait-1.0.0.zip --overwrite
```

**Packaging Guarantees:**
- Pre-validates the directory: packaging is aborted if the directory has any validation error or undeclared file.
- Includes strictly declared files: `mission.yaml`, `server.yaml`, `asset-manifest.yaml`, `README.md`, and manifest assets.
- Deterministic archiving: files are sorted in ascending byte order and given a fixed timestamp (`2026-01-01 00:00:00 UTC`), ensuring identical source bytes yield identical archive SHA-256 hashes.
- Safety check: tests the created archive against the runtime importer before writing to final destination.

---

### 4. Calculate Canonical & Archive Hashes

On an unpacked mission directory:

```bash
python -m tools.mission_cli hash examples/missions/spot-the-bait
```

On a packaged ZIP archive:

```bash
python -m tools.mission_cli hash dist/spot-the-bait-1.0.0.zip
```

Clearly distinguishes:
- `Canonical package SHA-256`: The deterministic package content hash specified in contract v0.1.
- `Archive file SHA-256`: The SHA-256 digest of the raw ZIP file bytes.

---

### 5. Inspect a Mission ZIP Archive

Safely inspect an archive without execution:

```bash
python -m tools.mission_cli inspect dist/spot-the-bait-1.0.0.zip
```

JSON mode:

```bash
python -m tools.mission_cli inspect dist/spot-the-bait-1.0.0.zip --json
```

Outputs mission ID, version, title, estimated minutes, scene/interaction/asset counts, canonical package hash, and archive SHA-256.
