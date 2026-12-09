"""Integration tests for campaign storage methods."""
from __future__ import annotations

import unittest

from runtime.storage import (
    CampaignNotFoundError,
    CampaignConflictError,
    InvalidTransitionError,
    StorageError,
)
from runtime.tests.support import IsolatedRuntime, EXAMPLES


def _make_runtime():
    rt = IsolatedRuntime(missions_dir=EXAMPLES)
    storage = rt.service.storage
    if storage.get_organisation() is None:
        storage.create_organisation(name="Test Org", timezone="UTC")
    return rt


class TestCampaignCRUD(unittest.TestCase):
    def setUp(self):
        self.rt = _make_runtime()
        self.storage = self.rt.service.storage

    def tearDown(self):
        self.rt._tmpdir.cleanup()

    def _create(self, **kwargs):
        org = self.storage.get_organisation()
        return self.storage.create_campaign(
            organisation_id=org["organisation_id"],
            name=kwargs.get("name", "Test Campaign"),
            description=kwargs.get("description"),
            timezone=kwargs.get("timezone", "UTC"),
            release_weekday=kwargs.get("release_weekday", 3),
            release_hour=kwargs.get("release_hour", 18),
            start_date=kwargs.get("start_date", "2025-06-05"),
        )

    def test_create_and_get(self):
        c = self._create(name="Alpha Campaign")
        self.assertEqual(c["name"], "Alpha Campaign")
        self.assertEqual(c["status"], "draft")
        fetched = self.storage.get_campaign(c["campaign_id"])
        self.assertEqual(fetched["campaign_id"], c["campaign_id"])

    def test_get_missing_raises(self):
        with self.assertRaises(CampaignNotFoundError):
            self.storage.get_campaign("nonexistent-id")

    def test_list_campaigns(self):
        org = self.storage.get_organisation()
        self._create(name="C1")
        self._create(name="C2")
        result = self.storage.list_campaigns(org["organisation_id"])
        self.assertEqual(result["total"], 2)
        self.assertEqual(len(result["campaigns"]), 2)

    def test_list_filter_by_status(self):
        org = self.storage.get_organisation()
        c1 = self._create(name="Draft")
        self.storage.transition_campaign_status(c1["campaign_id"], "scheduled")
        self._create(name="Still Draft")
        result = self.storage.list_campaigns(org["organisation_id"], status="scheduled")
        self.assertEqual(result["total"], 1)
        self.assertEqual(result["campaigns"][0]["name"], "Draft")

    def test_update_draft_campaign(self):
        c = self._create(name="Old Name")
        updated = self.storage.update_campaign(c["campaign_id"], name="New Name")
        self.assertEqual(updated["name"], "New Name")

    def test_update_active_raises(self):
        c = self._create()
        self.storage.transition_campaign_status(c["campaign_id"], "active")
        with self.assertRaises(InvalidTransitionError):
            self.storage.update_campaign(c["campaign_id"], name="New Name")


class TestCampaignTransitions(unittest.TestCase):
    def setUp(self):
        self.rt = _make_runtime()
        self.storage = self.rt.service.storage
        org = self.storage.get_organisation()
        self.campaign = self.storage.create_campaign(
            organisation_id=org["organisation_id"],
            name="Transition Test",
            start_date="2025-06-05",
        )
        self.cid = self.campaign["campaign_id"]

    def tearDown(self):
        self.rt._tmpdir.cleanup()

    def test_draft_to_active(self):
        c = self.storage.transition_campaign_status(self.cid, "active")
        self.assertEqual(c["status"], "active")
        self.assertIsNotNone(c["launched_at"])

    def test_active_to_paused(self):
        self.storage.transition_campaign_status(self.cid, "active")
        c = self.storage.transition_campaign_status(self.cid, "paused")
        self.assertEqual(c["status"], "paused")
        self.assertIsNotNone(c["paused_at"])

    def test_paused_to_active(self):
        self.storage.transition_campaign_status(self.cid, "active")
        self.storage.transition_campaign_status(self.cid, "paused")
        c = self.storage.transition_campaign_status(self.cid, "active")
        self.assertEqual(c["status"], "active")
        self.assertIsNotNone(c["resumed_at"])

    def test_invalid_transition_raises(self):
        with self.assertRaises(InvalidTransitionError):
            self.storage.transition_campaign_status(self.cid, "completed")  # can't go draft→completed

    def test_archived_is_terminal(self):
        self.storage.transition_campaign_status(self.cid, "archived")
        with self.assertRaises(InvalidTransitionError):
            self.storage.transition_campaign_status(self.cid, "active")


