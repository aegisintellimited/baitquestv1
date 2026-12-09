from __future__ import annotations

import io
import shutil
import tempfile
import unittest
import zipfile
from pathlib import Path

from runtime.importer import (
    ImportLimits,
    ImportedPackage,
    PackageImportError,
    import_package_archive,
    import_package_directory,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
EXAMPLES = REPO_ROOT / "examples" / "missions"


def make_zip_from_dir(directory: Path) -> bytes:
    """Helper to create a zip byte stream from a mission directory."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for p in directory.rglob("*"):
            if p.is_file():
                zf.write(p, arcname=p.relative_to(directory).as_posix())
    return buf.getvalue()


class PackageImporterTests(unittest.TestCase):

    def test_import_reference_directory_spot_the_bait(self):
        pkg = import_package_directory(EXAMPLES / "spot-the-bait")
        self.assertEqual(pkg.mission_id, "spot-the-bait")
        self.assertEqual(pkg.mission_version, "1.0.0")
        self.assertTrue(len(pkg.canonical_hash) == 64)

    def test_import_reference_directory_sort_the_signals(self):
        pkg = import_package_directory(EXAMPLES / "sort-the-signals")
        self.assertEqual(pkg.mission_id, "sort-the-signals")
        self.assertEqual(pkg.mission_version, "1.0.0")
        self.assertTrue(len(pkg.canonical_hash) == 64)

    def test_import_valid_zip_archive(self):
        zip_bytes = make_zip_from_dir(EXAMPLES / "spot-the-bait")
        pkg = import_package_archive(zip_bytes)
        try:
            self.assertEqual(pkg.mission_id, "spot-the-bait")
            self.assertTrue(pkg.package_dir.exists())
            self.assertTrue((pkg.package_dir / "mission.yaml").exists())
        finally:
            pkg.cleanup()
        self.assertFalse(pkg.package_dir.exists())

    def test_rejects_path_traversal_in_archive(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("../escaped.txt", "content")
        with self.assertRaises(PackageImportError) as ctx:
            import_package_archive(buf.getvalue())
        self.assertIn("traversal", str(ctx.exception).lower())

    def test_rejects_absolute_path_in_archive(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("/etc/passwd", "root:x:0:0")
        with self.assertRaises(PackageImportError) as ctx:
            import_package_archive(buf.getvalue())
        self.assertIn("absolute", str(ctx.exception).lower())

    def test_rejects_archive_exceeding_file_count_limit(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            for i in range(15):
                zf.writestr(f"file_{i}.txt", "dummy")
        limits = ImportLimits(max_file_count=10)
        with self.assertRaises(PackageImportError) as ctx:
            import_package_archive(buf.getvalue(), limits=limits)
        self.assertIn("entry count", str(ctx.exception).lower())

    def test_rejects_archive_exceeding_decompressed_size(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as zf:
            zf.writestr("large.txt", b"A" * 20000)
        limits = ImportLimits(max_decompressed_size=10000, max_file_size=50000)
        with self.assertRaises(PackageImportError) as ctx:
            import_package_archive(buf.getvalue(), limits=limits)
        self.assertIn("decompressed", str(ctx.exception).lower())

    def test_rejects_archive_exceeding_individual_file_size(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("big.txt", b"B" * 15000)
        limits = ImportLimits(max_file_size=10000)
        with self.assertRaises(PackageImportError) as ctx:
            import_package_archive(buf.getvalue(), limits=limits)
        self.assertIn("exceeds limit", str(ctx.exception).lower())

    def test_rejects_suspicious_compression_ratio(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            # Highly compressible zeroes
            zf.writestr("bomb.txt", b"\x00" * 50000)
        limits = ImportLimits(max_compression_ratio=5.0)
        with self.assertRaises(PackageImportError) as ctx:
            import_package_archive(buf.getvalue(), limits=limits)
        self.assertIn("compression ratio", str(ctx.exception).lower())

    def test_rejects_undeclared_file_in_archive(self):
        # Create spot-the-bait zip with an extra undeclared file
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            for p in (EXAMPLES / "spot-the-bait").rglob("*"):
                if p.is_file():
                    zf.write(p, arcname=p.relative_to(EXAMPLES / "spot-the-bait").as_posix())
            zf.writestr("rogue_payload.sh", "echo evil")
        with self.assertRaises(PackageImportError) as ctx:
            import_package_archive(buf.getvalue())
        self.assertIn("undeclared package file", str(ctx.exception).lower())

    def test_cleanup_on_validation_failure(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("README.md", "just readme")
        with self.assertRaises(PackageImportError):
            import_package_archive(buf.getvalue())


if __name__ == "__main__":
    unittest.main()
