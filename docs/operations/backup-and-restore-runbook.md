# Backup and Restore Runbook

## Encryption Key Management

BaitQuest backups are encrypted with AES-256-GCM.  The key is a 32-byte random value stored as a 64-character hex string.

Generate a new key (one-time setup):
```bash
python3 -c "import os; print(os.urandom(32).hex())"
```

Store this value in a secrets manager or secure vault.  Set it in the runtime environment:
```
BAITQUEST_BACKUP_KEY=<64-hex-chars>
```

**Never commit this key to source control.**  
**Never store the key in the same location as the backup files.**  
**On key loss, encrypted backups are permanently unrecoverable.**

## Creating a Backup

```bash
# 1. Use sqlite3 online-backup to get a consistent snapshot
sqlite3 /data/baitquest.db ".backup /data/baitquest-$(date +%Y%m%d%H%M%S).db"

# 2. Encrypt (run from the repository root inside the runtime container)
python3 -c "
import sys
from runtime.backup_crypto import encrypt_backup, key_from_env
from pathlib import Path

key = key_from_env()
if key is None:
    print('ERROR: BAITQUEST_BACKUP_KEY is not set', file=sys.stderr)
    sys.exit(1)
src = Path(sys.argv[1])
dst = src.with_suffix('.bkp')
checksum = encrypt_backup(src, dst, key)
print(f'Encrypted: {dst}')
print(f'SHA-256:   {checksum}')
" /data/baitquest-20261103120000.db

# Alternatively, using a heredoc:
export PLAINTEXT=/data/baitquest-20261103120000.db
python3 - "$PLAINTEXT" <<'EOF'
import sys
from runtime.backup_crypto import encrypt_backup, key_from_env
from pathlib import Path

key = key_from_env()
if key is None:
    print('ERROR: BAITQUEST_BACKUP_KEY is not set', file=sys.stderr)
    sys.exit(1)
src = Path(sys.argv[1])
dst = src.with_suffix('.bkp')
checksum = encrypt_backup(src, dst, key)
print(f'Encrypted: {dst}')
print(f'SHA-256:   {checksum}')
EOF

# 3. Transfer encrypted file to off-site storage; delete plaintext snapshot
rm /data/baitquest-20261103120000.db
```

Encrypted backup files have permissions `0600` and begin with the magic header `BQBKP1\x00\x00`.

## Restoring a Backup

```bash
export BACKUP_FILE=/data/baitquest-20261103120000.bkp
export RESTORE_TARGET=/data/baitquest-restored.db

python3 - "$BACKUP_FILE" "$RESTORE_TARGET" <<'EOF'
import sys
from runtime.backup_crypto import decrypt_backup, key_from_env
from pathlib import Path

key = key_from_env()
if key is None:
    print('ERROR: BAITQUEST_BACKUP_KEY is not set', file=sys.stderr)
    sys.exit(1)
decrypt_backup(Path(sys.argv[1]), Path(sys.argv[2]), key)
print(f'Restored to {sys.argv[2]}')
EOF
```

After restoring:
1. Verify the audit chain: `GET /api/operator/audit-log/verify`
2. Confirm the migration version matches: check `schema_migrations` for the expected number of rows.
3. Run a smoke test (e.g. list participants) before switching traffic.

> **Note:** `decrypt_backup` decrypts to a temporary file, runs `PRAGMA integrity_check`, then atomically replaces the destination only if the database is valid.  If decryption fails, the destination file is not modified.

## Backup Schedule Recommendation

| Frequency | Retention |
|---|---|
| Daily full backup | 30 days |
| Weekly snapshot | 90 days |
| Pre-retention-run snapshot | Until next retention run |

## Verifying a Backup Without Restoring

```bash
python3 - /data/baitquest-20261103120000.bkp <<'EOF'
import sys, tempfile
from pathlib import Path
from runtime.backup_crypto import decrypt_backup, key_from_env
import sqlite3

key = key_from_env()
if key is None:
    print('ERROR: BAITQUEST_BACKUP_KEY is not set', file=sys.stderr)
    sys.exit(1)
with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
    tmp = Path(f.name)
try:
    decrypt_backup(Path(sys.argv[1]), tmp, key)
    conn = sqlite3.connect(str(tmp))
    n = conn.execute("SELECT COUNT(*) FROM schema_migrations").fetchone()[0]
    print(f"Backup is valid and readable: {n} migrations applied")
    conn.close()
except ValueError as e:
    print(f"Backup verification FAILED: {e}")
    sys.exit(1)
finally:
    tmp.unlink(missing_ok=True)
EOF
```

A `ValueError` indicates a wrong key or corrupted file.

## File Format Reference

### Version 2 (current — chunked AES-256-GCM)

All new backups use v2.

| Bytes | Content |
|---|---|
| 0–7 | Magic: `BQBKP1\x00\x00` (8 bytes) |
| 8 | Version: `0x02` |
| 9–24 | Salt: 16 random bytes (reserved for future KDF) |
| 25–32 | Nonce prefix: 8 random bytes |
| 33–N | Repeated chunks: `[4-byte big-endian length][ciphertext + 16-byte GCM tag]` |
| Last 4 | Terminator: `0x00000000` |

Per-chunk nonce = nonce\_prefix (8 bytes) ‖ chunk\_index (4 bytes big-endian).  
Per-chunk AAD = chunk\_index (4 bytes big-endian).  
Chunk size: 1 MiB plaintext.

### Version 1 (legacy — single-chunk AES-256-GCM)

V1 backups are supported for decryption only.  No new v1 backups should be created.

| Bytes | Content |
|---|---|
| 0–7 | Magic: `BQBKP1\x00\x00` (8 bytes) |
| 8–19 | Nonce: 12 random bytes (no version byte) |
| 20–end | Ciphertext + 16-byte GCM authentication tag |

> **Important:** V1 backups hold the entire plaintext database in memory during encryption and decryption.  They are not suitable for large databases.

## Security Notes

- The SHA-256 checksum returned by `encrypt_backup` is an integrity fingerprint for transport and storage verification.  It is **not** a substitute for AES-GCM authentication; the GCM tag provides authenticated encryption.
- File permissions are set to `0600` at creation time (not after), so a brief window of world-readable permissions does not occur.
- Backup files are decrypted to a uniquely-named temporary file in the same directory as the destination, then atomically replaced.  An interrupted decrypt leaves no usable plaintext at the destination path.
- Encryption writes to a temporary file first; if encryption fails, any existing backup at the destination is preserved.

## Key Loss and Recovery

If the encryption key is lost, encrypted backups **cannot be recovered**.  There is no key recovery mechanism.

Operators should:
1. Store the key in at least two independent secure locations (e.g. password manager + printed and locked in a physical safe).
2. Test key recovery procedures at least annually.
3. Rotate keys by decrypting existing backups with the old key and re-encrypting with the new key before retiring the old key.
