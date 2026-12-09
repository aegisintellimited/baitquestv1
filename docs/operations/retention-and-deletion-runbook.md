# Retention and Deletion Runbook

> **Important:** The default retention periods (sessions: 90 days, OIDC transactions: 30 days,
> invitations: 365 days) are conservative **pilot defaults**, not statutory retention periods.
> Every institution must review and approve these values against its own data-protection policy
> before running any retention operation in a live deployment.
> Participant anonymisation requires a separate, explicitly authorised action — it is never automatic.

> **Pseudonymisation notice:** The `--anonymise` operation produces **pseudonyms, not true anonyms**.
> Anonymised records can be re-linked to real identities by anyone who holds the original value
> and the `BAITQUEST_ANON_SALT` secret.  The salt must be protected as a cryptographic secret.
> For a legal "fully anonymous" standard (e.g. GDPR Recital 26), the operator must additionally
> destroy or rotate the salt and evaluate residual quasi-identifiers in the evidence trail.
> See `privacy-and-data-inventory.md` for the full pseudonymisation disclaimer.

## Prerequisites

- Shell access to the host running BaitQuest.
- A fresh database backup (see `backup-and-restore-runbook.md`).
- The `BAITQUEST_DB_PATH` environment variable set to the live database path.

## Step 1 — Dry run (always first)

Always run in dry-run mode before executing. No database changes are made.

```bash
docker exec baitquest-runtime \
  python3 -m runtime.retention --dry-run
```

Example output (purge classes only):

```
BaitQuest retention tool — mode: DRY RUN

  participant_sessions: 142 expired record(s) older than 90 days
  oidc_transactions: 27 consumed/expired record(s) older than 30 days
  invitations: 3 expired/revoked/consumed record(s) older than 365 days

[DRY RUN] No changes made.  Re-run with --confirm to execute.
```

To preview anonymisation candidates for specific participants, add `--anonymise --participant-ids`:

```bash
docker exec baitquest-runtime \
  python3 -m runtime.retention --dry-run --anonymise \
  --participant-ids "pid-abc123,pid-def456"
```

> **Note:** `--anonymise` requires `--participant-ids`. Bulk anonymisation without an explicit
> participant selection is not permitted — the tool will exit with an error if `--participant-ids`
> is omitted when `--anonymise` is used.

## Step 2 — Execute purge (requires --confirm)

Purges expired sessions, OIDC transactions and invitations. **Does not anonymise participants.**

```bash
docker exec baitquest-runtime \
  python3 -m runtime.retention --confirm
```

The tool executes all enabled purge policies in a single transaction. On failure the transaction
is rolled back entirely — no partial deletions occur.

## Step 3 — Participant anonymisation (explicit, separate action)

Participant anonymisation requires the `--anonymise` flag **and** `--participant-ids` in addition
to `--confirm`. It is **never triggered by** `--confirm` alone, and `--anonymise` without
`--participant-ids` is an error — explicit selection is mandatory.

Eligible participants must satisfy **all** of the following:
- Participant status is `inactive` or `excluded` (active participants are excluded).
- Not enrolled in any active campaign (status not `completed` or `archived`).
- No outstanding mission assignments (status not in `completed` or `expired`).

Always dry-run first to confirm scope:

```bash
docker exec baitquest-runtime \
  python3 -m runtime.retention --anonymise --dry-run \
  --participant-ids "pid-abc123,pid-def456"
```

Then execute with explicit confirmation:

```bash
docker exec baitquest-runtime \
  python3 -m runtime.retention --anonymise --confirm \
  --participant-ids "pid-abc123,pid-def456"
```

## Restrict to One Data Class

```bash
docker exec baitquest-runtime \
  python3 -m runtime.retention --confirm --policy participant_sessions

docker exec baitquest-runtime \
  python3 -m runtime.retention --confirm --policy oidc_transactions

docker exec baitquest-runtime \
  python3 -m runtime.retention --confirm --policy invitations
```

Valid policy values: `participant_sessions`, `oidc_transactions`, `invitations`, `participants`.

Note: `--policy participants` only has effect when combined with `--anonymise`.

## Verify the Audit Trail

Every `--confirm` run writes a `retention.executed` event to the audit log:

```bash
curl -H "Authorization: Bearer $BAITQUEST_OPERATOR_API_KEY" \
  "https://<host>/api/operator/audit-log?action=retention.executed"
```

## Participant Anonymisation Notes

- `external_id` is replaced with `anon-<16-hex-chars>` (stable, deterministic).
  Note: deterministic pseudonymisation is not irreversible anonymisation — the mapping
  is reproducible from the original value and the deployment salt.
- `full_name`, `display_alias`, `department`, `business_unit` are set to NULL.
- `email` in `participant_identities` is set to NULL.
- `participant_id` is preserved — assignment and attempt records remain linked.
- Assignment-time snapshots (`participant_dept_snapshot`, `participant_bu_snapshot`) are **not modified**.
- Active participants (`status = 'active'`) are always excluded — only `inactive` or `excluded` participants are eligible.
- Active campaign participants are always excluded, even with `--anonymise --confirm`.
- Participants with outstanding mission assignments (status not `completed` or `expired`) are always excluded.

Running the tool a second time on already-anonymised participants is safe (idempotent).

## Rollback

Retention operations cannot be undone via the tool. Restore from the pre-retention backup:

```bash
# See backup-and-restore-runbook.md for full instructions
python3 - backup.bkp restored.db <<'EOF'
import sys
from pathlib import Path
from runtime.backup_crypto import decrypt_backup, key_from_env
key = key_from_env()
if key is None:
    print('ERROR: BAITQUEST_BACKUP_KEY is not set', file=sys.stderr)
    sys.exit(1)
decrypt_backup(Path(sys.argv[1]), Path(sys.argv[2]), key)
print(f'Restored to {sys.argv[2]}')
EOF
```
