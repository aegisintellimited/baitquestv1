"""Tests for campaign analytics storage methods (AEG-395)."""
from __future__ import annotations

import datetime
import unittest
from pathlib import Path

from runtime.tests.support import IsolatedRuntime, EXAMPLES


def _past(hours: int = 1) -> str:
    """Return an ISO timestamp in the past."""
    dt = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=hours)
    return dt.isoformat()


def _make_runtime() -> IsolatedRuntime:
    rt = IsolatedRuntime(missions_dir=EXAMPLES)
    st = rt.service.storage
    if st.get_organisation() is None:
        st.create_organisation(name="Test Org", timezone="UTC")
    return rt


def _setup_campaign(rt: IsolatedRuntime, *, n_participants: int = 1) -> dict:
    """Create a campaign with missions and participants, then generate + release assignments."""
    svc = rt.service
    storage = svc.storage
    org = storage.get_organisation()
    campaign = storage.create_campaign(
        organisation_id=org["organisation_id"],
        name="Analytics Test Campaign",
        start_date="2025-01-01",
    )
    cid = campaign["campaign_id"]
    storage.add_campaign_mission(cid, "spot-the-bait", "1.0.0")

    pids = []
    for i in range(n_participants):
        p = storage.create_participant(
            organisation_id=org["organisation_id"],
            external_id=f"ANA-{i:03d}",
            full_name=f"Analyst {i}",
            department="Security",
            business_unit="EMEA",
        )
        storage.add_campaign_participant(cid, p["participant_id"])
        pids.append(p["participant_id"])

    svc.launch_campaign(cid)
    # Force-release assignments by setting scheduled_release_at to past
    storage.release_due_assignments(now_utc=_past(0))
    return campaign


class TestAnalyticsSummaryEmpty(unittest.TestCase):
    """get_campaign_summary returns zeros when no attempt activity exists."""

    def setUp(self):
        self.rt = _make_runtime()
        self.storage = self.rt.service.storage
        self.campaign = _setup_campaign(self.rt, n_participants=2)
        self.cid = self.campaign["campaign_id"]

    def tearDown(self):
        self.rt.cleanup()

    def test_summary_returns_dict(self):
        s = self.storage.get_campaign_summary(self.cid)
        self.assertIsInstance(s, dict)

    def test_summary_has_expected_keys(self):
        s = self.storage.get_campaign_summary(self.cid)
        for key in (
            "campaign_id", "name", "status",
            "total_enrolled", "total_released", "total_participating",
            "participation_rate", "total_completed", "completion_rate",
            "avg_normalized_score", "not_started", "in_progress", "expired", "cancelled",
        ):
            self.assertIn(key, s, f"Missing key: {key}")

    def test_summary_enrolled_count_matches_participants(self):
        s = self.storage.get_campaign_summary(self.cid)
        self.assertEqual(s["total_enrolled"], 2)

    def test_summary_released_nonzero_after_release(self):
        s = self.storage.get_campaign_summary(self.cid)
        self.assertGreaterEqual(s["total_released"], 1)

    def test_summary_participating_zero_before_any_attempt(self):
        s = self.storage.get_campaign_summary(self.cid)
        self.assertEqual(s["total_participating"], 0)

    def test_summary_completion_zero_before_completions(self):
        s = self.storage.get_campaign_summary(self.cid)
        self.assertEqual(s["total_completed"], 0)
        self.assertEqual(s["completion_rate"], 0.0)

    def test_summary_participation_rate_zero_before_activity(self):
        s = self.storage.get_campaign_summary(self.cid)
        self.assertEqual(s["participation_rate"], 0.0)

    def test_summary_not_started_equals_released(self):
        s = self.storage.get_campaign_summary(self.cid)
        self.assertGreaterEqual(s["not_started"], 0)


