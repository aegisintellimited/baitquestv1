"""HTTP integration tests for campaign management API routes."""
from __future__ import annotations

import unittest

from fastapi.testclient import TestClient

from runtime.api import create_app
from runtime.tests.support import IsolatedRuntime, EXAMPLES, TEST_OPERATOR_KEY


def _client_and_rt():
    rt = IsolatedRuntime(missions_dir=EXAMPLES)
    storage = rt.service.storage
    if storage.get_organisation() is None:
        storage.create_organisation(name="API Test Org", timezone="UTC")
    app = create_app(service=rt.service, config=rt.config)
    client = TestClient(app, raise_server_exceptions=True)
    return client, rt


OPS_HEADERS = {"Authorization": f"Bearer {TEST_OPERATOR_KEY}"}


class TestCampaignCRUDRoutes(unittest.TestCase):
    def setUp(self):
        self.client, self.rt = _client_and_rt()

    def tearDown(self):
        self.rt._tmpdir.cleanup()

    def _create(self, name="Test Campaign", **extra):
        body = {"name": name, "start_date": "2025-06-05", **extra}
        r = self.client.post("/api/operator/campaigns", json=body, headers=OPS_HEADERS)
        self.assertEqual(r.status_code, 201, r.text)
        return r.json()

    def test_create_campaign(self):
        c = self._create(name="My Campaign")
        self.assertEqual(c["name"], "My Campaign")
        self.assertEqual(c["status"], "draft")

    def test_get_campaign(self):
        c = self._create()
        r = self.client.get(f"/api/operator/campaigns/{c['campaign_id']}", headers=OPS_HEADERS)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["campaign_id"], c["campaign_id"])

    def test_get_campaign_not_found(self):
        r = self.client.get("/api/operator/campaigns/nonexistent", headers=OPS_HEADERS)
        self.assertEqual(r.status_code, 404)

    def test_list_campaigns(self):
        self._create(name="C1")
        self._create(name="C2")
        r = self.client.get("/api/operator/campaigns", headers=OPS_HEADERS)
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertGreaterEqual(data["total"], 2)

    def test_patch_campaign(self):
        c = self._create()
        r = self.client.patch(
            f"/api/operator/campaigns/{c['campaign_id']}",
            json={"name": "Updated Name"},
            headers=OPS_HEADERS,
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["name"], "Updated Name")

    def test_requires_auth(self):
        r = self.client.get("/api/operator/campaigns")
        self.assertEqual(r.status_code, 401)


class TestCampaignLifecycleRoutes(unittest.TestCase):
    def setUp(self):
        self.client, self.rt = _client_and_rt()
        r = self.client.post(
            "/api/operator/campaigns",
            json={"name": "Lifecycle", "start_date": "2025-06-05"},
            headers=OPS_HEADERS,
        )
        self.cid = r.json()["campaign_id"]

    def tearDown(self):
        self.rt._tmpdir.cleanup()

    def _add_mission(self):
        return self.client.post(
            f"/api/operator/campaigns/{self.cid}/missions",
            json={"mission_id": "sort-the-signals", "mission_version": "1.0.0"},
            headers=OPS_HEADERS,
        )

    def _add_participant(self):
        p, _ = self.rt.create_test_participant_and_session("lc@test.com")
        return self.client.post(
            f"/api/operator/campaigns/{self.cid}/participants",
            json={"mode": "individual", "participant_id": p["participant_id"]},
            headers=OPS_HEADERS,
        )

    def test_launch_campaign(self):
        self._add_mission()
        self._add_participant()
        r = self.client.post(f"/api/operator/campaigns/{self.cid}/launch", headers=OPS_HEADERS)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["status"], "active")

    def test_launch_without_missions_fails(self):
        self._add_participant()
        r = self.client.post(f"/api/operator/campaigns/{self.cid}/launch", headers=OPS_HEADERS)
        self.assertEqual(r.status_code, 400)

    def test_pause_and_resume(self):
        self._add_mission()
        self._add_participant()
        self.client.post(f"/api/operator/campaigns/{self.cid}/launch", headers=OPS_HEADERS)
        r = self.client.post(f"/api/operator/campaigns/{self.cid}/pause", headers=OPS_HEADERS)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "paused")
        r2 = self.client.post(f"/api/operator/campaigns/{self.cid}/resume", headers=OPS_HEADERS)
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.json()["status"], "active")

    def test_archive_campaign(self):
        r = self.client.post(f"/api/operator/campaigns/{self.cid}/archive", headers=OPS_HEADERS)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "archived")

    def test_invalid_transition_returns_409(self):
        # draft → completed is invalid
        r = self.client.post(f"/api/operator/campaigns/{self.cid}/complete", headers=OPS_HEADERS)
        self.assertEqual(r.status_code, 409)


