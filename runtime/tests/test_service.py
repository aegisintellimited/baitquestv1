from __future__ import annotations

import concurrent.futures
import unittest
from pathlib import Path

from runtime.importer import import_package_directory
from runtime.service import (
    AttemptNotFoundError,
    IdempotencyConflictError,
    SubmissionConflictError,
)
from runtime.tests.support import IsolatedRuntime

REPO_ROOT = Path(__file__).resolve().parents[2]
EXAMPLES = REPO_ROOT / "examples" / "missions"


class ServiceTests(unittest.TestCase):

    def setUp(self):
        self._runtime = IsolatedRuntime()
        self.service = self._runtime.service
        self.spot_pkg = import_package_directory(EXAMPLES / "spot-the-bait")
        self.service.register_mission(self.spot_pkg)

    def tearDown(self):
        self._runtime.cleanup()

    def test_create_and_get_attempt(self):
        attempt = self.service.create_attempt("spot-the-bait")
        self.assertIsNotNone(attempt.attempt_id)
        self.assertEqual(attempt.status, "active")

        state = self.service.get_attempt_state(attempt.attempt_id)
        self.assertEqual(state["attempt_id"], attempt.attempt_id)
        self.assertEqual(state["mission_id"], "spot-the-bait")
        self.assertEqual(state["raw_score"], 0.0)

    def test_idempotent_replays_do_not_double_score(self):
        attempt = self.service.create_attempt("spot-the-bait")
        key = "idemp-key-12345"

        payload = {"evidence_ids": ["sender", "urgent-text"]}
        res1 = self.service.submit_interaction(
            attempt.attempt_id,
            "identify-red-flags",
            payload,
            idempotency_key=key,
        )
        self.assertFalse(res1["replayed"])
        self.assertEqual(res1["score_awarded"], 30.0)
        self.assertEqual(res1["raw_score"], 30.0)

        # Replay exact same request
        res2 = self.service.submit_interaction(
            attempt.attempt_id,
            "identify-red-flags",
            payload,
            idempotency_key=key,
        )
        self.assertTrue(res2["replayed"])
        self.assertEqual(res2["score_awarded"], 30.0)
        # Score must NOT be incremented to 60.0!
        self.assertEqual(res2["raw_score"], 30.0)

    def test_conflicting_payload_with_same_idempotency_key_fails(self):
        attempt = self.service.create_attempt("spot-the-bait")
        key = "idemp-key-conflict"

        self.service.submit_interaction(
            attempt.attempt_id,
            "identify-red-flags",
            {"evidence_ids": ["sender"]},
            idempotency_key=key,
        )

        with self.assertRaises(IdempotencyConflictError):
            self.service.submit_interaction(
                attempt.attempt_id,
                "identify-red-flags",
                {"evidence_ids": ["sender", "urgent-text"]},
                idempotency_key=key,
            )

    def test_duplicate_submission_without_idempotency_fails(self):
        attempt = self.service.create_attempt("spot-the-bait")
        self.service.submit_interaction(
            attempt.attempt_id,
            "identify-red-flags",
            {"evidence_ids": ["sender", "urgent-text"]},
        )

        with self.assertRaises(SubmissionConflictError):
            self.service.submit_interaction(
                attempt.attempt_id,
                "identify-red-flags",
                {"evidence_ids": ["sender", "urgent-text"]},
            )

    def test_different_attempts_are_isolated(self):
        attempt1 = self.service.create_attempt("spot-the-bait")
        attempt2 = self.service.create_attempt("spot-the-bait")

        self.service.submit_interaction(
            attempt1.attempt_id,
            "choose-response",
            {"option_id": "verify-independently"},
        )
        self.assertEqual(self.service.get_attempt_state(attempt1.attempt_id)["raw_score"], 70.0)
        self.assertEqual(self.service.get_attempt_state(attempt2.attempt_id)["raw_score"], 0.0)

    def test_concurrent_duplicate_submissions_safe(self):
        attempt = self.service.create_attempt("spot-the-bait")
        key = "concurrent-key"
        payload = {"evidence_ids": ["sender", "urgent-text"]}

        def submit():
            return self.service.submit_interaction(
                attempt.attempt_id,
                "identify-red-flags",
                payload,
                idempotency_key=key,
            )

        with concurrent.futures.ThreadPoolExecutor(max_workers=5) as executor:
            futures = [executor.submit(submit) for _ in range(5)]
            results = [f.result() for f in futures]

        # Total score must strictly be 30.0, never 60 or 150
        final_state = self.service.get_attempt_state(attempt.attempt_id)
        self.assertEqual(final_state["raw_score"], 30.0)
        # Exactly one non-replayed response and 4 replayed responses
        replayed_count = sum(1 for r in results if r["replayed"])
        self.assertEqual(replayed_count, 4)


if __name__ == "__main__":
    unittest.main()
