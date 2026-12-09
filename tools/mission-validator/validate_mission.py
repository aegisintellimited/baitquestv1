#!/usr/bin/env python3
"""Validate a BaitQuest v0.1 mission package without importing or executing it."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path, PurePosixPath
from typing import Any

import yaml
from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parent
SCHEMA_PATH = ROOT / "schema" / "mission-package-0.1.schema.json"
FORBIDDEN_PLAYER_KEYS = {
    "correct_answer", "correct_option_id", "expected_placements", "scoring",
    "score", "points", "private_feedback", "answer_key", "is_correct",
    "correct_answers", "server_rules", "branch_conditions"
}
ALLOWED_ASSET_TYPES = {
    "image/svg+xml": {".svg"},
    "image/png": {".png"},
    "image/webp": {".webp"},
    "image/jpeg": {".jpg", ".jpeg"},
}
SVG_FORBIDDEN_ELEMENTS = {"script", "style", "foreignobject", "iframe", "object", "embed", "audio", "video", "animate", "animatemotion", "animatetransform", "set"}
SVG_FORBIDDEN_ATTRS = {"srcdoc", "base"}
EXTERNAL_URL_RE = re.compile(r"^(?:https?:|//|data:|javascript:|file:)", re.IGNORECASE)


class PackageValidationError(Exception):
    pass


def load_yaml(path: Path) -> Any:
    try:
        with path.open("r", encoding="utf-8") as handle:
            return yaml.safe_load(handle)
    except (yaml.YAMLError, UnicodeDecodeError, OSError) as exc:
        raise PackageValidationError(f"{path.name}: cannot safely parse YAML: {exc}") from exc


def fail(errors: list[str], message: str) -> None:
    errors.append(message)


def walk_forbidden_keys(value: Any, path: str, errors: list[str]) -> None:
    if isinstance(value, dict):
        for key, child in value.items():
            if str(key).lower() in FORBIDDEN_PLAYER_KEYS:
                fail(errors, f"{path}: player-facing content contains forbidden assessment field '{key}'")
            walk_forbidden_keys(child, f"{path}.{key}", errors)
    elif isinstance(value, list):
        for index, child in enumerate(value):
            walk_forbidden_keys(child, f"{path}[{index}]", errors)


def check_svg(path: Path, errors: list[str]) -> None:
    try:
        tree = ET.parse(path)
    except (ET.ParseError, OSError) as exc:
        fail(errors, f"{path}: invalid SVG/XML: {exc}")
        return
    root = tree.getroot()
    if root.tag.split("}")[-1].lower() != "svg":
        fail(errors, f"{path}: root element must be <svg>")
        return
    for element in root.iter():
        tag = element.tag.split("}")[-1].lower()
        if tag in SVG_FORBIDDEN_ELEMENTS:
            fail(errors, f"{path}: forbidden SVG element <{tag}>")
        for attr, value in element.attrib.items():
            attr_name = attr.split("}")[-1].lower()
            val = value.strip()
            if attr_name.startswith("on") or attr_name in SVG_FORBIDDEN_ATTRS:
                fail(errors, f"{path}: forbidden SVG attribute '{attr_name}'")
            if attr_name in {"href", "src"} and val and not val.startswith("#"):
                if EXTERNAL_URL_RE.match(val) or not val.startswith("#"):
                    fail(errors, f"{path}: external or embedded reference in '{attr_name}' is not allowed")
            if "url(" in val.lower():
                url_targets = re.findall(r"url\(\s*([^)]*?)\s*\)", val, re.IGNORECASE)
                valid_internal_urls = all(
                    re.fullmatch(r"#[A-Za-z0-9_.:-]+", target.strip().strip("\\\"'"))
                    for target in url_targets
                )
                if (
                    not url_targets
                    or len(url_targets) != val.lower().count("url(")
                    or not valid_internal_urls
                ):
                    fail(errors, f"{path}: CSS url() must refer only to internal fragments")
            if "javascript:" in val.lower() or "data:text/html" in val.lower():
                fail(errors, f"{path}: unsafe SVG attribute value")


def safe_asset_path(package_root: Path, raw_path: str) -> Path | None:
    pure = PurePosixPath(raw_path)
    if pure.is_absolute() or not pure.parts or any(part in {"..", "."} for part in pure.parts):
        return None
    candidate = package_root.joinpath(*pure.parts)
    try:
        resolved_root = package_root.resolve(strict=True)
        resolved = candidate.resolve(strict=True)
        resolved.relative_to(resolved_root)
    except (OSError, ValueError):
        return None
    if not resolved.is_file() or candidate.is_symlink():
        return None
    return resolved


def interaction_index(mission: dict[str, Any], errors: list[str]) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]], set[str]]:
    scenes: dict[str, dict[str, Any]] = {}
    interactions: dict[str, dict[str, Any]] = {}
    referenced_assets: set[str] = set()
    for scene in mission.get("scenes", []):
        sid = scene.get("id")
        if not sid:
            continue
        if sid in scenes:
            fail(errors, f"duplicate scene ID '{sid}'")
        scenes[sid] = scene
        if scene.get("asset_id"):
            referenced_assets.add(scene["asset_id"])
        for item in scene.get("interactions", []) or []:
            iid = item.get("id")
            if not iid:
                continue
            if iid in interactions:
                fail(errors, f"duplicate interaction ID '{iid}'")
            interactions[iid] = item
            if item.get("asset_id"):
                referenced_assets.add(item["asset_id"])
    return scenes, interactions, referenced_assets


def validate_graph(mission: dict[str, Any], scenes: dict[str, dict[str, Any]], errors: list[str]) -> None:
    start = mission.get("start_scene_id")
    if start not in scenes:
        fail(errors, f"start_scene_id '{start}' does not identify a scene")
        return
    for sid, scene in scenes.items():
        next_id = scene.get("next_scene_id")
        if scene.get("type") == "terminal":
            if next_id:
                fail(errors, f"terminal scene '{sid}' must not have next_scene_id")
        elif not next_id:
            fail(errors, f"non-terminal scene '{sid}' must have next_scene_id in v0.1")
        elif next_id not in scenes:
            fail(errors, f"scene '{sid}' points to missing next_scene_id '{next_id}'")
    # v0.1 intentionally disallows loops; every scene must be on a path that ends at a terminal.
    visiting: set[str] = set()
    visited: set[str] = set()

    def visit(sid: str) -> bool:
        if sid in visiting:
            fail(errors, f"scene graph contains a loop at '{sid}'")
            return False
        if sid in visited:
            return scenes[sid].get("type") == "terminal" or bool(scenes[sid].get("next_scene_id"))
        if sid not in scenes:
            return False
        visiting.add(sid)
        scene = scenes[sid]
        if scene.get("type") == "terminal":
            ok = True
        else:
            nxt = scene.get("next_scene_id")
            ok = bool(nxt in scenes and visit(nxt))
        visiting.remove(sid)
        visited.add(sid)
        return ok

    visit(start)
    for sid in scenes:
        if sid not in visited:
            # Inspect disconnected scenes for loops, then reject them: v0.1 has no reusable library scenes.
            visit(sid)
            fail(errors, f"scene '{sid}' is unreachable from start_scene_id")


def expected_interaction_max(rule: dict[str, Any], interaction: dict[str, Any], errors: list[str], iid: str) -> float:
    scoring = rule.get("scoring", {})
    mode = scoring.get("mode")
    points = scoring.get("points")
    if mode == "all_required":
        if not isinstance(points, (int, float)) or points < 0:
            fail(errors, f"interaction '{iid}': points must be a non-negative number")
            return 0
        partial = scoring.get("partial_credit", {})
        if partial.get("enabled"):
            per_item = partial.get("points_per_required_item")
            required = scoring.get("required_evidence_ids", [])
            if not isinstance(per_item, (int, float)) or per_item < 0:
                fail(errors, f"interaction '{iid}': points_per_required_item must be non-negative")
            elif per_item * len(required) > points:
                fail(errors, f"interaction '{iid}': partial-credit maximum exceeds interaction points")
        return float(points)
    if mode == "single_correct":
        if not isinstance(points, (int, float)) or points < 0:
            fail(errors, f"interaction '{iid}': points must be a non-negative number")
            return 0
        option_ids = {o.get("id") for o in interaction.get("options", []) if isinstance(o, dict)}
        correct = scoring.get("correct_option_id")
        if correct not in option_ids:
            fail(errors, f"interaction '{iid}': correct_option_id '{correct}' is not a declared option")
        return float(points)
    if mode == "per_item_correct_placement":
        per_item = scoring.get("points_per_item")
        expected = scoring.get("expected_placements", {})
        if not isinstance(per_item, (int, float)) or per_item < 0:
            fail(errors, f"interaction '{iid}': points_per_item must be non-negative")
            return 0
        item_ids = {item.get("id") for item in interaction.get("items", []) if isinstance(item, dict)}
        zone_ids = {zone.get("id") for zone in interaction.get("zones", []) if isinstance(zone, dict)}
        for item_id, zone_id in expected.items():
            if item_id not in item_ids:
                fail(errors, f"interaction '{iid}': expected placement references unknown item '{item_id}'")
            if zone_id not in zone_ids:
                fail(errors, f"interaction '{iid}': expected placement references unknown zone '{zone_id}'")
        if set(expected) != item_ids:
            fail(errors, f"interaction '{iid}': every declared item must have exactly one expected placement")
        return float(per_item) * len(expected)
    if mode == "hotspot_selection":
        points = scoring.get("points")
        if not isinstance(points, (int, float)) or points < 0:
            fail(errors, f"interaction '{iid}': points must be non-negative")
            return 0
        known = {h.get("id") for h in interaction.get("hotspots", []) if isinstance(h, dict)}
        for target in scoring.get("required_evidence_ids", []):
            if target not in known:
                fail(errors, f"interaction '{iid}': scoring references unknown hotspot '{target}'")
        return float(points)
    fail(errors, f"interaction '{iid}': unsupported or missing scoring mode '{mode}'")
    return 0



def canonical_package_hash(package_root: Path) -> str:
    """Hash package-relative paths and exact file bytes, independent of archive metadata."""
    root = package_root.resolve(strict=True)
    if not root.is_dir():
        raise PackageValidationError(f"package path is not a directory: {package_root}")

    records: list[tuple[bytes, str]] = []
    seen_paths: set[str] = set()
    for current, dirnames, filenames in os.walk(root, topdown=True, followlinks=False):
        current_path = Path(current)
        for dirname in list(dirnames):
            directory = current_path / dirname
            if directory.is_symlink():
                raise PackageValidationError(f"package contains symlink directory: {directory.relative_to(root)}")
        for filename in filenames:
            path = current_path / filename
            if path.is_symlink():
                raise PackageValidationError(f"package contains symlink file: {path.relative_to(root)}")
            if not path.is_file():
                raise PackageValidationError(f"package contains a non-regular file: {path.relative_to(root)}")
            relative = path.relative_to(root).as_posix()
            if chr(92) in relative or chr(0) in relative:
                raise PackageValidationError(f"package contains an ambiguous path: {relative!r}")
            pure = PurePosixPath(relative)
            if pure.is_absolute() or any(part in {"", ".", ".."} for part in pure.parts):
                raise PackageValidationError(f"package contains an unsafe path: {relative!r}")
            if relative in seen_paths:
                raise PackageValidationError(f"duplicate normalised package path: {relative!r}")
            seen_paths.add(relative)
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            records.append((relative.encode("utf-8"), digest))

    if not records:
        raise PackageValidationError("package contains no files")

    records.sort(key=lambda record: record[0])
    hasher = hashlib.sha256()
    for path_bytes, digest in records:
        hasher.update(path_bytes)
        hasher.update(bytes([0]))
        hasher.update(digest.encode("ascii"))
        hasher.update(bytes([10]))
    return hasher.hexdigest()


def validate_package(package_root: Path) -> list[str]:
    errors: list[str] = []
    root = package_root.resolve()
    if not root.is_dir():
        return [f"package path is not a directory: {package_root}"]
    required = ["mission.yaml", "server.yaml", "asset-manifest.yaml"]
    for name in required:
        if not (root / name).is_file():
            errors.append(f"missing required file '{name}'")
    if errors:
        return errors

    mission = load_yaml(root / "mission.yaml")
    server = load_yaml(root / "server.yaml")
    manifest = load_yaml(root / "asset-manifest.yaml")
    if not all(isinstance(x, dict) for x in (mission, server, manifest)):
        return ["mission.yaml, server.yaml and asset-manifest.yaml must each contain a YAML mapping"]

    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    model = {"mission": mission, "server": server, "manifest": manifest}
    for err in Draft202012Validator(schema).iter_errors(model):
        loc = ".".join(str(x) for x in err.absolute_path) or "package"
        errors.append(f"schema {loc}: {err.message}")

    walk_forbidden_keys(mission, "mission", errors)
    if server.get("mission_id") != mission.get("id"):
        errors.append("server.yaml mission_id does not match mission.yaml id")
    if server.get("mission_version") != mission.get("version"):
        errors.append("server.yaml mission_version does not match mission.yaml version")

    scenes, interactions, referenced_assets = interaction_index(mission, errors)
    validate_graph(mission, scenes, errors)

    rules = server.get("interactions", {})
    for iid in interactions:
        if iid not in rules:
            errors.append(f"scored interaction '{iid}' has no server assessment rule")
    for iid in rules:
        if iid not in interactions:
            errors.append(f"server assessment references undeclared interaction '{iid}'")

    raw_max = 0.0
    for iid, rule in rules.items():
        if iid in interactions:
            raw_max += expected_interaction_max(rule, interactions[iid], errors, iid)
            feedback = rule.get("feedback")
            if not isinstance(feedback, dict) or not feedback:
                errors.append(f"interaction '{iid}': feedback rules are required")
            interaction = interactions[iid]
            interaction_type = interaction.get("type")
            expected_response = {
                "inspect": "evidence_ids",
                "single_choice": "option_id",
                "hotspot": "hotspot_ids",
                "drag_and_drop": "item_zone_map",
            }.get(interaction_type)
            declared_response = rule.get("response_type")
            if expected_response and declared_response != expected_response:
                errors.append(
                    f"interaction '{iid}': response_type '{declared_response}' does not match "
                    f"interaction type '{interaction_type}' (expected '{expected_response}')"
                )

            # Ensure identifiers are unique and assessment references belong to the interaction.
            opts = interaction.get("options", []) or []
            option_ids = [o.get("id") for o in opts if isinstance(o, dict)]
            if len(option_ids) != len(set(option_ids)):
                errors.append(f"interaction '{iid}': duplicate option IDs")

            hotspots = interaction.get("hotspots", []) or []
            hotspot_ids = [h.get("id") for h in hotspots if isinstance(h, dict)]
            if len(hotspot_ids) != len(set(hotspot_ids)):
                errors.append(f"interaction '{iid}': duplicate hotspot IDs")

            scoring = rule.get("scoring", {}) or {}
            scoring_mode = scoring.get("mode")
            if scoring_mode == "all_required":
                required_ids = scoring.get("required_evidence_ids", []) or []
                if len(required_ids) != len(set(required_ids)):
                    errors.append(f"interaction '{iid}': duplicate required evidence IDs")
                declared_evidence = set(hotspot_ids)
                for evidence_id in required_ids:
                    if evidence_id not in declared_evidence:
                        errors.append(
                            f"interaction '{iid}': required evidence ID '{evidence_id}' "
                            "does not match a declared hotspot"
                        )

            if interaction_type == "drag_and_drop":
                item_ids = [x.get("id") for x in interaction.get("items", []) if isinstance(x, dict)]
                zone_ids = [x.get("id") for x in interaction.get("zones", []) if isinstance(x, dict)]
                if len(item_ids) != len(set(item_ids)) or len(zone_ids) != len(set(zone_ids)):
                    errors.append(f"interaction '{iid}': duplicate item or zone IDs")
                if not interaction.get("submission", {}).get("allow_unplaced_items", False):
                    if not item_ids or not zone_ids:
                        errors.append(f"interaction '{iid}': drag-and-drop requires items and zones")
    declared_max = server.get("scoring", {}).get("max_raw_score")
    if isinstance(declared_max, (int, float)) and abs(raw_max - declared_max) > 1e-9:
        errors.append(f"scoring.max_raw_score is {declared_max}, but calculated maximum is {raw_max:g}")

    asset_entries = manifest.get("assets", [])
    asset_map: dict[str, dict[str, Any]] = {}
    paths: set[str] = set()
    for asset in asset_entries:
        aid = asset.get("id")
        raw_path = asset.get("path", "")
        if aid in asset_map:
            errors.append(f"duplicate asset ID '{aid}'")
        asset_map[aid] = asset
        if raw_path in paths:
            errors.append(f"duplicate asset path '{raw_path}'")
        paths.add(raw_path)
        if aid not in referenced_assets:
            errors.append(f"asset '{aid}' is declared but not referenced by the mission")
        path = safe_asset_path(root, raw_path)
        if path is None:
            errors.append(f"asset '{aid}' path is missing, unsafe or outside package: '{raw_path}'")
            continue
        suffixes = ALLOWED_ASSET_TYPES.get(asset.get("media_type"), set())
        if path.suffix.lower() not in suffixes:
            errors.append(f"asset '{aid}' extension does not match media_type '{asset.get('media_type')}'")
        actual_hash = hashlib.sha256(path.read_bytes()).hexdigest()
        if actual_hash.lower() != str(asset.get("sha256", "")).lower():
            errors.append(f"asset '{aid}' SHA-256 mismatch: expected {asset.get('sha256')}, got {actual_hash}")
        if asset.get("media_type") == "image/svg+xml":
            check_svg(path, errors)
        if not asset.get("decorative") and not str(asset.get("alt_text", "")).strip():
            errors.append(f"asset '{aid}' needs alt_text unless decorative is true")

    for aid in referenced_assets:
        if aid not in asset_map:
            errors.append(f"mission references undeclared asset '{aid}'")

    # Enforce the package boundary: hash only an explicitly defined set of package files.
    expected_files = {"mission.yaml", "server.yaml", "asset-manifest.yaml", "README.md"}
    for asset in asset_entries:
        raw_path = asset.get("path")
        if isinstance(raw_path, str) and raw_path:
            expected_files.add(raw_path)
    actual_files: set[str] = set()
    for current, dirnames, filenames in os.walk(root, topdown=True, followlinks=False):
        current_path = Path(current)
        for dirname in list(dirnames):
            directory = current_path / dirname
            if directory.is_symlink():
                errors.append(f"package contains symlink directory '{directory.relative_to(root).as_posix()}'")
        for filename in filenames:
            path = current_path / filename
            relative = path.relative_to(root).as_posix()
            if path.is_symlink():
                errors.append(f"package contains symlink file '{relative}'")
                continue
            actual_files.add(relative)
    for missing in sorted(expected_files - actual_files):
        errors.append(f"required or declared package file is missing: '{missing}'")
    for unexpected in sorted(actual_files - expected_files):
        errors.append(f"undeclared package file: '{unexpected}'")

    # Player-facing YAML must not smuggle obvious assessment fields into nested content.
    # Also catch common alternative names even if a future schema accepts extra presentation keys.
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate a BaitQuest mission package (contract v0.1).")
    parser.add_argument("package", type=Path, help="Path to an unpacked mission package directory")
    parser.add_argument("--json", action="store_true", help="Print machine-readable JSON result")
    args = parser.parse_args()
    try:
        errors = validate_package(args.package)
    except PackageValidationError as exc:
        errors = [str(exc)]
    except Exception as exc:  # defensive CLI boundary; never print a false success
        errors = [f"validator internal error: {type(exc).__name__}: {exc}"]
    package_hash = None
    if not errors:
        try:
            package_hash = canonical_package_hash(args.package)
        except (PackageValidationError, OSError) as exc:
            errors.append(str(exc))
    result = {"valid": not errors, "package": str(args.package), "package_sha256": package_hash, "errors": errors}
    if args.json:
        print(json.dumps(result, indent=2))
    elif errors:
        print(f"INVALID: {args.package}")
        for error in errors:
            print(f"- {error}")
    else:
        print(f"VALID: {args.package}")
        print(f"Package SHA-256: {package_hash}")
    return 0 if not errors else 1


if __name__ == "__main__":
    sys.exit(main())
