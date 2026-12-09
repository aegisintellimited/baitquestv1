"""Tests for migration 014 — independent column backfill behaviour."""
from __future__ import annotations
import datetime
import unittest
import uuid

from runtime.tests.support import IsolatedRuntime


class Migration014SnapshotTests(unittest.TestCase):
    """Verify migration 014 backfills each snapshot column independently."""

    def setUp(self):
        self.rt = IsolatedRuntime()
        self.storage = self.rt.service.storage
        org = self.storage.create_organisation(name="TestOrg")
        self.org_id = org["organisation_id"]

    def tearDown(self):
        self.rt.cleanup()

    def _get_snapshots(self, assignment_id):
        with self.storage._lock, self.storage._get_connection() as conn:
            row = conn.execute(
                "SELECT participant_dept_snapshot, participant_bu_snapshot FROM mission_assignments WHERE assignment_id=?",
                (assignment_id,)
            ).fetchone()
            return dict(row) if row else None

    def _run_backfill(self):
        """Simulate migration 014 backfill logic (two independent UPDATEs)."""
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute("""
                UPDATE mission_assignments
                SET participant_dept_snapshot = (
                    SELECT p.department FROM participants p WHERE p.participant_id = mission_assignments.participant_id
                )
                WHERE participant_dept_snapshot IS NULL
            """)
            conn.execute("""
                UPDATE mission_assignments
                SET participant_bu_snapshot = (
                    SELECT p.business_unit FROM participants p WHERE p.participant_id = mission_assignments.participant_id
                )
                WHERE participant_bu_snapshot IS NULL
            """)

    def _create_assignment_with_snapshots(self, dept_snap, bu_snap, participant_dept="CurrentDept", participant_bu="CurrentBU"):
        """Create participant + campaign + assignment row, then directly set snapshot values."""
        ext_id = f"EMP-{uuid.uuid4().hex[:8]}"
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id=ext_id,
            department=participant_dept,
            business_unit=participant_bu,
        )
        campaign = self.storage.create_campaign(
            organisation_id=self.org_id,
            name=f"TestCampaign-{uuid.uuid4().hex[:6]}",
            start_date="2026-01-01",
        )
        assignment_id = str(uuid.uuid4())
        now = datetime.datetime.now(datetime.timezone.utc).isoformat()
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute(
                """INSERT INTO mission_assignments
                   (assignment_id, campaign_id, participant_id, mission_id, mission_version,
                    position, status, scheduled_release_at, created_at, updated_at,
                    participant_dept_snapshot, participant_bu_snapshot)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                (assignment_id, campaign["campaign_id"], p["participant_id"],
                 "test-mission", "1.0.0", 1, "scheduled", now, now, now,
                 dept_snap, bu_snap),
            )
        return assignment_id, p

    def test_both_null_both_backfilled(self):
        assignment_id, _ = self._create_assignment_with_snapshots(None, None, "Engineering", "EMEA")
        self._run_backfill()
        snaps = self._get_snapshots(assignment_id)
        self.assertEqual(snaps["participant_dept_snapshot"], "Engineering")
        self.assertEqual(snaps["participant_bu_snapshot"], "EMEA")

    def test_dept_populated_bu_null_only_bu_backfilled(self):
        assignment_id, _ = self._create_assignment_with_snapshots("Marketing", None, "Finance", "APAC")
        self._run_backfill()
        snaps = self._get_snapshots(assignment_id)
        self.assertEqual(snaps["participant_dept_snapshot"], "Marketing")  # must not be overwritten
        self.assertEqual(snaps["participant_bu_snapshot"], "APAC")         # backfilled from profile

    def test_bu_populated_dept_null_only_dept_backfilled(self):
        assignment_id, _ = self._create_assignment_with_snapshots(None, "EMEA", "Sales", "APAC")
        self._run_backfill()
        snaps = self._get_snapshots(assignment_id)
        self.assertEqual(snaps["participant_dept_snapshot"], "Sales")  # backfilled from profile
        self.assertEqual(snaps["participant_bu_snapshot"], "EMEA")     # must not be overwritten

    def test_both_populated_neither_changed(self):
        assignment_id, _ = self._create_assignment_with_snapshots("OrigDept", "OrigBU", "NewDept", "NewBU")
        self._run_backfill()
        snaps = self._get_snapshots(assignment_id)
        self.assertEqual(snaps["participant_dept_snapshot"], "OrigDept")
        self.assertEqual(snaps["participant_bu_snapshot"], "OrigBU")

    def test_participant_dept_null_snapshot_stays_null(self):
        assignment_id, _ = self._create_assignment_with_snapshots(None, None, None, None)
        self._run_backfill()
        snaps = self._get_snapshots(assignment_id)
        self.assertIsNone(snaps["participant_dept_snapshot"])
        self.assertIsNone(snaps["participant_bu_snapshot"])

    def test_idempotent_second_run_no_change(self):
        assignment_id, _ = self._create_assignment_with_snapshots("Dept1", "BU1", "NewDept", "NewBU")
        self._run_backfill()
        self._run_backfill()  # second run must not change anything
        snaps = self._get_snapshots(assignment_id)
        self.assertEqual(snaps["participant_dept_snapshot"], "Dept1")
        self.assertEqual(snaps["participant_bu_snapshot"], "BU1")


class Migration014IntegrationTests(unittest.TestCase):
    """Integration tests that exercise the actual migration 014 SQL file via the runner.

    These tests verify that runtime/migrations/014_backfill_assignment_org_snapshots.sql
    is correctly discovered and executed by _run_migrations(), not that a copy of the
    SQL in Python works correctly.
    """

    def setUp(self):
        self.rt = IsolatedRuntime()
        self.storage = self.rt.service.storage
        org = self.storage.create_organisation(name="MigIntegOrg")
        self.org_id = org["organisation_id"]

    def tearDown(self):
        self.rt.cleanup()

    def _reset_migration_014_record(self):
        """Remove migration 014's schema_migrations record so it will be re-run."""
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute("DELETE FROM schema_migrations WHERE version = 14")

    def _null_all_snapshots(self):
        """Set all snapshot columns to NULL to simulate pre-013 state."""
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute(
                "UPDATE mission_assignments SET participant_dept_snapshot=NULL, participant_bu_snapshot=NULL"
            )

    def _set_snapshots_for_participant(self, participant_id, dept_snap, bu_snap):
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute(
                "UPDATE mission_assignments SET participant_dept_snapshot=?, participant_bu_snapshot=? WHERE participant_id=?",
                (dept_snap, bu_snap, participant_id),
            )

    def _get_snapshots_for_participant(self, participant_id):
        with self.storage._lock, self.storage._get_connection() as conn:
            row = conn.execute(
                "SELECT participant_dept_snapshot, participant_bu_snapshot FROM mission_assignments WHERE participant_id=?",
                (participant_id,),
            ).fetchone()
        return dict(row) if row else None

    def _create_participant_with_assignment(self, external_id, department, business_unit):
        """Create a participant and directly insert an assignment row for it.

        Assignments are normally generated at campaign launch; here we insert
        directly so the test exercises migration 014 without requiring a full
        campaign lifecycle (mission discovery, launch, scheduler).
        """
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id=external_id,
            department=department,
            business_unit=business_unit,
        )
        campaign = self.storage.create_campaign(
            organisation_id=self.org_id,
            name=f"IntegCampaign-{external_id}",
            start_date="2026-01-01",
        )
        assignment_id = str(uuid.uuid4())
        now = datetime.datetime.now(datetime.timezone.utc).isoformat()
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute(
                """INSERT INTO mission_assignments
                   (assignment_id, campaign_id, participant_id, mission_id, mission_version,
                    position, status, scheduled_release_at, created_at, updated_at,
                    participant_dept_snapshot, participant_bu_snapshot)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                (assignment_id, campaign["campaign_id"], p["participant_id"],
                 "integ-mission", "1.0.0", 1, "scheduled", now, now, now,
                 department, business_unit),
            )
        return p

    def test_migration_014_file_is_discovered_by_runner(self):
        """Migration 014 SQL file must be discovered and recorded as applied after _run_migrations."""
        self._reset_migration_014_record()
        self._null_all_snapshots()
        self.storage._run_migrations()
        with self.storage._lock, self.storage._get_connection() as conn:
            row = conn.execute(
                "SELECT version, description FROM schema_migrations WHERE version = 14"
            ).fetchone()
        self.assertIsNotNone(row, "migration 014 should be recorded in schema_migrations")
        self.assertIn("backfill", row["description"].lower())

    def test_actual_migration_backfills_both_null_columns(self):
        """When both snapshot columns are NULL the actual migration file populates both."""
        p = self._create_participant_with_assignment("INTEG001", "Engineering", "EMEA")
        self._null_all_snapshots()
        self._reset_migration_014_record()
        self.storage._run_migrations()
        snaps = self._get_snapshots_for_participant(p["participant_id"])
        self.assertEqual(snaps["participant_dept_snapshot"], "Engineering")
        self.assertEqual(snaps["participant_bu_snapshot"], "EMEA")

    def test_actual_migration_preserves_existing_dept_when_bu_is_null(self):
        """When dept snapshot exists but bu is NULL, migration only fills bu."""
        p = self._create_participant_with_assignment("INTEG002", "Finance", "APAC")
        # Set dept snapshot to a historical value; leave bu NULL
        self._set_snapshots_for_participant(p["participant_id"], "Marketing", None)
        self._reset_migration_014_record()
        self.storage._run_migrations()
        snaps = self._get_snapshots_for_participant(p["participant_id"])
        self.assertEqual(snaps["participant_dept_snapshot"], "Marketing",
                         "dept_snapshot must not be overwritten")
        self.assertEqual(snaps["participant_bu_snapshot"], "APAC",
                         "bu_snapshot must be backfilled from profile")

    def test_actual_migration_preserves_existing_bu_when_dept_is_null(self):
        """When bu snapshot exists but dept is NULL, migration only fills dept."""
        p = self._create_participant_with_assignment("INTEG003", "Sales", "NA")
        self._set_snapshots_for_participant(p["participant_id"], None, "OrigBU")
        self._reset_migration_014_record()
        self.storage._run_migrations()
        snaps = self._get_snapshots_for_participant(p["participant_id"])
        self.assertEqual(snaps["participant_dept_snapshot"], "Sales",
                         "dept_snapshot must be backfilled from profile")
        self.assertEqual(snaps["participant_bu_snapshot"], "OrigBU",
                         "bu_snapshot must not be overwritten")

    def test_actual_migration_does_not_overwrite_both_populated_snapshots(self):
        """When both snapshot columns are already populated, migration leaves them unchanged."""
        p = self._create_participant_with_assignment("INTEG004", "NewDept", "NewBU")
        self._set_snapshots_for_participant(p["participant_id"], "OrigDept", "OrigBU")
        self._reset_migration_014_record()
        self.storage._run_migrations()
        snaps = self._get_snapshots_for_participant(p["participant_id"])
        self.assertEqual(snaps["participant_dept_snapshot"], "OrigDept")
        self.assertEqual(snaps["participant_bu_snapshot"], "OrigBU")

    def test_actual_migration_leaves_null_when_profile_field_is_null(self):
        """If participant profile has NULL department/bu, the snapshot stays NULL after migration."""
        p = self._create_participant_with_assignment("INTEG005", None, None)
        self._null_all_snapshots()
        self._reset_migration_014_record()
        self.storage._run_migrations()
        snaps = self._get_snapshots_for_participant(p["participant_id"])
        self.assertIsNone(snaps["participant_dept_snapshot"])
        self.assertIsNone(snaps["participant_bu_snapshot"])

    def test_running_migrations_again_is_idempotent(self):
        """Running _run_migrations twice does not alter already-correct snapshots."""
        p = self._create_participant_with_assignment("INTEG006", "Stable", "NA")
        # First run (or migrations already applied at IsolatedRuntime init)
        self.storage._run_migrations()
        snaps_after_first = self._get_snapshots_for_participant(p["participant_id"])
        # Second run must be a no-op for 014
        self.storage._run_migrations()
        snaps_after_second = self._get_snapshots_for_participant(p["participant_id"])
        self.assertEqual(snaps_after_first, snaps_after_second)


if __name__ == "__main__":
    unittest.main()
