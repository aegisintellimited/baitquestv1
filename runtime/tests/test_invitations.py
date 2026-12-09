"""Tests for invitation management storage and API endpoints (BQ-R3.2 Phase 3)."""
from __future__ import annotations

import datetime
import hashlib
import secrets
import unittest

from fastapi.testclient import TestClient

from runtime.api import create_app
from runtime.storage import StorageError
from runtime.tests.support import IsolatedRuntime, TEST_OPERATOR_KEY


def _op_headers():
    return {"Authorization": f"Bearer {TEST_OPERATOR_KEY}"}


def _make_token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _future_expires() -> str:
    return (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=7)).isoformat()


def _past_expires() -> str:
    return (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=1)).isoformat()


class InvitationStorageTests(unittest.TestCase):
    def setUp(self):
        self.rt = IsolatedRuntime()
        self.storage = self.rt.service.storage
        org = self.storage.create_organisation(name="Inv Org")
        self.participant = self.storage.create_participant(
            organisation_id=org["organisation_id"],
            external_id="inv-player-001",
        )
        self.participant_id = self.participant["participant_id"]

    def tearDown(self):
        self.rt.cleanup()

    def test_create_invitation_returns_dict(self):
        token = secrets.token_urlsafe(32)
        token_hash = _make_token_hash(token)
        inv = self.storage.create_invitation(
            participant_id=self.participant_id,
            token_hash=token_hash,
            email_hash=None,
            expires_at=_future_expires(),
        )
        self.assertIn("invitation_id", inv)
        self.assertEqual(inv["token_hash"], token_hash)
        self.assertIsNone(inv.get("consumed_at"))
        self.assertIsNone(inv.get("revoked_at"))

    def test_get_invitation_by_token_hash(self):
        token = secrets.token_urlsafe(32)
        token_hash = _make_token_hash(token)
        created = self.storage.create_invitation(self.participant_id, token_hash, None, _future_expires())
        fetched = self.storage.get_invitation_by_token_hash(token_hash)
        self.assertIsNotNone(fetched)
        self.assertEqual(fetched["invitation_id"], created["invitation_id"])

    def test_get_invitation_not_found_returns_none(self):
        result = self.storage.get_invitation_by_token_hash("deadbeef" * 8)
        self.assertIsNone(result)

    def test_list_invitations_for_participant(self):
        for i in range(3):
            token_hash = _make_token_hash(secrets.token_urlsafe(32))
            self.storage.create_invitation(self.participant_id, token_hash, None, _future_expires())
        invs = self.storage.list_invitations_for_participant(self.participant_id)
        self.assertEqual(len(invs), 3)

    def test_revoke_invitation(self):
        token_hash = _make_token_hash(secrets.token_urlsafe(32))
        inv = self.storage.create_invitation(self.participant_id, token_hash, None, _future_expires())
        revoked = self.storage.revoke_invitation(inv["invitation_id"])
        self.assertIsNotNone(revoked["revoked_at"])

    def test_revoke_already_consumed_invitation_is_noop(self):
        """Revoking a consumed invitation should not raise, but won't set revoked_at."""
        token_hash = _make_token_hash(secrets.token_urlsafe(32))
        inv = self.storage.create_invitation(self.participant_id, token_hash, None, _future_expires())
        self.storage.consume_invitation_and_link_identity(
            invitation_id=inv["invitation_id"],
            participant_id=self.participant_id,
            provider="google",
            issuer="https://accounts.google.com",
            subject="sub-revoke-test",
            email="revoke@test.com",
        )
        result = self.storage.revoke_invitation(inv["invitation_id"])
        # consumed_at set, revoked_at not set (already consumed)
        self.assertIsNotNone(result["consumed_at"])
        self.assertIsNone(result.get("revoked_at"))

    def test_consume_invitation_and_link_identity(self):
        token_hash = _make_token_hash(secrets.token_urlsafe(32))
        inv = self.storage.create_invitation(self.participant_id, token_hash, None, _future_expires())
        identity = self.storage.consume_invitation_and_link_identity(
            invitation_id=inv["invitation_id"],
            participant_id=self.participant_id,
            provider="google",
            issuer="https://accounts.google.com",
            subject="sub-consume-test",
            email="consume@test.com",
        )
        self.assertEqual(identity["participant_id"], self.participant_id)
        self.assertEqual(identity["subject"], "sub-consume-test")
        # Invitation should be marked consumed
        fetched = self.storage.get_invitation_by_token_hash(token_hash)
        self.assertIsNotNone(fetched["consumed_at"])

    def test_consume_expired_invitation_raises(self):
        token_hash = _make_token_hash(secrets.token_urlsafe(32))
        inv = self.storage.create_invitation(self.participant_id, token_hash, None, _past_expires())
        with self.assertRaises(StorageError):
            self.storage.consume_invitation_and_link_identity(
                invitation_id=inv["invitation_id"],
                participant_id=self.participant_id,
                provider="google",
                issuer="https://accounts.google.com",
                subject="sub-expired",
                email="expired@test.com",
            )

    def test_consume_revoked_invitation_raises(self):
        token_hash = _make_token_hash(secrets.token_urlsafe(32))
        inv = self.storage.create_invitation(self.participant_id, token_hash, None, _future_expires())
        self.storage.revoke_invitation(inv["invitation_id"])
        with self.assertRaises(StorageError):
            self.storage.consume_invitation_and_link_identity(
                invitation_id=inv["invitation_id"],
                participant_id=self.participant_id,
                provider="google",
                issuer="https://accounts.google.com",
                subject="sub-revoked",
                email="revoked@test.com",
            )

    def test_identity_linked_to_different_participant_raises(self):
        org = self.storage.get_organisation()
        p2 = self.storage.create_participant(
            organisation_id=org["organisation_id"],
            external_id="other-player-002",
        )
        # Link identity to participant_id
        token_hash1 = _make_token_hash(secrets.token_urlsafe(32))
        inv1 = self.storage.create_invitation(self.participant_id, token_hash1, None, _future_expires())
        self.storage.consume_invitation_and_link_identity(
            invitation_id=inv1["invitation_id"],
            participant_id=self.participant_id,
            provider="google",
            issuer="https://accounts.google.com",
            subject="sub-conflict",
            email="conflict@test.com",
        )
        # Try to link same identity to p2
        token_hash2 = _make_token_hash(secrets.token_urlsafe(32))
        inv2 = self.storage.create_invitation(p2["participant_id"], token_hash2, None, _future_expires())
        with self.assertRaises(StorageError):
            self.storage.consume_invitation_and_link_identity(
                invitation_id=inv2["invitation_id"],
                participant_id=p2["participant_id"],
                provider="google",
                issuer="https://accounts.google.com",
                subject="sub-conflict",
                email="conflict@test.com",
            )

    def test_get_identity_by_subject(self):
        token_hash = _make_token_hash(secrets.token_urlsafe(32))
        inv = self.storage.create_invitation(self.participant_id, token_hash, None, _future_expires())
        self.storage.consume_invitation_and_link_identity(
            invitation_id=inv["invitation_id"],
            participant_id=self.participant_id,
            provider="google",
            issuer="https://accounts.google.com",
            subject="sub-getid",
            email="getid@test.com",
        )
        identity = self.storage.get_identity_by_subject("google", "https://accounts.google.com", "sub-getid")
        self.assertIsNotNone(identity)
        self.assertEqual(identity["subject"], "sub-getid")


