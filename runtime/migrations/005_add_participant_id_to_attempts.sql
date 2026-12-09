ALTER TABLE attempts ADD COLUMN participant_id TEXT REFERENCES participants(participant_id);

CREATE INDEX IF NOT EXISTS idx_attempts_participant ON attempts(participant_id);
