"""Shared helpers that keep automated tests isolated from deployment data.

Tests must never open the deployment database (``runtime/data/baitquest.db``).
Doing so mutates historical attempts, scores and mission snapshots that the
pilot is required to preserve, so every suite builds its service against a
throwaway SQLite file inside a temporary directory instead.
"""
from __future__ import annotations

import tempfile
from pathlib import Path

from runtime.config import RuntimeConfig
from runtime.service import MissionRuntimeService

REPO_ROOT = Path(__file__).resolve().parents[2]
EXAMPLES = REPO_ROOT / "examples" / "missions"

TEST_OPERATOR_KEY = "test-operator-secret-key-32-chars-long"


class IsolatedRuntime:
    """An isolated runtime service plus matching configuration for one test case.

    ``missions_dir`` is left unset by default so discovery behaviour matches a
    bare ``MissionRuntimeService()``; only persistence is redirected.
    """

    def __init__(self, missions_dir: Path | None = None) -> None:
        self._tmpdir = tempfile.TemporaryDirectory(prefix="baitquest-test-")
        self.root = Path(self._tmpdir.name)
        self.db_path = self.root / "baitquest-test.db"
        self.backup_dir = self.root / "backups"
        self.backup_dir.mkdir(parents=True, exist_ok=True)
        self.missions_dir = missions_dir

        self.service = MissionRuntimeService(
            missions_dir=missions_dir,
            db_path=self.db_path,
        )
        self.config = RuntimeConfig(
            env="testing",
            operator_api_key=TEST_OPERATOR_KEY,
            db_path=self.db_path,
            backup_dir=self.backup_dir,
            missions_dir=missions_dir or EXAMPLES,
            log_level="warning",
            domain="localhost",
            tls_mode="disabled",
        )

    def create_test_participant_and_session(self, external_id: str = "test-player-001") -> tuple[dict, str]:
        """Create an active participant and a valid session token for API tests.

        Returns (participant_dict, raw_session_token).
        Set the cookie ``bq_session=<token>`` on TestClient calls that require auth.
        """
        from runtime.player_session import create_session
        org = self.service.storage.get_organisation()
        if org is None:
            org = self.service.storage.create_organisation(name="Test Org")
        participant = self.service.storage.create_participant(
            organisation_id=org["organisation_id"],
            external_id=external_id,
            full_name="Test Player",
            status="active",
        )
        token = create_session(
            self.service.storage,
            participant_id=participant["participant_id"],
            lifetime_seconds=3600,
        )
        return participant, token

    def cleanup(self) -> None:
        self._tmpdir.cleanup()

def make_config(
    db_path: Path,
    missions_dir: Path | None = None,
    backup_dir: Path | None = None,
    env: str = "testing",
) -> RuntimeConfig:
    """Build an explicit RuntimeConfig for a test.

    Passing one of these to ``create_app`` keeps a test off ``load_config()``,
    which would otherwise read ambient environment variables and create
    ``runtime/data/backups`` in the deployment data directory.
    """
    backup_dir = backup_dir or (db_path.parent / "backups")
    backup_dir.mkdir(parents=True, exist_ok=True)
    return RuntimeConfig(
        env=env,
        operator_api_key=TEST_OPERATOR_KEY,
        db_path=db_path,
        backup_dir=backup_dir,
        missions_dir=missions_dir or EXAMPLES,
        log_level="warning",
        domain="localhost",
        tls_mode="disabled",
    )