class InvitationAPITests(unittest.TestCase):
    def setUp(self):
        self.rt = IsolatedRuntime()
        org = self.rt.service.storage.create_organisation(name="API Org")
        self.org_id = org["organisation_id"]
        self.app = create_app(service=self.rt.service, config=self.rt.config)
        self.client = TestClient(self.app, raise_server_exceptions=True)
        self.participant = self.rt.service.storage.create_participant(
            organisation_id=self.org_id,
            external_id="api-inv-player",
        )
        self.participant_id = self.participant["participant_id"]

    def tearDown(self):
        self.rt.cleanup()

    def test_create_invitation_returns_token_once(self):
        res = self.client.post(
            f"/api/operator/participants/{self.participant_id}/invitations",
            headers=_op_headers(),
            json={"expires_in_days": 7},
        )
        self.assertEqual(res.status_code, 201)
        data = res.json()
        self.assertIn("token", data)
        self.assertIn("invite_url", data)
        self.assertIsNotNone(data["token"])

    def test_create_invitation_requires_auth(self):
        res = self.client.post(
            f"/api/operator/participants/{self.participant_id}/invitations",
            json={"expires_in_days": 7},
        )
        self.assertIn(res.status_code, (401, 403))

    def test_list_invitations_shows_status(self):
        self.client.post(
            f"/api/operator/participants/{self.participant_id}/invitations",
            headers=_op_headers(),
            json={"expires_in_days": 7},
        )
        res = self.client.get(
            f"/api/operator/participants/{self.participant_id}/invitations",
            headers=_op_headers(),
        )
        self.assertEqual(res.status_code, 200)
        invs = res.json()["invitations"]
        self.assertEqual(len(invs), 1)
        self.assertEqual(invs[0]["status"], "pending")
        self.assertIsNone(invs[0]["token"])

    def test_revoke_invitation(self):
        create_res = self.client.post(
            f"/api/operator/participants/{self.participant_id}/invitations",
            headers=_op_headers(),
            json={"expires_in_days": 7},
        )
        inv_id = create_res.json()["invitation_id"]
        revoke_res = self.client.delete(
            f"/api/operator/invitations/{inv_id}",
            headers=_op_headers(),
        )
        self.assertEqual(revoke_res.status_code, 200)
        self.assertIsNotNone(revoke_res.json()["revoked_at"])

    def test_create_invitation_participant_not_found(self):
        res = self.client.post(
            "/api/operator/participants/ghost-id/invitations",
            headers=_op_headers(),
            json={"expires_in_days": 7},
        )
        self.assertEqual(res.status_code, 404)


if __name__ == "__main__":
    unittest.main()