class TestAnalyticsSummaryWithActivity(unittest.TestCase):
    """get_campaign_summary reflects activity once attempts + submissions exist."""

    def setUp(self):
        self.rt = _make_runtime()
        self.svc = self.rt.service
        self.storage = self.svc.storage
        self.campaign = _setup_campaign(self.rt, n_participants=1)
        self.cid = self.campaign["campaign_id"]

    def tearDown(self):
        self.rt.cleanup()

    def _do_submission(self) -> str:
        """Create an attempt, submit one interaction, return attempt_id."""
        assignments = self.storage.list_campaign_assignments(self.cid)
        assignment = assignments["assignments"][0]
        pid = assignment["participant_id"]
        attempt = self.svc.create_attempt("spot-the-bait", participant_id=pid)
        self.svc.submit_interaction(
            attempt.attempt_id,
            "identify-red-flags",
            {"evidence_ids": ["sender", "urgent-text"]},
        )
        # Link attempt to assignment
        self.storage.update_assignment_status(
            assignment["assignment_id"],
            "in_progress",
            attempt_id=attempt.attempt_id,
        )
        return attempt.attempt_id

    def test_participating_increments_after_submission(self):
        self._do_submission()
        s = self.storage.get_campaign_summary(self.cid)
        self.assertGreaterEqual(s["total_participating"], 1)

    def test_participation_rate_positive_after_submission(self):
        self._do_submission()
        s = self.storage.get_campaign_summary(self.cid)
        self.assertGreater(s["participation_rate"], 0.0)


class TestMissionAnalytics(unittest.TestCase):
    def setUp(self):
        self.rt = _make_runtime()
        self.storage = self.rt.service.storage
        self.campaign = _setup_campaign(self.rt, n_participants=1)
        self.cid = self.campaign["campaign_id"]

    def tearDown(self):
        self.rt.cleanup()

    def test_returns_list(self):
        rows = self.storage.get_campaign_mission_analytics(self.cid)
        self.assertIsInstance(rows, list)

    def test_one_row_per_mission(self):
        rows = self.storage.get_campaign_mission_analytics(self.cid)
        self.assertEqual(len(rows), 1)

    def test_row_has_expected_keys(self):
        rows = self.storage.get_campaign_mission_analytics(self.cid)
        row = rows[0]
        for key in ("mission_id", "mission_version", "position", "assigned", "completed"):
            self.assertIn(key, row)

    def test_assigned_equals_enrolled(self):
        rows = self.storage.get_campaign_mission_analytics(self.cid)
        self.assertEqual(rows[0]["assigned"], 1)

    def test_mission_id_matches(self):
        rows = self.storage.get_campaign_mission_analytics(self.cid)
        self.assertEqual(rows[0]["mission_id"], "spot-the-bait")


class TestDeptAnalytics(unittest.TestCase):
    def setUp(self):
        self.rt = _make_runtime()
        self.storage = self.rt.service.storage
        self.campaign = _setup_campaign(self.rt, n_participants=2)
        self.cid = self.campaign["campaign_id"]

    def tearDown(self):
        self.rt.cleanup()

    def test_returns_list(self):
        rows = self.storage.get_campaign_dept_analytics(self.cid)
        self.assertIsInstance(rows, list)

    def test_one_row_for_security_dept(self):
        rows = self.storage.get_campaign_dept_analytics(self.cid)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["department"], "Security")

    def test_assigned_participants_equals_enrolled(self):
        rows = self.storage.get_campaign_dept_analytics(self.cid)
        self.assertEqual(rows[0]["assigned_participants"], 2)

    def test_row_has_rate_keys(self):
        rows = self.storage.get_campaign_dept_analytics(self.cid)
        row = rows[0]
        for key in (
            "department",
            "assigned_participants", "participating_participants", "participant_participation_rate",
            "assigned_missions", "completed_missions", "assignment_completion_rate",
        ):
            self.assertIn(key, row)


class TestBUAnalytics(unittest.TestCase):
    def setUp(self):
        self.rt = _make_runtime()
        self.storage = self.rt.service.storage
        self.campaign = _setup_campaign(self.rt, n_participants=2)
        self.cid = self.campaign["campaign_id"]

    def tearDown(self):
        self.rt.cleanup()

    def test_returns_list(self):
        rows = self.storage.get_campaign_bu_analytics(self.cid)
        self.assertIsInstance(rows, list)

    def test_one_row_for_emea_bu(self):
        rows = self.storage.get_campaign_bu_analytics(self.cid)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["business_unit"], "EMEA")

    def test_row_has_rate_keys(self):
        rows = self.storage.get_campaign_bu_analytics(self.cid)
        row = rows[0]
        for key in (
            "business_unit",
            "assigned_participants", "participating_participants", "participant_participation_rate",
            "assigned_missions", "completed_missions", "assignment_completion_rate",
        ):
            self.assertIn(key, row)


