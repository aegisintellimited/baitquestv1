CREATE TABLE IF NOT EXISTS campaign_missions (
    cm_id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL REFERENCES campaigns(campaign_id),
    mission_id TEXT NOT NULL,
    mission_version TEXT NOT NULL,
    position INTEGER NOT NULL,
    added_at TEXT NOT NULL,
    UNIQUE(campaign_id, position),
    UNIQUE(campaign_id, mission_id)
);

CREATE INDEX IF NOT EXISTS idx_cm_campaign ON campaign_missions(campaign_id);
