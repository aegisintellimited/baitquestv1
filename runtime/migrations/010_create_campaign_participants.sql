CREATE TABLE IF NOT EXISTS campaign_participants (
    cp_id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL REFERENCES campaigns(campaign_id),
    participant_id TEXT NOT NULL REFERENCES participants(participant_id),
    added_at TEXT NOT NULL,
    removed_at TEXT,
    UNIQUE(campaign_id, participant_id)
);

CREATE INDEX IF NOT EXISTS idx_cp_campaign ON campaign_participants(campaign_id);

CREATE INDEX IF NOT EXISTS idx_cp_participant ON campaign_participants(participant_id);
