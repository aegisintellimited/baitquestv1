-- Seasons, weekly schedule allocations, idempotent XP ledger, badges, and attempt mode separation

ALTER TABLE attempts ADD COLUMN mode TEXT NOT NULL DEFAULT 'official' CHECK(mode IN ('official', 'practice'));
ALTER TABLE attempts ADD COLUMN campaign_id TEXT REFERENCES campaigns(campaign_id);
ALTER TABLE attempts ADD COLUMN season_id TEXT;

CREATE INDEX IF NOT EXISTS idx_attempts_mode ON attempts(mode);
CREATE INDEX IF NOT EXISTS idx_attempts_campaign ON attempts(campaign_id);

CREATE TABLE IF NOT EXISTS seasons (
    season_id       TEXT PRIMARY KEY,
    organisation_id TEXT NOT NULL REFERENCES organisations(organisation_id),
    name            TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('draft', 'active', 'completed', 'archived')),
    timezone        TEXT NOT NULL DEFAULT 'UTC',
    release_weekday INTEGER NOT NULL DEFAULT 3,
    release_hour    INTEGER NOT NULL DEFAULT 18,
    release_minute  INTEGER NOT NULL DEFAULT 0,
    started_at      TEXT NOT NULL,
    ended_at        TEXT,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_seasons_org ON seasons(organisation_id);

CREATE TABLE IF NOT EXISTS season_allocations (
    allocation_id      TEXT PRIMARY KEY,
    season_id          TEXT NOT NULL REFERENCES seasons(season_id) ON DELETE CASCADE,
    week_number        INTEGER NOT NULL,
    mission_id         TEXT NOT NULL,
    mission_version    TEXT NOT NULL,
    scheduled_start_at TEXT NOT NULL,
    scheduled_end_at   TEXT NOT NULL,
    UNIQUE(season_id, week_number),
    UNIQUE(season_id, mission_id)
);

CREATE TABLE IF NOT EXISTS xp_ledger (
    entry_id       TEXT PRIMARY KEY,
    participant_id TEXT NOT NULL REFERENCES participants(participant_id) ON DELETE CASCADE,
    season_id      TEXT,
    event_key      TEXT NOT NULL UNIQUE,
    reason         TEXT NOT NULL,
    xp_delta       INTEGER NOT NULL,
    rule_version   TEXT NOT NULL DEFAULT '1.0',
    created_at     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_xp_ledger_participant ON xp_ledger(participant_id);

CREATE TABLE IF NOT EXISTS player_badges (
    award_id       TEXT PRIMARY KEY,
    participant_id TEXT NOT NULL REFERENCES participants(participant_id) ON DELETE CASCADE,
    badge_id       TEXT NOT NULL,
    season_id      TEXT,
    award_key      TEXT NOT NULL UNIQUE,
    xp_awarded     INTEGER NOT NULL DEFAULT 0,
    awarded_at     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_player_badges_participant ON player_badges(participant_id);
