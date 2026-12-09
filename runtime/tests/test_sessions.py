"""Tests for participant session management (BQ-R3.2 Phase 3)."""
from __future__ import annotations

import datetime
import unittest

from runtime.player_session import (
    COOKIE_NAME,
    _hash_token,
    _session_is_valid,
    create_session,
)
from runtime.tests.support import IsolatedRuntime


class SessionStorageTests(unittest.TestCase):
    def setUp(self):
        self.rt = IsolatedRuntime()
        self.storage = self.rt.service.storage
        org = self.storage.create_organisation(name="Session Org")
        self.participant = self.storage.create_participant(
            organisation_id=org["organisation_id"],
            external_id="sess-player-001",
            status="active",
        )
        self.participant_id = self.participant["participant_id"]

    def tearDown(self):
        self.rt.cleanup()

    def test_create_session_returns_raw_token(self):
        token = create_session(self.storage, self.participant_id)
        self.assertIsInstance(token, str)
        self.assertGreater(len(token), 32)

    def test_session_hash_stored_not_raw_token(self):
        token = create_session(self.storage, self.participant_id)
        session_id = _hash_token(token)
        session = self.storage.get_session(session_id)
        self.assertIsNotNone(session)
        self.assertNotIn(token, str(session))

    def test_get_session_returns_correct_participant(self):
        token = create_session(self.storage, self.participant_id)
        session = self.storage.get_session(_hash_token(token))
        self.assertEqual(session["participant_id"], self.participant_id)

    def test_get_session_missing_returns_none(self):
        result = self.storage.get_session("deadbeef" * 8)
        self.assertIsNone(result)

    def test_session_is_valid_initially(self):
        token = create_session(self.storage, self.participant_id, lifetime_seconds=3600)
        session = self.storage.get_session(_hash_token(token))
        self.assertTrue(_session_is_valid(session))

    def test_expired_session_is_invalid(self):
        token = create_session(self.storage, self.participant_id)
        session = self.storage.get_session(_hash_token(token))
        # Manually patch expires_at to the past
        past = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=1)).isoformat()
        session["expires_at"] = past
        self.assertFalse(_session_is_valid(session))

    def test_revoke_session_marks_revoked_at(self):
        token = create_session(self.storage, self.participant_id)
        session_id = _hash_token(token)
        self.storage.revoke_session(session_id)
        session = self.storage.get_session(session_id)
        self.assertIsNotNone(session["revoked_at"])

    def test_revoked_session_is_invalid(self):
        token = create_session(self.storage, self.participant_id)
        session_id = _hash_token(token)
        self.storage.revoke_session(session_id)
        session = self.storage.get_session(session_id)
        self.assertFalse(_session_is_valid(session))

    def test_revoke_all_participant_sessions(self):
        tokens = [create_session(self.storage, self.participant_id) for _ in range(3)]
        revoked_count = self.storage.revoke_all_participant_sessions(self.participant_id)
        self.assertEqual(revoked_count, 3)
        for token in tokens:
            session = self.storage.get_session(_hash_token(token))
            self.assertIsNotNone(session["revoked_at"])

    def test_revoke_all_only_affects_target_participant(self):
        org = self.storage.get_organisation()
        p2 = self.storage.create_participant(
            organisation_id=org["organisation_id"],
            external_id="other-player",
            status="active",
        )
        token_p1 = create_session(self.storage, self.participant_id)
        token_p2 = create_session(self.storage, p2["participant_id"])
        self.storage.revoke_all_participant_sessions(self.participant_id)
        s1 = self.storage.get_session(_hash_token(token_p1))
        s2 = self.storage.get_session(_hash_token(token_p2))
        self.assertIsNotNone(s1["revoked_at"])
        self.assertIsNone(s2["revoked_at"])

    def test_multiple_sessions_for_same_participant(self):
        tokens = [create_session(self.storage, self.participant_id) for _ in range(2)]
        for token in tokens:
            session = self.storage.get_session(_hash_token(token))
            self.assertIsNotNone(session)
            self.assertTrue(_session_is_valid(session))


if __name__ == "__main__":
    unittest.main()