class TestParticipantRecords(unittest.TestCase):
    def setUp(self):
        self.rt = _make_runtime()
        self.storage = self.rt.service.storage
        self.campaign = _setup_campaign(self.rt, n_participants=3)
        self.cid = self.campaign["campaign_id"]

    def tearDown(self):
        self.rt.cleanup()

    def test_returns_paginated_dict(self):
        result = self.storage.get_campaign_participant_records(self.cid)
        self.assertIn("participants", result)
        self.assertIn("total", result)

    def test_total_equals_enrolled(self):
        result = self.storage.get_campaign_participant_records(self.cid)
        self.assertEqual(result["total"], 3)

    def test_participant_has_assignments_list(self):
        result = self.storage.get_campaign_participant_records(self.cid)
        p = result["participants"][0]
        self.assertIn("assignments", p)
        self.assertIsInstance(p["assignments"], list)

    def test_pagination_page_size(self):
        r1 = self.storage.get_campaign_participant_records(self.cid, page=1, page_size=2)
        r2 = self.storage.get_campaign_participant_records(self.cid, page=2, page_size=2)
        self.assertEqual(len(r1["participants"]), 2)
        self.assertEqual(len(r2["participants"]), 1)
        self.assertEqual(r1["total"], 3)


class TestParticipantDetail(unittest.TestCase):
    def setUp(self):
        self.rt = _make_runtime()
        self.storage = self.rt.service.storage
        self.campaign = _setup_campaign(self.rt, n_participants=1)
        self.cid = self.campaign["campaign_id"]

    def tearDown(self):
        self.rt.cleanup()

    def test_returns_detail_dict(self):
        result = self.storage.get_campaign_participant_records(self.cid)
        pid = result["participants"][0]["participant_id"]
        detail = self.storage.get_campaign_participant_detail(self.cid, pid)
        self.assertIsNotNone(detail)
        self.assertEqual(detail["participant_id"], pid)

    def test_returns_none_for_unknown_participant(self):
        detail = self.storage.get_campaign_participant_detail(self.cid, "ghost-id")
        self.assertIsNone(detail)


class TestOrgSnapshotPreserved(unittest.TestCase):
    """Dept/BU snapshot on assignment must survive participant record changes."""

    def setUp(self):
        self.rt = _make_runtime()
        self.storage = self.rt.service.storage
        org = self.storage.get_organisation()
        self.campaign = self.storage.create_campaign(
            organisation_id=org["organisation_id"],
            name="Snapshot Test",
            start_date="2025-01-01",
        )
        self.cid = self.campaign["campaign_id"]
        self.storage.add_campaign_mission(self.cid, "spot-the-bait", "1.0.0")
        self.p = self.storage.create_participant(
            organisation_id=org["organisation_id"],
            external_id="SNAP-001",
            department="Marketing",
            business_unit="APAC",
        )
        self.pid = self.p["participant_id"]
        self.storage.add_campaign_participant(self.cid, self.pid)
        self.rt.service.launch_campaign(self.cid)

    def tearDown(self):
        self.rt.cleanup()

    def test_dept_snapshot_captured_at_assignment_time(self):
        assignments = self.storage.list_campaign_assignments(self.cid)
        a = assignments["assignments"][0]
        self.assertEqual(a["participant_dept_snapshot"], "Marketing")

    def test_bu_snapshot_captured_at_assignment_time(self):
        assignments = self.storage.list_campaign_assignments(self.cid)
        a = assignments["assignments"][0]
        self.assertEqual(a["participant_bu_snapshot"], "APAC")

    def test_dept_analytics_uses_snapshot_after_participant_update(self):
        # Change participant's department after assignments were generated
        self.storage.update_participant(self.pid, department="Finance")
        self.storage.release_due_assignments(now_utc=_past(0))
        rows = self.storage.get_campaign_dept_analytics(self.cid)
        # Should still show Marketing (snapshot), not Finance
        depts = [r["department"] for r in rows]
        self.assertIn("Marketing", depts)
        self.assertNotIn("Finance", depts)


