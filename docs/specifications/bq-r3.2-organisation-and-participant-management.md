# BQ-R3.2 — Organisation and Participant Management: Engineering Specification

## 1. Executive Summary

- **Milestone:** BQ-R3.2 — Organisation and Participant Management
- **Linear Issue:** [AEG-393](https://linear.app/aegisinteldev/issue/AEG-393/bq-r32-organisation-and-participant-management)
- **Status:** Specification Ready
- **Priority:** Critical
- **Dependencies:** Blocked by [AEG-392 (BQ-R3.1)](https://linear.app/aegisinteldev/issue/AEG-392/bq-r31-deployment-and-security-hardening); Blocks [AEG-394 (BQ-R3.3)](https://linear.app/aegisinteldev/issue/AEG-394/bq-r33-campaign-management-and-mission-assignment) and [AEG-395 (BQ-R3.4)](https://linear.app/aegisinteldev/issue/AEG-395/bq-r34-campaign-analytics-and-reporting)
- **Scope:** Defines the data model, storage schema, operational interfaces, CSV ingestion pipeline, validation engine, and participant access control required to enrol and manage participants in a single-organisation deployment without enterprise SSO.

---

## 2. Organisation Configuration

BaitQuest is architected for self-hosted single-organisation deployments. To eliminate unnecessary multi-tenant complexity while establishing a structured corporate identity, the organisation configuration defines the boundary of the pilot installation.

### 2.1 Organisation Entity Schema

The organisation is represented as a single-record configuration entity stored in SQLite:

```sql
CREATE TABLE IF NOT EXISTS organisations (
    org_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    domain TEXT NOT NULL,
    canonical_departments_json TEXT NOT NULL DEFAULT '[]',
    contact_email TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
```

### 2.2 Configuration Attributes

| Attribute | Type | Description | Example |
| :--- | :--- | :--- | :--- |
| `org_id` | `TEXT` | Immutable unique identifier for the organisation installation. Defaults to `org_default`. | `org_apex_fin` |
| `name` | `TEXT` | Full legal or operational name of the pilot financial institution. | `Apex Financial Global` |
| `domain` | `TEXT` | Primary corporate email/network domain. Used for identifier validation. | `apexfin.example` |
| `canonical_departments` | `JSON` | List of approved corporate business units used for participant classification. | `["Retail Banking", "Internal Audit", "Risk & Compliance", "IT & Security", "Treasury & Markets", "Operations"]` |
| `contact_email` | `TEXT` | Point-of-contact email for the organisation's pilot administrator. | `security-awareness@apexfin.example` |
| `created_at` | `TEXT` | UTC ISO-8601 creation timestamp. | `2026-10-30T10:00:00Z` |
| `updated_at` | `TEXT` | UTC ISO-8601 last-modified timestamp. | `2026-10-30T10:00:00Z` |

### 2.3 Bootstrap and Initialization

The organisation record is initialized on startup:
1. If the `organisations` table is empty, the runtime seeds a default organisation from environment variables (`BAITQUEST_ORG_NAME`, `BAITQUEST_ORG_DOMAIN`, `BAITQUEST_ORG_DEPARTMENTS`).
2. If environment variables are absent, an operational API endpoint (`POST /api/operator/organisation`) allows the pilot coordinator to initialize or update the profile using the administrative API key.

---

## 3. Participant Entity and Fields

The participant model is deliberately lean, complying with financial regulatory data-minimisation principles (GDPR Article 5(1)(c), DORA RTS on ICT Risk Management).

### 3.1 Entity Definition

```sql
CREATE TABLE IF NOT EXISTS participants (
    participant_id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES organisations(org_id),
    identifier TEXT NOT NULL,
    display_alias TEXT NOT NULL,
    department TEXT NOT NULL,
    access_token TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(org_id, identifier)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_participants_access_token ON participants(access_token);
CREATE INDEX IF NOT EXISTS idx_participants_dept ON participants(department);
CREATE INDEX IF NOT EXISTS idx_participants_status ON participants(status);
```

### 3.2 Field Analysis and Justification

| Field Name | Type | Constraints | Purpose & Regulatory Justification |
| :--- | :--- | :--- | :--- |
| `participant_id` | `TEXT` | Primary Key, UUID4 | Internal immutable surrogate key. Decouples internal database foreign keys from corporate employee numbers. |
| `org_id` | `TEXT` | Foreign Key (`organisations.org_id`) | Scopes the participant to the organisation. Supports multi-org extensibility in future milestones without schema rewrites. |
| `identifier` | `TEXT` | Unique with `org_id`, Non-null | Corporate employee ID or pseudonymous identifier (e.g. `EMP-84920` or `P-9912`). Used by the organisation's compliance team to map results back to employees out-of-band. |
| `display_alias` | `TEXT` | Non-null | Non-identifying alias displayed on player screens and leaderboards (e.g. `CyberOtter` or `Player-8f7b3a9c`). Prevents peer PII leakage in shared environments. |
| `department` | `TEXT` | Non-null, Validated against canonical list | Business unit classification. Enables departmental reporting and participation measurement required for regulatory compliance audits. |
| `access_token` | `TEXT` | Unique, Non-null, 256-bit entropy | High-entropy controlled access code (`bq_p_<64_hex_chars>`). Authenticates participant sessions without passwords or SSO infrastructure. |
| `status` | `TEXT` | Enum (`active`, `inactive`, `excluded`) | Lifecycle status. Governs whether the participant can start attempts, submit responses, or appear in campaign reporting. |
| `created_at` | `TEXT` | UTC ISO-8601 | Audit timestamp recording when the participant was enrolled. |
| `updated_at` | `TEXT` | UTC ISO-8601 | Audit timestamp recording when participant properties were last modified. |

### 3.3 Explicitly Excluded Fields (Data Minimisation)

The following fields are strictly excluded from the database:
- Personal or corporate email addresses (distributed out-of-band by the pilot coordinator).
- Employee legal names or surnames.
- Phone numbers, physical office locations, or desk numbers.
- Passwords, password hashes, or PINs.
- Demographic or biometric details (gender, date of birth, national ID).

---

## 4. Participant Identifier Strategy

### 4.1 Internal vs. External Identifiers

To prevent leakage of corporate HR identifiers:
1. **Internal Key (`participant_id`):** Standard UUIDv4 string generated at import. All database relationships (`attempts.participant_id`, `campaign_assignments.participant_id`) reference this internal UUID.
2. **Corporate Identifier (`identifier`):** Supplied by the organisation (e.g. `EMP10042` or pseudonymous `P-001`). Exposed only via authenticated operator APIs and export reports intended for HR/Security coordinators. Never exposed on player-facing screens.
3. **Display Alias (`display_alias`):** Public-facing persona.
   - If provided in CSV: Sanitized string (3–32 chars, alphanumeric and hyphens/underscores).
   - If omitted in CSV: Deterministically generated fallback: `Player-{participant_id[:8]}` (e.g. `Player-4f81c9b2`).

### 4.2 Access Token Architecture

In accordance with [ADR-001.1 and ADR-001.2](file:///home/oluleke/baitquest-test/docs/decisions/adr-001-pilot-access-and-data-model.md):
- Access tokens are generated using Python's cryptographically secure pseudo-random number generator (`secrets.token_urlsafe(32)`), yielding 256 bits of entropy.
- Prefixed with `bq_p_` for deterministic detection and secret scanning (e.g. `bq_p_xK91LmP8v_qRt7...`).
- Tokens are stored in plaintext in the SQLite database to facilitate instant lookup via unique indexed search:
  ```sql
  SELECT participant_id, status FROM participants WHERE access_token = ?;
  ```
- Fast direct lookup avoids password-hashing CPU penalties, maintaining sub-millisecond API response times for concurrent players.
- Tokens are treated as bearer credentials. In flight, tokens are transmitted over TLS (Caddy HTTPS).

---

## 5. Department / Business-Unit Representation

In accordance with [ADR-001.4](file:///home/oluleke/baitquest-test/docs/decisions/adr-001-pilot-access-and-data-model.md):

### 5.1 Canonical Taxonomy

Department values cannot be arbitrary unvalidated strings. An unconstrained free-text field causes fragmented reports (`Finance`, `finance `, `Fin-Ops`, `Financial Operations`).
- The organisation declares an authorized list of canonical departments in its profile:
  ```json
  [
    "Retail Banking",
    "Commercial Banking",
    "Wealth Management",
    "Risk & Compliance",
    "Internal Audit",
    "Technology & Cyber Security",
    "Operations",
    "Legal & Governance"
  ]
  ```

### 5.2 Dynamic Normalization Algorithm

During CSV import:
1. Strip leading and trailing whitespace.
2. Perform case-insensitive matching against the canonical list.
3. If a match is found (e.g. `internal audit` matches `Internal Audit`), normalize to the canonical representation.
4. If no match is found, reject the row with an explicit validation error:
   `Line 14: Department 'Finance' is invalid. Must be one of: ['Retail Banking', 'Commercial Banking', ...]`

---

## 6. Participant Lifecycle and Status

### 6.1 Status States

| Status | Definition | Authentication Allowed? | Attempt Creation Allowed? | Submission Allowed? | Included in Campaign Reports? |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `active` | Fully enrolled active participant. | Yes | Yes | Yes | Yes (Numerator & Denominator) |
| `inactive` | Deactivated or departed employee. | **No (HTTP 403)** | **No (HTTP 403)** | **No (HTTP 403)** | Yes (Historical attempts preserved in audit trail) |
| `excluded` | Participant exempted from pilot (e.g. long-term leave). | **No (HTTP 403)** | **No (HTTP 403)** | **No (HTTP 403)** | Excluded from campaign denominator |

### 6.2 Deactivation Behaviour (ADR-001.6)

When an employee departs or an access code is compromised, the operator updates their status to `inactive`:
- The access token is immediately rejected across all endpoints.
- Any attempt in progress cannot be submitted:
  ```json
  {
    "detail": "Participant account is inactive. Access denied."
  }
  ```
- **Historical Attempts Preserved:** Completed attempts, raw scores, and interaction logs remain intact in SQLite for regulatory auditability and compliance reporting.
- Cascade deletion is strictly prohibited.

---

## 7. CSV Format and Ingestion Pipeline

### 7.1 CSV Specification

The import CSV must adhere to RFC 4180 with UTF-8 encoding:

```csv
identifier,department,display_alias
EMP1001,Retail Banking,CyberHawk
EMP1002,Internal Audit,
EMP1003,Risk & Compliance,ShieldAgent
EMP1004,Technology & Cyber Security,PlayerOne
```

- `identifier` (Required): String, 1–64 characters, regex `^[A-Za-z0-9._-]+$`.
- `department` (Required): String matching canonical taxonomy (case-insensitive).
- `display_alias` (Optional): String, 3–32 characters, regex `^[A-Za-z0-9 _-]+$`. If empty, defaults to `Player-{participant_id[:8]}`.

### 7.2 Ingestion Architecture

```text
┌────────────────────────────────────────────────────────┐
│ CSV File (Upload or CLI)                               │
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│ Stage 1: File & Syntax Parsing (RFC 4180 / UTF-8)      │
│ - Check file size (max 5 MB)                           │
│ - Validate headers exactly: identifier, department, ...│
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│ Stage 2: In-Memory Validation & Duplicate Detection    │
│ - Validate regex & length per field                    │
│ - Normalize department against canonical org list      │
│ - Detect duplicate identifiers within CSV              │
│ - Check collisions against existing DB records         │
└───────────────────────────┬────────────────────────────┘
                            │
            ┌───────────────┴───────────────┐
            │ Validation Passed             │ Validation Failed
            ▼                               ▼
┌───────────────────────────────┐  ┌───────────────────────────────────┐
│ Stage 3: Atomic Transaction   │  │ Abort & Format Diagnostics        │
│ BEGIN IMMEDIATE TRANSACTION;  │  │ - Return 400 Bad Request          │
│ - Generate access tokens      │  │ - JSON error list with line #s    │
│ - Insert participants         │  │ - Zero DB changes (Atomic safety) │
│ COMMIT TRANSACTION;           │  └───────────────────────────────────┘
└───────────┬───────────────────┘
            │
            ▼
┌────────────────────────────────────────────────────────┐
│ Stage 4: Issuance Credentials Manifest Generation      │
│ - Generate exportable CSV/JSON mapping:                │
│   (identifier, display_alias, access_token, magic_url) │
│ - Deliver to operator for out-of-band mail merge       │
└────────────────────────────────────────────────────────┘
```

---

## 8. Validation and Duplicate Handling

In accordance with [ADR-001.5](file:///home/oluleke/baitquest-test/docs/decisions/adr-001-pilot-access-and-data-model.md):

### 8.1 Import Modes

1. **`mode=strict` (Default):**
   - If any row in the CSV fails validation, or contains an identifier that already exists in the database, the **entire batch is rejected and rolled back**.
   - Zero participants are inserted.
   - Prevents partial imports that create ambiguous administrative states.
2. **`mode=sync` (Explicit Flag):**
   - Used for updating participant rosters (e.g. department transfers or status updates).
   - If an identifier already exists in the database:
     - Updates `department`, `display_alias` (if non-empty), and `updated_at`.
     - Preserves the existing `access_token` so employees do not lose access.
     - Preserves all completed attempt history.
   - If an identifier is new:
     - Generates a new `access_token` and inserts the participant.

### 8.2 Duplicate Identifier Scenarios

| Scenario | Mode: `strict` | Mode: `sync` |
| :--- | :--- | :--- |
| Duplicate identifier appears twice in same CSV | Rejected (Error specifying both line numbers) | Rejected (Intra-file collisions are always ambiguous) |
| Identifier already exists in database | Rejected (Specifying existing participant ID) | Updated in place (token and attempt history preserved) |
| Missing required column (`identifier` or `department`) | Rejected (Header validation error) | Rejected (Header validation error) |
| Unknown department | Rejected (Line-numbered invalid department error) | Rejected (Line-numbered invalid department error) |

---

## 9. Import Error Reporting

When validation fails, the API returns HTTP 400 with a detailed error manifest:

```json
{
  "error": "CSVValidationFailed",
  "message": "Participant import aborted due to 3 validation errors. Zero records were inserted.",
  "total_rows": 45,
  "errors": [
    {
      "line": 4,
      "identifier": "EMP-1004",
      "column": "department",
      "value": "Crypto Trading",
      "reason": "Department 'Crypto Trading' does not match organisation canonical departments."
    },
    {
      "line": 12,
      "identifier": "EMP-1012",
      "column": "identifier",
      "value": "EMP 1012",
      "reason": "Identifier contains invalid whitespace. Must match '^[A-Za-z0-9._-]+$'."
    },
    {
      "line": 28,
      "identifier": "EMP-1001",
      "column": "identifier",
      "value": "EMP-1001",
      "reason": "Duplicate identifier. Already defined at line 2."
    }
  ]
}
```

---

## 10. Participant Privacy and Data Minimisation

### 10.1 Regulatory Compliance Mapping

| Regulatory Standard | Requirement | BaitQuest Implementation |
| :--- | :--- | :--- |
| **GDPR Art. 5(1)(c)** | Data Minimisation: Adequate, relevant and limited to what is necessary. | No employee names, email addresses, phone numbers, or dates of birth are stored in the application database. |
| **GDPR Art. 25** | Privacy by Design & Default: Pseudonymous display by default. | Public-facing leaderboards and peer screens show only `display_alias` (defaults to `Player-4f81c9b2`). Corporate employee ID is accessible only to authorized operators. |
| **DORA Art. 13(6)** | Employee training tracking without compromising internal operational security. | Controlled access codes with zero password management infrastructure. Deactivation instantly isolates access. |

---

## 11. Database Schema and Migration Strategy

### 11.1 Migration Script: `002_organisations_and_participants.sql`

To ensure zero risk to existing data (including all 116 historical attempts), the migration uses additive DDL operations:

```sql
-- Migration 002: Add organisation and participant entities
BEGIN TRANSACTION;

-- 1. Create organisations table
CREATE TABLE IF NOT EXISTS organisations (
    org_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    domain TEXT NOT NULL,
    canonical_departments_json TEXT NOT NULL DEFAULT '[]',
    contact_email TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- Seed default organisation
INSERT OR IGNORE INTO organisations (
    org_id, name, domain, canonical_departments_json, contact_email, created_at, updated_at
) VALUES (
    'org_default',
    'Apex Financial Global',
    'apexfin.example',
    '["Retail Banking", "Commercial Banking", "Wealth Management", "Risk & Compliance", "Internal Audit", "Technology & Cyber Security", "Operations"]',
    'compliance@apexfin.example',
    '2026-10-30T10:00:00Z',
    '2026-10-30T10:00:00Z'
);

-- 2. Create participants table
CREATE TABLE IF NOT EXISTS participants (
    participant_id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES organisations(org_id),
    identifier TEXT NOT NULL,
    display_alias TEXT NOT NULL,
    department TEXT NOT NULL,
    access_token TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(org_id, identifier)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_participants_access_token ON participants(access_token);
CREATE INDEX IF NOT EXISTS idx_participants_dept ON participants(department);
CREATE INDEX IF NOT EXISTS idx_participants_status ON participants(status);

-- 3. Add participant_id foreign key to existing attempts table
-- SQLite 3.35.0+ supports ADD COLUMN with foreign keys
ALTER TABLE attempts ADD COLUMN participant_id TEXT REFERENCES participants(participant_id);

CREATE INDEX IF NOT EXISTS idx_attempts_participant ON attempts(participant_id);

COMMIT;
```

### 11.2 Historical Attempt Backward Compatibility

- The 116 existing historical attempts currently have `participant_id = NULL`.
- Existing queries for anonymous/test gameplay will continue to execute normally.
- For compliance reporting, a baseline pseudo-participant (`participant_legacy_test`) can optionally be mapped to historical attempts if desired, or left as unassigned legacy test records without breaking schema integrity.

---

## 12. API and Operational Interfaces

### 12.1 Operator Endpoints (Protected by `BAITQUEST_OPERATOR_API_KEY`)

#### `POST /api/operator/organisation`
Configure or update organisation metadata and canonical department list.

#### `POST /api/operator/participants/import`
Upload CSV file or submit JSON array. Supports `?mode=strict` (default) or `?mode=sync`.
Returns credentials manifest:
```json
{
  "imported_count": 4,
  "updated_count": 0,
  "participants": [
    {
      "identifier": "EMP1001",
      "display_alias": "CyberHawk",
      "department": "Retail Banking",
      "access_token": "bq_p_xK91LmP8v_qRt7mB84vL928...",
      "access_url": "https://awareness.apexfin.example/player/?token=bq_p_xK91LmP8v_qRt7mB84vL928..."
    }
  ]
}
```

#### `GET /api/operator/participants`
List participants with pagination, department filtering, and status filtering (`?department=Internal+Audit&status=active&limit=50&offset=0`).

#### `PATCH /api/operator/participants/{participant_id}`
Update status (`active`, `inactive`, `excluded`), display alias, or department.

#### `POST /api/operator/participants/{participant_id}/rotate-token`
Revokes old token and generates a new token. Useful if an employee misplaces their link or reports credential exposure.

### 12.2 Player Endpoints (Protected by Participant Token)

#### `GET /api/player/session`
Header: `Authorization: Bearer bq_p_...` or query parameter `?token=bq_p_...`
Response:
```json
{
  "participant_id": "9a38f712-4d10-4821-bc10-1892305a41bc",
  "display_alias": "CyberHawk",
  "department": "Retail Banking",
  "status": "active"
}
```

---

## 13. Integration with Existing Attempts and Scoring

### 13.1 Attempt Creation Integration

In `runtime/service.py:create_attempt(mission_id, participant_token=None)`:
1. When a participant starts a mission, their `access_token` is validated against SQLite:
   ```sql
   SELECT participant_id, status FROM participants WHERE access_token = ?;
   ```
2. If token is invalid -> Return HTTP 401 Unauthorized (`"Invalid participant token"`).
3. If `status != 'active'` -> Return HTTP 403 Forbidden (`"Participant account is inactive"`).
4. When creating the `MissionAttempt`, record `participant_id` in the `attempts` table.

### 13.2 Interaction Submission Integration

In `runtime/service.py:submit_interaction(attempt_id, interaction_id, response_payload, participant_token)`:
1. Lookup attempt and verify associated `participant_id`.
2. Confirm the participant's current status is still `active`.
3. If deactivated mid-mission, reject the submission with HTTP 403, preventing corrupted or unauthorized attempt completion.

---

## 14. Operational CLI Tool: `tools.pilot_cli`

To ensure headless, automated sysadmin management without requiring curl/HTTP scripts, a dedicated CLI tool is provided:

```bash
# Seed or inspect organisation
python -m tools.pilot_cli org init --name "Apex Financial Global" --domain "apexfin.example"
python -m tools.pilot_cli org get

# Participant batch import
python -m tools.pilot_cli participants import \
    --csv ./roster.csv \
    --mode strict \
    --output-credentials ./participant_access_keys.csv

# Participant lifecycle
python -m tools.pilot_cli participants deactivate --identifier "EMP1001"
python -m tools.pilot_cli participants rotate-token --identifier "EMP1002"
```

---

## 15. Comprehensive Test Plan

### 15.1 Unit Tests (`runtime/tests/test_participants.py`)

1. **CSV Parsing:**
   - Valid 3-column CSV.
   - Missing optional `display_alias` -> generates `Player-{short_id}`.
   - Malformed CSV (unbalanced quotes, non-UTF8 encoding).
   - Extra unexpected columns ignored gracefully.
2. **Field Validation:**
   - Invalid identifier characters (spaces, special symbols).
   - Oversized identifier (>64 chars).
   - Non-canonical department rejection.
   - Case-insensitive department normalization (`risk & compliance` -> `Risk & Compliance`).
3. **Duplicate Detection:**
   - Intra-file duplicate identifier rejected with line numbers.
   - Database collision in `strict` mode rejected.
   - Database collision in `sync` mode updates existing record without altering token.

### 15.2 Integration Tests

1. **Transaction Atomicity:**
   - Inject error on row 50 of 100 -> confirm database remains empty.
2. **Access Token Security:**
   - Confirm token entropy (64 hex characters / 256 bits).
   - Direct lookup timing verification.
3. **Attempt Linkage:**
   - Create attempt with valid token -> verify `attempts.participant_id` populated in SQLite.
   - Submit interaction with inactive token -> verify 403 Forbidden.
   - Verify historical attempt records remain intact after participant deactivation.

---

## 16. Acceptance Criteria

- [ ] Single-organisation configuration is persisted in SQLite with canonical department taxonomy.
- [ ] Participant entity supports internal UUID, external identifier, display alias, canonical department, access token, and status.
- [ ] No extraneous PII (email, phone, physical address, birthdates) is stored in the database.
- [ ] CSV import accepts valid RFC 4180 files and generates unique 256-bit access tokens.
- [ ] CSV import validates departments against the canonical list and normalizes casing.
- [ ] CSV import in `strict` mode is atomic: any validation error rolls back the entire batch.
- [ ] Detailed line-numbered diagnostic errors are returned for CSV syntax, formatting, or validation failures.
- [ ] Deactivating a participant (`status = 'inactive'`) immediately blocks authentication and attempt submission while preserving historical scores and attempt records.
- [ ] Migration script adds organisation and participant tables and alters `attempts` table without modifying or losing existing historical attempt data.
- [ ] Automated test suite verifies CSV ingestion, validation, token authentication, and attempt lifecycle.

---

## 17. Definition of Done

1. Complete engineering specification committed to `docs/specifications/bq-r3.2-organisation-and-participant-management.md`.
2. All 16 required sections documented with production-grade detail.
3. Linear issue [AEG-393](https://linear.app/aegisinteldev/issue/AEG-393/bq-r32-organisation-and-participant-management) verified and cross-referenced.
4. Database migration and schema verified to preserve all existing 116 attempts and Quantivis production containers.
5. Zero implementation code or database changes committed during this specification phase.
