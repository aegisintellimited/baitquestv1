CREATE TABLE IF NOT EXISTS participant_sessions (
    session_id   TEXT PRIMARY KEY,
    participant_id TEXT NOT NULL REFERENCES participants(participant_id),
    created_at   TEXT NOT NULL,
    expires_at   TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    revoked_at   TEXT,
    user_agent   TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_participant ON participant_sessions(participant_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON participant_sessions(expires_at);