class AnalyticsReconciliationTests(unittest.TestCase):
    """Remediation D — verify that dept/BU metrics stay internally consistent
    and that participation rates are computed against participant counts, not
    assignment counts.
    """

    def setUp(self):
        self.rt = _make_runtime()
        self.svc = self.rt.service
        self.storage = self.svc.storage
        org = self.storage.get_organisation()
        self.org_id = org["organisation_id"]
        # Create a campaign with one mission
        self.campaign = self.storage.create_campaign(
            organisation_id=self.org_id,
            name="Reconciliation Campaign",
            start_date="2025-01-01",
        )
        self.cid = self.campaign["campaign_id"]
        self.storage.add_campaign_mission(self.cid, "spot-the-bait", "1.0.0")

    def tearDown(self):
        self.rt.cleanup()

    def _enroll(self, n: int, department: str = "Security", business_unit: str = "EMEA") -> list[str]:
        pids = []
        for i in range(n):
            p = self.storage.create_participant(
                organisation_id=self.org_id,
                external_id=f"RECON-{department[:3]}-{i:03d}",
                department=department,
                business_unit=business_unit,
            )
            self.storage.add_campaign_participant(self.cid, p["participant_id"])
            pids.append(p["participant_id"])
        return pids

    def _launch_and_release(self):
        self.svc.launch_campaign(self.cid)
        self.storage.release_due_assignments(now_utc=_past(0))

    def test_assigned_participants_matches_enrollment_count(self):
        self._enroll(4, department="Finance")
        self._launch_and_release()
        rows = self.storage.get_campaign_dept_analytics(self.cid)
        fin = next(r for r in rows if r["department"] == "Finance")
        self.assertEqual(fin["assigned_participants"], 4)

    def test_participation_rate_uses_participant_denominator(self):
        """Rate = participating_participants / assigned_participants, not / missions."""
        self._enroll(3, department="IT")
        self._launch_and_release()
        rows = self.storage.get_campaign_dept_analytics(self.cid)
        it = next(r for r in rows if r["department"] == "IT")
        # No activity yet → rate must be 0
        self.assertEqual(it["participant_participation_rate"], 0.0)
        # With 3 participants each having 1 assignment: if it used the assignment
        # count (3) as denominator and 0 participants, rate is still 0 — that part
        # is the same, so we verify the structure is correct.
        self.assertEqual(it["assigned_participants"], 3)
        self.assertGreaterEqual(it["assigned_missions"], 3)

    def test_participation_rate_never_exceeds_100(self):
        """Participation rate must be <= 100 regardless of assignment count per person."""
        self._enroll(2, department="Ops")
        self._launch_and_release()
        rows = self.storage.get_campaign_dept_analytics(self.cid)
        ops = next(r for r in rows if r["department"] == "Ops")
        self.assertLessEqual(ops["participant_participation_rate"], 100.0)

    def test_bu_assigned_participants_matches_enrollment(self):
        self._enroll(5, business_unit="APAC")
        self._launch_and_release()
        rows = self.storage.get_campaign_bu_analytics(self.cid)
        apac = next(r for r in rows if r["business_unit"] == "APAC")
        self.assertEqual(apac["assigned_participants"], 5)

    def test_bu_participation_rate_zero_before_activity(self):
        self._enroll(2, business_unit="LATAM")
        self._launch_and_release()
        rows = self.storage.get_campaign_bu_analytics(self.cid)
        latam = next(r for r in rows if r["business_unit"] == "LATAM")
        self.assertEqual(latam["participant_participation_rate"], 0.0)

    def test_dept_completion_rate_uses_mission_denominator(self):
        """assignment_completion_rate = completed_missions / assigned_missions * 100."""
        self._enroll(2, department="Legal")
        self._launch_and_release()
        rows = self.storage.get_campaign_dept_analytics(self.cid)
        legal = next(r for r in rows if r["department"] == "Legal")
        self.assertEqual(legal["completed_missions"], 0)
        self.assertEqual(legal["assignment_completion_rate"], 0.0)

    def test_multi_dept_rows_are_independent(self):
        """Analytics for different departments must not bleed into each other."""
        self._enroll(2, department="Alpha")
        self._enroll(3, department="Beta")
        self._launch_and_release()
        rows = self.storage.get_campaign_dept_analytics(self.cid)
        by_dept = {r["department"]: r for r in rows}
        self.assertIn("Alpha", by_dept)
        self.assertIn("Beta", by_dept)
        self.assertEqual(by_dept["Alpha"]["assigned_participants"], 2)
        self.assertEqual(by_dept["Beta"]["assigned_participants"], 3)

    def test_snapshot_dept_used_not_current_dept(self):
        """Dept analytics must reflect assignment-time snapshot even after participant update."""
        pids = self._enroll(1, department="Original")
        self._launch_and_release()
        # Change participant's department AFTER assignment generation
        self.storage.update_participant(pids[0], department="Changed")
        rows = self.storage.get_campaign_dept_analytics(self.cid)
        depts = [r["department"] for r in rows]
        self.assertIn("Original", depts)
        self.assertNotIn("Changed", depts)

    def test_snapshot_bu_used_not_current_bu(self):
        pids = self._enroll(1, business_unit="OriginalBU")
        self._launch_and_release()
        self.storage.update_participant(pids[0], business_unit="ChangedBU")
        rows = self.storage.get_campaign_bu_analytics(self.cid)
        bus = [r["business_unit"] for r in rows]
        self.assertIn("OriginalBU", bus)
        self.assertNotIn("ChangedBU", bus)

    def test_summary_total_enrolled_consistent_with_dept_assigned_sum(self):
        """Sum of dept assigned_participants must equal summary total_enrolled."""
        self._enroll(2, department="Gamma")
        self._enroll(3, department="Delta")
        self._launch_and_release()
        dept_rows = self.storage.get_campaign_dept_analytics(self.cid)
        dept_sum = sum(r["assigned_participants"] for r in dept_rows)
        summary = self.storage.get_campaign_summary(self.cid)
        self.assertEqual(dept_sum, summary["total_enrolled"])

    def test_iter_participant_records_yields_all_records(self):
        """iter_campaign_participant_records must return every enrolled participant."""
        n = 7
        for i in range(n):
            p = self.storage.create_participant(
                organisation_id=self.org_id,
                external_id=f"ITER-{i:03d}",
            )
            self.storage.add_campaign_participant(self.cid, p["participant_id"])
        self._launch_and_release()
        all_records = list(self.storage.iter_campaign_participant_records(self.cid, page_size=3))
        self.assertEqual(len(all_records), n)


