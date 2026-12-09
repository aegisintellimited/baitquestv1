"""Tests for attempt attribution and IDOR protection (BQ-R3.2 Phase 3)."""
from __future__ import annotations

import unittest

from fastapi.testclient import TestClient

from runtime.api import create_app
from runtime.importer import import_package_directory
from runtime.player_session import COOKIE_NAME, create_session, _hash_token
from runtime.tests.support import IsolatedRuntime, EXAMPLES


def _make_client_with_session(app, token: str) -> TestClient:
    return TestClient(app, cookies={COOKIE_NAME: token})


class AttemptAttributionTests(unittest.TestCase):
    def setUp(self):
        self.rt = IsolatedRuntime()
        self.service = self.rt.service
        self.service.register_mission(import_package_directory(EXAMPLES / "spot-the-bait"))
        self.app = create_app(self.service, config=self.rt.config)
        org = self.service.storage.create_organisation(name="Attr Org")
        self.org_id = org["organisation_id"]
        self.active_p = self.service.storage.create_participant(
            organisation_id=self.org_id, external_id="active-player", status="active"
        )
        self.inactive_p = self.service.storage.create_participant(
            organisation_id=self.org_id, external_id="inactive-player", status="inactive"
        )
        self.excluded_p = self.service.storage.create_participant(
            organisation_id=self.org_id, external_id="excluded-player", status="excluded"
        )
        self.active_token = create_session(
            self.service.storage, self.active_p["participant_id"], lifetime_seconds=3600
        )
        self.inactive_token = create_session(
            self.service.storage, self.inactive_p["participant_id"], lifetime_seconds=3600
        )
        self.excluded_token = create_session(
            self.service.storage, self.excluded_p["participant_id"], lifetime_seconds=3600
        )

    def tearDown(self):
        self.rt.cleanup()

    def test_unauthenticated_start_attempt_returns_401(self):
        client = TestClient(self.app)
        res = client.post("/api/missions/spot-the-bait/attempts")
        self.assertEqual(res.status_code, 401)

    def test_active_participant_can_start_attempt(self):
        client = _make_client_with_session(self.app, self.active_token)
        res = client.post("/api/missions/spot-the-bait/attempts")
        self.assertEqual(res.status_code, 201)
        data = res.json()
        self.assertIn("attempt_id", data)
        self.assertEqual(data["participant_id"], self.active_p["participant_id"])

    def test_inactive_participant_gets_403(self):
        client = _make_client_with_session(self.app, self.inactive_token)
        res = client.post("/api/missions/spot-the-bait/attempts")
        self.assertEqual(res.status_code, 403)

    def test_excluded_participant_gets_403(self):
        client = _make_client_with_session(self.app, self.excluded_token)
        res = client.post("/api/missions/spot-the-bait/attempts")
        self.assertEqual(res.status_code, 403)

    def test_attempt_persists_participant_id(self):
        client = _make_client_with_session(self.app, self.active_token)
        res = client.post("/api/missions/spot-the-bait/attempts")
        attempt_id = res.json()["attempt_id"]
        state = client.get(f"/api/attempts/{attempt_id}").json()
        self.assertEqual(state["participant_id"], self.active_p["participant_id"])

    def test_idor_get_attempt_other_participant_denied(self):
        # Active player creates an attempt
        client_a = _make_client_with_session(self.app, self.active_token)
        res = client_a.post("/api/missions/spot-the-bait/attempts")
        attempt_id = res.json()["attempt_id"]

        # Create a second participant and try to read the first's attempt
        p2 = self.service.storage.create_participant(
            organisation_id=self.org_id, external_id="player-2", status="active"
        )
        token_p2 = create_session(self.service.storage, p2["participant_id"], lifetime_seconds=3600)
        client_b = _make_client_with_session(self.app, token_p2)
        res_b = client_b.get(f"/api/attempts/{attempt_id}")
        self.assertEqual(res_b.status_code, 403)

    def test_idor_get_attempt_unauthenticated_denied(self):
        client = _make_client_with_session(self.app, self.active_token)
        res = client.post("/api/missions/spot-the-bait/attempts")
        attempt_id = res.json()["attempt_id"]
        unauth = TestClient(self.app)
        res_unauth = unauth.get(f"/api/attempts/{attempt_id}")
        self.assertEqual(res_unauth.status_code, 403)

    def test_idor_submit_interaction_other_participant_denied(self):
        client_a = _make_client_with_session(self.app, self.active_token)
        res = client_a.post("/api/missions/spot-the-bait/attempts")
        attempt_id = res.json()["attempt_id"]

        p2 = self.service.storage.create_participant(
            organisation_id=self.org_id, external_id="player-3", status="active"
        )
        token_p2 = create_session(self.service.storage, p2["participant_id"], lifetime_seconds=3600)
        client_b = _make_client_with_session(self.app, token_p2)
        res_submit = client_b.post(
            f"/api/attempts/{attempt_id}/interactions/identify-red-flags/submit",
            json={"response": {"evidence_ids": ["sender"]}, "idempotency_key": "idor-idem-1"},
        )
        self.assertEqual(res_submit.status_code, 403)

    def test_owner_can_submit_interaction(self):
        client = _make_client_with_session(self.app, self.active_token)
        res = client.post("/api/missions/spot-the-bait/attempts")
        attempt_id = res.json()["attempt_id"]
        res_submit = client.post(
            f"/api/attempts/{attempt_id}/interactions/identify-red-flags/submit",
            json={
                "response": {"evidence_ids": ["sender", "urgent-text"]},
                "idempotency_key": "attr-idem-1",
            },
        )
        self.assertEqual(res_submit.status_code, 200)

    def test_participant_id_in_attempt_state_response(self):
        client = _make_client_with_session(self.app, self.active_token)
        res = client.post("/api/missions/spot-the-bait/attempts")
        data = res.json()
        self.assertIn("participant_id", data)
        self.assertEqual(data["participant_id"], self.active_p["participant_id"])

    def test_invalid_session_token_returns_401(self):
        bad_client = TestClient(self.app, cookies={COOKIE_NAME: "invalid-garbage-token"})
        res = bad_client.post("/api/missions/spot-the-bait/attempts")
        self.assertEqual(res.status_code, 401)

    def test_player_me_returns_participant_info(self):
        client = _make_client_with_session(self.app, self.active_token)
        res = client.get("/api/player/me")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["participant_id"], self.active_p["participant_id"])
        self.assertEqual(data["status"], "active")

    def test_player_me_unauthenticated_returns_401(self):
        unauth = TestClient(self.app)
        res = unauth.get("/api/player/me")
        self.assertEqual(res.status_code, 401)

    def test_player_logout_revokes_session(self):
        client = _make_client_with_session(self.app, self.active_token)
        res_logout = client.post("/api/player/logout")
        self.assertEqual(res_logout.status_code, 200)
        # Session should now be revoked in DB
        session = self.service.storage.get_session(_hash_token(self.active_token))
        self.assertIsNotNone(session["revoked_at"])

    def test_revoked_session_cannot_create_attempt(self):
        client = _make_client_with_session(self.app, self.active_token)
        client.post("/api/player/logout")
        res = client.post("/api/missions/spot-the-bait/attempts")
        self.assertEqual(res.status_code, 401)


if __name__ == "__main__":
    unittest.main()
