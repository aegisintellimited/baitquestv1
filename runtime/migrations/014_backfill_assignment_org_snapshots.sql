-- Best-effort backfill of organisational snapshots for assignments created before
-- migration 013 added these columns. Each column is updated independently so that
-- an existing non-NULL value is never overwritten.
--
-- WARNING: Values are taken from participant profiles at migration time and are an
-- approximation, not verified historical truth. Assignments generated after
-- migration 013 already capture snapshots at assignment-generation time and are
-- immutable.

UPDATE mission_assignments
SET participant_dept_snapshot = (
    SELECT p.department
    FROM participants p
    WHERE p.participant_id = mission_assignments.participant_id
)
WHERE participant_dept_snapshot IS NULL;

UPDATE mission_assignments
SET participant_bu_snapshot = (
    SELECT p.business_unit
    FROM participants p
    WHERE p.participant_id = mission_assignments.participant_id
)
WHERE participant_bu_snapshot IS NULL;