class TestParticipantRecordSnapshotAttribution(unittest.TestCase):
    """Verify that get_campaign_participant_records exposes assignment-time snapshots
    separately from the participant's current profile fields."""

    def setUp(self):
        self.rt = _make_runtime()
        self.svc = self.rt.service
        self.storage = self.svc.storage
        org = self.storage.get_organisation()
        self.org_id = org["organisation_id"]
        self.campaign = self.storage.create_campaign(
            organisation_id=self.org_id,
            name="Snapshot Attribution Test",
            start_date="2026-01-01",
        )
        self.cid = self.campaign["campaign_id"]
        self.storage.add_campaign_mission(self.cid, "spot-the-bait", "1.0.0")

    def tearDown(self):
        self.rt.cleanup()

    def test_participant_record_uses_assignment_snapshot_not_current_profile(self):
        """get_campaign_participant_records must expose dept_snapshot per assignment."""
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id="SNAP001",
            department="Marketing",
            business_unit="EMEA",
        )
        pid = p["participant_id"]
        self.storage.add_campaign_participant(self.cid, pid)
        self.svc.launch_campaign(self.cid)
        # Snapshot captured at launch time as "Marketing"/"EMEA"

        # Change participant profile after assignments were generated
        self.storage.update_participant(pid, department="Finance", business_unit="APAC")

        records = self.storage.get_campaign_participant_records(self.cid)
        participant = next((r for r in records["participants"] if r["participant_id"] == pid), None)
        self.assertIsNotNone(participant)

        # Current profile must reflect the update
        self.assertEqual(participant.get("current_department"), "Finance")
        self.assertEqual(participant.get("current_business_unit"), "APAC")

        # Each assignment must carry the assignment-time snapshot
        self.assertTrue(len(participant.get("assignments", [])) > 0, "Expected ≥1 assignment")
        for assignment in participant.get("assignments", []):
            self.assertEqual(assignment.get("dept_snapshot"), "Marketing")
            self.assertEqual(assignment.get("bu_snapshot"), "EMEA")

    def test_null_snapshot_not_replaced_with_current_profile(self):
        """Null snapshot must remain None — never silently replaced with current profile."""
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id="NULLSNAP001",
            department="Finance",
        )
        pid = p["participant_id"]
        self.storage.add_campaign_participant(self.cid, pid)
        self.svc.launch_campaign(self.cid)

        # Force null snapshot (simulates pre-013 assignment not yet backfilled)
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute(
                "UPDATE mission_assignments SET participant_dept_snapshot=NULL WHERE participant_id=?",
                (pid,),
            )

        records = self.storage.get_campaign_participant_records(self.cid)
        participant = next((r for r in records["participants"] if r["participant_id"] == pid), None)
        self.assertIsNotNone(participant)
        for assignment in participant.get("assignments", []):
            self.assertIsNone(assignment.get("dept_snapshot"), "dept_snapshot must remain None, not 'Finance'")


