"""AEG-396: Player isolation and cross-participant IDOR tests."""
from __future__ import annotations

import unittest

from fastapi.testclient import TestClient

from runtime.api import create_app
from runtime.tests.support import IsolatedRuntime, TEST_OPERATOR_KEY

_OP = {"Authorization": f"Bearer {TEST_OPERATOR_KEY}"}


class PlayerIsolationTests(unittest.TestCase):
    """No participant may access another's resources."""

    def setUp(self):
        self.rt = IsolatedRuntime()
        storage = self.rt.service.storage
        org = storage.create_organisation(name="ISO Org")
        self.org_id = org["organisation_id"]
        self.app = create_app(service=self.rt.service, config=self.rt.config)
        self.client = TestClient(self.app, raise_server_exceptions=True)

        self.alice, self.alice_token = self.rt.create_test_participant_and_session("alice-iso-001")
        self.bob, self.bob_token = self.rt.create_test_participant_and_session("bob-iso-001")

    def tearDown(self):
        self.rt.cleanup()

    def _alice_cookies(self):
        return {"bq_session": self.alice_token}

    def _bob_cookies(self):
        return {"bq_session": self.bob_token}

    # ------------------------------------------------------------------
    # /api/player/me
    # ------------------------------------------------------------------

    def test_player_me_unauthenticated_401(self):
        res = self.client.get("/api/player/me")
        self.assertEqual(res.status_code, 401)

    def test_player_me_returns_own_identity_only(self):
        res = self.client.get("/api/player/me", cookies=self._alice_cookies())
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["participant_id"], self.alice["participant_id"])
        self.assertNotIn(self.bob["participant_id"], res.text)
        # Must not expose idp_subject
        self.assertNotIn("idp_subject", data)
        self.assertNotIn("subject", data)

    def test_player_me_does_not_expose_email(self):
        res = self.client.get("/api/player/me", cookies=self._alice_cookies())
        self.assertEqual(res.status_code, 200)
        # email field must not appear at top level
        data = res.json()
        self.assertNotIn("email", data)

    # ------------------------------------------------------------------
    # Inactive / excluded participant
    # ------------------------------------------------------------------

    def test_inactive_participant_gets_403_on_player_me(self):
        self.rt.service.storage.set_participant_status(self.alice["participant_id"], "inactive")
        res = self.client.get("/api/player/me", cookies=self._alice_cookies())
        self.assertIn(res.status_code, (401, 403))

    # ------------------------------------------------------------------
    # Assignments
    # ------------------------------------------------------------------

    def test_player_assignments_unauthenticated_401(self):
        res = self.client.get("/api/player/assignments")
        self.assertEqual(res.status_code, 401)

    def test_player_assignments_returns_only_own(self):
        # Alice's assignments list must not contain any reference to Bob
        res = self.client.get("/api/player/assignments", cookies=self._alice_cookies())
        self.assertEqual(res.status_code, 200)
        text = res.text
        self.assertNotIn(self.bob["participant_id"], text)
        self.assertNotIn(self.bob["external_id"], text)

    # ------------------------------------------------------------------
    # Attempts — IDOR
    # ------------------------------------------------------------------

    def test_attempt_get_cross_participant_403(self):
        """Alice's attempt must not be accessible with Bob's session."""
        from runtime.tests.support import EXAMPLES
        import unittest
        rt2 = IsolatedRuntime(missions_dir=EXAMPLES)
        missions = rt2.service.list_missions()
        if not missions:
            rt2.cleanup()
            self.skipTest("No missions available")
        rt2.cleanup()

        rt = IsolatedRuntime(missions_dir=EXAMPLES)
        storage = rt.service.storage
        org = storage.create_organisation(name="IDOR Org")
        org_id = org["organisation_id"]
        alice2, alice2_tok = rt.create_test_participant_and_session("alice-idor-001")
        bob2, bob2_tok = rt.create_test_participant_and_session("bob-idor-001")
        app2 = create_app(service=rt.service, config=rt.config)
        client2 = TestClient(app2)

        missions2 = rt.service.list_missions()
        if not missions2:
            rt.cleanup()
            self.skipTest("No missions available")
        m0 = missions2[0]
        mission_id = m0.mission_id if hasattr(m0, "mission_id") else m0.get("mission_id") or m0.get("id")

        # Alice starts an attempt
        res = client2.post(
            f"/api/missions/{mission_id}/attempts",
            cookies={"bq_session": alice2_tok},
        )
        self.assertEqual(res.status_code, 201)
        attempt_id = res.json()["attempt_id"]

        # Bob tries to read Alice's attempt — must get 403
        res2 = client2.get(f"/api/attempts/{attempt_id}", cookies={"bq_session": bob2_tok})
        self.assertIn(res2.status_code, (403, 404))

        rt.cleanup()

    def test_attempt_submit_cross_participant_403(self):
        """Bob cannot submit to Alice's attempt."""
        from runtime.tests.support import EXAMPLES
        rt = IsolatedRuntime(missions_dir=EXAMPLES)
        storage = rt.service.storage
        org = storage.create_organisation(name="Submit IDOR")
        alice2, alice2_tok = rt.create_test_participant_and_session("alice-sub-001")
        bob2, bob2_tok = rt.create_test_participant_and_session("bob-sub-001")
        app2 = create_app(service=rt.service, config=rt.config)
        client2 = TestClient(app2)

        missions2 = rt.service.list_missions()
        if not missions2:
            rt.cleanup()
            self.skipTest("No missions available")
        m0b = missions2[0]
        mission_id = m0b.mission_id if hasattr(m0b, "mission_id") else m0b.get("mission_id") or m0b.get("id")

        res = client2.post(
            f"/api/missions/{mission_id}/attempts",
            cookies={"bq_session": alice2_tok},
        )
        self.assertEqual(res.status_code, 201)
        attempt_id = res.json()["attempt_id"]

        # Bob tries to submit to Alice's attempt
        res2 = client2.post(
            f"/api/attempts/{attempt_id}/interactions/some-interaction/submit",
            json={"response": {"value": "test"}},
            cookies={"bq_session": bob2_tok},
        )
        self.assertIn(res2.status_code, (403, 404))
        rt.cleanup()

    def test_player_cannot_access_other_participant_assignment(self):
        """Participant A cannot read participant B's assignment details."""
        storage = self.rt.service.storage
        org = storage.get_organisation()
        campaign = storage.create_campaign(
            organisation_id=org["organisation_id"],
            name="AssignmentIDOR",
            start_date="2026-01-01",
        )
        cid = campaign["campaign_id"]
        storage.add_campaign_participant(cid, self.alice["participant_id"])
        assignments = storage.list_campaign_participants(cid)
        if not assignments:
            self.skipTest("No assignments to test")

        # Bob tries to read Alice's campaign context using an assignment or campaign route
        # Player routes scope to session owner — Bob's session must not reveal Alice's data
        res = self.client.get("/api/player/assignments", cookies=self._bob_cookies())
        self.assertEqual(res.status_code, 200)
        self.assertNotIn(self.alice["participant_id"], res.text)

    def test_unauthenticated_player_route_returns_401(self):
        """Player endpoints without a session cookie return 401."""
        for path in ["/api/player/me", "/api/player/assignments"]:
            with self.subTest(path=path):
                res = self.client.get(path)
                self.assertEqual(res.status_code, 401, f"{path} should return 401 for unauthenticated request")

    def test_revoked_session_returns_401(self):
        """After session revocation the same token must be rejected."""
        import hashlib
        storage = self.rt.service.storage
        # Verify token works first
        res = self.client.get("/api/player/me", cookies={"bq_session": self.alice_token})
        self.assertEqual(res.status_code, 200)
        # revoke_session takes the hashed session_id, not the raw token
        session_id = hashlib.sha256(self.alice_token.encode()).hexdigest()
        storage.revoke_session(session_id)
        # Now the same token must be rejected
        res2 = self.client.get("/api/player/me", cookies={"bq_session": self.alice_token})
        self.assertEqual(res2.status_code, 401)


