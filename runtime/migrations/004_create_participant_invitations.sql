CREATE TABLE IF NOT EXISTS participant_invitations (
    invitation_id TEXT PRIMARY KEY,
    participant_id TEXT NOT NULL REFERENCES participants(participant_id),
    token_hash TEXT NOT NULL UNIQUE,
    email_hash TEXT,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    consumed_at TEXT,
    revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_invitations_participant ON participant_invitations(participant_id);
