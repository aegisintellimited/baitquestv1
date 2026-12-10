# Configurable Challenge Frequency & Scheduling

BaitQuest supports organisation-level and campaign-level configurable challenge scheduling without editing any `mission.yaml` files.

## Supported Frequencies

Administrators can select any of six calendar-aligned scheduling frequencies:

| Value | Label | Behaviour | Calendar Period Key Format |
|---|---|---|---|
| `hourly` | Hourly | One challenge per calendar hour | `YYYY-MM-DDTHH` (e.g. `2026-06-15T14`) |
| `daily` | Daily | One challenge per calendar day | `YYYY-MM-DD` (e.g. `2026-06-15`) |
| `weekly` | Weekly | One challenge per ISO calendar week (Monday–Sunday) | `YYYY-Www` (e.g. `2026-W25`) |
| `monthly` | Monthly | One challenge per calendar month | `YYYY-MM` (e.g. `2026-06`) |
| `quarterly` | Quarterly | One challenge per calendar quarter (Q1–Q4) | `YYYY-Qn` (e.g. `2026-Q2`) |
| `annually` | Annually | One challenge per calendar year | `YYYY` (e.g. `2026`) |

## Defaults & Permissions

- **Default frequency:** `weekly` (applied automatically by migration `019_add_challenge_frequency.sql` to existing organisations and campaigns).
- **Default timezone:** Uses the organisation's configured IANA timezone (e.g. `Africa/Lagos`, `UTC`, `Europe/London`, `America/New_York`). Campaigns inherit the organisation's timezone and frequency by default and may override either if required.
- **Permissions:** Only authenticated administrators (`requireAdminAuth` with verified TOTP 2FA) can view or modify organisation/campaign scheduling configuration. Players receive read-only schedule metadata in `GET /api/player/me`.

## Period Boundaries & Timezone Handling

- Period boundaries are calculated strictly in the configured IANA timezone using native `Intl.DateTimeFormat` with iterative UTC convergence (`server/scheduler.js`), avoiding external timezone libraries and handling DST transitions, month-end lengths, and leap years accurately.
- **Availability enforcement:**
  - When a campaign launches (or a new participant is enrolled into an active campaign), missions are assigned sequentially to consecutive scheduling periods (`buildScheduleSlots`).
  - The current period's challenge is released immediately (`status = 'released'`), while subsequent challenges are created as `status = 'scheduled'` with `scheduled_release_at` set to the exact UTC instant of each future period boundary.
  - Whenever `GET /api/player/me`, `GET /api/missions`, or `POST /api/missions/:id/attempts` runs, `reconcileDueAssignments` automatically transitions any due `scheduled` assignments (`scheduled_release_at <= now`) to `released`.
  - Players cannot start a future unreleased challenge (`POST /api/missions/:id/attempts` returns HTTP `403` with `code: 'MISSION_NOT_YET_AVAILABLE'` and `available_at`) or fetch its assets early (`GET /api/missions/:id/assets/:assetId` returns HTTP `403`).

## Duplicate-Period Prevention

- Each assignment stores its canonical `period_key` (for example `2026-06-15` or `2026-W25`).
- Database migration `019_add_challenge_frequency.sql` enforces a partial unique index:
  ```sql
  CREATE UNIQUE INDEX IF NOT EXISTS idx_ma_campaign_participant_period
    ON mission_assignments (campaign_id, participant_id, period_key)
    WHERE period_key IS NOT NULL;
  ```
- Combined with `usedPeriodKeys` checks in `buildScheduleSlots`, a participant will never receive two assignments for the same campaign within the same scheduling period.

## Preserving Progress When Frequency Changes

Changing an organisation's or campaign's challenge frequency **never resets user progress**:

- Completed assignments (`status = 'completed'`), released assignments (`status = 'released'`), active/completed attempts, scores, XP ledger entries, badges, and historical analytics snapshots are never deleted or overwritten.
- `recalculateFutureAssignmentsForCampaign` updates **only** future unreleased assignments (`status = 'scheduled' AND attempt_id IS NULL`), recomputing their `scheduled_release_at`, `due_at`, and `period_key` from the current time while skipping any period keys already occupied by released or completed assignments.

## API Endpoints & Admin UI

- **Organisation settings UI:** Admin Console → **Settings → Organisation → Default challenge frequency** (includes active period preview and an optional toggle to apply changes to upcoming unreleased assignments in active campaigns).
- **Campaign UI:** Admin Console → **Campaigns → New campaign** (frequency picker) and **Schedule** button on any draft/active/paused campaign.
- **HTTP API (Admin-only):**
  - `GET /api/operator/schedule-config` — returns organisation frequency, timezone, current period bounds, and metadata for all six supported frequencies.
  - `PATCH /api/operator/schedule-config` — updates organisation default frequency/timezone and optionally reschedules future unreleased assignments across active campaigns (`apply_to_active_campaigns: true`).
  - `POST /api/operator/organisation` & `PATCH /api/operator/organisation` — also accept `challenge_frequency`, `timezone`, `schedule_config`, and `apply_to_active_campaigns`.
  - `POST /api/operator/campaigns` — accepts `challenge_frequency` (defaults to organisation frequency) and `timezone`.
  - `PATCH /api/operator/campaigns/:campaignId/schedule` — updates a single campaign's frequency/timezone and reschedules only future unreleased assignments.

## Extensibility

Both `organisations` and `campaigns` include a `schedule_config_json` column sanitized by `sanitizeScheduleConfig` (`server/scheduler.js`). Future scheduling extensions (such as custom intervals, blackout windows, quiet hours, or custom start-of-week rules) can be persisted in `schedule_config_json` and evaluated in `server/scheduler.js` without altering `mission.yaml` or the mission evaluation engine.
