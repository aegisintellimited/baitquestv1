"""Automated tests for tools.backup_cli (VACUUM INTO, checksum, integrity, restore)."""
import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path

from tools.backup_cli import (
    create_backup,
    inspect_db,
    main,
    restore_backup,
    verify_backup,
)


class BackupCliTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self.tmpdir.name)
        self.src_db = self.tmp_path / "source.db"
        self.backup_dir = self.tmp_path / "backups"
        self.backup_dir.mkdir(parents=True, exist_ok=True)

        # Seed source database with schema matching BaitQuest
        conn = sqlite3.connect(str(self.src_db))
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.executescript(
            """
            CREATE TABLE attempts (
                attempt_id TEXT PRIMARY KEY,
                mission_id TEXT NOT NULL,
                mission_version TEXT NOT NULL,
                canonical_hash TEXT NOT NULL,
                created_at TEXT NOT NULL,
                current_scene_id TEXT NOT NULL,
                status TEXT NOT NULL,
                raw_score REAL NOT NULL DEFAULT 0.0,
                normalized_score REAL NOT NULL DEFAULT 0.0
            );

            CREATE TABLE submissions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                attempt_id TEXT NOT NULL REFERENCES attempts(attempt_id) ON DELETE CASCADE,
                interaction_id TEXT NOT NULL,
                response_type TEXT NOT NULL,
                is_correct INTEGER NOT NULL,
                is_partial INTEGER NOT NULL,
                raw_score_awarded REAL NOT NULL,
                max_raw_score REAL NOT NULL,
                feedback TEXT NOT NULL,
                details_json TEXT NOT NULL,
                submitted_at TEXT NOT NULL
            );

            CREATE TABLE package_snapshots (
                canonical_hash TEXT PRIMARY KEY,
                mission_id TEXT NOT NULL,
                mission_version TEXT NOT NULL,
                package_dir TEXT NOT NULL,
                mission_data_json TEXT NOT NULL,
                server_data_json TEXT NOT NULL,
                manifest_data_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            INSERT INTO attempts VALUES (
                'att-100', 'spot-the-bait', '1.0.0', 'hash123',
                '2026-10-30T10:00:00Z', 'scene_1', 'completed', 100.0, 100.0
            );
            INSERT INTO attempts VALUES (
                'att-101', 'sort-the-signals', '1.0.0', 'hash456',
                '2026-10-30T10:05:00Z', 'scene_2', 'active', 50.0, 50.0
            );

            INSERT INTO submissions VALUES (
                1, 'att-100', 'q1', 'single_choice', 1, 0, 100.0, 100.0, 'Well done', '{}', '2026-10-30T10:01:00Z'
            );

            INSERT INTO package_snapshots VALUES (
                'hash123', 'spot-the-bait', '1.0.0', '/pkg/spot', '{}', '{}', '{}', '2026-10-30T10:00:00Z'
            );
            """
        )
        conn.commit()
        conn.close()

    def tearDown(self):
        self.tmpdir.cleanup()

    def test_create_and_verify_backup(self):
        result = create_backup(db_path=self.src_db, output_dir=self.backup_dir)
        self.assertEqual(result["status"], "success")

        backup_file = Path(result["backup_file"])
        sha256_file = Path(result["sha256_file"])

        self.assertTrue(backup_file.exists())
        self.assertTrue(sha256_file.exists())

        # Check permissions (0600 on POSIX)
        mode = backup_file.stat().st_mode & 0o777
        self.assertEqual(mode, 0o600)

        # Verification
        v_res = verify_backup(backup_file, checksum_file=sha256_file)
        self.assertEqual(v_res["status"], "valid")
        self.assertTrue(v_res["integrity_ok"])
        self.assertTrue(v_res["foreign_keys_ok"])
        self.assertTrue(v_res["checksum_ok"])
        self.assertEqual(v_res["records"]["attempts"], 2)
        self.assertEqual(v_res["records"]["submissions"], 1)
        self.assertEqual(v_res["records"]["package_snapshots"], 1)

    def test_backup_overwrite_protection(self):
        custom_out = self.backup_dir / "custom.db"
        create_backup(db_path=self.src_db, output_file=custom_out)

        # Second attempt without force must fail
        with self.assertRaises(FileExistsError):
            create_backup(db_path=self.src_db, output_file=custom_out, force=False)

        # With force=True must succeed
        res = create_backup(db_path=self.src_db, output_file=custom_out, force=True)
        self.assertEqual(res["status"], "success")

    def test_verify_detects_corrupted_checksum(self):
        result = create_backup(db_path=self.src_db, output_dir=self.backup_dir)
        backup_file = Path(result["backup_file"])
        sha256_file = Path(result["sha256_file"])

        # Corrupt checksum file
        sha256_file.write_text("badhash000000000000000000000000000000000000000000000000000000000  file.db\n")
        v_res = verify_backup(backup_file, checksum_file=sha256_file)
        self.assertEqual(v_res["status"], "invalid")
        self.assertFalse(v_res["checksum_ok"])

    def test_restore_into_separate_location(self):
        result = create_backup(db_path=self.src_db, output_dir=self.backup_dir)
        backup_file = Path(result["backup_file"])

        restore_target = self.tmp_path / "restored" / "target.db"
        r_res = restore_backup(backup_file=backup_file, target_db=restore_target)
        self.assertEqual(r_res["status"], "success")
        self.assertTrue(restore_target.exists())

        # Inspect restored database records
        inspection = inspect_db(restore_target)
        self.assertEqual(inspection["record_counts"]["attempts"], 2)
        self.assertEqual(inspection["record_counts"]["submissions"], 1)
        self.assertEqual(inspection["record_counts"]["package_snapshots"], 1)

        # Query restored database directly
        conn = sqlite3.connect(str(restore_target))
        cur = conn.cursor()
        cur.execute("SELECT attempt_id, raw_score FROM attempts WHERE attempt_id = 'att-100';")
        row = cur.fetchone()
        self.assertEqual(row, ("att-100", 100.0))
        conn.close()

    def test_restore_preserves_existing_target_archive(self):
        result = create_backup(db_path=self.src_db, output_dir=self.backup_dir)
        backup_file = Path(result["backup_file"])

        target = self.tmp_path / "existing.db"
        target.write_text("prior content")

        # Overwrite requires force
        with self.assertRaises(FileExistsError):
            restore_backup(backup_file=backup_file, target_db=target, force=False)

        # Restore with force and backup_existing=True
        r_res = restore_backup(backup_file=backup_file, target_db=target, force=True, backup_existing=True)
        self.assertEqual(r_res["status"], "success")
        self.assertIsNotNone(r_res["existing_archive"])
        self.assertTrue(Path(r_res["existing_archive"]).exists())

    def test_cli_subcommands(self):
        # 1. CLI backup
        code = main([
            "backup",
            "--db-path", str(self.src_db),
            "--output-dir", str(self.backup_dir),
            "--json",
        ])
        self.assertEqual(code, 0)

        # Find generated backup
        backups = list(self.backup_dir.glob("*.db"))
        self.assertGreater(len(backups), 0)
        latest_backup = backups[0]

        # 2. CLI verify
        code = main(["verify", str(latest_backup), "--json"])
        self.assertEqual(code, 0)

        # 3. CLI inspect
        code = main(["inspect", str(latest_backup), "--json"])
        self.assertEqual(code, 0)

        # 4. CLI restore
        restore_path = self.tmp_path / "cli-restored.db"
        code = main([
            "restore",
            str(latest_backup),
            "--target-db", str(restore_path),
            "--json",
        ])
        self.assertEqual(code, 0)
        self.assertTrue(restore_path.exists())


if __name__ == "__main__":
    unittest.main()
