# BaitQuest

**Play Smart. Stay Secure.**

BaitQuest is an open-source, self-hostable cybersecurity, privacy, and fraud-awareness game platform. It delivers short, interactive missions that help employees practise safer decisions through realistic financial-services and workplace scenarios.

## What Is Implemented

- **15-Mission Verified Catalogue:** 5 preserved core reference scenarios + 10 Nigerian banking, agency banking, fintech, and workplace scenarios under `examples/missions/`.
- **Campaign-Scoped Player Portal (`/player/`):** Employees sign in via Google OpenID Connect or single-use private invitation links, see only missions in their assigned campaigns, complete interactive scenarios (`inspect`, `hotspot`, `single_choice`, `drag_and_drop`), earn XP and badges, and replay completed missions in Practice Mode.
- **Admin Console (`/admin/`):** Mandatory TOTP 2FA administrator bootstrap and login, organisation settings, participant roster management (including CSV import, invite regeneration, disable/reactivate, and permanent deletion), campaign lifecycle management, executive CSV analytics exports, hash-chained audit logs, and online SQLite backups (`VACUUM INTO`).
- **Configurable Challenge Frequency:** Six calendar-aligned scheduling cadences (`hourly`, `daily`, `weekly`, `monthly`, `quarterly`, `annually`) configurable by administrators at organisation and campaign levels with IANA timezone support, duplicate-period prevention, and full preservation of user history/scores on schedule changes. See [docs/challenge-frequency.md](docs/challenge-frequency.md).
- **Server-Authoritative Mission Package Contract (v0.1):** Strict separation of player-facing `mission.yaml` from server-only `server.yaml` scoring, answers, and feedback, with dynamic package discovery and immutable `package_snapshots` versioning.

## Complete 15-Mission Catalogue

> `difficulty` and `department` are recorded in documentation only and are intentionally excluded from `mission.yaml` to maintain strict Mission Package Contract v0.1 compatibility. Full details and the 10-department coverage matrix are maintained in [docs/mission-catalogue.md](docs/mission-catalogue.md).

| # | Mission ID | Title | Primary Department | Secondary Department | Difficulty | Interactions | Time |
|---|---|---|---|---|---|---|---|
| 1 | `spot-the-bait` | Spot the Bait | Operations | IT & InfoSec | Beginner | `inspect`, `single_choice` | 4 min |
| 2 | `sort-the-signals` | Sort the Signals | Operations | Human Resources | Beginner | `drag_and_drop` | 3 min |
| 3 | `the-unknown-usb` | The Unknown USB | IT & InfoSec | Operations | Beginner | `inspect`, `single_choice` | 4 min |
| 4 | `the-wrong-recipient` | The Wrong Recipient | Risk & Compliance | Customer Service | Intermediate | `inspect`, `single_choice` | 4 min |
| 5 | `was-that-really-you` | Was That Really You? | Finance & Treasury | Executive Management | Intermediate | `inspect`, `single_choice` (2 stages) | 4 min |
| 6 | `fake-credit-alert-release` | Alert Received, Money Missing? | Branch & Agency Banking | Operations | Intermediate | `hotspot`, `single_choice` | 4 min |
| 7 | `pos-agent-reversal-scam` | The Double-Debit Reversal | Branch & Agency Banking | Customer Service | Intermediate | `inspect`, `single_choice` (2 stages) | 5 min |
| 8 | `bvn-nin-impersonation-call` | Verify Your BVN to Unblock | Customer Service | Risk & Compliance | Beginner | `hotspot`, `single_choice` | 4 min |
| 9 | `ussd-authorisation-trap` | Dial to Cancel the Charge | IT & InfoSec | Customer Service | Intermediate | `inspect`, `single_choice` | 4 min |
| 10 | `whatsapp-executive-rush` | MD on WhatsApp: Urgent Settlement | Executive Management | Finance & Treasury | Beginner | `hotspot`, `single_choice` | 4 min |
| 11 | `vendor-account-switch` | Revised Supplier Bank Mandate | Procurement | Finance & Treasury | Intermediate | `inspect`, `single_choice` (2 stages) | 5 min |
| 12 | `payroll-data-harvest` | Urgent HR Payroll Verification | Human Resources | Finance & Treasury | Intermediate | `drag_and_drop` | 5 min |
| 13 | `fake-audit-compliance-notice` | Unscheduled Audit Data Demand | Internal Audit | Risk & Compliance | Advanced | `inspect`, `single_choice` | 5 min |
| 14 | `internal-it-staff-impersonation` | The Head Office IT Upgrade Call | IT & InfoSec | Operations | Intermediate | `hotspot`, `single_choice` | 4 min |
| 15 | `data-handling-channel-triage` | Where Does This File Belong? | Risk & Compliance | Internal Audit | Beginner | `drag_and_drop` | 4 min |