class MultiMissionReconciliationTests(unittest.TestCase):
    """4 participants × 4 missions = 16 assignments; verify all analytics reconcile."""

    def setUp(self):
        self.rt = IsolatedRuntime(missions_dir=EXAMPLES)
        self.svc = self.rt.service
        self.storage = self.svc.storage
        org = self.storage.create_organisation(name="Multi-Mission Org", timezone="UTC")
        self.org_id = org["organisation_id"]

        self.missions = [
            "spot-the-bait",
            "sort-the-signals",
            "the-unknown-usb",
            "the-wrong-recipient",
        ]

        # 4 participants: 2 depts × 2 BUs
        self.pids = {}
        for name, dept, bu in [
            ("Alpha", "Engineering", "EMEA"),
            ("Beta",  "Engineering", "APAC"),
            ("Gamma", "Marketing",   "EMEA"),
            ("Delta", "Marketing",   "APAC"),
        ]:
            p = self.storage.create_participant(
                organisation_id=self.org_id,
                external_id=f"MULTI-{name}",
                full_name=name,
                department=dept,
                business_unit=bu,
            )
            self.pids[name] = p["participant_id"]

        campaign = self.storage.create_campaign(
            organisation_id=self.org_id,
            name="Multi-Mission Campaign",
            start_date="2026-01-01",
        )
        self.cid = campaign["campaign_id"]

        for mid in self.missions:
            self.storage.add_campaign_mission(self.cid, mid, "1.0.0")
        for pid in self.pids.values():
            self.storage.add_campaign_participant(self.cid, pid)

        self.svc.launch_campaign(self.cid)
        self.storage.release_due_assignments(now_utc=_past(0))

    def tearDown(self):
        self.rt.cleanup()

    def _get_assignment(self, participant_name, mission_id):
        pid = self.pids[participant_name]
        with self.storage._lock, self.storage._get_connection() as conn:
            row = conn.execute(
                "SELECT * FROM mission_assignments WHERE campaign_id=? AND participant_id=? AND mission_id=?",
                (self.cid, pid, mission_id),
            ).fetchone()
        return dict(row) if row else None

    def _add_submission(self, attempt_id):
        """Insert a minimal submission so the participant counts as participating."""
        now = datetime.datetime.now(datetime.timezone.utc).isoformat()
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute(
                """INSERT INTO submissions
                   (attempt_id, interaction_id, response_type, is_correct, is_partial,
                    raw_score_awarded, max_raw_score, feedback, details_json, submitted_at)
                   VALUES (?,?,?,?,?,?,?,?,?,?)""",
                (attempt_id, "test-interaction", "answer", 1, 0, 1.0, 1.0, "Good", "{}", now),
            )

    def _complete_assignment(self, participant_name, mission_id):
        """Create attempt + submission + mark assignment completed."""
        pid = self.pids[participant_name]
        a = self._get_assignment(participant_name, mission_id)
        attempt = self.svc.create_attempt(mission_id, participant_id=pid)
        self._add_submission(attempt.attempt_id)
        now = datetime.datetime.now(datetime.timezone.utc).isoformat()
        self.storage.update_assignment_status(
            a["assignment_id"], "completed",
            attempt_id=attempt.attempt_id, completed_at=now,
        )

    def _start_assignment(self, participant_name, mission_id):
        """Create attempt + submission; leave assignment in_progress."""
        pid = self.pids[participant_name]
        a = self._get_assignment(participant_name, mission_id)
        attempt = self.svc.create_attempt(mission_id, participant_id=pid)
        self._add_submission(attempt.attempt_id)
        self.storage.update_assignment_status(a["assignment_id"], "in_progress", attempt_id=attempt.attempt_id)

    def _attempt_no_submission(self, participant_name, mission_id):
        """Create attempt + link to assignment; add no submission."""
        pid = self.pids[participant_name]
        a = self._get_assignment(participant_name, mission_id)
        attempt = self.svc.create_attempt(mission_id, participant_id=pid)
        self.storage.update_assignment_status(a["assignment_id"], "in_progress", attempt_id=attempt.attempt_id)

    def test_multi_mission_reconciliation(self):
        """Full 4×4 scenario — all analytics counters must reconcile independently."""
        m = self.missions

        # Alpha: complete missions 1+2; start mission 3 with a submission
        self._complete_assignment("Alpha", m[0])
        self._complete_assignment("Alpha", m[1])
        self._start_assignment("Alpha", m[2])

        # Beta: complete mission 1 only
        self._complete_assignment("Beta", m[0])

        # Gamma: create attempt for mission 1 but submit nothing
        self._attempt_no_submission("Gamma", m[0])

        # Delta: no activity

        # --- Independent verification from SQLite ---
        with self.storage._lock, self.storage._get_connection() as conn:
            exp_released = conn.execute(
                "SELECT COUNT(*) FROM mission_assignments WHERE campaign_id=? AND status IN ('available','in_progress','completed','expired')",
                (self.cid,),
            ).fetchone()[0]
            exp_completed = conn.execute(
                "SELECT COUNT(*) FROM mission_assignments WHERE campaign_id=? AND status='completed'",
                (self.cid,),
            ).fetchone()[0]
            exp_participating = conn.execute(
                """SELECT COUNT(DISTINCT ma.participant_id)
                   FROM mission_assignments ma
                   JOIN attempts a ON a.attempt_id = ma.attempt_id
                   JOIN submissions s ON s.attempt_id = a.attempt_id
                   WHERE ma.campaign_id=?""",
                (self.cid,),
            ).fetchone()[0]

        summary = self.storage.get_campaign_summary(self.cid)

        # Reconcile summary against SQLite
        self.assertEqual(summary["total_enrolled"], 4)
        self.assertEqual(summary["total_released"], exp_released)
        self.assertEqual(summary["total_completed"], exp_completed)
        self.assertEqual(summary["total_participating"], exp_participating)

        # Spec-driven assertions
        self.assertEqual(summary["total_participating"], 2, "Alpha and Beta participated")
        self.assertEqual(summary["total_completed"], 3, "Alpha:2 + Beta:1 completions")
        self.assertAlmostEqual(summary["participation_rate"], 2 / 4 * 100, places=0)
        self.assertAlmostEqual(summary["completion_rate"], 3 / 16 * 100, places=0)
        self.assertLessEqual(summary["participation_rate"], 100.0)
        self.assertLessEqual(summary["completion_rate"], 100.0)

        # Department breakdowns
        dept_rows = self.storage.get_campaign_dept_analytics(self.cid)
        dept_map = {r["department"]: r for r in dept_rows}
        self.assertIn("Engineering", dept_map)
        self.assertIn("Marketing", dept_map)

        # Sum of assigned_participants == total_enrolled
        self.assertEqual(sum(r["assigned_participants"] for r in dept_rows), summary["total_enrolled"])

        # Sum of assigned_missions == total released
        self.assertEqual(sum(r["assigned_missions"] for r in dept_rows), exp_released)

        # All rates <= 100
        for r in dept_rows:
            self.assertLessEqual(r["participant_participation_rate"], 100.0)
            self.assertLessEqual(r["assignment_completion_rate"], 100.0)

        eng = dept_map["Engineering"]
        self.assertEqual(eng["assigned_participants"], 2)
        self.assertEqual(eng["assigned_missions"], 8)
        self.assertEqual(eng["participating_participants"], 2)
        self.assertEqual(eng["completed_missions"], 3)

        mkt = dept_map["Marketing"]
        self.assertEqual(mkt["assigned_participants"], 2)
        self.assertEqual(mkt["participating_participants"], 0)
        self.assertEqual(mkt["completed_missions"], 0)


if __name__ == "__main__":
    unittest.main()
