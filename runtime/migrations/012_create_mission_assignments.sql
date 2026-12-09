CREATE TABLE IF NOT EXISTS mission_assignments (
    assignment_id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL REFERENCES campaigns(campaign_id),
    participant_id TEXT NOT NULL REFERENCES participants(participant_id),
    mission_id TEXT NOT NULL,
    mission_version TEXT NOT NULL,
    position INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'scheduled',
    scheduled_release_at TEXT NOT NULL,
    released_at TEXT,
    due_at TEXT,
    attempt_id TEXT REFERENCES attempts(attempt_id),
    completed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(campaign_id, participant_id, mission_id)
);

CREATE INDEX IF NOT EXISTS idx_ma_campaign ON mission_assignments(campaign_id);

CREATE INDEX IF NOT EXISTS idx_ma_participant ON mission_assignments(participant_id);

CREATE INDEX IF NOT EXISTS idx_ma_release ON mission_assignments(scheduled_release_at);

CREATE INDEX IF NOT EXISTS idx_ma_status ON mission_assignments(status);
