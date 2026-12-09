from __future__ import annotations

import io
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

# Add cli directory and repo root to sys.path
REPO_ROOT = Path(__file__).resolve().parents[3]
CLI_DIR = Path(__file__).resolve().parents[1]
if str(CLI_DIR) not in sys.path:
    sys.path.insert(0, str(CLI_DIR))
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from cli import main
from runtime.importer import import_package_archive
from runtime.service import MissionRuntimeService
from runtime.storage import SQLiteAttemptStorage

EXAMPLES = REPO_ROOT / "examples" / "missions"


class MissionCliTests(unittest.TestCase):

    def run_cli(self, *args: str) -> tuple[int, str, str]:
        stdout_buf = io.StringIO()
        stderr_buf = io.StringIO()
        old_stdout, old_stderr = sys.stdout, sys.stderr
        sys.stdout, sys.stderr = stdout_buf, stderr_buf
        try:
            code = main(list(args))
        except SystemExit as exc:
            code = exc.code if isinstance(exc.code, int) else (0 if exc.code is None else 1)
        finally:
            sys.stdout, sys.stderr = old_stdout, old_stderr
        return code, stdout_buf.getvalue(), stderr_buf.getvalue()

    def test_validate_reference_missions(self):
        code, out, err = self.run_cli("validate", str(EXAMPLES / "spot-the-bait"), "--json")
        self.assertEqual(code, 0)
        data = json.loads(out)
        self.assertTrue(data["valid"])
        self.assertEqual(data["canonical_package_sha256"], "d8d933f02eab89acccc5437c2eb63b35dafc79398f12a55373d4127710173f41")

        code2, out2, err2 = self.run_cli("validate", str(EXAMPLES / "sort-the-signals"), "--json")
        self.assertEqual(code2, 0)
        data2 = json.loads(out2)
        self.assertTrue(data2["valid"])

    def test_validate_rejects_nonexistent_directory(self):
        code, out, err = self.run_cli("validate", "/nonexistent/directory/path")
        self.assertEqual(code, 1)
        self.assertIn("not a directory", err)

    def test_hash_command_on_directory(self):
        code, out, err = self.run_cli("hash", str(EXAMPLES / "spot-the-bait"), "--json")
        self.assertEqual(code, 0)
        data = json.loads(out)
        self.assertEqual(data["type"], "directory")
        self.assertEqual(data["canonical_package_sha256"], "d8d933f02eab89acccc5437c2eb63b35dafc79398f12a55373d4127710173f41")

    def test_package_and_inspect_lifecycle(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            out_zip = Path(tmp_dir) / "spot-packaged.zip"

            # 1. Package spot-the-bait
            code, out, err = self.run_cli(
                "package",
                str(EXAMPLES / "spot-the-bait"),
                "-o",
                str(out_zip),
                "--json",
            )
            self.assertEqual(code, 0, err)
            pkg_data = json.loads(out)
            self.assertTrue(pkg_data["success"])
            self.assertEqual(pkg_data["mission_id"], "spot-the-bait")
            self.assertTrue(out_zip.is_file())

            # 2. Package determinism: packaging identical directory again produces identical bytes
            out_zip2 = Path(tmp_dir) / "spot-packaged-2.zip"
            code2, out2, err2 = self.run_cli(
                "package",
                str(EXAMPLES / "spot-the-bait"),
                "-o",
                str(out_zip2),
                "--json",
            )
            self.assertEqual(code2, 0)
            pkg_data2 = json.loads(out2)
            self.assertEqual(pkg_data["archive_file_sha256"], pkg_data2["archive_file_sha256"])
            self.assertEqual(out_zip.read_bytes(), out_zip2.read_bytes())

            # 3. Test overwrite prevention without -f
            code_no_f, out_no_f, err_no_f = self.run_cli(
                "package",
                str(EXAMPLES / "spot-the-bait"),
                "-o",
                str(out_zip),
            )
            self.assertEqual(code_no_f, 1)
            self.assertIn("already exists", err_no_f)

            # 4. Inspect the generated archive
            code_insp, out_insp, err_insp = self.run_cli("inspect", str(out_zip), "--json")
            self.assertEqual(code_insp, 0)
            insp_data = json.loads(out_insp)
            self.assertTrue(insp_data["valid"])
            self.assertEqual(insp_data["mission_id"], "spot-the-bait")
            self.assertEqual(insp_data["scenes_count"], 2)
            self.assertEqual(insp_data["interactions_count"], 2)

            # 5. Hash the generated archive
            code_hash, out_hash, err_hash = self.run_cli("hash", str(out_zip), "--json")
            self.assertEqual(code_hash, 0)
            hash_data = json.loads(out_hash)
            self.assertEqual(hash_data["type"], "archive")
            self.assertEqual(hash_data["canonical_package_sha256"], pkg_data["canonical_package_sha256"])
            self.assertEqual(hash_data["archive_file_sha256"], pkg_data["archive_file_sha256"])

            # 6. Verify that runtime importer accepts generated archive
            imported = import_package_archive(out_zip)
            try:
                self.assertEqual(imported.mission_id, "spot-the-bait")
                self.assertEqual(imported.canonical_hash, pkg_data["canonical_package_sha256"])
            finally:
                imported.cleanup()

    def test_overwrite_failure_preserves_existing_archive(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            out_zip = Path(tmp_dir) / "spot-packaged.zip"

            # Create a valid archive to serve as the existing destination.
            code, out, err = self.run_cli(
                "package",
                str(EXAMPLES / "spot-the-bait"),
                "-o",
                str(out_zip),
                "--json",
            )
            self.assertEqual(code, 0, err)
            original_bytes = out_zip.read_bytes()

            # Simulate an OS-level failure during atomic replacement.
            with patch("cli.os.replace", side_effect=OSError("simulated replacement failure")):
                failed_code, failed_out, failed_err = self.run_cli(
                    "package",
                    str(EXAMPLES / "spot-the-bait"),
                    "-o",
                    str(out_zip),
                    "--overwrite",
                    "--json",
                )

            self.assertEqual(failed_code, 1)
            self.assertTrue(out_zip.is_file())
            self.assertEqual(out_zip.read_bytes(), original_bytes)
            self.assertIn("simulated replacement failure", failed_out)

    def test_package_rejects_invalid_directory(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            bad_dir = Path(tmp_dir) / "bad-mission"
            shutil.copytree(EXAMPLES / "spot-the-bait", bad_dir)
            # Inject undeclared file
            (bad_dir / "rogue.txt").write_text("evil")

            out_zip = Path(tmp_dir) / "should-fail.zip"
            code, out, err = self.run_cli("package", str(bad_dir), "-o", str(out_zip))
            self.assertEqual(code, 1)
            self.assertIn("undeclared package file", err)
            self.assertFalse(out_zip.exists())

    def test_package_sort_the_signals(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            out_zip = Path(tmp_dir) / "signals-pkg.zip"
            code, out, err = self.run_cli(
                "package",
                str(EXAMPLES / "sort-the-signals"),
                "-o",
                str(out_zip),
                "--json",
            )
            self.assertEqual(code, 0, err)
            data = json.loads(out)
            self.assertEqual(data["mission_id"], "sort-the-signals")
            self.assertEqual(data["canonical_package_sha256"], "8dc83e67d680239543259e7bd6b049b92fcbfcb6096dad045e4e81639707a36b")

    def test_new_command_creates_valid_scaffold(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            code, out, err = self.run_cli(
                "new",
                "payment-verification",
                "-o",
                tmp_dir,
                "--json",
            )
            self.assertEqual(code, 0, err)
            data = json.loads(out)
            self.assertTrue(data["success"])
            self.assertEqual(data["mission_id"], "payment-verification")
            self.assertEqual(data["title"], "Payment Verification")
            self.assertTrue(data["valid"])
            self.assertTrue(len(data["canonical_package_sha256"]) == 64)

            dest_path = Path(tmp_dir) / "payment-verification"
            self.assertTrue((dest_path / "mission.yaml").is_file())
            self.assertTrue((dest_path / "server.yaml").is_file())
            self.assertTrue((dest_path / "asset-manifest.yaml").is_file())
            self.assertTrue((dest_path / "README.md").is_file())
            self.assertTrue((dest_path / "assets" / "scenario-visual.svg").is_file())

            # Verify that validate subcommand succeeds on generated scaffold
            v_code, v_out, v_err = self.run_cli("validate", str(dest_path), "--json")
            self.assertEqual(v_code, 0, v_err)
            v_data = json.loads(v_out)
            self.assertTrue(v_data["valid"])
            self.assertEqual(v_data["canonical_package_sha256"], data["canonical_package_sha256"])

    def test_new_command_rejects_invalid_names(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            invalid_names = [
                "PaymentVerification",    # CamelCase
                "payment_verification",    # snake_case
                "payment verification",    # spaces
                "payment@verification",    # special character
                "../escape-dir",           # path traversal
                "sub/mission",             # nested path
                "payment-verification-",   # trailing hyphen
                "payment--verification",   # double hyphen
            ]
            for bad_name in invalid_names:
                code, out, err = self.run_cli("new", bad_name, "-o", tmp_dir, "--json")
                self.assertEqual(code, 1, f"Expected rejection for '{bad_name}'")
                data = json.loads(out)
                self.assertFalse(data["success"])
                self.assertTrue(any("invalid mission name" in e or "escapes" in e for e in data["errors"]))
                self.assertFalse((Path(tmp_dir) / bad_name).exists())

    def test_new_command_overwrite_protection(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            # 1. Initial scaffold creation
            code, out, err = self.run_cli("new", "wire-fraud", "-o", tmp_dir)
            self.assertEqual(code, 0, err)

            dest_readme = Path(tmp_dir) / "wire-fraud" / "README.md"
            dest_readme.write_text("CUSTOM_AUTHOR_EDITS", encoding="utf-8")

            # 2. Re-running without overwrite must fail and preserve custom edits
            code_no_f, out_no_f, err_no_f = self.run_cli("new", "wire-fraud", "-o", tmp_dir)
            self.assertEqual(code_no_f, 1)
            self.assertIn("already exists", err_no_f)
            self.assertEqual(dest_readme.read_text(encoding="utf-8"), "CUSTOM_AUTHOR_EDITS")

            # 3. Re-running with --overwrite replaces directory
            code_f, out_f, err_f = self.run_cli("new", "wire-fraud", "-o", tmp_dir, "--overwrite")
            self.assertEqual(code_f, 0, err_f)
            self.assertIn("Wire Fraud", dest_readme.read_text(encoding="utf-8"))

    def test_new_command_end_to_end_lifecycle(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            mission_dir = Path(tmp_dir) / "vendor-update"
            out_zip = Path(tmp_dir) / "vendor-update.zip"

            # 1. Scaffold new mission
            code_new, out_new, err_new = self.run_cli(
                "new",
                "vendor-update",
                "-o",
                tmp_dir,
                "--json",
            )
            self.assertEqual(code_new, 0, err_new)

            # 2. Package scaffolded mission
            code_pkg, out_pkg, err_pkg = self.run_cli(
                "package",
                str(mission_dir),
                "-o",
                str(out_zip),
                "--json",
            )
            self.assertEqual(code_pkg, 0, err_pkg)
            pkg_data = json.loads(out_pkg)
            self.assertTrue(pkg_data["success"])

            # 3. Inspect packaged archive
            code_insp, out_insp, err_insp = self.run_cli("inspect", str(out_zip), "--json")
            self.assertEqual(code_insp, 0, err_insp)
            insp_data = json.loads(out_insp)
            self.assertEqual(insp_data["mission_id"], "vendor-update")
            self.assertEqual(insp_data["scenes_count"], 2)
            self.assertEqual(insp_data["interactions_count"], 1)

            # 4. Import archive into runtime and play complete mission
            imported_pkg = import_package_archive(out_zip)
            try:
                db_path = Path(tmp_dir) / "test_lifecycle.db"
                storage = SQLiteAttemptStorage(db_path)
                service = MissionRuntimeService(storage=storage)
                service.register_mission(imported_pkg)

                attempt = service.create_attempt("vendor-update")
                self.assertEqual(attempt.status, "active")

                # Submit correct answer option
                res = service.submit_interaction(
                    attempt.attempt_id,
                    "choose-response",
                    {"option_id": "verify-independently"},
                )
                self.assertTrue(res["is_correct"])
                self.assertEqual(res["score_awarded"], 100.0)
                self.assertEqual(res["status"], "completed")
            finally:
                imported_pkg.cleanup()

            # 5. Simulate invalid author edit (max_raw_score mismatch)
            server_yaml = mission_dir / "server.yaml"
            corrupted_content = server_yaml.read_text(encoding="utf-8").replace("max_raw_score: 100", "max_raw_score: 999")
            server_yaml.write_text(corrupted_content, encoding="utf-8")

            code_bad, out_bad, err_bad = self.run_cli("validate", str(mission_dir), "--json")
            self.assertEqual(code_bad, 1)
            bad_data = json.loads(out_bad)
            self.assertFalse(bad_data["valid"])
            self.assertTrue(any("scoring.max_raw_score is 999" in e for e in bad_data["errors"]))

    def test_new_overwrite_failure_preserves_original_directory(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            dest_dir = Path(tmp_dir) / "sensitive-mission"
            dest_dir.mkdir(parents=True, exist_ok=True)
            precious_file = dest_dir / "precious_work.txt"
            precious_file.write_text("PRESERVE THIS CONTENT AT ALL COSTS", encoding="utf-8")

            # Patch os.replace so that moving the temp_dir to dest_dir fails,
            # triggering the rollback to restore the original directory from backup.
            real_replace = os.replace
            call_count = 0

            def failing_replace(src, dst):
                nonlocal call_count
                call_count += 1
                # Call 1: backup existing destination -> backup_path (allow this)
                # Call 2: move temp_dir -> dest_dir (fail here)
                if call_count == 2:
                    raise OSError("Simulated filesystem full during replacement")
                return real_replace(src, dst)

            with patch("cli.os.replace", side_effect=failing_replace):
                code, out, err = self.run_cli("new", "sensitive-mission", "-o", tmp_dir, "--overwrite")

            self.assertEqual(code, 1)
            self.assertIn("Simulated filesystem full during replacement", err)
            self.assertTrue(dest_dir.is_dir())
            self.assertTrue(precious_file.is_file())
            self.assertEqual(precious_file.read_text(encoding="utf-8"), "PRESERVE THIS CONTENT AT ALL COSTS")

    def test_new_command_file_and_symlink_conflicts(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            # 1. Output parent is a regular file
            parent_file = Path(tmp_dir) / "parent-file"
            parent_file.write_text("not a directory", encoding="utf-8")
            code_pf, out_pf, err_pf = self.run_cli("new", "test-sub", "-o", str(parent_file))
            self.assertEqual(code_pf, 1)
            self.assertIn("not a directory", err_pf)

            # 2. Destination already exists as a regular file
            dest_file = Path(tmp_dir) / "file-conflict"
            dest_file.write_text("existing regular file", encoding="utf-8")
            code_df, out_df, err_df = self.run_cli("new", "file-conflict", "-o", tmp_dir)
            self.assertEqual(code_df, 1)
            self.assertIn("already exists as a file", err_df)

            # 3. Destination is a broken symbolic link
            broken_sym = Path(tmp_dir) / "broken-sym"
            os.symlink(Path(tmp_dir) / "nonexistent-target", broken_sym)
            code_bs, out_bs, err_bs = self.run_cli("new", "broken-sym", "-o", tmp_dir)
            self.assertEqual(code_bs, 1)
            self.assertIn("already exists as a symbolic link", err_bs)

            # With --overwrite, replacing the broken symlink succeeds
            code_bso, out_bso, err_bso = self.run_cli("new", "broken-sym", "-o", tmp_dir, "--overwrite")
            self.assertEqual(code_bso, 0, err_bso)
            self.assertTrue(broken_sym.is_dir())
            self.assertFalse(broken_sym.is_symlink())
            self.assertTrue((broken_sym / "mission.yaml").is_file())

            # 4. Destination resolves outside parent directory via symlink
            outside_dir = Path(tmp_dir) / "outside"
            outside_dir.mkdir()
            nested_parent = Path(tmp_dir) / "nested"
            nested_parent.mkdir()
            escaping_sym = nested_parent / "escape-target"
            os.symlink(outside_dir, escaping_sym)
            code_esc, out_esc, err_esc = self.run_cli("new", "escape-target", "-o", str(nested_parent))
            self.assertEqual(code_esc, 1)
            self.assertIn("escapes intended parent directory", err_esc)


if __name__ == "__main__":
    unittest.main()
