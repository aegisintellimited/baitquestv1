"""Regression guard: no test may write to the deployment database.

Three suites once constructed ``MissionRuntimeService()`` with no arguments.
That falls back to ``$BAITQUEST_DB_PATH`` or ``runtime/data/baitquest.db``, so
running the suite created attempts and submissions directly in the deployment
database — a single run added 44 attempts and 36 submissions to it.

The fix (``IsolatedRuntime``) only repaired the three suites that existed at
the time. This module stops the defect being reintroduced: it inspects every
test module's syntax tree and fails if persistence or configuration is left
implicit, naming the offending file and line.
"""
from __future__ import annotations

import ast
import os
import sqlite3
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
TESTS_DIR = Path(__file__).resolve().parent
DEPLOYMENT_DB = REPO_ROOT / "runtime" / "data" / "baitquest.db"

#: Keyword arguments that bind a service to an explicitly chosen database.
EXPLICIT_PERSISTENCE = {"storage", "db_path"}

#: Deliberate, reviewed exception marker. A line carrying this comment is
#: exempt — used where a test must exercise the implicit path on purpose
#: (for example under a patched BAITQUEST_DB_PATH).
ALLOW_MARKER = "isolation-guard: allow"


def _test_modules() -> list[Path]:
    return sorted(p for p in TESTS_DIR.glob("*.py") if p.name != "__init__.py")


def _exempt(source_lines: list[str], lineno: int) -> bool:
    """True when ALLOW_MARKER appears on the call's line or in the comment block
    immediately above it."""
    index = lineno - 1
    if 0 <= index < len(source_lines) and ALLOW_MARKER in source_lines[index]:
        return True
    # Walk back over the contiguous run of comment lines preceding the call.
    index -= 1
    while index >= 0 and source_lines[index].lstrip().startswith("#"):
        if ALLOW_MARKER in source_lines[index]:
            return True
        index -= 1
    return False


def _calls_named(tree: ast.AST, name: str):
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            func = node.func
            if isinstance(func, ast.Name) and func.id == name:
                yield node
            elif isinstance(func, ast.Attribute) and func.attr == name:
                yield node


class ServiceConstructionGuardTests(unittest.TestCase):
    """Every MissionRuntimeService in a test must name its database."""

    def test_no_test_constructs_a_service_without_explicit_persistence(self):
        offenders = []
        for path in _test_modules():
            source = path.read_text(encoding="utf-8")
            lines = source.splitlines()
            tree = ast.parse(source)
            for call in _calls_named(tree, "MissionRuntimeService"):
                keywords = {kw.arg for kw in call.keywords}
                if keywords & EXPLICIT_PERSISTENCE or _exempt(lines, call.lineno):
                    continue
                offenders.append(f"{path.name}:{call.lineno}")

        self.assertEqual(
            offenders,
            [],
            "MissionRuntimeService() without storage= or db_path= falls back to the "
            "deployment database at runtime/data/baitquest.db. Use "
            "runtime.tests.support.IsolatedRuntime instead. Offenders: "
            + ", ".join(offenders),
        )

    def test_no_test_builds_an_app_without_an_explicit_config(self):
        """create_app() without config calls load_config(), which reads ambient
        environment variables and creates runtime/data/backups."""
        offenders = []
        for path in _test_modules():
            source = path.read_text(encoding="utf-8")
            lines = source.splitlines()
            tree = ast.parse(source)
            for call in _calls_named(tree, "create_app"):
                if "config" in {kw.arg for kw in call.keywords} or _exempt(lines, call.lineno):
                    continue
                offenders.append(f"{path.name}:{call.lineno}")

        self.assertEqual(
            offenders,
            [],
            "create_app() in a test must be given config=. Use "
            "runtime.tests.support.IsolatedRuntime().config or support.make_config(). "
            "Offenders: " + ", ".join(offenders),
        )

    def test_support_helper_resolves_outside_the_deployment_data_directory(self):
        from runtime.tests.support import IsolatedRuntime

        runtime = IsolatedRuntime()
        try:
            deployment_dir = DEPLOYMENT_DB.parent.resolve()
            self.assertNotEqual(runtime.db_path.resolve(), DEPLOYMENT_DB.resolve())
            self.assertFalse(
                str(runtime.db_path.resolve()).startswith(str(deployment_dir)),
                f"IsolatedRuntime placed its database inside {deployment_dir}",
            )
            self.assertFalse(
                str(runtime.config.backup_dir.resolve()).startswith(str(deployment_dir)),
                "IsolatedRuntime placed its backup directory inside the deployment data directory",
            )
        finally:
            runtime.cleanup()

    def test_isolated_runtime_actually_persists_to_its_own_file(self):
        """Guards against the helper silently resolving to the shared default."""
        from runtime.importer import import_package_directory
        from runtime.tests.support import EXAMPLES, IsolatedRuntime

        runtime = IsolatedRuntime()
        try:
            runtime.service.register_mission(
                import_package_directory(EXAMPLES / "spot-the-bait")
            )
            runtime.service.create_attempt("spot-the-bait")

            self.assertTrue(
                runtime.db_path.exists(), "IsolatedRuntime wrote nowhere near its own path"
            )
            conn = sqlite3.connect(f"file:{runtime.db_path}?mode=ro", uri=True)
            try:
                written = conn.execute("SELECT COUNT(*) FROM attempts").fetchone()[0]
            finally:
                conn.close()
            self.assertEqual(written, 1)
        finally:
            runtime.cleanup()


