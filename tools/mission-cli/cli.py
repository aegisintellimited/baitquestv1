"""BaitQuest Mission Packaging CLI (contract v0.1)."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any

# Ensure tools and runtime directories are in sys.path
REPO_ROOT = Path(__file__).resolve().parents[2]
VALIDATOR_DIR = REPO_ROOT / "tools" / "mission-validator"
if str(VALIDATOR_DIR) not in sys.path:
    sys.path.insert(0, str(VALIDATOR_DIR))
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from validate_mission import canonical_package_hash, load_yaml, validate_package  # type: ignore
from runtime.importer import (
    ImportLimits,
    PackageImportError,
    import_package_archive,
    import_package_directory,
)


def compute_file_sha256(path: Path) -> str:
    """Calculate raw SHA-256 digest of a file on disk."""
    hasher = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(65536):
            hasher.update(chunk)
    return hasher.hexdigest()


def cmd_validate(args: argparse.Namespace) -> int:
    """Validate an unpacked mission package directory."""
    pkg_path = Path(args.target).resolve()
    if not pkg_path.is_dir():
        msg = f"Error: target is not a directory: {args.target}"
        if args.json:
            print(json.dumps({"valid": False, "target": str(args.target), "errors": [msg]}))
        else:
            print(msg, file=sys.stderr)
        return 1

    errors = validate_package(pkg_path)
    is_valid = len(errors) == 0
    pkg_hash = None
    if is_valid:
        pkg_hash = canonical_package_hash(pkg_path)

    if args.json:
        result = {
            "valid": is_valid,
            "target": str(pkg_path),
            "canonical_package_sha256": pkg_hash,
            "errors": errors,
        }
        print(json.dumps(result, indent=2))
    else:
        if is_valid:
            print(f"VALID: {pkg_path}")
            print(f"Canonical package SHA-256: {pkg_hash}")
        else:
            print(f"INVALID: {pkg_path}", file=sys.stderr)
            for err in errors:
                print(f"  - {err}", file=sys.stderr)

    return 0 if is_valid else 1


def cmd_hash(args: argparse.Namespace) -> int:
    """Calculate canonical package hash and archive hash if applicable."""
    target_path = Path(args.target).resolve()
    if not target_path.exists():
        msg = f"Error: target does not exist: {args.target}"
        if args.json:
            print(json.dumps({"valid": False, "errors": [msg]}))
        else:
            print(msg, file=sys.stderr)
        return 1

    try:
        if target_path.is_dir():
            errors = validate_package(target_path)
            if errors:
                if args.json:
                    print(json.dumps({"valid": False, "target": str(target_path), "errors": errors}, indent=2))
                else:
                    print(f"INVALID package directory: {target_path}", file=sys.stderr)
                    for err in errors:
                        print(f"  - {err}", file=sys.stderr)
                return 1

            canon_hash = canonical_package_hash(target_path)
            if args.json:
                print(json.dumps({
                    "target": str(target_path),
                    "type": "directory",
                    "canonical_package_sha256": canon_hash,
                }, indent=2))
            else:
                print(f"Canonical package SHA-256: {canon_hash}")
                print(f"Target directory:           {target_path}")
            return 0

        elif zipfile.is_zipfile(target_path):
            file_hash = compute_file_sha256(target_path)
            pkg = import_package_archive(target_path)
            try:
                canon_hash = pkg.canonical_hash
            finally:
                pkg.cleanup()

            if args.json:
                print(json.dumps({
                    "target": str(target_path),
                    "type": "archive",
                    "canonical_package_sha256": canon_hash,
                    "archive_file_sha256": file_hash,
                }, indent=2))
            else:
                print(f"Canonical package SHA-256: {canon_hash}")
                print(f"Archive file SHA-256:      {file_hash}")
                print(f"Archive file:              {target_path}")
            return 0
        else:
            msg = f"Error: target must be a directory or ZIP archive: {args.target}"
            if args.json:
                print(json.dumps({"valid": False, "errors": [msg]}))
            else:
                print(msg, file=sys.stderr)
            return 1

    except PackageImportError as exc:
        if args.json:
            print(json.dumps({"valid": False, "errors": [str(exc)]}))
        else:
            print(f"Error computing hash: {exc}", file=sys.stderr)
        return 1


def cmd_package(args: argparse.Namespace) -> int:
    """Package a valid mission directory into a deterministic ZIP archive."""
    pkg_path = Path(args.directory).resolve()
    if not pkg_path.is_dir():
        msg = f"Error: source directory does not exist: {args.directory}"
        if args.json:
            print(json.dumps({"success": False, "errors": [msg]}))
        else:
            print(msg, file=sys.stderr)
        return 1

    # 1. Strictly validate the directory before packaging
    errors = validate_package(pkg_path)
    if errors:
        if args.json:
            print(json.dumps({"success": False, "errors": errors}, indent=2))
        else:
            print("Cannot package invalid mission directory:", file=sys.stderr)
            for err in errors:
                print(f"  - {err}", file=sys.stderr)
        return 1

    # Load metadata for naming
    try:
        mission_data = load_yaml(pkg_path / "mission.yaml")
        manifest_data = load_yaml(pkg_path / "asset-manifest.yaml")
        mission_id = str(mission_data["id"])
        mission_version = str(mission_data["version"])
    except Exception as exc:
        msg = f"Error reading mission metadata: {exc}"
        if args.json:
            print(json.dumps({"success": False, "errors": [msg]}))
        else:
            print(msg, file=sys.stderr)
        return 1

    # Determine destination ZIP path
    if args.output:
        out_path = Path(args.output).resolve()
        if out_path.is_dir():
            out_path = out_path / f"{mission_id}-{mission_version}.zip"
    else:
        out_path = Path.cwd() / f"{mission_id}-{mission_version}.zip"

    # Enforce overwrite flag
    if out_path.exists() and not args.overwrite:
        msg = f"Error: destination archive already exists: '{out_path}'. Use --overwrite (-f) to replace."
        if args.json:
            print(json.dumps({"success": False, "errors": [msg]}))
        else:
            print(msg, file=sys.stderr)
        return 1

    # Collect authoritative declared files only
    permitted_relative_paths = [
        "mission.yaml",
        "server.yaml",
        "asset-manifest.yaml",
        "README.md",
    ]
    for asset in manifest_data.get("assets", []):
        raw_p = asset.get("path")
        if raw_p:
            permitted_relative_paths.append(raw_p)

    # Sort files by normalized POSIX path in ascending byte order for determinism
    sorted_files = sorted(permitted_relative_paths, key=lambda p: p.encode("utf-8"))

    # Fixed deterministic archive timestamp (2026-01-01 00:00:00 UTC)
    fixed_date_time = (2026, 1, 1, 0, 0, 0)

    try:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        # Write to temporary file first, then atomic move
        temp_fd, temp_out = tempfile.mkstemp(prefix="bq-pkg-", suffix=".zip", dir=out_path.parent)
        os.close(temp_fd)
        temp_out_path = Path(temp_out)

        with zipfile.ZipFile(temp_out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for rel_str in sorted_files:
                file_disk_path = pkg_path / rel_str
                if not file_disk_path.is_file():
                    raise ValueError(f"Required package file missing: {rel_str}")

                content = file_disk_path.read_bytes()
                zinfo = zipfile.ZipInfo(filename=rel_str, date_time=fixed_date_time)
                # Standard non-executable file permissions: rw-r--r--
                zinfo.external_attr = 0o644 << 16
                zinfo.compress_type = zipfile.ZIP_DEFLATED
                zf.writestr(zinfo, content)

        # Verify that the generated archive passes the runtime importer
        pkg_verify = import_package_archive(temp_out_path)
        pkg_verify.cleanup()

        # Atomically replace the destination only after the temporary archive is verified.
        # The temporary file is created in the destination directory, so replacement
        # stays on the same filesystem and the previous archive survives if replacement fails.
        os.replace(temp_out_path, out_path)

        canon_hash = canonical_package_hash(pkg_path)
        file_sha256 = compute_file_sha256(out_path)

        if args.json:
            result = {
                "success": True,
                "mission_id": mission_id,
                "mission_version": mission_version,
                "archive_path": str(out_path),
                "canonical_package_sha256": canon_hash,
                "archive_file_sha256": file_sha256,
                "files_count": len(sorted_files),
            }
            print(json.dumps(result, indent=2))
        else:
            print(f"SUCCESS: Package created successfully at '{out_path}'")
            print(f"Mission:                   {mission_id} ({mission_version})")
            print(f"Files packaged:            {len(sorted_files)}")
            print(f"Canonical package SHA-256: {canon_hash}")
            print(f"Archive file SHA-256:      {file_sha256}")

        return 0

    except Exception as exc:
        if 'temp_out_path' in locals() and temp_out_path.exists():
            temp_out_path.unlink(missing_ok=True)
        msg = f"Packaging failed: {exc}"
        if args.json:
            print(json.dumps({"success": False, "errors": [msg]}))
        else:
            print(msg, file=sys.stderr)
        return 1


def cmd_new(args: argparse.Namespace) -> int:
    """Scaffold a new mission package conforming to contract v0.1."""
    import re

    mission_name = args.name.strip()
    # Enforce contract v0.1 kebab-case identifier pattern
    if not re.fullmatch(r"^[a-z0-9]+(?:-[a-z0-9]+)*$", mission_name):
        msg = (
            f"Error: invalid mission name '{mission_name}'. "
            "Must be lowercase kebab-case (e.g. 'payment-approval', 'verify-invoice')."
        )
        if args.json:
            print(json.dumps({"success": False, "errors": [msg]}))
        else:
            print(msg, file=sys.stderr)
        return 1

    parent_dir = Path(args.output).resolve() if args.output else Path.cwd().resolve()
    if parent_dir.exists() and not parent_dir.is_dir():
        msg = f"Error: output parent path '{parent_dir}' exists and is not a directory."
        if args.json:
            print(json.dumps({"success": False, "errors": [msg]}))
        else:
            print(msg, file=sys.stderr)
        return 1

    dest_dir = parent_dir / mission_name

    # Check path confinement
    try:
        dest_dir.resolve().relative_to(parent_dir.resolve())
    except ValueError:
        msg = f"Error: destination '{dest_dir}' escapes intended parent directory."
        if args.json:
            print(json.dumps({"success": False, "errors": [msg]}))
        else:
            print(msg, file=sys.stderr)
        return 1

    dest_exists = dest_dir.exists() or dest_dir.is_symlink()
    if dest_exists and not args.overwrite:
        if dest_dir.is_symlink():
            msg = f"Error: destination '{dest_dir}' already exists as a symbolic link. Use --overwrite (-f) to replace."
        elif dest_dir.is_file():
            msg = f"Error: destination '{dest_dir}' already exists as a file. Use --overwrite (-f) to replace."
        else:
            msg = f"Error: destination directory already exists: '{dest_dir}'. Use --overwrite (-f) to replace."
        if args.json:
            print(json.dumps({"success": False, "errors": [msg]}))
        else:
            print(msg, file=sys.stderr)
        return 1

    human_title = " ".join(word.capitalize() for word in mission_name.split("-"))
    parent_dir.mkdir(parents=True, exist_ok=True)

    temp_dir = Path(tempfile.mkdtemp(prefix="bq-scaffold-", dir=parent_dir))
    try:
        assets_dir = temp_dir / "assets"
        assets_dir.mkdir(parents=True, exist_ok=True)

        # 1. Clean starter SVG asset (safe under contract v0.1 SVG rules)
        svg_content = (
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400" width="100%" height="100%">\n'
            '  <rect width="600" height="400" fill="#0f172a" rx="12" />\n'
            '  <rect x="30" y="30" width="540" height="340" fill="#1e293b" rx="8" stroke="#334155" stroke-width="2" />\n'
            '  <circle cx="65" cy="65" r="14" fill="#38bdf8" />\n'
            f'  <text x="95" y="72" fill="#f8fafc" font-family="sans-serif" font-size="18" font-weight="bold">{human_title}</text>\n'
            '  <rect x="65" y="110" width="470" height="70" fill="#0b0f19" rx="6" />\n'
            '  <text x="85" y="145" fill="#94a3b8" font-family="sans-serif" font-size="14">Review the scenario evidence carefully before deciding your action.</text>\n'
            '  <rect x="65" y="210" width="220" height="90" fill="#1e293b" stroke="#38bdf8" stroke-dasharray="4" rx="6" />\n'
            '  <text x="85" y="255" fill="#38bdf8" font-family="sans-serif" font-size="14">Evidence Area 1</text>\n'
            '  <rect x="315" y="210" width="220" height="90" fill="#1e293b" stroke="#38bdf8" stroke-dasharray="4" rx="6" />\n'
            '  <text x="335" y="255" fill="#38bdf8" font-family="sans-serif" font-size="14">Evidence Area 2</text>\n'
            '</svg>\n'
        )
        svg_path = assets_dir / "scenario-visual.svg"
        svg_path.write_text(svg_content, encoding="utf-8")
        svg_sha256 = hashlib.sha256(svg_path.read_bytes()).hexdigest()

        # 2. asset-manifest.yaml
        manifest_yaml = (
            "assets:\n"
            '  - id: "scenario-visual"\n'
            '    path: "assets/scenario-visual.svg"\n'
            '    media_type: "image/svg+xml"\n'
            f'    sha256: "{svg_sha256}"\n'
            '    licence: "CC-BY-4.0"\n'
            '    source: "BaitQuest Mission Scaffold"\n'
            '    attribution: "BaitQuest Authoring Tools"\n'
            '    alt_text: "Visual scenario details and request information"\n'
            "    decorative: false\n"
        )
        (temp_dir / "asset-manifest.yaml").write_text(manifest_yaml, encoding="utf-8")

        # 3. mission.yaml
        mission_yaml = (
            'content_schema_version: "0.1"\n'
            f'id: "{mission_name}"\n'
            'version: "0.1.0"\n'
            'content_license: "CC-BY-4.0"\n'
            f'title: "{human_title}"\n'
            f'description: "Evaluate an urgent {human_title.lower()} request and choose the safe response."\n'
            "estimated_minutes: 3\n"
            "learning_objectives:\n"
            '  - "Identify signs of urgency and pressure tactics"\n'
            '  - "Apply independent verification before approving requests"\n'
            'start_scene_id: "review-request"\n'
            "scenes:\n"
            '  - id: "review-request"\n'
            '    type: "challenge"\n'
            '    title: "Review the Request"\n'
            f'    body: "An urgent {human_title.lower()} notification has arrived. Review the details and decide your course of action."\n'
            '    asset_id: "scenario-visual"\n'
            "    interactions:\n"
            '      - id: "choose-response"\n'
            '        type: "single_choice"\n'
            '        prompt: "What is the safest next action?"\n'
            '        asset_id: "scenario-visual"\n'
            "        options:\n"
            '          - id: "verify-independently"\n'
            '            label: "Verify through an established offline or independent secondary channel"\n'
            '          - id: "approve-immediately"\n'
            '            label: "Approve or act immediately to satisfy the urgent deadline"\n'
            "        response_required: true\n"
            '    next_scene_id: "mission-complete"\n'
            '  - id: "mission-complete"\n'
            '    type: "terminal"\n'
            '    title: "Investigation Complete"\n'
            '    body: "Your decision has been recorded. Review the feedback and reinforce safe operating habits."\n'
        )
        (temp_dir / "mission.yaml").write_text(mission_yaml, encoding="utf-8")

        # 4. server.yaml
        server_yaml = (
            f'mission_id: "{mission_name}"\n'
            'mission_version: "0.1.0"\n'
            "scoring:\n"
            "  max_raw_score: 100\n"
            '  normalization: "linear_to_100"\n'
            '  unanswered_policy: "zero_for_interaction"\n'
            "interactions:\n"
            "  choose-response:\n"
            '    response_type: "option_id"\n'
            "    scoring:\n"
            '      mode: "single_correct"\n'
            "      points: 100\n"
            '      correct_option_id: "verify-independently"\n'
            "    feedback:\n"
            '      correct: "Correct. Always confirm unexpected or high-urgency requests using an independent, established channel."\n'
            '      incorrect: "Do not act on urgent or high-risk requests without independent verification."\n'
        )
        (temp_dir / "server.yaml").write_text(server_yaml, encoding="utf-8")

        # 5. README.md
        readme_md = (
            f"# {human_title}\n\n"
            f"{human_title} is a BaitQuest awareness simulation mission conforming to package contract v0.1.\n\n"
            "## Learning Objectives\n"
            "- Identify signs of urgency and pressure tactics\n"
            "- Apply independent verification before approving requests\n\n"
            "## Authoring Guide\n"
            "- Edit `mission.yaml` to update scenario body text, scene titles, and options.\n"
            "- Edit `server.yaml` to update scoring rules, answer keys, and feedback explanations.\n"
            "- Replace `assets/scenario-visual.svg` with your scenario visual and update `asset-manifest.yaml` with the new file SHA-256 digest (`python -m tools.mission_cli hash assets/scenario-visual.svg`).\n\n"
            "## Licensing & Attribution\n"
            "- **Content Licence:** This scaffold defaults to `CC-BY-4.0`. Software engine code (Apache 2.0) and mission content licences are separate.\n"
            "- **Third-Party Assets:** If replacing `assets/scenario-visual.svg` or adding media assets, update `asset-manifest.yaml` with accurate licence, source/provenance, attribution, and SHA-256 digests.\n"
            "- **Rights Confirmation:** Authors must ensure they own or hold redistribution permissions for any included assets. Declaring a licence in `asset-manifest.yaml` does not grant or prove rights to third-party material.\n\n"
            "## Validation & Packaging\n"
            "```bash\n"
            f"python -m tools.mission_cli validate .\n"
            f"python -m tools.mission_cli package . -o ../\n"
            "```\n"
        )
        (temp_dir / "README.md").write_text(readme_md, encoding="utf-8")

        # Pre-validate generated package to ensure zero broken scaffolds
        errors = validate_package(temp_dir)
        if errors:
            raise PackageValidationError(f"Generated scaffold failed validation: {'; '.join(errors)}")

        canon_hash = canonical_package_hash(temp_dir)

        # Move to destination with rollback safeguard for existing targets
        backup_temp_dir: Path | None = None
        backup_path: Path | None = None
        if dest_exists and args.overwrite:
            backup_temp_dir = Path(tempfile.mkdtemp(prefix="bq-scaffold-backup-", dir=parent_dir))
            backup_path = backup_temp_dir / "original"
            os.replace(dest_dir, backup_path)

        try:
            os.replace(temp_dir, dest_dir)
        except Exception as replace_exc:
            if backup_path and (backup_path.exists() or backup_path.is_symlink()):
                try:
                    os.replace(backup_path, dest_dir)
                except Exception:
                    pass
            raise replace_exc
        finally:
            if backup_temp_dir and backup_temp_dir.exists():
                shutil.rmtree(backup_temp_dir, ignore_errors=True)

        if args.json:
            result = {
                "success": True,
                "mission_id": mission_name,
                "title": human_title,
                "directory": str(dest_dir),
                "canonical_package_sha256": canon_hash,
                "valid": True,
            }
            print(json.dumps(result, indent=2))
        else:
            print(f"SUCCESS: Scaffolded new mission '{mission_name}' at '{dest_dir}'")
            print(f"Title:                     {human_title}")
            print("Package Contract:          v0.1")
            print("Initial Validator Status:  VALID")
            print(f"Canonical Package SHA-256: {canon_hash}")
            print("\nNext steps for author:")
            print(f"  1. cd {dest_dir}")
            print(f"  2. Edit mission.yaml, server.yaml, and assets/")
            print(f"  3. Validate: python -m tools.mission_cli validate {dest_dir}")
            print(f"  4. Package:  python -m tools.mission_cli package {dest_dir} -o ../")

        return 0

    except Exception as exc:
        if 'temp_dir' in locals() and temp_dir.exists():
            shutil.rmtree(temp_dir, ignore_errors=True)
        msg = f"Failed to scaffold mission: {exc}"
        if args.json:
            print(json.dumps({"success": False, "errors": [msg]}))
        else:
            print(msg, file=sys.stderr)
        return 1


def cmd_inspect(args: argparse.Namespace) -> int:
    """Inspect a mission ZIP archive and display metadata and validation status."""
    archive_path = Path(args.archive).resolve()
    if not archive_path.is_file():
        msg = f"Error: archive file not found: {args.archive}"
        if args.json:
            print(json.dumps({"valid": False, "errors": [msg]}))
        else:
            print(msg, file=sys.stderr)
        return 1

    try:
        file_sha256 = compute_file_sha256(archive_path)
        pkg = import_package_archive(archive_path)
        try:
            mission = pkg.mission_data
            server = pkg.server_data
            manifest = pkg.manifest_data

            scenes_count = len(mission.get("scenes", []))
            interactions_count = len(server.get("interactions", {}))
            assets_count = len(manifest.get("assets", []))
            max_raw = server.get("scoring", {}).get("max_raw_score")

            result = {
                "valid": True,
                "archive_path": str(archive_path),
                "mission_id": pkg.mission_id,
                "mission_version": pkg.mission_version,
                "title": mission.get("title"),
                "estimated_minutes": mission.get("estimated_minutes"),
                "max_raw_score": max_raw,
                "scenes_count": scenes_count,
                "interactions_count": interactions_count,
                "assets_count": assets_count,
                "canonical_package_sha256": pkg.canonical_hash,
                "archive_file_sha256": file_sha256,
            }

            if args.json:
                print(json.dumps(result, indent=2))
            else:
                print(f"VALID Mission Archive: '{archive_path.name}'")
                print(f"Mission ID:                {pkg.mission_id}")
                print(f"Version:                   {pkg.mission_version}")
                print(f"Title:                     {mission.get('title')}")
                print(f"Estimated Minutes:         {mission.get('estimated_minutes')} mins")
                print(f"Max Raw Score:             {max_raw}")
                print(f"Scenes:                    {scenes_count}")
                print(f"Interactions:              {interactions_count}")
                print(f"Declared Assets:           {assets_count}")
                print(f"Canonical Package SHA-256: {pkg.canonical_hash}")
                print(f"Archive File SHA-256:      {file_sha256}")

            return 0
        finally:
            pkg.cleanup()

    except PackageImportError as exc:
        if args.json:
            print(json.dumps({"valid": False, "errors": [str(exc)]}))
        else:
            print(f"INVALID Mission Archive: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:
        msg = f"Inspection failed: {exc}"
        if args.json:
            print(json.dumps({"valid": False, "errors": [msg]}))
        else:
            print(msg, file=sys.stderr)
        return 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="mission-cli",
        description="BaitQuest Mission Packaging CLI (contract v0.1): validate, package, hash, and inspect simulation packages.",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    # validate
    p_val = subparsers.add_parser("validate", help="Validate an unpacked mission package directory.")
    p_val.add_argument("target", help="Path to mission package directory")
    p_val.add_argument("--json", action="store_true", help="Output result as JSON")
    p_val.set_defaults(func=cmd_validate)

    # hash
    p_hash = subparsers.add_parser("hash", help="Calculate canonical package SHA-256 and archive SHA-256.")
    p_hash.add_argument("target", help="Path to mission directory or ZIP archive")
    p_hash.add_argument("--json", action="store_true", help="Output result as JSON")
    p_hash.set_defaults(func=cmd_hash)

    # package
    p_pkg = subparsers.add_parser("package", help="Create a deterministic ZIP archive from a valid mission directory.")
    p_pkg.add_argument("directory", help="Path to valid mission package directory")
    p_pkg.add_argument("-o", "--output", help="Output ZIP file path or destination directory")
    p_pkg.add_argument("-f", "--overwrite", action="store_true", help="Overwrite existing archive if it exists")
    p_pkg.add_argument("--json", action="store_true", help="Output result as JSON")
    p_pkg.set_defaults(func=cmd_package)

    # inspect
    p_insp = subparsers.add_parser("inspect", help="Inspect a mission ZIP archive safely without executing content.")
    p_insp.add_argument("archive", help="Path to mission ZIP archive")
    p_insp.add_argument("--json", action="store_true", help="Output result as JSON")
    p_insp.set_defaults(func=cmd_inspect)

    # new
    p_new = subparsers.add_parser("new", help="Scaffold a new mission package conforming to contract v0.1.")
    p_new.add_argument("name", help="Mission identifier in lowercase kebab-case (e.g. 'payment-approval')")
    p_new.add_argument("-o", "--output", help="Destination parent directory (default: current directory)")
    p_new.add_argument("-f", "--overwrite", action="store_true", help="Overwrite destination directory if it exists")
    p_new.add_argument("--json", action="store_true", help="Output result as JSON")
    p_new.set_defaults(func=cmd_new)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
