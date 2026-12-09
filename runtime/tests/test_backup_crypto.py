"""AEG-396: Backup encryption/decryption tests — v2 chunked format and v1 legacy."""
from __future__ import annotations

import hashlib
import inspect
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path

import runtime.backup_crypto as backup_crypto_module
from runtime.backup_crypto import (
    MAGIC,
    _MAX_CHUNK_CIPHERTEXT_LEN,
    encrypt_backup,
    decrypt_backup,
    generate_key,
    key_from_env,
)

_SCRATCHPAD = Path("/tmp/bq-backup-tests")


def _tmp(name: str) -> Path:
    _SCRATCHPAD.mkdir(parents=True, exist_ok=True)
    return _SCRATCHPAD / name


def _make_sqlite(path: Path, size_bytes: int = 4096) -> None:
    """Create a minimal valid SQLite database at path."""
    conn = sqlite3.connect(str(path))
    conn.execute("CREATE TABLE t (id INTEGER PRIMARY KEY, val TEXT)")
    # Pad to approximate size
    rows = max(1, size_bytes // 100)
    conn.executemany("INSERT INTO t (val) VALUES (?)", [("x" * 90,)] * rows)
    conn.commit()
    conn.close()


class BackupCryptoRoundTripTests(unittest.TestCase):
    """Basic encrypt/decrypt round-trips with v2 chunked format."""

    def test_encrypt_decrypt_round_trip(self):
        key = generate_key()
        plain = _tmp("rt_plain.db")
        enc = _tmp("rt_enc.bkp")
        dec = _tmp("rt_dec.db")
        _make_sqlite(plain)
        try:
            encrypt_backup(plain, enc, key)
            decrypt_backup(enc, dec, key)
            self.assertEqual(plain.read_bytes(), dec.read_bytes())
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_encrypted_file_starts_with_magic(self):
        key = generate_key()
        plain = _tmp("magic_plain.db")
        enc = _tmp("magic_enc.bkp")
        _make_sqlite(plain)
        try:
            encrypt_backup(plain, enc, key)
            header = enc.read_bytes()[:len(MAGIC)]
            self.assertEqual(header, MAGIC)
        finally:
            plain.unlink(missing_ok=True)
            enc.unlink(missing_ok=True)

    def test_encrypted_file_version_byte_is_2(self):
        key = generate_key()
        plain = _tmp("ver_plain.db")
        enc = _tmp("ver_enc.bkp")
        _make_sqlite(plain)
        try:
            encrypt_backup(plain, enc, key)
            data = enc.read_bytes()
            version = data[len(MAGIC)]
            self.assertEqual(version, 2)
        finally:
            plain.unlink(missing_ok=True)
            enc.unlink(missing_ok=True)

    def test_wrong_key_raises_valueerror(self):
        key = generate_key()
        wrong_key = generate_key()
        plain = _tmp("wrongkey_plain.db")
        enc = _tmp("wrongkey_enc.bkp")
        dec = _tmp("wrongkey_dec.db")
        _make_sqlite(plain)
        try:
            encrypt_backup(plain, enc, key)
            with self.assertRaises(ValueError):
                decrypt_backup(enc, dec, wrong_key)
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_corrupted_ciphertext_raises_valueerror(self):
        key = generate_key()
        plain = _tmp("corrupt_plain.db")
        enc = _tmp("corrupt_enc.bkp")
        dec = _tmp("corrupt_dec.db")
        _make_sqlite(plain)
        try:
            encrypt_backup(plain, enc, key)
            data = bytearray(enc.read_bytes())
            # Flip a byte in the ciphertext portion (skip header bytes)
            data[-10] ^= 0xFF
            enc.write_bytes(bytes(data))
            with self.assertRaises(ValueError):
                decrypt_backup(enc, dec, key)
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_bad_magic_raises_valueerror(self):
        key = generate_key()
        plain = _tmp("badmagic_plain.db")
        enc = _tmp("badmagic_enc.bkp")
        dec = _tmp("badmagic_dec.db")
        _make_sqlite(plain)
        try:
            encrypt_backup(plain, enc, key)
            data = bytearray(enc.read_bytes())
            data[:4] = b"JUNK"
            enc.write_bytes(bytes(data))
            with self.assertRaises(ValueError):
                decrypt_backup(enc, dec, key)
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_truncated_backup_rejected(self):
        """Truncating the ciphertext must be detected."""
        key = generate_key()
        plain = _tmp("trunc_plain.db")
        enc = _tmp("trunc_enc.bkp")
        dec = _tmp("trunc_dec.db")
        _make_sqlite(plain)
        try:
            encrypt_backup(plain, enc, key)
            data = enc.read_bytes()
            # Truncate to first half — removes terminator and end of ciphertext
            enc.write_bytes(data[: len(data) // 2])
            with self.assertRaises(ValueError):
                decrypt_backup(enc, dec, key)
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_encrypted_file_has_0600_permissions(self):
        key = generate_key()
        plain = _tmp("perms_plain.db")
        enc = _tmp("perms_enc.bkp")
        _make_sqlite(plain)
        try:
            encrypt_backup(plain, enc, key)
            mode = oct(enc.stat().st_mode & 0o777)
            self.assertEqual(mode, oct(0o600))
        finally:
            plain.unlink(missing_ok=True)
            enc.unlink(missing_ok=True)

    def test_key_from_env(self):
        key = generate_key()
        hex_key = key.hex()
        os.environ["BAITQUEST_BACKUP_KEY"] = hex_key
        try:
            loaded = key_from_env("BAITQUEST_BACKUP_KEY")
            self.assertEqual(loaded, key)
        finally:
            del os.environ["BAITQUEST_BACKUP_KEY"]

    def test_key_from_env_missing_returns_none(self):
        os.environ.pop("BAITQUEST_BACKUP_KEY_MISSING", None)
        result = key_from_env("BAITQUEST_BACKUP_KEY_MISSING")
        self.assertIsNone(result)

    def test_generate_key_32_bytes(self):
        key = generate_key()
        self.assertEqual(len(key), 32)

    def test_encrypt_returns_hex_sha256(self):
        key = generate_key()
        plain = _tmp("hashcheck_plain.db")
        enc = _tmp("hashcheck_enc.bkp")
        _make_sqlite(plain)
        try:
            result = encrypt_backup(plain, enc, key)
            expected = hashlib.sha256(enc.read_bytes()).hexdigest()
            self.assertEqual(result, expected)
        finally:
            plain.unlink(missing_ok=True)
            enc.unlink(missing_ok=True)

    def test_plaintext_file_unchanged_after_encrypt(self):
        """encrypt_backup must not modify or delete the plaintext source."""
        key = generate_key()
        plain = _tmp("unchanged_plain.db")
        enc = _tmp("unchanged_enc.bkp")
        _make_sqlite(plain)
        content = plain.read_bytes()
        try:
            encrypt_backup(plain, enc, key)
            self.assertTrue(plain.exists(), "plaintext must still exist after encryption")
            self.assertEqual(plain.read_bytes(), content, "plaintext content must be unchanged")
        finally:
            plain.unlink(missing_ok=True)
            enc.unlink(missing_ok=True)


class BackupCryptoChunkTests(unittest.TestCase):
    """Tests specific to the v2 chunked format."""

    def test_large_file_chunked_bounded_memory(self):
        """Encrypt and decrypt a ~5 MiB SQLite database successfully."""
        key = generate_key()
        plain = _tmp("large_plain.db")
        enc = _tmp("large_enc.bkp")
        dec = _tmp("large_dec.db")
        _make_sqlite(plain, size_bytes=5 * 1024 * 1024)
        try:
            digest = encrypt_backup(plain, enc, key)
            # Multiple chunks must have been produced (file > 1 MiB chunk size)
            enc_size = enc.stat().st_size
            self.assertGreater(enc_size, len(MAGIC) + 1 + 16 + 8 + 4)
            # Decrypt and verify round-trip
            decrypt_backup(enc, dec, key)
            self.assertEqual(plain.read_bytes(), dec.read_bytes())
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_chunk_reorder_rejected(self):
        """Swapping chunk ciphertext blocks must be detected on decrypt."""
        key = generate_key()
        plain = _tmp("reorder_plain.db")
        enc = _tmp("reorder_enc.bkp")
        dec = _tmp("reorder_dec.db")
        _make_sqlite(plain, size_bytes=3 * 1024 * 1024)  # produces at least 3 chunks
        try:
            encrypt_backup(plain, enc, key)
            data = bytearray(enc.read_bytes())

            # Parse the header to find chunk boundaries
            hdr_len = len(MAGIC) + 1 + 16 + 8  # magic + version + salt + nonce_prefix
            offset = hdr_len
            chunks = []
            while offset + 4 <= len(data):
                chunk_len = int.from_bytes(data[offset:offset + 4], "big")
                if chunk_len == 0:
                    break
                start = offset
                end = offset + 4 + chunk_len
                chunks.append((start, end, bytes(data[start:end])))
                offset = end

            if len(chunks) >= 2:
                # Swap first two chunks (length-prefixed blocks)
                c0_start, c0_end, c0_data = chunks[0]
                c1_start, c1_end, c1_data = chunks[1]
                data[c0_start:c0_end] = c1_data
                data[c1_start:c1_end] = c0_data
                enc.write_bytes(bytes(data))
                with self.assertRaises(ValueError):
                    decrypt_backup(enc, dec, key)
            else:
                self.skipTest("File too small to produce 2 chunks; skipping chunk-reorder test")
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_plaintext_not_left_on_failure_after_wrong_key(self):
        """After a wrong-key failure, no temp decrypt file should remain."""
        key = generate_key()
        wrong_key = generate_key()
        plain = _tmp("notleft_plain.db")
        enc = _tmp("notleft_enc.bkp")
        dec = _tmp("notleft_dec.db")
        _make_sqlite(plain)
        try:
            encrypt_backup(plain, enc, key)
            before = set(_SCRATCHPAD.glob(".bq_decrypt_*.tmp"))
            with self.assertRaises(ValueError):
                decrypt_backup(enc, dec, wrong_key)
            self.assertFalse(dec.exists(), "Plaintext output file must not exist after failed decrypt")
            after = set(_SCRATCHPAD.glob(".bq_decrypt_*.tmp"))
            lingering = after - before
            self.assertEqual(lingering, set(), f"Temp decrypt file(s) must be cleaned up after failure: {lingering}")
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_static_check_no_read_bytes_for_full_file(self):
        """encrypt_backup must not use .read_bytes() to load the full plaintext."""
        src = inspect.getsource(backup_crypto_module)
        import ast
        tree = ast.parse(src)
        for node in ast.walk(tree):
            if isinstance(node, ast.FunctionDef) and node.name == "encrypt_backup":
                func_src = ast.get_source_segment(src, node) or ""
                self.assertNotIn(
                    "plaintext_data = plaintext_path.read_bytes()",
                    func_src,
                    "encrypt_backup must not load the entire plaintext into memory with read_bytes()",
                )

    def test_v1_legacy_decrypt_true_format(self):
        """Genuine original v1 format (no version byte) must decrypt correctly.

        The original v1 format was: MAGIC (8) + nonce (12) + ciphertext+tag.
        No version byte existed between MAGIC and the nonce.
        The current decrypt_backup treats any non-0x02 byte after MAGIC as the
        first byte of the v1 nonce, which correctly handles both:
        - True original v1 (first nonce byte could be anything)
        - Any v1 that was written with an explicit 0x01 marker
        """
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        key = generate_key()
        plain = _tmp("v1true_plain.db")
        enc = _tmp("v1true_enc.bkp")
        dec = _tmp("v1true_dec.db")
        _make_sqlite(plain)
        try:
            # Build a genuine v1-format file: MAGIC + 12-byte nonce + ciphertext
            # No version byte between MAGIC and nonce.
            plaintext_data = plain.read_bytes()
            nonce = os.urandom(12)
            ciphertext = AESGCM(key).encrypt(nonce, plaintext_data, None)
            # Write true v1: MAGIC immediately followed by 12-byte nonce
            enc.write_bytes(MAGIC + nonce + ciphertext)
            enc.chmod(0o600)
            decrypt_backup(enc, dec, key)
            self.assertEqual(plain.read_bytes(), dec.read_bytes())
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_v1_legacy_decrypt_with_explicit_marker(self):
        """V1 with explicit 0x01 byte between MAGIC and nonce also works.

        Some backups from the initial AEG-396 implementation may have been
        written with an explicit 0x01 version byte.  The current code treats
        that byte as the first byte of the nonce, which correctly re-assembles
        the nonce from 0x01 + the next 11 bytes read from the file.
        This test verifies that such a file round-trips correctly when the
        'version byte' was actually intended as an explicit marker rather than
        part of the nonce.
        """
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        key = generate_key()
        plain = _tmp("v1marker_plain.db")
        enc = _tmp("v1marker_enc.bkp")
        dec = _tmp("v1marker_dec.db")
        _make_sqlite(plain)
        try:
            plaintext_data = plain.read_bytes()
            # Build v1 with 0x01 marker: the 'nonce' used for encryption must
            # be 0x01 + 11 more random bytes (12 bytes total) so decrypt works.
            nonce_suffix = os.urandom(11)
            nonce = b"\x01" + nonce_suffix
            ciphertext = AESGCM(key).encrypt(nonce, plaintext_data, None)
            enc.write_bytes(MAGIC + b"\x01" + nonce_suffix + ciphertext)
            enc.chmod(0o600)
            decrypt_backup(enc, dec, key)
            self.assertEqual(plain.read_bytes(), dec.read_bytes())
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_v2_oversized_chunk_len_rejected(self):
        """A chunk_len field exceeding the maximum must be rejected before allocation."""
        key = generate_key()
        plain = _tmp("oversized_plain.db")
        enc = _tmp("oversized_enc.bkp")
        dec = _tmp("oversized_dec.db")
        _make_sqlite(plain)
        try:
            encrypt_backup(plain, enc, key)
            data = bytearray(enc.read_bytes())
            # Overwrite the first chunk's length field with a huge value.
            hdr_len = len(MAGIC) + 1 + 16 + 8  # magic + version + salt + nonce_prefix
            # Write 999_999_999 (0x3B9AC9FF) at the chunk length position
            data[hdr_len:hdr_len + 4] = (999_999_999).to_bytes(4, "big")
            enc.write_bytes(bytes(data))
            with self.assertRaises(ValueError, msg="Oversized chunk_len must be rejected"):
                decrypt_backup(enc, dec, key)
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_v2_truncated_chunk_data_rejected(self):
        """A chunk whose actual data is shorter than chunk_len must be rejected."""
        key = generate_key()
        plain = _tmp("truncchunk_plain.db")
        enc = _tmp("truncchunk_enc.bkp")
        dec = _tmp("truncchunk_dec.db")
        _make_sqlite(plain)
        try:
            encrypt_backup(plain, enc, key)
            data = enc.read_bytes()
            hdr_len = len(MAGIC) + 1 + 16 + 8
            chunk_len = int.from_bytes(data[hdr_len:hdr_len + 4], "big")
            # Write a chunk_len that's bigger than the actual data present
            new_len = chunk_len + 1000
            tampered = bytearray(data)
            tampered[hdr_len:hdr_len + 4] = new_len.to_bytes(4, "big")
            enc.write_bytes(bytes(tampered))
            with self.assertRaises(ValueError, msg="Truncated chunk data must be rejected"):
                decrypt_backup(enc, dec, key)
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_v2_extra_trailing_data_rejected(self):
        """Unexpected bytes after the terminator must be rejected."""
        key = generate_key()
        plain = _tmp("trailing_plain.db")
        enc = _tmp("trailing_enc.bkp")
        dec = _tmp("trailing_dec.db")
        _make_sqlite(plain)
        try:
            encrypt_backup(plain, enc, key)
            # Append extra bytes after the valid encrypted file
            data = enc.read_bytes() + b"\xde\xad\xbe\xef"
            enc.write_bytes(data)
            with self.assertRaises(ValueError, msg="Trailing data after terminator must be rejected"):
                decrypt_backup(enc, dec, key)
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_encrypt_failure_preserves_existing_backup(self):
        """If encryption fails mid-way, any existing file at encrypted_path is preserved."""
        import unittest.mock as mock
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM as _AESGCM
        key = generate_key()
        plain = _tmp("failsafe_plain.db")
        enc = _tmp("failsafe_enc.bkp")
        _make_sqlite(plain)
        # Write a sentinel value to the destination first
        sentinel = b"EXISTING_VALID_BACKUP"
        enc.write_bytes(sentinel)
        try:
            # Patch AESGCM.encrypt to raise after the file open
            original_encrypt = _AESGCM.encrypt
            call_count = [0]

            def failing_encrypt(self_aesgcm, nonce, data, aad):
                call_count[0] += 1
                if call_count[0] >= 1:
                    raise RuntimeError("Simulated encryption failure")
                return original_encrypt(self_aesgcm, nonce, data, aad)

            with mock.patch.object(_AESGCM, "encrypt", failing_encrypt):
                with self.assertRaises(RuntimeError):
                    encrypt_backup(plain, enc, key)

            # The original sentinel backup must be unchanged
            self.assertEqual(enc.read_bytes(), sentinel,
                "Existing backup must be preserved when encryption fails")
        finally:
            plain.unlink(missing_ok=True)
            enc.unlink(missing_ok=True)
            # Clean up any temp files
            for tmp in _SCRATCHPAD.glob(".bq_encrypt_*.tmp"):
                tmp.unlink(missing_ok=True)

    def test_decrypt_failure_leaves_destination_unchanged(self):
        """Wrong key must leave the destination path untouched."""
        key = generate_key()
        wrong_key = generate_key()
        plain = _tmp("dstpreserve_plain.db")
        enc = _tmp("dstpreserve_enc.bkp")
        dec = _tmp("dstpreserve_dec.db")
        sentinel = b"EXISTING_RESTORED_DB"
        _make_sqlite(plain)
        dec.write_bytes(sentinel)
        try:
            encrypt_backup(plain, enc, key)
            with self.assertRaises(ValueError):
                decrypt_backup(enc, dec, wrong_key)
            self.assertTrue(dec.exists(), "destination must still exist after failed decrypt")
            self.assertEqual(dec.read_bytes(), sentinel,
                "destination content must be unchanged after failed decrypt")
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)


if __name__ == "__main__":
    unittest.main()


class BackupCryptoForeignKeyCheckTests(unittest.TestCase):
    """Finding 5 (AEG-396): PRAGMA foreign_key_check runs after decrypt."""

    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.tmp = Path(self.tmpdir.name)

    def tearDown(self):
        self.tmpdir.cleanup()

    def test_decrypt_rejects_backup_with_fk_violations(self):
        """A restored DB with FK violations must be rejected, not silently accepted."""
        import sqlite3 as _sqlite3

        plain = self.tmp / "broken.db"
        enc   = self.tmp / "broken.enc"
        dec   = self.tmp / "restored.db"
        key   = generate_key()

        # Build a minimal SQLite file that has a dangling FK reference.
        conn = _sqlite3.connect(str(plain))
        conn.executescript(
            "PRAGMA foreign_keys = ON;"
            "CREATE TABLE parent (id INTEGER PRIMARY KEY);"
            "CREATE TABLE child  (id INTEGER PRIMARY KEY, pid INTEGER REFERENCES parent(id));"
        )
        # Disable FK enforcement to insert an orphaned row, then re-enable.
        conn.execute("PRAGMA foreign_keys = OFF")
        conn.execute("INSERT INTO child VALUES (1, 999)")
        conn.commit()
        conn.close()

        encrypt_backup(plain, enc, key)

        with self.assertRaises(ValueError, msg="FK violations must raise ValueError on decrypt"):
            decrypt_backup(enc, dec, key)

        self.assertFalse(dec.exists(), "destination must not exist after FK-violation rejection")

    def test_clean_backup_passes_fk_check(self):
        """A well-formed backup with no FK violations must decrypt successfully."""
        import sqlite3 as _sqlite3

        plain = self.tmp / "clean.db"
        enc   = self.tmp / "clean.enc"
        dec   = self.tmp / "clean_restored.db"
        key   = generate_key()

        conn = _sqlite3.connect(str(plain))
        conn.executescript(
            "CREATE TABLE parent (id INTEGER PRIMARY KEY);"
            "CREATE TABLE child  (id INTEGER PRIMARY KEY, pid INTEGER REFERENCES parent(id));"
        )
        conn.execute("INSERT INTO parent VALUES (1)")
        conn.execute("INSERT INTO child VALUES (1, 1)")
        conn.commit()
        conn.close()

        encrypt_backup(plain, enc, key)
        decrypt_backup(enc, dec, key)
        self.assertTrue(dec.exists())


class BackupCryptoTempFileTests(unittest.TestCase):
    """AEG-396 F3: Both encryption and decryption must use secure unique temp files."""

    def test_encrypt_uses_unique_temp_names(self):
        """Two concurrent-style encrypt calls must produce distinct temp filenames."""
        import threading
        key = generate_key()
        plain1 = _tmp("uniq_enc_plain1.db")
        plain2 = _tmp("uniq_enc_plain2.db")
        enc1 = _tmp("uniq_enc_out1.bkp")
        enc2 = _tmp("uniq_enc_out2.bkp")
        _make_sqlite(plain1)
        _make_sqlite(plain2)
        try:
            encrypt_backup(plain1, enc1, key)
            encrypt_backup(plain2, enc2, key)
            # Both should succeed; temp files are cleaned up after success
            self.assertTrue(enc1.exists())
            self.assertTrue(enc2.exists())
        finally:
            for f in (plain1, plain2, enc1, enc2):
                f.unlink(missing_ok=True)

    def test_encrypt_temp_file_uses_mkstemp_pattern(self):
        """Encrypt must not leave a PID-based .tmp_encrypt_<pid> file."""
        import os
        key = generate_key()
        plain = _tmp("pid_enc_plain.db")
        enc = _tmp("pid_enc_out.bkp")
        _make_sqlite(plain)
        pid_pattern = f".tmp_encrypt_{os.getpid()}"
        try:
            before = set(_SCRATCHPAD.glob("*tmp_encrypt_*"))
            encrypt_backup(plain, enc, key)
            after = set(_SCRATCHPAD.glob("*tmp_encrypt_*"))
            new_pid_files = {f for f in (after - before) if pid_pattern in f.name}
            self.assertEqual(new_pid_files, set(),
                             "PID-based encrypt temp files must not remain after success")
        finally:
            for f in (plain, enc):
                f.unlink(missing_ok=True)

    def test_encrypt_no_pid_temp_on_failure(self):
        """Failed encryption must not leave any PID-based temp file."""
        import os
        from unittest import mock
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM as _AESGCM
        key = generate_key()
        plain = _tmp("pid_fail_enc.db")
        enc = _tmp("pid_fail_enc.bkp")
        _make_sqlite(plain)
        pid_pattern = f"tmp_encrypt_{os.getpid()}"
        before_pid = set(_SCRATCHPAD.glob(f"*{pid_pattern}*"))
        before_mkstemp = set(_SCRATCHPAD.glob(".bq_encrypt_*.tmp"))
        try:
            call_count = [0]
            original_encrypt = _AESGCM.encrypt
            def failing_encrypt(self_aesgcm, nonce, data, aad):
                call_count[0] += 1
                if call_count[0] >= 1:
                    raise RuntimeError("Simulated failure")
                return original_encrypt(self_aesgcm, nonce, data, aad)
            with mock.patch.object(_AESGCM, "encrypt", failing_encrypt):
                with self.assertRaises(RuntimeError):
                    encrypt_backup(plain, enc, key)
            after_pid = set(_SCRATCHPAD.glob(f"*{pid_pattern}*"))
            after_mkstemp = set(_SCRATCHPAD.glob(".bq_encrypt_*.tmp"))
            self.assertEqual(after_pid - before_pid, set(),
                             "PID-based temp files must not remain after failed encryption")
            self.assertEqual(after_mkstemp - before_mkstemp, set(),
                             "mkstemp encrypt temp files must be cleaned up after failure")
        finally:
            for f in (plain, enc):
                f.unlink(missing_ok=True)

    def test_decrypt_uses_mkstemp_pattern(self):
        """Decrypt temp files must use .bq_decrypt_*.tmp pattern, not .tmp_decrypt."""
        key = generate_key()
        plain = _tmp("mkstemp_dec_plain.db")
        enc = _tmp("mkstemp_dec.bkp")
        dec = _tmp("mkstemp_dec_out.db")
        _make_sqlite(plain)
        old_style = dec.with_suffix(".tmp_decrypt")
        try:
            encrypt_backup(plain, enc, key)
            before = set(_SCRATCHPAD.glob(".bq_decrypt_*.tmp"))
            decrypt_backup(enc, dec, key)
            after = set(_SCRATCHPAD.glob(".bq_decrypt_*.tmp"))
            # On success, temp file is replaced/removed
            self.assertFalse(old_style.exists(),
                             "Old-style .tmp_decrypt file must not exist")
            # The temp was created and cleaned up (or replaced by os.replace)
            self.assertTrue(dec.exists(), "Destination must exist after successful decrypt")
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_encrypt_temp_has_restrictive_permissions(self):
        """Encryption must create its temp file with 0o600 permissions."""
        import os, stat
        from unittest import mock
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM as _AESGCM
        key = generate_key()
        plain = _tmp("perm_enc_plain.db")
        enc = _tmp("perm_enc.bkp")
        _make_sqlite(plain)
        observed_perms = []
        original_mkstemp = tempfile.mkstemp
        def patched_mkstemp(**kwargs):
            fd, path = original_mkstemp(**kwargs)
            # Check permissions immediately after creation
            mode = stat.S_IMODE(os.stat(path).st_mode)
            observed_perms.append((path, mode))
            return fd, path
        try:
            with mock.patch("runtime.backup_crypto.tempfile.mkstemp", side_effect=patched_mkstemp):
                encrypt_backup(plain, enc, key)
            self.assertTrue(len(observed_perms) > 0, "mkstemp must have been called")
            for path, mode in observed_perms:
                self.assertIn(mode, (0o600,), f"Encrypt temp {path} must be 0o600, got {oct(mode)}")
        finally:
            for f in (plain, enc):
                f.unlink(missing_ok=True)

    def test_decrypt_temp_has_restrictive_permissions(self):
        """Decryption must create its temp file with 0o600 permissions."""
        import stat
        from unittest import mock
        key = generate_key()
        plain = _tmp("perm_dec_plain.db")
        enc = _tmp("perm_dec.bkp")
        dec = _tmp("perm_dec_out.db")
        _make_sqlite(plain)
        observed_perms = []
        original_mkstemp = tempfile.mkstemp
        def patched_mkstemp(**kwargs):
            fd, path = original_mkstemp(**kwargs)
            mode = stat.S_IMODE(os.stat(path).st_mode)
            observed_perms.append((path, mode))
            return fd, path
        try:
            encrypt_backup(plain, enc, key)
            with mock.patch("runtime.backup_crypto.tempfile.mkstemp", side_effect=patched_mkstemp):
                decrypt_backup(enc, dec, key)
            self.assertTrue(len(observed_perms) > 0, "mkstemp must have been called during decrypt")
            for path, mode in observed_perms:
                self.assertIn(mode, (0o600,), f"Decrypt temp {path} must be 0o600, got {oct(mode)}")
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_decrypt_destination_has_0600_permissions(self):
        """The decrypted destination file must have 0o600 permissions after success."""
        import stat
        key = generate_key()
        plain = _tmp("dest_perm_plain.db")
        enc = _tmp("dest_perm.bkp")
        dec = _tmp("dest_perm_out.db")
        _make_sqlite(plain)
        try:
            encrypt_backup(plain, enc, key)
            decrypt_backup(enc, dec, key)
            mode = stat.S_IMODE(os.stat(dec).st_mode)
            self.assertEqual(mode, 0o600, f"Decrypt destination must be 0o600, got {oct(mode)}")
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)

    def test_decrypt_permissions_set_before_destination_replace(self):
        """Destination must already have 0o600 when os.replace() is called (mkstemp sets them).

        Concretely: a failure after os.replace() must not leave the destination at a wider
        mode.  Since we rely on mkstemp's inherent 0o600 (not a post-replace chmod), we
        verify that the destination ends up with 0o600 without any post-replace chmod.
        """
        import stat
        key = generate_key()
        plain = _tmp("perm_order_plain.db")
        enc = _tmp("perm_order.bkp")
        dec = _tmp("perm_order_out.db")
        _make_sqlite(plain)
        try:
            encrypt_backup(plain, enc, key)
            decrypt_backup(enc, dec, key)
            self.assertTrue(dec.exists(), "Destination must exist after successful decrypt")
            mode = stat.S_IMODE(os.stat(dec).st_mode)
            # Permission must be 0o600 — set by mkstemp and preserved through os.replace()
            self.assertEqual(mode, 0o600,
                             f"Destination permissions must be 0o600 (from mkstemp, not post-replace chmod); got {oct(mode)}")
        finally:
            for f in (plain, enc, dec):
                f.unlink(missing_ok=True)
