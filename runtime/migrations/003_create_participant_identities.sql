CREATE TABLE IF NOT EXISTS participant_identities (
    identity_id TEXT PRIMARY KEY,
    participant_id TEXT NOT NULL REFERENCES participants(participant_id),
    provider TEXT NOT NULL,
    issuer TEXT NOT NULL,
    subject TEXT NOT NULL,
    email TEXT,
    created_at TEXT NOT NULL,
    last_authenticated_at TEXT NOT NULL,
    UNIQUE(provider, issuer, subject)
);

CREATE INDEX IF NOT EXISTS idx_identities_participant ON participant_identities(participant_id);
