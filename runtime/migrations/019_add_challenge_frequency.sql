-- Migration 019: Configurable challenge frequency and timezone-aware scheduling periods
-- Extends existing organisations, campaigns, and mission_assignments tables without
-- disrupting historical attempts, completion records, scores, or progression.

ALTER TABLE organisations ADD COLUMN challenge_frequency TEXT NOT NULL DEFAULT 'weekly'
  CHECK (challenge_frequency IN ('hourly', 'daily', 'weekly', 'monthly', 'quarterly', 'annually'));

ALTER TABLE organisations ADD COLUMN schedule_config_json TEXT;

ALTER TABLE organisations ADD COLUMN schedule_updated_at TEXT;

ALTER TABLE campaigns ADD COLUMN challenge_frequency TEXT NOT NULL DEFAULT 'weekly'
  CHECK (challenge_frequency IN ('hourly', 'daily', 'weekly', 'monthly', 'quarterly', 'annually'));

ALTER TABLE campaigns ADD COLUMN schedule_config_json TEXT;

ALTER TABLE mission_assignments ADD COLUMN period_key TEXT;

-- Prevent duplicate challenge assignments for the same participant within the same
-- campaign scheduling period while leaving legacy NULL rows untouched.
CREATE UNIQUE INDEX IF NOT EXISTS idx_ma_campaign_participant_period
  ON mission_assignments(campaign_id, participant_id, period_key)
  WHERE period_key IS NOT NULL;
