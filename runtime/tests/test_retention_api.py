"""Tests for retention policy management API (AEG-396)."""
from __future__ import annotations
import unittest
from fastapi.testclient import TestClient
from runtime.api import create_app
from runtime.tests.support import IsolatedRuntime, TEST_OPERATOR_KEY


def _headers():
    return {"Authorization": f"Bearer {TEST_OPERATOR_KEY}"}


class RetentionPolicyAPITests(unittest.TestCase):
    def setUp(self):
        self.rt = IsolatedRuntime()
        self.app = create_app(service=self.rt.service, config=self.rt.config)
        self.client = TestClient(self.app, raise_server_exceptions=True)

    def tearDown(self):
        self.rt.cleanup()

    def _get_session_policy_id(self):
        res = self.client.get("/api/operator/retention-policies", headers=_headers())
        return next(
            p["policy_id"]
            for p in res.json()["policies"]
            if p["data_class"] == "participant_sessions"
        )

    def test_list_policies_requires_auth(self):
        """Unauthenticated list returns 401."""
        res = self.client.get("/api/operator/retention-policies")
        self.assertIn(res.status_code, (401, 403))

    def test_list_policies_returns_defaults(self):
        """Default policies include sessions, oidc_transactions, invitations."""
        res = self.client.get("/api/operator/retention-policies", headers=_headers())
        self.assertEqual(res.status_code, 200)
        classes = {p["data_class"] for p in res.json()["policies"]}
        self.assertIn("participant_sessions", classes)
        self.assertIn("oidc_transactions", classes)
        self.assertIn("invitations", classes)

    def test_list_policies_sessions_default_90_days(self):
        """Sessions default retention period is 90 days."""
        res = self.client.get("/api/operator/retention-policies", headers=_headers())
        sessions = next(p for p in res.json()["policies"] if p["data_class"] == "participant_sessions")
        self.assertEqual(sessions["retention_days"], 90)

    def test_update_policy_retention_days(self):
        """Operator can change retention_days."""
        pid = self._get_session_policy_id()
        res = self.client.patch(
            f"/api/operator/retention-policies/{pid}",
            headers=_headers(),
            json={"retention_days": 180},
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["retention_days"], 180)

    def test_update_policy_indefinite(self):
        """retention_days=None sets indefinite retention."""
        pid = self._get_session_policy_id()
        res = self.client.patch(
            f"/api/operator/retention-policies/{pid}",
            headers=_headers(),
            json={"retention_days": None},
        )
        self.assertEqual(res.status_code, 200)
        self.assertIsNone(res.json()["retention_days"])

    def test_update_policy_zero_days(self):
        """retention_days=0 is valid (immediate eligibility)."""
        pid = self._get_session_policy_id()
        res = self.client.patch(
            f"/api/operator/retention-policies/{pid}",
            headers=_headers(),
            json={"retention_days": 0},
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["retention_days"], 0)

    def test_update_policy_negative_rejected(self):
        """Negative retention_days is rejected with 422."""
        pid = self._get_session_policy_id()
        res = self.client.patch(
            f"/api/operator/retention-policies/{pid}",
            headers=_headers(),
            json={"retention_days": -1},
        )
        self.assertEqual(res.status_code, 422)

    def test_update_policy_404(self):
        """Unknown policy_id returns 404."""
        res = self.client.patch(
            "/api/operator/retention-policies/nonexistent-id",
            headers=_headers(),
            json={"retention_days": 30},
        )
        self.assertEqual(res.status_code, 404)

    def test_update_policy_requires_auth(self):
        """Unauthenticated update returns 401."""
        res = self.client.patch(
            "/api/operator/retention-policies/rp-sessions",
            json={"retention_days": 30},
        )
        self.assertIn(res.status_code, (401, 403))

    def test_update_policy_creates_audit_event(self):
        """Policy update must write a retention_policy.updated audit event."""
        pid = self._get_session_policy_id()
        self.client.patch(
            f"/api/operator/retention-policies/{pid}",
            headers=_headers(),
            json={"retention_days": 60},
        )
        audit = self.client.get("/api/operator/audit-log", headers=_headers()).json()
        actions = [e["action"] for e in audit.get("events", [])]
        self.assertIn("retention_policy.updated", actions)

    def test_update_policy_note(self):
        """Operator can update policy_note independently."""
        pid = self._get_session_policy_id()
        res = self.client.patch(
            f"/api/operator/retention-policies/{pid}",
            headers=_headers(),
            json={"policy_note": "Reviewed by compliance 2026-11"},
        )
        self.assertEqual(res.status_code, 200)
        self.assertIn("compliance", res.json()["policy_note"])

    def test_saving_policy_does_not_execute_purge(self):
        """Policy update must never delete participant or session records."""
        storage = self.rt.service.storage
        org = storage.create_organisation(name="PurgeGuardOrg")
        storage.create_participant(organisation_id=org["organisation_id"], external_id="RTEST001")
        before_count = storage._get_connection().execute(
            "SELECT COUNT(*) FROM participants"
        ).fetchone()[0]

        pid = self._get_session_policy_id()
        self.client.patch(
            f"/api/operator/retention-policies/{pid}",
            headers=_headers(),
            json={"retention_days": 0},
        )

        after_count = storage._get_connection().execute(
            "SELECT COUNT(*) FROM participants"
        ).fetchone()[0]
        self.assertEqual(before_count, after_count, "Policy update must not delete any records")

    def test_audit_metadata_does_not_contain_pii(self):
        """Policy update audit metadata must not contain PII or secrets."""
        pid = self._get_session_policy_id()
        self.client.patch(
            f"/api/operator/retention-policies/{pid}",
            headers=_headers(),
            json={"retention_days": 45},
        )
        audit = self.client.get("/api/operator/audit-log", headers=_headers()).json()
        event = next(
            (e for e in audit.get("events", []) if e["action"] == "retention_policy.updated"),
            None,
        )
        self.assertIsNotNone(event)
        meta_str = event.get("metadata", "")
        for forbidden in ("token", "secret", "password", "key", "email", "external_id"):
            self.assertNotIn(forbidden, meta_str.lower())


if __name__ == "__main__":
    unittest.main()