class TestCampaignParticipantRoutes(unittest.TestCase):
    def setUp(self):
        self.client, self.rt = _client_and_rt()
        r = self.client.post(
            "/api/operator/campaigns",
            json={"name": "PTest", "start_date": "2025-06-05"},
            headers=OPS_HEADERS,
        )
        self.cid = r.json()["campaign_id"]

    def tearDown(self):
        self.rt._tmpdir.cleanup()

    def test_add_and_list_participants(self):
        p, _ = self.rt.create_test_participant_and_session("pp1@test.com")
        r = self.client.post(
            f"/api/operator/campaigns/{self.cid}/participants",
            json={"mode": "individual", "participant_id": p["participant_id"]},
            headers=OPS_HEADERS,
        )
        self.assertEqual(r.status_code, 201, r.text)
        r2 = self.client.get(f"/api/operator/campaigns/{self.cid}/participants", headers=OPS_HEADERS)
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(len(r2.json()["participants"]), 1)

    def test_remove_participant(self):
        p, _ = self.rt.create_test_participant_and_session("pp2@test.com")
        self.client.post(
            f"/api/operator/campaigns/{self.cid}/participants",
            json={"mode": "individual", "participant_id": p["participant_id"]},
            headers=OPS_HEADERS,
        )
        r = self.client.delete(
            f"/api/operator/campaigns/{self.cid}/participants/{p['participant_id']}",
            headers=OPS_HEADERS,
        )
        self.assertEqual(r.status_code, 200)
        r2 = self.client.get(f"/api/operator/campaigns/{self.cid}/participants", headers=OPS_HEADERS)
        self.assertEqual(len(r2.json()["participants"]), 0)

    def test_bulk_add(self):
        p1, _ = self.rt.create_test_participant_and_session("bulk1@test.com")
        p2, _ = self.rt.create_test_participant_and_session("bulk2@test.com")
        r = self.client.post(
            f"/api/operator/campaigns/{self.cid}/participants",
            json={"mode": "bulk", "participant_ids": [p1["participant_id"], p2["participant_id"]]},
            headers=OPS_HEADERS,
        )
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.json()["added"], 2)


