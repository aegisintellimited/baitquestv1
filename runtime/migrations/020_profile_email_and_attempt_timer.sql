-- Migration 020: Optional participant email visibility and server-authoritative attempt countdown timer

ALTER TABLE participants ADD COLUMN email TEXT;

ALTER TABLE attempts ADD COLUMN time_limit_seconds INTEGER;
ALTER TABLE attempts ADD COLUMN expires_at TEXT;
ALTER TABLE attempts ADD COLUMN timed_out INTEGER NOT NULL DEFAULT 0;