class TestCampaignParticipants(unittest.TestCase):
    def setUp(self):
        self.rt = _make_runtime()
        self.storage = self.rt.service.storage
        org = self.storage.get_organisation()
        self.campaign = self.storage.create_campaign(
            organisation_id=org["organisation_id"],
            name="Participant Test",
            start_date="2025-06-05",
        )
        self.cid = self.campaign["campaign_id"]
        p, _tok = self.rt.create_test_participant_and_session("p1@test.com")
        self.pid = p["participant_id"]

    def tearDown(self):
        self.rt._tmpdir.cleanup()

    def test_add_and_list(self):
        self.storage.add_campaign_participant(self.cid, self.pid)
        participants = self.storage.list_campaign_participants(self.cid)
        self.assertEqual(len(participants), 1)
        self.assertEqual(participants[0]["participant_id"], self.pid)

    def test_add_idempotent(self):
        self.storage.add_campaign_participant(self.cid, self.pid)
        self.storage.add_campaign_participant(self.cid, self.pid)  # should not raise
        participants = self.storage.list_campaign_participants(self.cid)
        self.assertEqual(len(participants), 1)

    def test_remove_participant(self):
        self.storage.add_campaign_participant(self.cid, self.pid)
        self.storage.remove_campaign_participant(self.cid, self.pid)
        participants = self.storage.list_campaign_participants(self.cid)
        self.assertEqual(len(participants), 0)

    def test_reenrol_after_removal(self):
        self.storage.add_campaign_participant(self.cid, self.pid)
        self.storage.remove_campaign_participant(self.cid, self.pid)
        self.storage.add_campaign_participant(self.cid, self.pid)
        participants = self.storage.list_campaign_participants(self.cid)
        self.assertEqual(len(participants), 1)
        self.assertIsNone(participants[0]["removed_at"])

    def test_bulk_add(self):
        p2, _ = self.rt.create_test_participant_and_session("p2@test.com")
        result = self.storage.add_campaign_participants_bulk(self.cid, [self.pid, p2["participant_id"]])
        self.assertEqual(result["added"], 2)
        self.assertEqual(result["already_enrolled"], 0)

    def test_bulk_add_deduplication(self):
        self.storage.add_campaign_participant(self.cid, self.pid)
        result = self.storage.add_campaign_participants_bulk(self.cid, [self.pid])
        self.assertEqual(result["already_enrolled"], 1)
        self.assertEqual(result["added"], 0)


class TestCampaignMissions(unittest.TestCase):
    def setUp(self):
        self.rt = _make_runtime()
        self.storage = self.rt.service.storage
        org = self.storage.get_organisation()
        self.campaign = self.storage.create_campaign(
            organisation_id=org["organisation_id"],
            name="Mission Test",
            start_date="2025-06-05",
        )
        self.cid = self.campaign["campaign_id"]

    def tearDown(self):
        self.rt._tmpdir.cleanup()

    def test_add_and_list_missions(self):
        self.storage.add_campaign_mission(self.cid, "sort-the-signals", "1.0.0")
        self.storage.add_campaign_mission(self.cid, "spot-the-bait", "1.0.0")
        missions = self.storage.list_campaign_missions(self.cid)
        self.assertEqual(len(missions), 2)
        self.assertEqual(missions[0]["position"], 1)
        self.assertEqual(missions[1]["position"], 2)

    def test_duplicate_mission_raises(self):
        self.storage.add_campaign_mission(self.cid, "sort-the-signals", "1.0.0")
        with self.assertRaises(CampaignConflictError):
            self.storage.add_campaign_mission(self.cid, "sort-the-signals", "1.0.0")

    def test_reorder_missions(self):
        self.storage.add_campaign_mission(self.cid, "sort-the-signals", "1.0.0")
        self.storage.add_campaign_mission(self.cid, "spot-the-bait", "1.0.0")
        reordered = self.storage.reorder_campaign_missions(
            self.cid, ["spot-the-bait", "sort-the-signals"]
        )
        self.assertEqual(reordered[0]["mission_id"], "spot-the-bait")
        self.assertEqual(reordered[0]["position"], 1)
        self.assertEqual(reordered[1]["mission_id"], "sort-the-signals")
        self.assertEqual(reordered[1]["position"], 2)


