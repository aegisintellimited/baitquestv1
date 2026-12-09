"""BaitQuest SQLite backup, verification, inspection, and restore utility.

Uses SQLite's native `VACUUM INTO` command to produce consistent, standalone,
defragmented backups from live WAL databases without interrupting runtime operations.
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import logging
import os
from pathlib import Path
import shutil
import sqlite3
import sys
from typing import Any

logger = logging.getLogger("tools.backup_cli")


def _compute_sha256(file_path: Path) -> str:
    """Compute SHA-256 digest of a file in streaming chunks."""
    h = hashlib.sha256()
    with file_path.open("rb") as f:
        while chunk := f.read(65536):
            h.update(chunk)
    return h.hexdigest()


def create_backup(
    db_path: Path,
    output_dir: Path | None = None,
    output_file: Path | None = None,
    force: bool = False,
) -> dict[str, Any]:
    """Create an atomic backup using SQLite VACUUM INTO."""
    db_path = Path(db_path).resolve()
    if not db_path.exists():
        raise FileNotFoundError(f"Source database '{db_path}' does not exist.")

    timestamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d-%H%M%S")

    if output_file:
        dest_file = Path(output_file).resolve()
    else:
        dest_dir = Path(output_dir or db_path.parent / "backups").resolve()
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest_file = dest_dir / f"baitquest-backup-{timestamp}.db"

    dest_file.parent.mkdir(parents=True, exist_ok=True)

    if dest_file.exists():
        if not force:
            raise FileExistsError(
                f"Destination backup file '{dest_file}' already exists. Use --force to overwrite."
            )
        dest_file.unlink()

    sha256_file = dest_file.with_name(f"{dest_file.name}.sha256")
    if sha256_file.exists():
        sha256_file.unlink()

    # Execute SQLite VACUUM INTO
    escaped_dest = str(dest_file).replace("'", "''")
    try:
        conn = sqlite3.connect(str(db_path), timeout=30.0)
        conn.execute(f"VACUUM INTO '{escaped_dest}';")
        conn.close()
    except Exception as exc:
        if dest_file.exists():
            dest_file.unlink(missing_ok=True)
        raise RuntimeError(f"VACUUM INTO execution failed: {exc}") from exc

    # Enforce restrictive permissions: 0600 (owner read/write only)
    try:
        os.chmod(dest_file, 0o600)
    except OSError as exc:
        logger.warning("Could not set 0600 permissions on backup file: %s", exc)

    # Compute SHA-256 checksum and write companion file
    digest = _compute_sha256(dest_file)
    with sha256_file.open("w", encoding="utf-8") as f:
        f.write(f"{digest}  {dest_file.name}\n")
    try:
        os.chmod(sha256_file, 0o600)
    except OSError:
        pass

    # Integrity verification on the backup file
    verification = verify_backup(dest_file, checksum_file=sha256_file)
    if not verification["integrity_ok"] or not verification["checksum_ok"]:
        dest_file.unlink(missing_ok=True)
        sha256_file.unlink(missing_ok=True)
        raise RuntimeError(f"Backup verification failed: {verification.get('errors')}")

    return {
        "status": "success",
        "source_db": str(db_path),
        "backup_file": str(dest_file),
        "sha256_file": str(sha256_file),
        "sha256": digest,
        "size_bytes": dest_file.stat().st_size,
        "timestamp": timestamp,
        "verification": verification,
    }


def verify_backup(
    backup_file: Path,
    checksum_file: Path | None = None,
) -> dict[str, Any]:
    """Verify integrity and SHA-256 checksum of a backup file."""
    backup_file = Path(backup_file).resolve()
    if not backup_file.exists():
        raise FileNotFoundError(f"Backup file '{backup_file}' does not exist.")

    errors: list[str] = []
    checksum_ok = False
    expected_hash: str | None = None
    actual_hash = _compute_sha256(backup_file)

    # Check companion .sha256 file
    cfile = checksum_file
    if cfile is None:
        cand1 = backup_file.with_name(f"{backup_file.name}.sha256")
        cand2 = backup_file.with_suffix(".sha256")
        if cand1.exists():
            cfile = cand1
        elif cand2.exists():
            cfile = cand2

    if cfile and cfile.exists():
        try:
            line = cfile.read_text(encoding="utf-8").strip()
            parts = line.split()
            if parts:
                expected_hash = parts[0]
                checksum_ok = (expected_hash.lower() == actual_hash.lower())
                if not checksum_ok:
                    errors.append(f"Checksum mismatch: expected {expected_hash}, got {actual_hash}")
        except Exception as exc:
            errors.append(f"Failed to read checksum file '{cfile}': {exc}")
    else:
        # Checksum file optional if not provided
        checksum_ok = True

    # Database integrity check
    integrity_ok = False
    fk_ok = False
    records: dict[str, int] = {}
    try:
        conn = sqlite3.connect(f"file:{backup_file}?mode=ro", uri=True, timeout=10.0)
        cur = conn.cursor()

        # PRAGMA integrity_check
        cur.execute("PRAGMA integrity_check;")
        res = cur.fetchall()
        integrity_ok = (len(res) == 1 and res[0][0].lower() == "ok")
        if not integrity_ok:
            errors.append(f"Integrity check failed: {res}")

        # PRAGMA foreign_key_check
        cur.execute("PRAGMA foreign_key_check;")
        fk_res = cur.fetchall()
        fk_ok = (len(fk_res) == 0)
        if not fk_ok:
            errors.append(f"Foreign key violations detected: {len(fk_res)}")

        # Query known tables
        for table in ["attempts", "package_snapshots", "submissions", "idempotency_records"]:
            try:
                cur.execute(f"SELECT COUNT(*) FROM {table};")
                records[table] = cur.fetchone()[0]
            except sqlite3.OperationalError:
                pass

        conn.close()
    except Exception as exc:
        errors.append(f"Database connection error: {exc}")

    return {
        "status": "valid" if (integrity_ok and fk_ok and checksum_ok) else "invalid",
        "backup_file": str(backup_file),
        "sha256": actual_hash,
        "checksum_file": str(cfile) if cfile and cfile.exists() else None,
        "checksum_ok": checksum_ok,
        "integrity_ok": integrity_ok,
        "foreign_keys_ok": fk_ok,
        "records": records,
        "errors": errors,
    }


def restore_backup(
    backup_file: Path,
    target_db: Path,
    force: bool = False,
    backup_existing: bool = True,
) -> dict[str, Any]:
    """Restore a verified backup file into a target database destination safely.
    
    Validates backup integrity before restore, archives existing database if present,
    replaces target file atomically, and cleans up stale WAL/SHM companion files.
    """
    backup_file = Path(backup_file).resolve()
    target_db = Path(target_db).resolve()

    if not backup_file.exists():
        raise FileNotFoundError(f"Backup file '{backup_file}' does not exist.")

    # 1. Pre-restore validation
    verification = verify_backup(backup_file)
    if verification["status"] != "valid":
        raise RuntimeError(f"Cannot restore invalid backup: {verification.get('errors')}")

    target_db.parent.mkdir(parents=True, exist_ok=True)
    existing_archive: Path | None = None

    # 2. Existing database protection
    if target_db.exists():
        if not force:
            raise FileExistsError(
                f"Target database '{target_db}' already exists. Use --force to proceed."
            )
        if backup_existing:
            ts = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d-%H%M%S")
            existing_archive = target_db.with_name(f"{target_db.name}.pre-restore-{ts}")
            shutil.copy2(target_db, existing_archive)

    # 3. Atomic copy to target location
    temp_target = target_db.with_name(f".tmp-restore-{os.getpid()}")
    try:
        shutil.copy2(backup_file, temp_target)
        os.replace(temp_target, target_db)
    finally:
        if temp_target.exists():
            temp_target.unlink(missing_ok=True)

    # 4. Remove stale WAL/SHM files to guarantee clean cold boot from restored snapshot
    wal_file = target_db.with_name(f"{target_db.name}-wal")
    shm_file = target_db.with_name(f"{target_db.name}-shm")
    wal_file.unlink(missing_ok=True)
    shm_file.unlink(missing_ok=True)

    # 5. Set appropriate permissions
    try:
        os.chmod(target_db, 0o660)
    except OSError:
        pass

    # 6. Post-restore integrity verification
    post_verification = verify_backup(target_db)
    if post_verification["status"] != "valid":
        raise RuntimeError(f"Post-restore verification failed: {post_verification.get('errors')}")

    return {
        "status": "success",
        "restored_from": str(backup_file),
        "target_db": str(target_db),
        "existing_archive": str(existing_archive) if existing_archive else None,
        "verification": post_verification,
    }


def inspect_db(db_path: Path) -> dict[str, Any]:
    """Inspect SQLite database file schema, PRAGMA settings, and record counts."""
    db_path = Path(db_path).resolve()
    if not db_path.exists():
        raise FileNotFoundError(f"Database '{db_path}' does not exist.")

    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    cur = conn.cursor()

    cur.execute("PRAGMA journal_mode;")
    journal_mode = cur.fetchone()[0]

    cur.execute("PRAGMA page_size;")
    page_size = cur.fetchone()[0]

    cur.execute("PRAGMA page_count;")
    page_count = cur.fetchone()[0]

    cur.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;")
    tables = [r[0] for r in cur.fetchall()]

    counts = {}
    for t in tables:
        try:
            cur.execute(f"SELECT COUNT(*) FROM {t};")
            counts[t] = cur.fetchone()[0]
        except sqlite3.OperationalError:
            counts[t] = -1

    conn.close()

    return {
        "db_path": str(db_path),
        "size_bytes": db_path.stat().st_size,
        "journal_mode": journal_mode,
        "page_size": page_size,
        "page_count": page_count,
        "tables": tables,
        "record_counts": counts,
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m tools.backup_cli",
        description="BaitQuest SQLite backup, verification, inspection, and restore utility.",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    # Backup command
    backup_parser = subparsers.add_parser("backup", help="Create an atomic SQLite backup")
    backup_parser.add_argument(
        "--db-path",
        type=Path,
        default=os.environ.get("BAITQUEST_DB_PATH", "runtime/data/baitquest.db"),
        help="Path to source SQLite database (default: $BAITQUEST_DB_PATH)",
    )
    backup_parser.add_argument(
        "--output-dir",
        type=Path,
        default=os.environ.get("BAITQUEST_BACKUP_DIR"),
        help="Directory to save backup (default: $BAITQUEST_BACKUP_DIR or <db_dir>/backups)",
    )
    backup_parser.add_argument(
        "--output-file",
        type=Path,
        help="Explicit destination backup file path",
    )
    backup_parser.add_argument(
        "--force",
        action="store_true",
        help="Overwrite destination if it already exists",
    )
    backup_parser.add_argument("--json", action="store_true", help="Output machine-readable JSON")

    # Verify command
    verify_parser = subparsers.add_parser("verify", help="Verify backup integrity and checksum")
    verify_parser.add_argument("backup_file", type=Path, help="Path to backup .db file")
    verify_parser.add_argument("--checksum-file", type=Path, help="Explicit .sha256 file")
    verify_parser.add_argument("--json", action="store_true", help="Output machine-readable JSON")

    # Inspect command
    inspect_parser = subparsers.add_parser("inspect", help="Inspect database schema and tables")
    inspect_parser.add_argument("db_path", type=Path, help="Path to database or backup file")
    inspect_parser.add_argument("--json", action="store_true", help="Output machine-readable JSON")

    # Restore command
    restore_parser = subparsers.add_parser(
        "restore", help="Safely restore a backup into a target database location"
    )
    restore_parser.add_argument("backup_file", type=Path, help="Path to backup .db file")
    restore_parser.add_argument(
        "--target-db",
        type=Path,
        required=True,
        help="Target database file to restore into",
    )
    restore_parser.add_argument(
        "--force",
        action="store_true",
        help="Allow overwriting target database",
    )
    restore_parser.add_argument(
        "--no-backup-existing",
        action="store_false",
        dest="backup_existing",
        help="Do not archive existing target database before replacing",
    )
    restore_parser.add_argument("--json", action="store_true", help="Output machine-readable JSON")

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    try:
        if args.command == "backup":
            result = create_backup(
                db_path=args.db_path,
                output_dir=args.output_dir,
                output_file=args.output_file,
                force=args.force,
            )
            if args.json:
                print(json.dumps(result, indent=2))
            else:
                print(f"Backup created successfully:")
                print(f"  Source DB:    {result['source_db']}")
                print(f"  Backup File:  {result['backup_file']}")
                print(f"  SHA-256:      {result['sha256']}")
                print(f"  Size:         {result['size_bytes']} bytes")
                print(f"  Attempts:     {result['verification']['records'].get('attempts', 0)}")
                print(f"  Snapshots:    {result['verification']['records'].get('package_snapshots', 0)}")
            return 0

        elif args.command == "verify":
            result = verify_backup(args.backup_file, checksum_file=args.checksum_file)
            if args.json:
                print(json.dumps(result, indent=2))
            else:
                print(f"Backup Verification: {result['status'].upper()}")
                print(f"  File:         {result['backup_file']}")
                print(f"  SHA-256:      {result['sha256']}")
                print(f"  Integrity:    {'OK' if result['integrity_ok'] else 'FAILED'}")
                print(f"  Foreign Keys: {'OK' if result['foreign_keys_ok'] else 'FAILED'}")
                print(f"  Checksum:     {'OK' if result['checksum_ok'] else 'FAILED'}")
                print(f"  Records:      {result['records']}")
                if result["errors"]:
                    print(f"  Errors:       {result['errors']}")
            return 0 if result["status"] == "valid" else 1

        elif args.command == "inspect":
            result = inspect_db(args.db_path)
            if args.json:
                print(json.dumps(result, indent=2))
            else:
                print(f"Database Inspection: {result['db_path']}")
                print(f"  Size:         {result['size_bytes']} bytes")
                print(f"  Journal Mode: {result['journal_mode']}")
                print(f"  Page Size:    {result['page_size']}")
                print(f"  Page Count:   {result['page_count']}")
                print("  Tables & Records:")
                for tbl, cnt in result["record_counts"].items():
                    print(f"    - {tbl}: {cnt}")
            return 0

        elif args.command == "restore":
            result = restore_backup(
                backup_file=args.backup_file,
                target_db=args.target_db,
                force=args.force,
                backup_existing=args.backup_existing,
            )
            if args.json:
                print(json.dumps(result, indent=2))
            else:
                print(f"Restore Completed Successfully:")
                print(f"  Restored From:    {result['restored_from']}")
                print(f"  Target Database:  {result['target_db']}")
                if result["existing_archive"]:
                    print(f"  Prior DB Archive: {result['existing_archive']}")
                print(f"  Verified Records: {result['verification']['records']}")
            return 0

    except Exception as exc:
        if getattr(args, "json", False):
            print(json.dumps({"status": "error", "message": str(exc)}, indent=2), file=sys.stderr)
        else:
            print(f"Error: {exc}", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    sys.exit(main())
