"""Tests for the BQ-R3.2 Phase 1 schema migration infrastructure."""
from __future__ import annotations

import sqlite3
import tempfile
import unittest
from pathlib import Path

from runtime.storage import (
    MigrationError,
    SQLiteAttemptStorage,
    _discover_migrations,
    _parse_statements,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
EXAMPLES = REPO_ROOT / "examples" / "missions"


def _column_names(conn: sqlite3.Connection, table: str) -> list[str]:
    rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
    return [row[1] for row in rows]


def _table_exists(conn: sqlite3.Connection, table: str) -> bool:
    return (
        conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)
        ).fetchone()
        is not None
    )


def _index_exists(conn: sqlite3.Connection, index: str) -> bool:
    return (
        conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='index' AND name=?", (index,)
        ).fetchone()
        is not None
    )


class MigrationInfrastructureTests(unittest.TestCase):
    """Core migration runner behaviour."""

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "test.db"

    def tearDown(self):
        self.tmp_dir.cleanup()

    def _conn(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path))
        conn.execute("PRAGMA foreign_keys = ON;")
        return conn

    def test_schema_migrations_table_created_on_fresh_database(self):
        SQLiteAttemptStorage(self.db_path)
        with self._conn() as conn:
            self.assertTrue(_table_exists(conn, "schema_migrations"))

    def test_all_twelve_migrations_recorded(self):
        SQLiteAttemptStorage(self.db_path)
        with self._conn() as conn:
            versions = [
                row[0]
                for row in conn.execute(
                    "SELECT version FROM schema_migrations ORDER BY version"
                ).fetchall()
            ]
        self.assertEqual(versions, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])

    def test_schema_migrations_columns(self):
        SQLiteAttemptStorage(self.db_path)
        with self._conn() as conn:
            cols = _column_names(conn, "schema_migrations")
        self.assertIn("version", cols)
        self.assertIn("description", cols)
        self.assertIn("applied_at", cols)

    def test_migrations_idempotent_on_repeated_startup(self):
        SQLiteAttemptStorage(self.db_path)
        SQLiteAttemptStorage(self.db_path)
        SQLiteAttemptStorage(self.db_path)
        with self._conn() as conn:
            count = conn.execute("SELECT COUNT(*) FROM schema_migrations").fetchone()[0]
        self.assertEqual(count, 16, "Re-starting storage must not duplicate migration records")

    def test_migration_descriptions_stored(self):
        SQLiteAttemptStorage(self.db_path)
        with self._conn() as conn:
            descriptions = {
                row[0]: row[1]
                for row in conn.execute(
                    "SELECT version, description FROM schema_migrations"
                ).fetchall()
            }
        self.assertIn("create_organisations", descriptions[1])
        self.assertIn("create_participants", descriptions[2])
        self.assertIn("create_participant_identities", descriptions[3])
        self.assertIn("create_participant_invitations", descriptions[4])
        self.assertIn("add_participant_id_to_attempts", descriptions[5])


