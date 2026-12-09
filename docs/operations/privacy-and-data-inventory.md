# BaitQuest Privacy and Data Inventory

## Personal Data Fields

| Table | Column | Classification | Notes |
|---|---|---|---|
| `participants` | `external_id` | PII — identifier | Operator-supplied employee ID |
| `participants` | `full_name` | PII — direct identifier | Optional; NULL after anonymisation |
| `participants` | `display_alias` | PII — pseudonym | Optional; NULL after anonymisation |
| `participants` | `department` | PII — quasi-identifier | NULL after anonymisation |
| `participants` | `business_unit` | PII — quasi-identifier | NULL after anonymisation |
| `participant_identities` | `email` | PII — direct identifier | NULL after anonymisation |
| `participant_identities` | `subject` | PII — pseudonym | Stable hash after anonymisation |
| `participant_sessions` | `session_id` | PII — session token | Purged after retention period |
| `oidc_transactions` | `nonce`, `state` | PII — ephemeral token | Purged after retention period |

## Assignment-Time Snapshots (Retained for Audit Integrity)

| Table | Column | Notes |
|---|---|---|
| `mission_assignments` | `participant_dept_snapshot` | Captured at assignment time; never modified by retention |
| `mission_assignments` | `participant_bu_snapshot` | Captured at assignment time; never modified by retention |

These snapshots are part of the campaign evidence trail and are **not** subject to anonymisation.

## Retention Policies

| Data Class | Retention | Action |
|---|---|---|
| `participant_sessions` | 90 days after expiry | Hard delete |
| `oidc_transactions` | 30 days after consumed/expiry | Hard delete |
| `invitations` | 365 days after consumed/revoked/expiry | Hard delete |
| `attempts` | Indefinite | No automatic action |
| `participants` | Indefinite | Anonymise PII on request |

Policies are stored in the `retention_policies` table and can be updated by an operator.

## Data Not Collected

- No credit card, bank, or payment data.
- No precise location data.
- No biometrics.
- No communications content beyond phishing simulation responses.

## Lawful Basis (Operator Responsibility)

BaitQuest is an operator-deployed tool. The deploying organisation is the data controller and must ensure an appropriate lawful basis (e.g. legitimate interest, employee consent policy) exists before deploying campaigns to participants.

## Pseudonymisation Disclaimer

The participant anonymisation feature replaces PII (names, email, identifiers) with stable SHA-256 derived tokens of the form `anon-<16hex>`. These tokens are **pseudonyms, not true anonyms**:

- Pseudonymisation is reversible by anyone who holds both the original value and the BAITQUEST_ANON_SALT secret.
- If the salt is compromised, all pseudonymised records could be re-linked to real identities.
- Operators must treat the `BAITQUEST_ANON_SALT` secret with the same care as encryption keys.
- For genuine anonymisation under GDPR or equivalent regulation, operators must additionally ensure:
  - The salt is destroyed (or rotated and all pseudonymised records re-processed) after the re-identification risk window closes.
  - Assignment snapshot columns (`participant_dept_snapshot`, `participant_bu_snapshot`) are considered separately, as they are retained in the evidence trail and may remain quasi-identifiable.
- BaitQuest pseudonymisation is designed to reduce re-identification risk during normal operations, not to satisfy a legal "fully anonymous" standard without further operator controls.
