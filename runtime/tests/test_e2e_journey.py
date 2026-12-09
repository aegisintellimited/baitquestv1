from __future__ import annotations

import unittest
from pathlib import Path
from fastapi.testclient import TestClient

from runtime.api import create_app
from runtime.importer import import_package_directory
from runtime.player_session import COOKIE_NAME
from runtime.tests.support import IsolatedRuntime

REPO_ROOT = Path(__file__).resolve().parents[2]
EXAMPLES = REPO_ROOT / "examples" / "missions"


class EndToEndJourneyTests(unittest.TestCase):

    def setUp(self):
        self._runtime = IsolatedRuntime()
        self.service = self._runtime.service
        self.spot_pkg = import_package_directory(EXAMPLES / "spot-the-bait")
        self.sort_pkg = import_package_directory(EXAMPLES / "sort-the-signals")
        self.service.register_mission(self.spot_pkg)
        self.service.register_mission(self.sort_pkg)
        self.app = create_app(self.service, config=self._runtime.config)
        # Create authenticated player session
        _, self._session_token = self._runtime.create_test_participant_and_session("e2e-player")
        self.client = TestClient(self.app, cookies={COOKIE_NAME: self._session_token})

    def tearDown(self):
        self._runtime.cleanup()

    def test_complete_spot_the_bait_journey(self):
        # 1. Discover missions
        missions_res = self.client.get("/api/missions")
        self.assertEqual(missions_res.status_code, 200)
        mission_ids = [m["id"] for m in missions_res.json()["missions"]]
        self.assertIn("spot-the-bait", mission_ids)

        # 2. Start attempt (requires auth)
        start_res = self.client.post("/api/missions/spot-the-bait/attempts")
        self.assertEqual(start_res.status_code, 201)
        attempt_data = start_res.json()
        attempt_id = attempt_data["attempt_id"]
        self.assertEqual(attempt_data["status"], "active")

        # 3. Retrieve and inspect asset
        asset_res = self.client.get("/api/missions/spot-the-bait/assets/suspicious-email")
        self.assertEqual(asset_res.status_code, 200)

        # 4. Submit first interaction: inspect (identify-red-flags)
        sub1 = self.client.post(
            f"/api/attempts/{attempt_id}/interactions/identify-red-flags/submit",
            json={
                "response": {"evidence_ids": ["sender", "urgent-text"]},
                "idempotency_key": f"idem-spot-1-{attempt_id}",
            },
        )
        self.assertEqual(sub1.status_code, 200)
        res1 = sub1.json()
        self.assertTrue(res1["is_correct"])
        self.assertEqual(res1["score_awarded"], 30.0)
        self.assertEqual(res1["raw_score"], 30.0)
        self.assertEqual(res1["status"], "active")

        # 5. Submit second interaction: single_choice (choose-response)
        sub2 = self.client.post(
            f"/api/attempts/{attempt_id}/interactions/choose-response/submit",
            json={
                "response": {"option_id": "verify-independently"},
                "idempotency_key": f"idem-spot-2-{attempt_id}",
            },
        )
        self.assertEqual(sub2.status_code, 200)
        res2 = sub2.json()
        self.assertTrue(res2["is_correct"])
        self.assertEqual(res2["score_awarded"], 70.0)
        self.assertEqual(res2["raw_score"], 100.0)
        self.assertEqual(res2["normalized_score"], 100.0)
        self.assertEqual(res2["status"], "completed")

        # 6. Verify final attempt status
        final_res = self.client.get(f"/api/attempts/{attempt_id}")
        self.assertEqual(final_res.status_code, 200)
        final_state = final_res.json()
        self.assertEqual(final_state["status"], "completed")
        self.assertEqual(final_state["raw_score"], 100.0)
        self.assertEqual(final_state["normalized_score"], 100.0)
        self.assertEqual(len(final_state["answered_interactions"]), 2)

    def test_complete_sort_the_signals_journey(self):
        # 1. Start attempt (requires auth)
        start_res = self.client.post("/api/missions/sort-the-signals/attempts")
        self.assertEqual(start_res.status_code, 201)
        attempt_id = start_res.json()["attempt_id"]

        # 2. Submit drag_and_drop interaction
        sub = self.client.post(
            f"/api/attempts/{attempt_id}/interactions/classify-message-cards/submit",
            json={
                "response": {"item_zone_map": {"message-a": "suspicious", "message-b": "routine"}},
                "idempotency_key": f"idem-sort-{attempt_id}",
            },
        )
        self.assertEqual(sub.status_code, 200)
        res = sub.json()
        self.assertTrue(res["is_correct"])
        self.assertEqual(res["score_awarded"], 100.0)
        self.assertEqual(res["normalized_score"], 100.0)
        self.assertEqual(res["status"], "completed")


if __name__ == "__main__":
    unittest.main()