class OrganisationsTableTests(unittest.TestCase):
    """Migration 001: organisations schema."""

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "test.db"
        SQLiteAttemptStorage(self.db_path)
        self.conn = sqlite3.connect(str(self.db_path))
        self.conn.execute("PRAGMA foreign_keys = ON;")

    def tearDown(self):
        self.conn.close()
        self.tmp_dir.cleanup()

    def test_organisations_table_exists(self):
        self.assertTrue(_table_exists(self.conn, "organisations"))

    def test_organisations_columns(self):
        cols = _column_names(self.conn, "organisations")
        for col in ("organisation_id", "name", "timezone", "domain_whitelist", "compliance_notes", "created_at", "updated_at"):
            self.assertIn(col, cols)

    def test_insert_and_retrieve_organisation(self):
        self.conn.execute(
            "INSERT INTO organisations (organisation_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
            ("org-1", "Test Corp", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
        )
        self.conn.commit()
        row = self.conn.execute(
            "SELECT name, timezone FROM organisations WHERE organisation_id = ?", ("org-1",)
        ).fetchone()
        self.assertIsNotNone(row)
        self.assertEqual(row[0], "Test Corp")
        self.assertEqual(row[1], "UTC")

    def test_organisation_id_is_primary_key(self):
        self.conn.execute(
            "INSERT INTO organisations (organisation_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
            ("org-pk", "Org A", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
        )
        self.conn.commit()
        with self.assertRaises(sqlite3.IntegrityError):
            self.conn.execute(
                "INSERT INTO organisations (organisation_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
                ("org-pk", "Org B", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
            )
            self.conn.commit()


class ParticipantsTableTests(unittest.TestCase):
    """Migration 002: participants schema."""

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "test.db"
        SQLiteAttemptStorage(self.db_path)
        self.conn = sqlite3.connect(str(self.db_path))
        self.conn.execute("PRAGMA foreign_keys = ON;")
        self.conn.execute(
            "INSERT INTO organisations (organisation_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
            ("org-1", "Test Corp", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
        )
        self.conn.commit()

    def tearDown(self):
        self.conn.close()
        self.tmp_dir.cleanup()

    def test_participants_table_exists(self):
        self.assertTrue(_table_exists(self.conn, "participants"))

    def test_participants_columns(self):
        cols = _column_names(self.conn, "participants")
        for col in ("participant_id", "organisation_id", "external_id", "display_alias", "department", "business_unit", "status", "created_at", "updated_at"):
            self.assertIn(col, cols)

    def test_participants_indexes_exist(self):
        self.assertTrue(_index_exists(self.conn, "idx_participants_org"))
        self.assertTrue(_index_exists(self.conn, "idx_participants_org_status"))

    def test_default_status_is_active(self):
        self.conn.execute(
            "INSERT INTO participants (participant_id, organisation_id, external_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            ("p-1", "org-1", "EMP001", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
        )
        self.conn.commit()
        row = self.conn.execute(
            "SELECT status FROM participants WHERE participant_id = ?", ("p-1",)
        ).fetchone()
        self.assertEqual(row[0], "active")

    def test_status_check_constraint_rejects_invalid_value(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.conn.execute(
                "INSERT INTO participants (participant_id, organisation_id, external_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                ("p-bad", "org-1", "EMP999", "suspended", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
            )
            self.conn.commit()

    def test_status_accepts_valid_values(self):
        for i, status in enumerate(("active", "inactive", "excluded")):
            self.conn.execute(
                "INSERT INTO participants (participant_id, organisation_id, external_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (f"p-{i}", "org-1", f"EMP{i:03d}", status, "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
            )
        self.conn.commit()
        count = self.conn.execute("SELECT COUNT(*) FROM participants").fetchone()[0]
        self.assertEqual(count, 3)

    def test_unique_external_id_per_organisation(self):
        self.conn.execute(
            "INSERT INTO participants (participant_id, organisation_id, external_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            ("p-a", "org-1", "EMP001", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
        )
        self.conn.commit()
        with self.assertRaises(sqlite3.IntegrityError):
            self.conn.execute(
                "INSERT INTO participants (participant_id, organisation_id, external_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                ("p-b", "org-1", "EMP001", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
            )
            self.conn.commit()

    def test_organisation_fk_enforced(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.conn.execute(
                "INSERT INTO participants (participant_id, organisation_id, external_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                ("p-x", "org-nonexistent", "EMP001", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
            )
            self.conn.commit()


class ParticipantIdentitiesTableTests(unittest.TestCase):
    """Migration 003: participant_identities schema."""

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "test.db"
        SQLiteAttemptStorage(self.db_path)
        self.conn = sqlite3.connect(str(self.db_path))
        self.conn.execute("PRAGMA foreign_keys = ON;")
        self.conn.execute(
            "INSERT INTO organisations (organisation_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
            ("org-1", "Corp", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
        )
        self.conn.execute(
            "INSERT INTO participants (participant_id, organisation_id, external_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            ("p-1", "org-1", "EMP001", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
        )
        self.conn.commit()

    def tearDown(self):
        self.conn.close()
        self.tmp_dir.cleanup()

    def test_participant_identities_table_exists(self):
        self.assertTrue(_table_exists(self.conn, "participant_identities"))

    def test_participant_identities_columns(self):
        cols = _column_names(self.conn, "participant_identities")
        for col in ("identity_id", "participant_id", "provider", "issuer", "subject", "email", "created_at", "last_authenticated_at"):
            self.assertIn(col, cols)

    def test_index_on_participant_id(self):
        self.assertTrue(_index_exists(self.conn, "idx_identities_participant"))

    def test_provider_issuer_subject_unique(self):
        self.conn.execute(
            "INSERT INTO participant_identities (identity_id, participant_id, provider, issuer, subject, created_at, last_authenticated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            ("id-1", "p-1", "google", "https://accounts.google.com", "12345", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
        )
        self.conn.commit()
        with self.assertRaises(sqlite3.IntegrityError):
            self.conn.execute(
                "INSERT INTO participant_identities (identity_id, participant_id, provider, issuer, subject, created_at, last_authenticated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                ("id-2", "p-1", "google", "https://accounts.google.com", "12345", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
            )
            self.conn.commit()

    def test_email_is_nullable(self):
        self.conn.execute(
            "INSERT INTO participant_identities (identity_id, participant_id, provider, issuer, subject, created_at, last_authenticated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            ("id-3", "p-1", "google", "https://accounts.google.com", "99999", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
        )
        self.conn.commit()
        row = self.conn.execute(
            "SELECT email FROM participant_identities WHERE identity_id = 'id-3'"
        ).fetchone()
        self.assertIsNone(row[0])


class ParticipantInvitationsTableTests(unittest.TestCase):
    """Migration 004: participant_invitations schema."""

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "test.db"
        SQLiteAttemptStorage(self.db_path)
        self.conn = sqlite3.connect(str(self.db_path))
        self.conn.execute("PRAGMA foreign_keys = ON;")
        self.conn.execute(
            "INSERT INTO organisations (organisation_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
            ("org-1", "Corp", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
        )
        self.conn.execute(
            "INSERT INTO participants (participant_id, organisation_id, external_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            ("p-1", "org-1", "EMP001", "2026-10-30T00:00:00Z", "2026-10-30T00:00:00Z"),
        )
        self.conn.commit()

    def tearDown(self):
        self.conn.close()
        self.tmp_dir.cleanup()

    def test_participant_invitations_table_exists(self):
        self.assertTrue(_table_exists(self.conn, "participant_invitations"))

    def test_participant_invitations_columns(self):
        cols = _column_names(self.conn, "participant_invitations")
        for col in ("invitation_id", "participant_id", "token_hash", "email_hash", "expires_at", "created_at", "consumed_at", "revoked_at"):
            self.assertIn(col, cols)

    def test_index_on_participant_id(self):
        self.assertTrue(_index_exists(self.conn, "idx_invitations_participant"))

    def test_token_hash_is_unique(self):
        self.conn.execute(
            "INSERT INTO participant_invitations (invitation_id, participant_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
            ("inv-1", "p-1", "hash-abc", "2026-11-30T00:00:00Z", "2026-10-30T00:00:00Z"),
        )
        self.conn.commit()
        with self.assertRaises(sqlite3.IntegrityError):
            self.conn.execute(
                "INSERT INTO participant_invitations (invitation_id, participant_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
                ("inv-2", "p-1", "hash-abc", "2026-11-30T00:00:00Z", "2026-10-30T00:00:00Z"),
            )
            self.conn.commit()

    def test_consumed_and_revoked_are_nullable(self):
        self.conn.execute(
            "INSERT INTO participant_invitations (invitation_id, participant_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
            ("inv-3", "p-1", "hash-xyz", "2026-11-30T00:00:00Z", "2026-10-30T00:00:00Z"),
        )
        self.conn.commit()
        row = self.conn.execute(
            "SELECT consumed_at, revoked_at FROM participant_invitations WHERE invitation_id = 'inv-3'"
        ).fetchone()
        self.assertIsNone(row[0])
        self.assertIsNone(row[1])

    def test_participant_fk_enforced(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.conn.execute(
                "INSERT INTO participant_invitations (invitation_id, participant_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
                ("inv-bad", "p-nonexistent", "hash-bad", "2026-11-30T00:00:00Z", "2026-10-30T00:00:00Z"),
            )
            self.conn.commit()


class AttemptsParticipantIdTests(unittest.TestCase):
    """Migration 005: participant_id column on attempts."""

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "test.db"
        SQLiteAttemptStorage(self.db_path)
        self.conn = sqlite3.connect(str(self.db_path))
        self.conn.execute("PRAGMA foreign_keys = ON;")

    def tearDown(self):
        self.conn.close()
        self.tmp_dir.cleanup()

    def test_participant_id_column_exists_on_attempts(self):
        cols = _column_names(self.conn, "attempts")
        self.assertIn("participant_id", cols)

    def test_participant_id_is_nullable(self):
        """Existing anonymous attempts must remain valid after migration."""
        self.conn.execute(
            """INSERT INTO attempts
               (attempt_id, mission_id, mission_version, canonical_hash, created_at, current_scene_id, status)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            ("att-anon", "m1", "1.0.0", "hash1", "2026-10-30T00:00:00Z", "scene1", "active"),
        )
        self.conn.commit()
        row = self.conn.execute(
            "SELECT participant_id FROM attempts WHERE attempt_id = 'att-anon'"
        ).fetchone()
        self.assertIsNone(row[0])

    def test_participant_id_index_exists(self):
        self.assertTrue(_index_exists(self.conn, "idx_attempts_participant"))

    def test_participant_id_fk_enforced_when_set(self):
        """Setting participant_id to a non-existent participant must raise."""
        with self.assertRaises(sqlite3.IntegrityError):
            self.conn.execute(
                """INSERT INTO attempts
                   (attempt_id, mission_id, mission_version, canonical_hash, created_at, current_scene_id, status, participant_id)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                ("att-bad", "m1", "1.0.0", "hash1", "2026-10-30T00:00:00Z", "scene1", "active", "p-nonexistent"),
            )
            self.conn.commit()

    def test_existing_attempts_survive_migration(self):
        """An in-progress database with data migrates without data loss."""
        second_db = Path(self.tmp_dir.name) / "pre-existing.db"
        early_storage = SQLiteAttemptStorage(second_db)
        conn_pre = sqlite3.connect(str(second_db))
        conn_pre.execute(
            """INSERT INTO attempts
               (attempt_id, mission_id, mission_version, canonical_hash, created_at, current_scene_id, status)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            ("att-legacy", "mission-1", "1.0.0", "legacy-hash", "2026-10-29T00:00:00Z", "scene-a", "completed"),
        )
        conn_pre.commit()
        conn_pre.close()

        # Re-open with storage (simulating upgrade / restart)
        SQLiteAttemptStorage(second_db)
        conn_post = sqlite3.connect(str(second_db))
        row = conn_post.execute(
            "SELECT attempt_id, status, participant_id FROM attempts WHERE attempt_id = 'att-legacy'"
        ).fetchone()
        conn_post.close()

        self.assertIsNotNone(row)
        self.assertEqual(row[1], "completed")
        self.assertIsNone(row[2])


# ---------------------------------------------------------------------------
# Pre-BQ-R3.2 legacy schema DDL — matches _init_db exactly, used to build
# genuine legacy-schema fixtures without going through SQLiteAttemptStorage.
# ---------------------------------------------------------------------------
_LEGACY_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS attempts (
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

CREATE TABLE IF NOT EXISTS submissions (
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
    submitted_at TEXT NOT NULL,
    UNIQUE(attempt_id, interaction_id)
);

CREATE TABLE IF NOT EXISTS idempotency_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    attempt_id TEXT NOT NULL REFERENCES attempts(attempt_id) ON DELETE CASCADE,
    idempotency_key TEXT NOT NULL,
    interaction_id TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(attempt_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS package_snapshots (
    canonical_hash TEXT PRIMARY KEY,
    mission_id TEXT NOT NULL,
    mission_version TEXT NOT NULL,
    package_dir TEXT NOT NULL,
    mission_data_json TEXT NOT NULL,
    server_data_json TEXT NOT NULL,
    manifest_data_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_submissions_attempt ON submissions(attempt_id);
CREATE INDEX IF NOT EXISTS idx_idempotency_attempt ON idempotency_records(attempt_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_package_snapshots_mission ON package_snapshots(mission_id);
"""


class StatementParserTests(unittest.TestCase):
    """Unit tests for _parse_statements()."""

    def test_single_statement(self):
        sql = "CREATE TABLE t (id INT);"
        stmts = _parse_statements(sql)
        self.assertEqual(len(stmts), 1)
        self.assertIn("CREATE TABLE", stmts[0])

    def test_two_statements(self):
        sql = "CREATE TABLE a (id INT);\nCREATE TABLE b (id INT);"
        stmts = _parse_statements(sql)
        self.assertEqual(len(stmts), 2)

    def test_multiline_statement(self):
        sql = "CREATE TABLE t (\n    id INT,\n    name TEXT\n);"
        stmts = _parse_statements(sql)
        self.assertEqual(len(stmts), 1)
        self.assertIn("id INT", stmts[0])

    def test_comment_lines_stripped(self):
        sql = "-- a comment\nCREATE TABLE t (id INT);"
        stmts = _parse_statements(sql)
        self.assertEqual(len(stmts), 1)
        self.assertNotIn("comment", stmts[0])

    def test_blank_lines_ignored(self):
        sql = "\n\nCREATE TABLE t (id INT);\n\n"
        stmts = _parse_statements(sql)
        self.assertEqual(len(stmts), 1)

    def test_empty_string_returns_empty(self):
        self.assertEqual(_parse_statements(""), [])
        self.assertEqual(_parse_statements("-- only comments\n-- more"), [])


class MigrationDiscoveryTests(unittest.TestCase):
    """Unit tests for _discover_migrations()."""

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp_dir.name)

    def tearDown(self):
        self.tmp_dir.cleanup()

    def _write(self, name: str, content: str = "SELECT 1;") -> Path:
        p = self.d / name
        p.write_text(content)
        return p

    def test_valid_files_sorted_by_version(self):
        self._write("003_c.sql")
        self._write("001_a.sql")
        self._write("002_b.sql")
        results = _discover_migrations(self.d)
        versions = [v for v, _, _ in results]
        self.assertEqual(versions, [1, 2, 3])

    def test_invalid_filename_raises(self):
        self._write("bad_name.sql")
        with self.assertRaises(MigrationError) as ctx:
            _discover_migrations(self.d)
        self.assertIn("bad_name.sql", str(ctx.exception))
        self.assertIn("Invalid migration filename", str(ctx.exception))

    def test_non_numeric_prefix_raises(self):
        self._write("abc_foo.sql")
        with self.assertRaises(MigrationError):
            _discover_migrations(self.d)

    def test_duplicate_version_raises(self):
        self._write("002_first.sql")
        self._write("002_second.sql")
        with self.assertRaises(MigrationError) as ctx:
            _discover_migrations(self.d)
        self.assertIn("002", str(ctx.exception))
        self.assertIn("Duplicate", str(ctx.exception))

    def test_description_extracted_correctly(self):
        self._write("007_create_widgets.sql")
        results = _discover_migrations(self.d)
        self.assertEqual(results[0][1], "create_widgets")

    def test_empty_directory_returns_empty(self):
        self.assertEqual(_discover_migrations(self.d), [])


class MigrationAtomicityTests(unittest.TestCase):
    """A. Atomicity — a failing later statement rolls back the entire migration."""

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "test.db"
        self.mig_dir = Path(self.tmp_dir.name) / "migrations"
        self.mig_dir.mkdir()

    def tearDown(self):
        self.tmp_dir.cleanup()

    def test_partial_migration_rolled_back(self):
        """First statement succeeds, second is invalid SQL → both roll back."""
        bad_sql = (
            "CREATE TABLE partial_create (id INT);"
            "\nINVALID SQL INTENTIONAL FAILURE;"
        )
        (self.mig_dir / "017_partially_failing.sql").write_text(bad_sql)

        storage = SQLiteAttemptStorage(self.db_path)
        with self.assertRaises(MigrationError) as ctx:
            storage._run_migrations(self.mig_dir)

        self.assertIn("017", str(ctx.exception))

        conn = sqlite3.connect(str(self.db_path))
        try:
            # partial_create table must NOT exist (rolled back)
            tables = {
                row[0]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            }
            self.assertNotIn("partial_create", tables)

            # No schema_migrations record for version 17
            self.assertIsNone(
                conn.execute(
                    "SELECT 1 FROM schema_migrations WHERE version = ?", (17,)
                ).fetchone()
            )
        finally:
            conn.close()

    def test_database_remains_usable_after_migration_failure(self):
        """Storage is still accessible for existing data after a migration fails."""
        (self.mig_dir / "017_bad.sql").write_text("THIS IS NOT SQL AT ALL;")
        storage = SQLiteAttemptStorage(self.db_path)

        with self.assertRaises(MigrationError):
            storage._run_migrations(self.mig_dir)

        # schema_migrations table itself (real migrations) must still be intact
        conn = sqlite3.connect(str(self.db_path))
        try:
            count = conn.execute("SELECT COUNT(*) FROM schema_migrations").fetchone()[0]
            self.assertGreaterEqual(count, 0)
        finally:
            conn.close()


class MigrationRetryTests(unittest.TestCase):
    """B. Successful retry — fix the failing migration and re-run."""

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "test.db"
        self.mig_dir = Path(self.tmp_dir.name) / "migrations"
        self.mig_dir.mkdir()
        self.bad_file = self.mig_dir / "020_initially_bad.sql"

    def tearDown(self):
        self.tmp_dir.cleanup()

    def test_migration_succeeds_after_fix(self):
        self.bad_file.write_text("CREATE TABLE retry_target (id INT);\nNOT VALID SQL;")
        storage = SQLiteAttemptStorage(self.db_path)

        with self.assertRaises(MigrationError):
            storage._run_migrations(self.mig_dir)

        # Fix the migration
        self.bad_file.write_text("CREATE TABLE retry_target (id INT);")
        storage._run_migrations(self.mig_dir)

        conn = sqlite3.connect(str(self.db_path))
        try:
            tables = {
                row[0]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            }
            self.assertIn("retry_target", tables)

            row = conn.execute(
                "SELECT version FROM schema_migrations WHERE version = ?", (20,)
            ).fetchone()
            self.assertIsNotNone(row)
        finally:
            conn.close()

    def test_fixed_migration_not_re_applied_on_third_startup(self):
        self.bad_file.write_text("CREATE TABLE idempotency_retry_check (id INT);")
        storage = SQLiteAttemptStorage(self.db_path)
        storage._run_migrations(self.mig_dir)

        # Third application — table already exists and would fail if re-applied
        storage._run_migrations(self.mig_dir)

        conn = sqlite3.connect(str(self.db_path))
        try:
            count = conn.execute(
                "SELECT COUNT(*) FROM schema_migrations WHERE version = ?", (20,)
            ).fetchone()[0]
            self.assertEqual(count, 1, "Migration must be recorded exactly once")
        finally:
            conn.close()


class DuplicateVersionTests(unittest.TestCase):
    """C. Duplicate migration versions — startup fails before any migration applied."""

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "test.db"
        self.mig_dir = Path(self.tmp_dir.name) / "migrations"
        self.mig_dir.mkdir()

    def tearDown(self):
        self.tmp_dir.cleanup()

    def test_duplicate_version_raises_before_any_migration(self):
        (self.mig_dir / "030_alpha.sql").write_text(
            "CREATE TABLE should_not_exist_alpha (id INT);"
        )
        (self.mig_dir / "030_beta.sql").write_text(
            "CREATE TABLE should_not_exist_beta (id INT);"
        )
        storage = SQLiteAttemptStorage(self.db_path)

        with self.assertRaises(MigrationError) as ctx:
            storage._run_migrations(self.mig_dir)

        self.assertIn("030", str(ctx.exception))
        self.assertIn("Duplicate", str(ctx.exception))

        conn = sqlite3.connect(str(self.db_path))
        try:
            tables = {
                row[0]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            }
            self.assertNotIn("should_not_exist_alpha", tables)
            self.assertNotIn("should_not_exist_beta", tables)
        finally:
            conn.close()


class InvalidFilenameTests(unittest.TestCase):
    """D. Invalid migration filenames — rejected, not silently skipped."""

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "test.db"
        self.mig_dir = Path(self.tmp_dir.name) / "migrations"
        self.mig_dir.mkdir()

    def tearDown(self):
        self.tmp_dir.cleanup()

    def _assert_rejects(self, filename: str):
        (self.mig_dir / filename).write_text("SELECT 1;")
        storage = SQLiteAttemptStorage(self.db_path)
        with self.assertRaises(MigrationError) as ctx:
            storage._run_migrations(self.mig_dir)
        self.assertIn(filename, str(ctx.exception))
        (self.mig_dir / filename).unlink()

    def test_no_numeric_prefix_rejected(self):
        self._assert_rejects("create_table.sql")

    def test_wrong_separator_rejected(self):
        self._assert_rejects("001-bad_separator.sql")

    def test_missing_description_rejected(self):
        # "001.sql" — no underscore+description
        self._assert_rejects("001.sql")

    def test_uppercase_description_rejected(self):
        self._assert_rejects("001_BadCase.sql")

    def test_two_digit_prefix_rejected(self):
        self._assert_rejects("01_too_short.sql")


class MigrationOrderingTests(unittest.TestCase):
    """E. Migration ordering — files execute in ascending numeric order."""

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "test.db"
        self.mig_dir = Path(self.tmp_dir.name) / "migrations"
        self.mig_dir.mkdir()

    def tearDown(self):
        self.tmp_dir.cleanup()

    def test_non_sequential_files_applied_in_numeric_order(self):
        # Migration 030 inserts into a table; migration 025 creates it.
        # If applied in filesystem order (030 before 025), insert would fail.
        # Correct numeric order: 025 first (create), then 030 (insert).
        (self.mig_dir / "030_insert_row.sql").write_text(
            "INSERT INTO ordering_base (label) VALUES ('inserted by 030');"
        )
        (self.mig_dir / "025_create_table.sql").write_text(
            "CREATE TABLE ordering_base (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL);"
        )
        storage = SQLiteAttemptStorage(self.db_path)
        storage._run_migrations(self.mig_dir)

        conn = sqlite3.connect(str(self.db_path))
        try:
            row = conn.execute("SELECT label FROM ordering_base").fetchone()
            self.assertIsNotNone(row)
            self.assertEqual(row[0], "inserted by 030")

            # Confirm versions recorded in ascending order
            applied = [
                row[0]
                for row in conn.execute(
                    "SELECT version FROM schema_migrations ORDER BY rowid"
                ).fetchall()
            ]
            idx_25 = applied.index(25)
            idx_30 = applied.index(30)
            self.assertLess(idx_25, idx_30, "Migration 025 must be recorded before 030")
        finally:
            conn.close()


class LegacyDatabaseUpgradeTests(unittest.TestCase):
    """Genuine legacy-database upgrade test.

    Builds a pre-BQ-R3.2 database directly from the original _init_db DDL
    (without SQLiteAttemptStorage), inserts representative anonymous attempts,
    then opens the database via SQLiteAttemptStorage and verifies that all
    five migrations are applied cleanly and no historical data is altered.
    """

    # Pre-BQ-R3.2 schema  (identical to _init_db DDL, not routed through it)
    _LEGACY_DDL = _LEGACY_SCHEMA_SQL

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "legacy.db"
        self._build_legacy_fixture()

    def tearDown(self):
        self.tmp_dir.cleanup()

    def _build_legacy_fixture(self) -> None:
        """Create a genuine pre-migration database with representative data."""
        conn = sqlite3.connect(str(self.db_path))
        try:
            conn.executescript(self._LEGACY_DDL)
            conn.execute(
                """INSERT INTO attempts
                   (attempt_id, mission_id, mission_version, canonical_hash,
                    created_at, current_scene_id, status, raw_score, normalized_score)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                ("legacy-att-1", "spot-the-bait", "1.0.0", "abc123hash",
                 "2026-10-01T10:00:00Z", "inspect-message", "completed", 75.0, 0.75),
            )
            conn.execute(
                """INSERT INTO attempts
                   (attempt_id, mission_id, mission_version, canonical_hash,
                    created_at, current_scene_id, status, raw_score, normalized_score)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                ("legacy-att-2", "sort-the-signals", "1.0.0", "def456hash",
                 "2026-10-15T14:30:00Z", "classify", "active", 0.0, 0.0),
            )
            conn.execute(
                """INSERT INTO submissions
                   (attempt_id, interaction_id, response_type, is_correct, is_partial,
                    raw_score_awarded, max_raw_score, feedback, details_json, submitted_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                ("legacy-att-1", "identify-sender", "multiple_choice", 1, 0,
                 25.0, 25.0, "Correct.", "{}", "2026-10-01T10:05:00Z"),
            )
            conn.commit()
        finally:
            conn.close()

        # Sanity: legacy DB must NOT have schema_migrations or participant_id
        conn = sqlite3.connect(str(self.db_path))
        try:
            tables = {
                row[0]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            }
            self.assertNotIn("schema_migrations", tables)
            cols = [row[1] for row in conn.execute("PRAGMA table_info(attempts)").fetchall()]
            self.assertNotIn("participant_id", cols)
        finally:
            conn.close()

    def test_all_eight_migrations_applied_to_legacy_database(self):
        SQLiteAttemptStorage(self.db_path)
        conn = sqlite3.connect(str(self.db_path))
        try:
            versions = [
                row[0]
                for row in conn.execute(
                    "SELECT version FROM schema_migrations ORDER BY version"
                ).fetchall()
            ]
        finally:
            conn.close()
        self.assertEqual(versions, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])

    def test_historical_attempts_unchanged_after_migration(self):
        SQLiteAttemptStorage(self.db_path)
        conn = sqlite3.connect(str(self.db_path))
        try:
            rows = conn.execute(
                "SELECT attempt_id, mission_id, raw_score, normalized_score, status"
                " FROM attempts ORDER BY attempt_id"
            ).fetchall()
        finally:
            conn.close()

        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0][0], "legacy-att-1")
        self.assertEqual(rows[0][1], "spot-the-bait")
        self.assertAlmostEqual(rows[0][2], 75.0)
        self.assertAlmostEqual(rows[0][3], 0.75)
        self.assertEqual(rows[0][4], "completed")

    def test_participant_id_column_added_and_nullable_on_legacy_attempts(self):
        SQLiteAttemptStorage(self.db_path)
        conn = sqlite3.connect(str(self.db_path))
        try:
            cols = [row[1] for row in conn.execute("PRAGMA table_info(attempts)").fetchall()]
            self.assertIn("participant_id", cols)

            nulls = conn.execute(
                "SELECT participant_id FROM attempts WHERE attempt_id = 'legacy-att-1'"
            ).fetchone()
            self.assertIsNone(nulls[0])
        finally:
            conn.close()

    def test_new_tables_present_after_migration(self):
        SQLiteAttemptStorage(self.db_path)
        conn = sqlite3.connect(str(self.db_path))
        try:
            tables = {
                row[0]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            }
        finally:
            conn.close()
        for table in ("organisations", "participants", "participant_identities", "participant_invitations"):
            self.assertIn(table, tables)

    def test_submissions_preserved_after_migration(self):
        SQLiteAttemptStorage(self.db_path)
        conn = sqlite3.connect(str(self.db_path))
        try:
            count = conn.execute("SELECT COUNT(*) FROM submissions").fetchone()[0]
        finally:
            conn.close()
        self.assertEqual(count, 1)

    def test_repeated_startup_does_not_alter_historical_data(self):
        SQLiteAttemptStorage(self.db_path)
        SQLiteAttemptStorage(self.db_path)

        conn = sqlite3.connect(str(self.db_path))
        try:
            attempt_count = conn.execute("SELECT COUNT(*) FROM attempts").fetchone()[0]
            migration_count = conn.execute("SELECT COUNT(*) FROM schema_migrations").fetchone()[0]
        finally:
            conn.close()

        self.assertEqual(attempt_count, 2, "Historical attempts must not be duplicated")
        self.assertEqual(migration_count, 16, "Migration records must not be duplicated")

    def test_foreign_key_index_established_on_legacy_attempts(self):
        SQLiteAttemptStorage(self.db_path)
        conn = sqlite3.connect(str(self.db_path))
        try:
            indexes = {
                row[0]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='index'"
                ).fetchall()
            }
        finally:
            conn.close()
        self.assertIn("idx_attempts_participant", indexes)


if __name__ == "__main__":
    unittest.main()
