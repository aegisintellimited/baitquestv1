# Analytics and Reporting

Operator guide for BaitQuest campaign analytics (AEG-395).

## Overview

Every active or completed campaign exposes read-only analytics endpoints under `/api/operator/campaigns/{campaign_id}/analytics/`. All endpoints require the operator `Authorization: Bearer <key>` header.

## Metrics definitions

| Metric | Definition |
|--------|-----------|
| **Enrolled** | Active participants registered in the campaign (not removed) |
| **Released** | Assignments with status `available`, `in_progress`, `completed`, or `expired` |
| **Participating** | Distinct enrolled participants who submitted ≥1 interaction in any campaign-linked attempt |
| **Completed** | Assignments with status `completed` (attempt marked complete) |
| **Participation rate** | `participating / enrolled × 100` (0 if no enrolled participants) |
| **Completion rate** | `completed / released × 100` (0 if no released assignments) |
| **Avg normalised score** | Mean `normalized_score` from completed assignments (null if no completions) |

## Endpoints

### Executive summary

```
GET /api/operator/campaigns/{campaign_id}/analytics/summary
```

Returns a single JSON object with all headline metrics.

### Mission-level insights

```
GET /api/operator/campaigns/{campaign_id}/analytics/missions
```

Returns `{"missions": [...]}` — one row per campaign mission with `assigned`, `started`, `completed`, `participation_rate`, `completion_rate`, `avg_normalized_score`.

### Departmental breakdown

```
GET /api/operator/campaigns/{campaign_id}/analytics/departments
```

Returns `{"departments": [...]}` grouped by `participant_dept_snapshot`. Participants with no department appear as `"Unspecified"`.

### Business unit breakdown

```
GET /api/operator/campaigns/{campaign_id}/analytics/business-units
```

Returns `{"business_units": [...]}` grouped by `participant_bu_snapshot`.

### Participant records

```
GET /api/operator/campaigns/{campaign_id}/analytics/participants?page=1&page_size=50
```

Paginated list. Each record includes `participant_id`, `external_id`, `full_name`, `department`, `business_unit`, and an `assignments` array.

### Individual participant detail

```
GET /api/operator/campaigns/{campaign_id}/analytics/participants/{participant_id}
```

Full assignment history for one participant within the campaign.

### Interaction analytics (per mission)

```
GET /api/operator/campaigns/{campaign_id}/analytics/missions/{mission_id}/interactions
```

Error rate per interaction derived from submissions in the campaign.

## CSV exports

All exports are UTF-8 with BOM for Excel compatibility. Fields starting with `=`, `+`, `-`, `@`, tab, or carriage return are prefixed with `'` to prevent formula injection.

| Endpoint | Contents |
|----------|----------|
| `GET /campaigns/{id}/exports/summary.csv` | Single-row executive summary |
| `GET /campaigns/{id}/exports/departments.csv` | Department breakdown |
| `GET /campaigns/{id}/exports/business-units.csv` | Business unit breakdown |
| `GET /campaigns/{id}/exports/missions.csv` | Mission breakdown |
| `GET /campaigns/{id}/exports/participants.csv` | Full participant × assignment records (operator-confidential) |

## Historical attribution and current profile

Every `mission_assignments` row carries two snapshot columns (`participant_dept_snapshot`, `participant_bu_snapshot`) that record the participant's department and business unit **at the moment assignments were generated** (migration 013). These values are immutable after generation and are used for all departmental/BU analytics so that reports remain stable even when a participant transfers between teams mid-campaign.

The participant records API and CSV export expose both:

| Field | Source | Meaning |
|-------|--------|---------|
| `dept_snapshot` | `mission_assignments.participant_dept_snapshot` | Department at assignment-generation time |
| `bu_snapshot` | `mission_assignments.participant_bu_snapshot` | Business unit at assignment-generation time |
| `current_department` | `participants.department` | Participant's current department profile |
| `current_business_unit` | `participants.business_unit` | Participant's current business unit profile |

When a snapshot is `NULL` (assignments created before migration 013 that were not backfilled), the exported CSV shows **"Historical attribution unavailable"** rather than silently substituting the current profile. This prevents misleading historical analysis.

### Migration 014 — best-effort backfill

Migration 014 backfills `participant_dept_snapshot` and `participant_bu_snapshot` for assignments created before migration 013. It updates each column **independently** — an existing non-NULL value is never overwritten. Values are taken from the participant's profile at migration run time and are approximate historical reconstructions, not verified truth.

## Data integrity

- Departmental analytics use `participant_dept_snapshot` / `participant_bu_snapshot` columns on `mission_assignments`, captured at assignment generation time (migration 013). Analytics are stable even if a participant's profile is updated mid-campaign.
- All rate calculations guard against division by zero.

## Metric denominators

| Metric | Numerator | Denominator |
|--------|-----------|-------------|
| `participation_rate` | `total_participating` (distinct participants with ≥1 submission) | `total_enrolled` (active campaign participants) |
| `completion_rate` | `total_completed` (assignments in `completed` state) | `total_released` (assignments in `available`/`in_progress`/`completed`/`expired`) |
| `participant_participation_rate` (dept/BU) | `participating_participants` | `assigned_participants` for that dept/BU |
| `assignment_completion_rate` (dept/BU) | `completed_missions` | `assigned_missions` for that dept/BU |

## Admin UI

The analytics tab is available within the campaign detail view in the admin interface at `/admin/`. Select a campaign → click **Analytics** tab to view Summary, Missions, Departments, Business Units, or Participants sub-tabs. Export buttons are always visible at the bottom of the Analytics tab.
