CREATE TABLE IF NOT EXISTS participants (
    participant_id TEXT PRIMARY KEY,
    organisation_id TEXT NOT NULL REFERENCES organisations(organisation_id),
    external_id TEXT NOT NULL,
    display_alias TEXT,
    department TEXT,
    business_unit TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive', 'excluded')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(organisation_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_participants_org ON participants(organisation_id);
CREATE INDEX IF NOT EXISTS idx_participants_org_status ON participants(organisation_id, status);
