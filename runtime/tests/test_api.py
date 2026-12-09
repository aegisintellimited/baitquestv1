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


class ApiTests(unittest.TestCase):

    def setUp(self):
        self._runtime = IsolatedRuntime()
        self.service = self._runtime.service
        self.spot_pkg = import_package_directory(EXAMPLES / "spot-the-bait")
        self.sort_pkg = import_package_directory(EXAMPLES / "sort-the-signals")
        self.service.register_mission(self.spot_pkg)
        self.service.register_mission(self.sort_pkg)
        self.app = create_app(self.service, config=self._runtime.config)
        _, self._session_token = self._runtime.create_test_participant_and_session("api-player")
        self.client = TestClient(self.app, cookies={COOKIE_NAME: self._session_token})

    def tearDown(self):
        self._runtime.cleanup()

    def test_health_check(self):
        res = self.client.get("/health")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["status"], "ok")

    def test_list_missions_does_not_leak_server_secrets(self):
        res = self.client.get("/api/missions")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(len(data["missions"]), 2)
        text = res.text.lower()
        self.assertNotIn("correct_option_id", text)
        self.assertNotIn("expected_placements", text)

    def test_start_attempt_and_get_state(self):
        res = self.client.post("/api/missions/spot-the-bait/attempts")
        self.assertEqual(res.status_code, 201)
        data = res.json()
        attempt_id = data["attempt_id"]
        self.assertEqual(data["status"], "active")
        self.assertEqual(data["raw_score"], 0.0)

        # GET attempt (same session)
        res_get = self.client.get(f"/api/attempts/{attempt_id}")
        self.assertEqual(res_get.status_code, 200)
        self.assertEqual(res_get.json()["attempt_id"], attempt_id)

    def test_unauthenticated_start_attempt_returns_401(self):
        unauth_client = TestClient(self.app)
        res = unauth_client.post("/api/missions/spot-the-bait/attempts")
        self.assertEqual(res.status_code, 401)

    def test_submit_interaction_and_idempotency_via_api(self):
        start = self.client.post("/api/missions/spot-the-bait/attempts")
        attempt_id = start.json()["attempt_id"]

        submit_payload = {
            "response": {"evidence_ids": ["sender", "urgent-text"]},
            "idempotency_key": "api-idem-key-1",
        }
        res = self.client.post(
            f"/api/attempts/{attempt_id}/interactions/identify-red-flags/submit",
            json=submit_payload,
        )
        self.assertEqual(res.status_code, 200)
        result = res.json()
        self.assertFalse(result["replayed"])
        self.assertTrue(result["is_correct"])
        self.assertEqual(result["score_awarded"], 30.0)
        self.assertEqual(result["raw_score"], 30.0)

        # Replay with same key
        res_replay = self.client.post(
            f"/api/attempts/{attempt_id}/interactions/identify-red-flags/submit",
            json=submit_payload,
        )
        self.assertEqual(res_replay.status_code, 200)
        self.assertTrue(res_replay.json()["replayed"])
        self.assertEqual(res_replay.json()["raw_score"], 30.0)

        # Replay with conflicting payload
        conflict_payload = {
            "response": {"evidence_ids": ["sender"]},
            "idempotency_key": "api-idem-key-1",
        }
        res_conflict = self.client.post(
            f"/api/attempts/{attempt_id}/interactions/identify-red-flags/submit",
            json=conflict_payload,
        )
        self.assertEqual(res_conflict.status_code, 409)

    def test_asset_serving(self):
        res = self.client.get("/api/missions/spot-the-bait/assets/suspicious-email")
        self.assertEqual(res.status_code, 200)
        self.assertIn("image/svg+xml", res.headers.get("content-type", ""))
        self.assertIn("<svg", res.text)

    def test_player_html_serving(self):
        res = self.client.get("/player/")
        self.assertEqual(res.status_code, 200)
        self.assertIn("BaitQuest", res.text)
        self.assertIn("<title>", res.text)


if __name__ == "__main__":
    unittest.main()
