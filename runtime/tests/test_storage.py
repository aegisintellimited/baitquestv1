from __future__ import annotations

import concurrent.futures
import tempfile
import unittest
from pathlib import Path

from runtime.evaluator import evaluate_interaction_response
from runtime.importer import import_package_directory
from runtime.storage import (
    AttemptNotFoundError,
    IdempotencyConflictError,
    MissionAttempt,
    MissionIntegrityError,
    SQLiteAttemptStorage,
    SubmissionConflictError,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
EXAMPLES = REPO_ROOT / "examples" / "missions"


class StorageTests(unittest.TestCase):

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "test_attempts.db"
        self.storage = SQLiteAttemptStorage(self.db_path)
        self.spot_pkg = import_package_directory(EXAMPLES / "spot-the-bait")

    def tearDown(self):
        self.tmp_dir.cleanup()

    def test_attempt_survives_storage_restart(self):
        attempt = MissionAttempt(
            attempt_id="att-test-restart-1",
            package=self.spot_pkg,
            created_at="2026-10-28T12:00:00Z",
            current_scene_id="inspect-message",
        )
        self.storage.save_new_attempt(attempt)

        # Submit first interaction
        res1 = self.storage.submit_interaction(
            attempt_id="att-test-restart-1",
            interaction_id="identify-red-flags",
            response_payload={"evidence_ids": ["sender", "urgent-text"]},
            package=self.spot_pkg,
            idempotency_key="restart-key-1",
        )
        self.assertFalse(res1["replayed"])
        self.assertEqual(res1["score_awarded"], 30.0)

        # "RESTART SERVER" by closing connection and creating a new storage instance pointing to same file
        restarted_storage = SQLiteAttemptStorage(self.db_path)
        recovered_attempt = restarted_storage.get_attempt("att-test-restart-1", self.spot_pkg)

        self.assertIsNotNone(recovered_attempt)
        self.assertEqual(recovered_attempt.attempt_id, "att-test-restart-1")
        self.assertEqual(recovered_attempt.raw_score, 30.0)
        self.assertEqual(recovered_attempt.status, "active")
        self.assertIn("identify-red-flags", recovered_attempt.submissions)

        # Replaying submission after restart must return cached result without double scoring
        res_replay = restarted_storage.submit_interaction(
            attempt_id="att-test-restart-1",
            interaction_id="identify-red-flags",
            response_payload={"evidence_ids": ["sender", "urgent-text"]},
            package=self.spot_pkg,
            idempotency_key="restart-key-1",
        )
        self.assertTrue(res_replay["replayed"])
        self.assertEqual(res_replay["raw_score"], 30.0)

        # Submit second interaction on restarted storage
        res2 = restarted_storage.submit_interaction(
            attempt_id="att-test-restart-1",
            interaction_id="choose-response",
            response_payload={"option_id": "verify-independently"},
            package=self.spot_pkg,
            idempotency_key="restart-key-2",
        )
        self.assertFalse(res2["replayed"])
        self.assertEqual(res2["raw_score"], 100.0)
        self.assertEqual(res2["normalized_score"], 100.0)
        self.assertEqual(res2["status"], "completed")

        # Verify state after second simulated restart
        second_restart = SQLiteAttemptStorage(self.db_path)
        final_attempt = second_restart.get_attempt("att-test-restart-1", self.spot_pkg)
        self.assertEqual(final_attempt.status, "completed")
        self.assertEqual(final_attempt.raw_score, 100.0)
        self.assertEqual(len(final_attempt.submissions), 2)

    def test_conflicting_idempotency_payload_after_restart_fails(self):
        attempt = MissionAttempt(
            attempt_id="att-conflict-restart",
            package=self.spot_pkg,
            created_at="2026-10-28T12:00:00Z",
            current_scene_id="inspect-message",
        )
        self.storage.save_new_attempt(attempt)
        self.storage.submit_interaction(
            attempt_id="att-conflict-restart",
            interaction_id="identify-red-flags",
            response_payload={"evidence_ids": ["sender"]},
            package=self.spot_pkg,
            idempotency_key="conflict-key",
        )

        # Restart
        restarted_storage = SQLiteAttemptStorage(self.db_path)
        with self.assertRaises(IdempotencyConflictError):
            restarted_storage.submit_interaction(
                attempt_id="att-conflict-restart",
                interaction_id="identify-red-flags",
                response_payload={"evidence_ids": ["sender", "urgent-text"]},
                package=self.spot_pkg,
                idempotency_key="conflict-key",
            )

    def test_hash_mismatch_prevents_evaluating_incompatible_attempt(self):
        # Create attempt with altered package hash
        attempt = MissionAttempt(
            attempt_id="att-mismatch",
            package=self.spot_pkg,
            created_at="2026-10-28T12:00:00Z",
            current_scene_id="inspect-message",
        )
        # Store with fake hash directly
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute(
                """
                INSERT INTO attempts (
                    attempt_id, mission_id, mission_version, canonical_hash,
                    created_at, current_scene_id, status, raw_score, normalized_score
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 0.0, 0.0)
                """,
                ("att-mismatch", "spot-the-bait", "1.0.0", "0000000000000000000000000000000000000000000000000000000000000000", "2026-10-28T12:00:00Z", "inspect-message", "active")
            )

        with self.assertRaises(MissionIntegrityError):
            self.storage.get_attempt("att-mismatch", self.spot_pkg)

        with self.assertRaises(MissionIntegrityError):
            self.storage.submit_interaction(
                attempt_id="att-mismatch",
                interaction_id="identify-red-flags",
                response_payload={"evidence_ids": ["sender"]},
                package=self.spot_pkg,
            )

    def test_concurrent_sqlite_submissions_safe(self):
        attempt = MissionAttempt(
            attempt_id="att-concurrent-sqlite",
            package=self.spot_pkg,
            created_at="2026-10-28T12:00:00Z",
            current_scene_id="inspect-message",
        )
        self.storage.save_new_attempt(attempt)
        key = "concurrent-sqlite-key"
        payload = {"evidence_ids": ["sender", "urgent-text"]}

        def submit():
            storage_worker = SQLiteAttemptStorage(self.db_path)
            return storage_worker.submit_interaction(
                "att-concurrent-sqlite",
                "identify-red-flags",
                payload,
                self.spot_pkg,
                idempotency_key=key,
            )

        with concurrent.futures.ThreadPoolExecutor(max_workers=5) as executor:
            futures = [executor.submit(submit) for _ in range(5)]
            results = [f.result() for f in futures]

        replayed_count = sum(1 for r in results if r["replayed"])
        self.assertEqual(replayed_count, 4)

        final_attempt = self.storage.get_attempt("att-concurrent-sqlite", self.spot_pkg)
        self.assertEqual(final_attempt.raw_score, 30.0)

    def test_idempotent_replay_consistency_after_subsequent_submissions(self):
        """Regression test: verify replaying interaction A returns its original submission result

        even after subsequent interaction B has mutated attempt score and completion state.
        """
        attempt = MissionAttempt(
            attempt_id="att-regression-consistency",
            package=self.spot_pkg,
            created_at="2026-10-28T12:00:00Z",
            current_scene_id="inspect-message",
        )
        self.storage.save_new_attempt(attempt)

        key_a = "idem-key-interaction-a"
        payload_a = {"evidence_ids": ["sender", "urgent-text"]}

        # 1. Submit interaction A
        res_a = self.storage.submit_interaction(
            attempt_id="att-regression-consistency",
            interaction_id="identify-red-flags",
            response_payload=payload_a,
            package=self.spot_pkg,
            idempotency_key=key_a,
        )
        self.assertFalse(res_a["replayed"])
        self.assertEqual(res_a["raw_score"], 30.0)
        self.assertEqual(res_a["status"], "active")

        # 2. Submit interaction B, which mutates attempt to 100 points and 'completed'
        key_b = "idem-key-interaction-b"
        payload_b = {"option_id": "verify-independently"}
        res_b = self.storage.submit_interaction(
            attempt_id="att-regression-consistency",
            interaction_id="choose-response",
            response_payload=payload_b,
            package=self.spot_pkg,
            idempotency_key=key_b,
        )
        self.assertFalse(res_b["replayed"])
        self.assertEqual(res_b["raw_score"], 100.0)
        self.assertEqual(res_b["status"], "completed")

        # 3. Replay interaction A with original key and identical payload
        replay_a = self.storage.submit_interaction(
            attempt_id="att-regression-consistency",
            interaction_id="identify-red-flags",
            response_payload=payload_a,
            package=self.spot_pkg,
            idempotency_key=key_a,
        )
        self.assertTrue(replay_a["replayed"])
        # Original submission result preserved consistently:
        self.assertEqual(replay_a["score_awarded"], 30.0)
        self.assertEqual(replay_a["raw_score"], 30.0)
        self.assertEqual(replay_a["status"], "active")
        self.assertEqual(replay_a["feedback"], res_a["feedback"])
        # Also provides caller visibility of current attempt state:
        self.assertEqual(replay_a["current_attempt_raw_score"], 100.0)
        self.assertEqual(replay_a["current_attempt_status"], "completed")

        # 4. Verify conflicting payload with key_a is rejected
        with self.assertRaises(IdempotencyConflictError):
            self.storage.submit_interaction(
                attempt_id="att-regression-consistency",
                interaction_id="identify-red-flags",
                response_payload={"evidence_ids": ["sender"]},
                package=self.spot_pkg,
                idempotency_key=key_a,
            )


if __name__ == "__main__":
    unittest.main()