class DeploymentDatabaseGuardTests(unittest.TestCase):
    """The deployment database must be absent or untouched while tests run."""

    def test_deployment_database_is_not_opened_by_this_suite(self):
        """A development checkout may hold runtime/data/baitquest.db. If it is
        present it must be byte-identical before and after this test, which only
        exercises isolated runtimes."""
        if not DEPLOYMENT_DB.exists():
            self.skipTest("no local deployment database present in this checkout")

        import hashlib

        def digest() -> str:
            return hashlib.sha256(DEPLOYMENT_DB.read_bytes()).hexdigest()

        before = digest()

        from runtime.importer import import_package_directory
        from runtime.tests.support import EXAMPLES, IsolatedRuntime

        runtime = IsolatedRuntime()
        try:
            runtime.service.register_mission(
                import_package_directory(EXAMPLES / "spot-the-bait")
            )
            runtime.service.create_attempt("spot-the-bait")
        finally:
            runtime.cleanup()

        self.assertEqual(
            before, digest(), "an isolated runtime mutated the deployment database"
        )

    def test_explicit_db_path_is_honoured_verbatim(self):
        """An explicit db_path must be used as given, never merged with a default."""
        import tempfile

        from runtime.service import MissionRuntimeService
        from runtime.storage import SQLiteAttemptStorage

        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "explicit.db"
            service = MissionRuntimeService(db_path=target)
            self.assertIsInstance(service.storage, SQLiteAttemptStorage)
            self.assertEqual(Path(service.storage.db_path).resolve(), target.resolve())

    def test_env_override_redirects_persistence_away_from_the_default(self):
        """BAITQUEST_DB_PATH must win over the built-in default so a deployment
        can keep its database outside the source tree."""
        import tempfile
        from unittest.mock import patch

        from runtime.service import MissionRuntimeService

        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "from-env.db"
            with patch.dict(os.environ, {"BAITQUEST_DB_PATH": str(target)}, clear=False):
                # isolation-guard: allow -- implicit path is the behaviour under test,
                # and BAITQUEST_DB_PATH is redirected to a temporary file above.
                service = MissionRuntimeService()
            self.assertEqual(
                Path(service.storage.db_path).resolve(),
                target.resolve(),
                "BAITQUEST_DB_PATH was ignored; persistence fell back to the default",
            )
            self.assertNotEqual(
                Path(service.storage.db_path).resolve(), DEPLOYMENT_DB.resolve()
            )


if __name__ == "__main__":
    unittest.main()