## Configurable Challenge Frequency

Administrators configure challenge delivery cadence without modifying any mission package files:

- **Supported cadences:** `hourly`, `daily`, `weekly` (default), `monthly`, `quarterly`, `annually`.
- **Where to configure:** Admin Console → **Settings → Organisation** (org default) or **Campaigns → New campaign / Schedule** (per-campaign override), or via `PATCH /api/operator/schedule-config` and `PATCH /api/operator/campaigns/:campaignId/schedule`.
- **Safety guarantees:** Period boundaries honour the configured IANA timezone (e.g. `Africa/Lagos`), database constraints prevent duplicate assignments within the same period, and changing frequency updates only future unreleased assignments while preserving all completed history, attempts, scores, XP, and badges.

See [docs/challenge-frequency.md](docs/challenge-frequency.md) for the complete specification.

## Mission Authoring & Validation Workflow

Each mission package under `examples/missions/<mission-id>/` follows Contract v0.1:

```text
mission-name/
├── mission.yaml          # Player-facing mission content (no scores, answers, or feedback)
├── server.yaml           # Server-authoritative answers, scoring, and feedback
├── asset-manifest.yaml   # Declared assets with SHA-256 checksums & provenance
├── assets/               # Sanitized local vector/image assets
└── README.md             # Scenario overview, departments, difficulty & asset notes
```

### Supported CLI Commands

```bash
# Scaffold a mission
python -m tools.mission_cli new payment-approval

# Validate a package (requires PyYAML and jsonschema in Python environment)
python -m tools.mission_cli validate examples/missions/payment-approval --json

# Package a mission archive
python -m tools.mission_cli package examples/missions/payment-approval -o dist/payment-approval-1.0.0.zip --json

# Inspect a package archive
python -m tools.mission_cli inspect dist/payment-approval-1.0.0.zip --json
```

> **Note on CLI commands:** `tools/mission_cli` supports `validate`, `hash`, `package`, `inspect`, and `new`. There is no interactive `preview` subcommand in the Python CLI. Automated end-to-end contract validation, payload hygiene checks, scheduler tests, and exhaustive path testing across all 15 missions are available via:
>
> ```bash
> node server/verifyPhase1.mjs
> node server/verifyExpansion.mjs
> ```

### Runtime Dynamic Discovery

The Node.js runtime dynamically inspects `examples/missions/` and validates/registers updated packages without restarting containers, while binding historical attempts to immutable snapshots in `package_snapshots`.

## Technology & Deployment

- **Runtime:** Node.js 22 (built-in `node:sqlite` in WAL mode) + Express
- **Frontends:** React + TypeScript + Vite + Tailwind CSS v4 (`/player/` and `/admin/`)
- **Database Migrations:** Idempotent SQL migrations `runtime/migrations/001` through `019`
- **Deployment Target:** Docker Compose behind Caddy at `https://play.baitcheck.io/` (see [docs/operations/deployment-and-recovery.md](docs/operations/deployment-and-recovery.md) and [deploy/README.md](deploy/README.md))

**Data preservation:** Do not run `docker compose down -v` for routine updates; doing so removes persistent SQLite volumes.

## Licence & Contributing

The repository is licensed under the [Apache License 2.0](LICENSE). Mission content carries package-level `CC-BY-4.0` declarations in each package's `mission.yaml`, `asset-manifest.yaml`, and `README.md`.

Please read [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and [SECURITY.md](SECURITY.md) before contributing.
