"""Backup/restore evidence against the real runtime schema (BQ-R3.1 scope E/F).

``test_backup_cli`` exercises the utility against a hand-written schema. This
suite instead drives the actual mission runtime to produce attempts, scored
submissions and immutable package snapshots, then proves a ``VACUUM INTO``
backup taken while the service is live can be restored into a *separate*
location with every historical record and score intact.

The live deployment database is never opened: all work happens inside the
temporary directory owned by :class:`IsolatedRuntime`.
"""
from __future__ import annotations

import sqlite3
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from runtime.api import create_app
from runtime.importer import import_package_directory
from runtime.tests.support import EXAMPLES, IsolatedRuntime
from runtime.player_session import COOKIE_NAME
from tools.backup_cli import create_backup, inspect_db, restore_backup, verify_backup


class HistoricalPreservationTests(unittest.TestCase):
    def setUp(self):
        self._runtime = IsolatedRuntime()
        self.service = self._runtime.service
        self.db_path = self._runtime.db_path
        self.backup_dir = self._runtime.backup_dir
        self.service.register_mission(import_package_directory(EXAMPLES / "spot-the-bait"))
        self.service.register_mission(import_package_directory(EXAMPLES / "sort-the-signals"))
        self.app = create_app(self.service, config=self._runtime.config)
        _, self._session_token = self._runtime.create_test_participant_and_session("hist-player")
        self.client = TestClient(self.app, cookies={COOKIE_NAME: self._session_token})

    def tearDown(self):
        self._runtime.cleanup()

    # -- helpers ---------------------------------------------------------

    def _play_spot_the_bait(self) -> dict:
        """Play one mission to completion and return the final attempt state."""
        start = self.client.post("/api/missions/spot-the-bait/attempts")
        self.assertEqual(start.status_code, 201)
        attempt_id = start.json()["attempt_id"]

        first = self.client.post(
            f"/api/attempts/{attempt_id}/interactions/identify-red-flags/submit",
            json={
                "response": {"evidence_ids": ["sender", "urgent-text"]},
                "idempotency_key": f"preserve-1-{attempt_id}",
            },
        )
        self.assertEqual(first.status_code, 200)

        second = self.client.post(
            f"/api/attempts/{attempt_id}/interactions/choose-response/submit",
            json={
                "response": {"option_id": "verify-independently"},
                "idempotency_key": f"preserve-2-{attempt_id}",
            },
        )
        self.assertEqual(second.status_code, 200)
        self.assertEqual(second.json()["status"], "completed")
        return {"attempt_id": attempt_id, "final": second.json()}

    def _census(self, db: Path) -> dict[str, int]:
        counts = inspect_db(db)["record_counts"]
        return {k: v for k, v in counts.items() if not k.startswith("sqlite_")}

    # -- tests -----------------------------------------------------------

    def test_backup_restore_preserves_attempts_scores_and_snapshots(self):
        played = self._play_spot_the_bait()
        attempt_id = played["attempt_id"]
        expected_raw = played["final"]["raw_score"]
        expected_normalized = played["final"]["normalized_score"]

        source_census = self._census(self.db_path)
        self.assertGreaterEqual(source_census["attempts"], 1)
        self.assertGreaterEqual(source_census["submissions"], 2)
        self.assertGreaterEqual(source_census["package_snapshots"], 1)

        # Backup taken while the application still holds its connection open.
        result = create_backup(db_path=self.db_path, output_dir=self.backup_dir)
        self.assertEqual(result["status"], "success")
        backup_file = Path(result["backup_file"])

        verification = verify_backup(backup_file)
        self.assertEqual(verification["status"], "valid")
        self.assertTrue(verification["integrity_ok"])
        self.assertTrue(verification["foreign_keys_ok"])
        self.assertTrue(verification["checksum_ok"])

        # Restore into a separate location; the live database must be untouched.
        live_before = self.db_path.read_bytes()
        restore_target = self._runtime.root / "recovery" / "restored.db"
        restored = restore_backup(backup_file=backup_file, target_db=restore_target)
        self.assertEqual(restored["status"], "success")
        self.assertNotEqual(restore_target.resolve(), self.db_path.resolve())
        self.assertEqual(self.db_path.read_bytes(), live_before)

        # Every record and score survives the round trip.
        self.assertEqual(self._census(restore_target), source_census)

        conn = sqlite3.connect(f"file:{restore_target}?mode=ro", uri=True)
        try:
            row = conn.execute(
                "SELECT status, raw_score, normalized_score FROM attempts WHERE attempt_id = ?",
                (attempt_id,),
            ).fetchone()
            self.assertIsNotNone(row, "restored database lost the completed attempt")
            self.assertEqual(row[0], "completed")
            self.assertAlmostEqual(row[1], expected_raw, places=6)
            self.assertAlmostEqual(row[2], expected_normalized, places=6)

            submissions = conn.execute(
                "SELECT COUNT(*) FROM submissions WHERE attempt_id = ?", (attempt_id,)
            ).fetchone()[0]
            self.assertEqual(submissions, 2)
        finally:
            conn.close()

    def test_restored_snapshot_still_binds_the_original_package_hash(self):
        """Mission snapshots must remain immutable and attempt-bound after recovery."""
        played = self._play_spot_the_bait()
        attempt_id = played["attempt_id"]

        result = create_backup(db_path=self.db_path, output_dir=self.backup_dir)
        restore_target = self._runtime.root / "recovery" / "snapshot-check.db"
        restore_backup(backup_file=Path(result["backup_file"]), target_db=restore_target)

        conn = sqlite3.connect(f"file:{restore_target}?mode=ro", uri=True)
        try:
            attempt_hash = conn.execute(
                "SELECT canonical_hash FROM attempts WHERE attempt_id = ?", (attempt_id,)
            ).fetchone()[0]
            snapshot = conn.execute(
                "SELECT mission_id, mission_version FROM package_snapshots WHERE canonical_hash = ?",
                (attempt_hash,),
            ).fetchone()
        finally:
            conn.close()

        self.assertIsNotNone(snapshot, "snapshot pinned to the attempt was not recovered")
        self.assertEqual(snapshot[0], "spot-the-bait")

        live_hash = self.service.get_attempt(attempt_id).package.canonical_hash
        self.assertEqual(attempt_hash, live_hash)

    def test_backup_is_a_checkpointed_standalone_file(self):
        """VACUUM INTO must yield a non-WAL file needing no sidecar companions."""
        self._play_spot_the_bait()
        result = create_backup(db_path=self.db_path, output_dir=self.backup_dir)
        backup_file = Path(result["backup_file"])

        self.assertFalse(backup_file.with_name(f"{backup_file.name}-wal").exists())
        self.assertFalse(backup_file.with_name(f"{backup_file.name}-shm").exists())
        self.assertNotEqual(inspect_db(backup_file)["journal_mode"].lower(), "wal")
        self.assertEqual(backup_file.stat().st_mode & 0o777, 0o600)

    def test_restore_refuses_an_unverifiable_backup(self):
        """A truncated or corrupt backup must never reach a restore target."""
        self._play_spot_the_bait()
        result = create_backup(db_path=self.db_path, output_dir=self.backup_dir)
        backup_file = Path(result["backup_file"])

        with backup_file.open("r+b") as handle:
            handle.seek(0)
            handle.write(b"\x00" * 512)

        restore_target = self._runtime.root / "recovery" / "must-not-exist.db"
        with self.assertRaises(RuntimeError):
            restore_backup(backup_file=backup_file, target_db=restore_target)
        self.assertFalse(restore_target.exists())


if __name__ == "__main__":
    unittest.main()
