-- Add participant organisational attribute snapshots to mission_assignments.
-- Captured at assignment-generation time so departmental analytics remain
-- stable even if a participant's department or business_unit is later updated.

ALTER TABLE mission_assignments ADD COLUMN participant_dept_snapshot TEXT;
ALTER TABLE mission_assignments ADD COLUMN participant_bu_snapshot TEXT;