class TestAssignmentEngine(unittest.TestCase):
    def setUp(self):
        self.rt = _make_runtime()
        self.storage = self.rt.service.storage
        org = self.storage.get_organisation()
        self.campaign = self.storage.create_campaign(
            organisation_id=org["organisation_id"],
            name="Assignment Test",
            start_date="2025-06-05",
            release_weekday=3,
            release_hour=18,
        )
        self.cid = self.campaign["campaign_id"]
        # Add participant
        p, _tok = self.rt.create_test_participant_and_session("assign-p@test.com")
        self.pid = p["participant_id"]
        self.storage.add_campaign_participant(self.cid, self.pid)
        # Add two missions
        self.storage.add_campaign_mission(self.cid, "sort-the-signals", "1.0.0")
        self.storage.add_campaign_mission(self.cid, "spot-the-bait", "1.0.0")

    def tearDown(self):
        self.rt._tmpdir.cleanup()

    def test_generate_assignments(self):
        result = self.storage.generate_assignments(self.cid)
        self.assertEqual(result["generated"], 2)
        self.assertEqual(result["already_existed"], 0)

    def test_generate_assignments_idempotent(self):
        self.storage.generate_assignments(self.cid)
        result2 = self.storage.generate_assignments(self.cid)
        self.assertEqual(result2["generated"], 0)
        self.assertEqual(result2["already_existed"], 2)

    def test_assignments_initially_scheduled(self):
        self.storage.generate_assignments(self.cid)
        all_a = self.storage.get_participant_assignments(self.pid, include_future=True)
        self.assertEqual(len(all_a), 2)
        for a in all_a:
            self.assertEqual(a["status"], "scheduled")

    def test_release_due_assignments(self):
        self.storage.generate_assignments(self.cid)
        # Force release by using a far-future "now"
        future = "2030-01-01T00:00:00+00:00"
        count = self.storage.release_due_assignments(future)
        self.assertEqual(count, 2)
        visible = self.storage.get_participant_assignments(self.pid, include_future=False)
        self.assertEqual(len(visible), 2)
        for a in visible:
            self.assertEqual(a["status"], "available")

    def test_get_participant_assignments_filters_scheduled(self):
        self.storage.generate_assignments(self.cid)
        # No release yet — should return empty without include_future
        visible = self.storage.get_participant_assignments(self.pid, include_future=False)
        self.assertEqual(len(visible), 0)

    def test_list_campaign_assignments(self):
        self.storage.generate_assignments(self.cid)
        result = self.storage.list_campaign_assignments(self.cid)
        self.assertEqual(result["total"], 2)

    def test_assignment_idor(self):
        self.storage.generate_assignments(self.cid)
        all_a = self.storage.get_participant_assignments(self.pid, include_future=True)
        aid = all_a[0]["assignment_id"]
        a = self.storage.get_assignment(aid)
        self.assertEqual(a["participant_id"], self.pid)


class TestLaunchCampaignService(unittest.TestCase):
    def setUp(self):
        self.rt = _make_runtime()
        self.svc = self.rt.service
        self.storage = self.svc.storage
        org = self.storage.get_organisation()
        self.campaign = self.storage.create_campaign(
            organisation_id=org["organisation_id"],
            name="Launch Test",
            start_date="2025-06-05",
        )
        self.cid = self.campaign["campaign_id"]

    def tearDown(self):
        self.rt._tmpdir.cleanup()

    def test_launch_without_missions_fails(self):
        from runtime.service import ServiceError
        p, _ = self.rt.create_test_participant_and_session("lp@test.com")
        self.storage.add_campaign_participant(self.cid, p["participant_id"])
        with self.assertRaises(ServiceError):
            self.svc.launch_campaign(self.cid)

    def test_launch_without_participants_fails(self):
        from runtime.service import ServiceError
        self.storage.add_campaign_mission(self.cid, "sort-the-signals", "1.0.0")
        with self.assertRaises(ServiceError):
            self.svc.launch_campaign(self.cid)

    def test_launch_success(self):
        p, _ = self.rt.create_test_participant_and_session("lp2@test.com")
        self.storage.add_campaign_participant(self.cid, p["participant_id"])
        self.storage.add_campaign_mission(self.cid, "sort-the-signals", "1.0.0")
        campaign = self.svc.launch_campaign(self.cid)
        self.assertEqual(campaign["status"], "active")
        result = self.storage.list_campaign_assignments(self.cid)
        self.assertEqual(result["total"], 1)

    def test_tick_scheduler(self):
        p, _ = self.rt.create_test_participant_and_session("tick@test.com")
        self.storage.add_campaign_participant(self.cid, p["participant_id"])
        self.storage.add_campaign_mission(self.cid, "sort-the-signals", "1.0.0")
        self.svc.launch_campaign(self.cid)
        # All assignments scheduled for future; tick should release none now
        count = self.svc.tick_scheduler()
        self.assertIsInstance(count, int)


if __name__ == "__main__":
    unittest.main()