class TestCampaignMissionRoutes(unittest.TestCase):
    def setUp(self):
        self.client, self.rt = _client_and_rt()
        r = self.client.post(
            "/api/operator/campaigns",
            json={"name": "MTest", "start_date": "2025-06-05"},
            headers=OPS_HEADERS,
        )
        self.cid = r.json()["campaign_id"]

    def tearDown(self):
        self.rt._tmpdir.cleanup()

    def test_add_and_list_missions(self):
        r = self.client.post(
            f"/api/operator/campaigns/{self.cid}/missions",
            json={"mission_id": "sort-the-signals", "mission_version": "1.0.0"},
            headers=OPS_HEADERS,
        )
        self.assertEqual(r.status_code, 201, r.text)
        r2 = self.client.get(f"/api/operator/campaigns/{self.cid}/missions", headers=OPS_HEADERS)
        self.assertEqual(len(r2.json()["missions"]), 1)

    def test_reorder_missions(self):
        self.client.post(
            f"/api/operator/campaigns/{self.cid}/missions",
            json={"mission_id": "sort-the-signals", "mission_version": "1.0.0"},
            headers=OPS_HEADERS,
        )
        self.client.post(
            f"/api/operator/campaigns/{self.cid}/missions",
            json={"mission_id": "spot-the-bait", "mission_version": "1.0.0"},
            headers=OPS_HEADERS,
        )
        r = self.client.put(
            f"/api/operator/campaigns/{self.cid}/missions/order",
            json={"mission_ids": ["spot-the-bait", "sort-the-signals"]},
            headers=OPS_HEADERS,
        )
        self.assertEqual(r.status_code, 200)
        missions = r.json()["missions"]
        self.assertEqual(missions[0]["mission_id"], "spot-the-bait")

    def test_remove_mission(self):
        r = self.client.post(
            f"/api/operator/campaigns/{self.cid}/missions",
            json={"mission_id": "sort-the-signals", "mission_version": "1.0.0"},
            headers=OPS_HEADERS,
        )
        cm_id = r.json()["cm_id"]
        r2 = self.client.delete(
            f"/api/operator/campaigns/{self.cid}/missions/{cm_id}",
            headers=OPS_HEADERS,
        )
        self.assertEqual(r2.status_code, 200)
        r3 = self.client.get(f"/api/operator/campaigns/{self.cid}/missions", headers=OPS_HEADERS)
        self.assertEqual(len(r3.json()["missions"]), 0)


class TestPlayerAssignmentRoutes(unittest.TestCase):
    def setUp(self):
        self.client, self.rt = _client_and_rt()
        storage = self.rt.service.storage
        org = storage.get_organisation()
        # Create and launch campaign
        c = storage.create_campaign(
            organisation_id=org["organisation_id"],
            name="Player Campaign",
            start_date="2025-06-05",
        )
        self.cid = c["campaign_id"]
        p, self.token = self.rt.create_test_participant_and_session("player1@test.com")
        self.pid = p["participant_id"]
        storage.add_campaign_participant(self.cid, self.pid)
        storage.add_campaign_mission(self.cid, "sort-the-signals", "1.0.0")
        self.rt.service.launch_campaign(self.cid)
        # Force-release all assignments
        storage.release_due_assignments("2030-01-01T00:00:00+00:00")

    def tearDown(self):
        self.rt._tmpdir.cleanup()

    def test_list_assignments_requires_auth(self):
        r = self.client.get("/api/player/assignments")
        self.assertEqual(r.status_code, 401)

    def test_list_assignments(self):
        r = self.client.get(
            "/api/player/assignments",
            cookies={"bq_session": self.token},
        )
        self.assertEqual(r.status_code, 200, r.text)
        data = r.json()
        self.assertIn("assignments", data)
        self.assertEqual(len(data["assignments"]), 1)
        self.assertEqual(data["assignments"][0]["status"], "available")

    def test_get_assignment(self):
        r = self.client.get("/api/player/assignments", cookies={"bq_session": self.token})
        aid = r.json()["assignments"][0]["assignment_id"]
        r2 = self.client.get(f"/api/player/assignments/{aid}", cookies={"bq_session": self.token})
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.json()["assignment_id"], aid)

    def test_start_assignment(self):
        r = self.client.get("/api/player/assignments", cookies={"bq_session": self.token})
        aid = r.json()["assignments"][0]["assignment_id"]
        r2 = self.client.post(
            f"/api/player/assignments/{aid}/start",
            cookies={"bq_session": self.token},
        )
        self.assertEqual(r2.status_code, 201, r2.text)
        self.assertIn("attempt_id", r2.json())

    def test_assignment_idor(self):
        # A second participant should not see first participant's assignments
        p2, tok2 = self.rt.create_test_participant_and_session("player2@test.com")
        r = self.client.get("/api/player/assignments", cookies={"bq_session": self.token})
        aid = r.json()["assignments"][0]["assignment_id"]
        r2 = self.client.get(f"/api/player/assignments/{aid}", cookies={"bq_session": tok2})
        self.assertEqual(r2.status_code, 403)


if __name__ == "__main__":
    unittest.main()
