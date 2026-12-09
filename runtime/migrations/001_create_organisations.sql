CREATE TABLE IF NOT EXISTS organisations (
    organisation_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    domain_whitelist TEXT,
    compliance_notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
