# Audit Trail Runbook

## Overview

Every operator-visible state change in BaitQuest is recorded in the `audit_events` table.  Events are hash-chained: each event contains a SHA-256 of the previous event, making it detectable if any event is silently removed or altered.

SQLite triggers prevent `UPDATE` and `DELETE` on `audit_events`.

## Reading the Audit Log

```bash
# Last 50 events
curl -H "Authorization: Bearer $BAITQUEST_OPERATOR_API_KEY" \
  "https://<host>/api/operator/audit-log?limit=50"

# Filter by action
curl -H "Authorization: Bearer $BAITQUEST_OPERATOR_API_KEY" \
  "https://<host>/api/operator/audit-log?action=participant.created"

# Filter by target
curl -H "Authorization: Bearer $BAITQUEST_OPERATOR_API_KEY" \
  "https://<host>/api/operator/audit-log?target_type=participant&target_id=<pid>"

# Date range (ISO-8601)
curl -H "Authorization: Bearer $BAITQUEST_OPERATOR_API_KEY" \
  "https://<host>/api/operator/audit-log?from_date=2026-01-01T00:00:00Z&to_date=2026-12-31T23:59:59Z"
```

## Verifying Chain Integrity

```bash
curl -H "Authorization: Bearer $BAITQUEST_OPERATOR_API_KEY" \
  "https://<host>/api/operator/audit-log/verify"
```

Response on success:
```json
{"ok": true, "message": "ok (2847 events verified)"}
```

Response on tampering:
```json
{"ok": false, "message": "hash mismatch at event_id=abc123..."}
```

Run this check:
- After any database migration.
- After restoring from a backup.
- As part of periodic compliance reviews.

## Actions Recorded

| Action | Trigger |
|---|---|
| `participant.created` | POST /api/operator/participants |
| `participant.updated` | PATCH /api/operator/participants/:id |
| `participant.status_changed` | POST /api/operator/participants/:id/status |
| `participants.csv_imported` | POST /api/operator/participants/import |
| `campaign.created` | POST /api/operator/campaigns |
| `campaign.updated` | PATCH /api/operator/campaigns/:id |
| `campaign.launched` | POST /api/operator/campaigns/:id/launch |
| `campaign.paused` | POST /api/operator/campaigns/:id/pause |
| `campaign.resumed` | POST /api/operator/campaigns/:id/resume |
| `campaign.completed` | POST /api/operator/campaigns/:id/complete |
| `campaign.archived` | POST /api/operator/campaigns/:id/archive |
| `campaign.participant_enrolled` | POST /api/operator/campaigns/:id/participants |
| `campaign.participant_removed` | DELETE /api/operator/campaigns/:id/participants/:pid |
| `invitation.created` | POST /api/operator/participants/:id/invitations |
| `invitation.revoked` | DELETE /api/operator/invitations/:id |
| `export.summary_csv` | GET …/exports/summary.csv |
| `export.participants_csv` | GET …/exports/participants.csv |
| `export.mission_completion_csv` | GET …/exports/mission-completion.csv |
| `export.attempts_csv` | GET …/exports/attempts.csv |
| `export.department_csv` | GET …/exports/department-breakdown.csv |
| `retention.executed` | python3 -m runtime.retention --confirm |

## What Is NOT Recorded

- Read-only operator queries (analytics summary, participant list) — read access is authenticated but not individually audited to avoid log volume.
- Player-facing interactions (attempt submissions) — these are in the `attempts` and `attempt_interactions` tables, which serve as their own trail.

## Metadata Privacy

Audit event `metadata` fields never contain raw email addresses or passwords.  `participant.created` records `external_id` only.

## Design Limitations

### Individual Operator Attribution Is Not Supported

BaitQuest uses a single shared operator bearer token.  All operator-initiated
audit events record `actor_id = "operator"` and cannot be attributed to
a specific human.  If individual accountability is required:

- Route operator access through a per-user authentication layer (e.g. SSO/VPN
  with per-user API credentials issued per session).
- Deploy an audit proxy that injects a per-user claim before forwarding requests
  to the BaitQuest API.

### Hash Chain Requires Off-Host Backup for Tamper Evidence

The SHA-256 hash chain detects post-hoc modification, reordering, or deletion
of rows **within** the database.  It does not prevent a privileged actor with
direct filesystem access from truncating the database file and recomputing all
hashes from scratch.

Operational mitigations:
- Ship audit events to an off-host SIEM or append-only log service in
  near-real-time.
- Encrypt the database volume and restrict host access to one trusted operator.
- Include `verify_audit_chain()` output in automated backup reports.

### SQLite Trigger Protection Is Best-Effort

The `BEFORE UPDATE` and `BEFORE DELETE` triggers prevent accidental modification
through the application layer.  They can be disabled by a direct `DROP TRIGGER`
statement executed by anyone with `PRAGMA trusted_schema` or direct file access.
The hash chain is the canonical tamper-detection mechanism; the triggers are a
defence-in-depth guard, not a security boundary.

### No Real-Time Alerting

The audit log is passive — it records events after they occur.  No alerting on
suspicious patterns (repeated failed actions, bulk deletions) is currently
implemented.  Periodic review or integration with a SIEM is required to make
the log operationally useful for incident detection.
