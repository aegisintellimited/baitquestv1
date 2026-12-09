CREATE TABLE IF NOT EXISTS campaigns (
    campaign_id TEXT PRIMARY KEY,
    organisation_id TEXT NOT NULL REFERENCES organisations(organisation_id),
    name TEXT NOT NULL,
    description TEXT,
    internal_ref TEXT,
    status TEXT NOT NULL DEFAULT 'draft',
    timezone TEXT NOT NULL DEFAULT 'UTC',
    release_weekday INTEGER NOT NULL DEFAULT 3,
    release_hour INTEGER NOT NULL DEFAULT 18,
    release_minute INTEGER NOT NULL DEFAULT 0,
    start_date TEXT,
    end_date TEXT,
    launched_at TEXT,
    paused_at TEXT,
    resumed_at TEXT,
    completed_at TEXT,
    archived_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_campaigns_org ON campaigns(organisation_id);

CREATE INDEX IF NOT EXISTS idx_campaigns_status ON campaigns(status);