class OperatorBoundaryTests(unittest.TestCase):
    """Operator endpoints require bearer key; player sessions must not work."""

    def setUp(self):
        self.rt = IsolatedRuntime()
        storage = self.rt.service.storage
        storage.create_organisation(name="Boundary Org")
        self.app = create_app(service=self.rt.service, config=self.rt.config)
        self.client = TestClient(self.app)
        self.participant, self.p_token = self.rt.create_test_participant_and_session("boundary-p-001")

    def tearDown(self):
        self.rt.cleanup()

    def test_analytics_summary_requires_operator_key(self):
        """A player session must not access analytics."""
        # Create a campaign so there's something to request
        c = self.rt.service.storage.create_campaign(
            organisation_id=self.rt.service.storage.get_organisation()["organisation_id"],
            name="BoundaryCampaign",
            start_date="2026-01-01",
        )
        cid = c["campaign_id"]
        # Unauthenticated
        res = self.client.get(f"/api/operator/campaigns/{cid}/analytics/summary")
        self.assertEqual(res.status_code, 401)
        # Player session
        res2 = self.client.get(
            f"/api/operator/campaigns/{cid}/analytics/summary",
            cookies={"bq_session": self.p_token},
        )
        self.assertEqual(res2.status_code, 401)
        # Correct operator key
        res3 = self.client.get(
            f"/api/operator/campaigns/{cid}/analytics/summary",
            headers=_OP,
        )
        self.assertIn(res3.status_code, (200, 404))

    def test_participant_export_requires_operator_key(self):
        c = self.rt.service.storage.create_campaign(
            organisation_id=self.rt.service.storage.get_organisation()["organisation_id"],
            name="ExportBoundary",
            start_date="2026-01-01",
        )
        cid = c["campaign_id"]
        res = self.client.get(f"/api/operator/campaigns/{cid}/exports/participants.csv")
        self.assertEqual(res.status_code, 401)

    def test_audit_log_requires_operator_key(self):
        res = self.client.get("/api/operator/audit-log")
        self.assertEqual(res.status_code, 401)

    def test_audit_verify_requires_operator_key(self):
        res = self.client.get("/api/operator/audit-log/verify")
        self.assertEqual(res.status_code, 401)

    def test_player_response_does_not_expose_other_participant_pii(self):
        """Player /me must never leak another participant's data."""
        # Create a second participant
        other = self.rt.service.storage.create_participant(
            organisation_id=self.rt.service.storage.get_organisation()["organisation_id"],
            external_id="other-pii-001",
            full_name="Sensitive Other Name",
            department="Secret Dept",
        )
        # Alice's /me response must not contain Bob's data
        res = self.client.get("/api/player/me", cookies={"bq_session": self.p_token})
        self.assertEqual(res.status_code, 200)
        self.assertNotIn("Sensitive Other Name", res.text)
        self.assertNotIn("Secret Dept", res.text)
        self.assertNotIn(other["participant_id"], res.text)


if __name__ == "__main__":
    unittest.main()
