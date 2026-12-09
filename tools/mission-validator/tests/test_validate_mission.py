from __future__ import annotations

import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

import yaml
from jsonschema import Draft202012Validator

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from validate_mission import canonical_package_hash, validate_package

REPO_ROOT = Path(__file__).resolve().parents[3]
EXAMPLES = REPO_ROOT / "examples" / "missions"


class MissionValidatorTests(unittest.TestCase):

    def test_response_schema_accepts_all_v01_response_shapes(self):
        schema_path = Path(__file__).resolve().parents[1] / "schema" / "interaction-response-0.1.schema.json"
        schema = json.loads(schema_path.read_text(encoding="utf-8"))
        validator = Draft202012Validator(schema)
        responses = [
            {"evidence_ids": ["sender", "urgent-text"]},
            {"option_id": "verify-independently"},
            {"hotspot_ids": ["sender"]},
            {"item_zone_map": {"message-a": "suspicious", "message-b": "routine"}},
        ]
        for response in responses:
            with self.subTest(response=response):
                self.assertTrue(validator.is_valid(response), list(validator.iter_errors(response)))

    def test_response_schema_rejects_client_score_and_duplicate_evidence(self):
        schema_path = Path(__file__).resolve().parents[1] / "schema" / "interaction-response-0.1.schema.json"
        schema = json.loads(schema_path.read_text(encoding="utf-8"))
        validator = Draft202012Validator(schema)
        invalid_responses = [
            {"option_id": "verify-independently", "score": 100},
            {"evidence_ids": ["sender", "sender"]},
            {"item_zone_map": {"message-a": "../suspicious"}},
        ]
        for response in invalid_responses:
            with self.subTest(response=response):
                self.assertFalse(validator.is_valid(response))

    def test_canonical_hash_is_stable_for_identical_package_copies(self):
        tmp1, package1 = self.copy_fixture("spot-the-bait")
        tmp2, package2 = self.copy_fixture("spot-the-bait")
        with tmp1, tmp2:
            self.assertEqual(canonical_package_hash(package1), canonical_package_hash(package2))

    def test_canonical_hash_is_independent_of_file_creation_order(self):
        tmp1, package1 = self.copy_fixture("spot-the-bait")
        tmp2 = tempfile.TemporaryDirectory()
        package2 = Path(tmp2.name) / "spot-the-bait"
        package2.mkdir()
        with tmp1, tmp2:
            files = sorted((p for p in package1.rglob("*") if p.is_file()), reverse=True)
            for source in files:
                relative = source.relative_to(package1)
                target = package2 / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(source.read_bytes())
            self.assertEqual(canonical_package_hash(package1), canonical_package_hash(package2))

    def test_canonical_hash_changes_when_file_content_changes(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            before = canonical_package_hash(package)
            readme = package / "README.md"
            readme.write_text(readme.read_text(encoding="utf-8") + "\nA content change.\n", encoding="utf-8")
            self.assertNotEqual(before, canonical_package_hash(package))

    def test_canonical_hash_changes_when_file_path_changes(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            before = canonical_package_hash(package)
            readme = package / "README.md"
            readme.rename(package / "AUTHOR-NOTES.md")
            self.assertNotEqual(before, canonical_package_hash(package))

    def test_spot_the_bait_is_valid(self):
        self.assertEqual(validate_package(EXAMPLES / "spot-the-bait"), [])

    def test_sort_the_signals_is_valid(self):
        self.assertEqual(validate_package(EXAMPLES / "sort-the-signals"), [])

    def copy_fixture(self, fixture: str) -> tuple[tempfile.TemporaryDirectory, Path]:
        tmp = tempfile.TemporaryDirectory()
        target = Path(tmp.name) / fixture
        shutil.copytree(EXAMPLES / fixture, target)
        return tmp, target

    def edit_yaml(self, package: Path, filename: str, edit) -> None:
        path = package / filename
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
        edit(data)
        path.write_text(yaml.safe_dump(data, sort_keys=False, allow_unicode=True), encoding="utf-8")

    def test_rejects_missing_scene_reference(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            def edit(data):
                data["scenes"][0]["next_scene_id"] = "scene-does-not-exist"
            self.edit_yaml(package, "mission.yaml", edit)
            errors = validate_package(package)
            self.assertTrue(any("points to missing next_scene_id" in e for e in errors), errors)

    def test_rejects_duplicate_scene_ids(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            def edit(data):
                data["scenes"][1]["id"] = data["scenes"][0]["id"]
            self.edit_yaml(package, "mission.yaml", edit)
            errors = validate_package(package)
            self.assertTrue(any("duplicate scene ID" in e for e in errors), errors)

    def test_rejects_unknown_correct_option(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            def edit(data):
                data["interactions"]["choose-response"]["scoring"]["correct_option_id"] = "not-an-option"
            self.edit_yaml(package, "server.yaml", edit)
            errors = validate_package(package)
            self.assertTrue(any("is not a declared option" in e for e in errors), errors)

    def test_rejects_unknown_drag_and_drop_zone(self):
        tmp, package = self.copy_fixture("sort-the-signals")
        with tmp:
            def edit(data):
                data["interactions"]["classify-message-cards"]["scoring"]["expected_placements"]["message-a"] = "not-a-zone"
            self.edit_yaml(package, "server.yaml", edit)
            errors = validate_package(package)
            self.assertTrue(any("unknown zone" in e for e in errors), errors)

    def test_rejects_partial_credit_above_interaction_maximum(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            def edit(data):
                data["interactions"]["identify-red-flags"]["scoring"]["partial_credit"]["points_per_required_item"] = 20
            self.edit_yaml(package, "server.yaml", edit)
            errors = validate_package(package)
            self.assertTrue(any("partial-credit maximum exceeds interaction points" in e for e in errors), errors)

    def test_rejects_required_evidence_not_declared_as_hotspot(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            def edit(data):
                data["interactions"]["identify-red-flags"]["scoring"]["required_evidence_ids"] = [
                    "sender", "not-a-real-hotspot"
                ]
            self.edit_yaml(package, "server.yaml", edit)
            errors = validate_package(package)
            self.assertTrue(any("does not match a declared hotspot" in e for e in errors), errors)

    def test_rejects_response_type_mismatch(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            def edit(data):
                data["interactions"]["choose-response"]["response_type"] = "evidence_ids"
            self.edit_yaml(package, "server.yaml", edit)
            errors = validate_package(package)
            self.assertTrue(any("does not match interaction type" in e for e in errors), errors)

    def test_rejects_hotspot_region_outside_normalized_bounds(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            def edit(data):
                data["scenes"][0]["interactions"][0]["hotspots"][0]["region"]["x"] = 101
            self.edit_yaml(package, "mission.yaml", edit)
            errors = validate_package(package)
            self.assertTrue(any("schema" in e and "maximum" in e for e in errors), errors)

    def test_rejects_duplicate_hotspot_ids(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            def edit(data):
                hotspots = data["scenes"][0]["interactions"][0]["hotspots"]
                hotspots[1]["id"] = hotspots[0]["id"]
            self.edit_yaml(package, "mission.yaml", edit)
            errors = validate_package(package)
            self.assertTrue(any("duplicate hotspot IDs" in e for e in errors), errors)

    def test_rejects_symlink_in_package(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            (package / "linked-readme.md").symlink_to(package / "README.md")
            errors = validate_package(package)
            self.assertTrue(any("symlink file" in e for e in errors), errors)

    def test_rejects_score_total_mismatch(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            self.edit_yaml(package, "server.yaml", lambda d: d["scoring"].update(max_raw_score=99))
            errors = validate_package(package)
            self.assertTrue(any("calculated maximum" in e for e in errors), errors)

    def test_rejects_tampered_asset(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            svg = package / "assets" / "suspicious-email.svg"
            svg.write_text(svg.read_text(encoding="utf-8") + " ", encoding="utf-8")
            errors = validate_package(package)
            self.assertTrue(any("SHA-256 mismatch" in e for e in errors), errors)

    def test_rejects_answer_key_in_player_content(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            self.edit_yaml(package, "mission.yaml", lambda d: d["scenes"][0].update(correct_answer="verify-independently"))
            errors = validate_package(package)
            self.assertTrue(any("forbidden assessment field" in e for e in errors), errors)

    def test_rejects_undeclared_package_file(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            (package / "unexpected.txt").write_text("not part of the contract", encoding="utf-8")
            errors = validate_package(package)
            self.assertTrue(any("undeclared package file" in e for e in errors), errors)

    def test_rejects_path_traversal(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            self.edit_yaml(package, "asset-manifest.yaml", lambda d: d["assets"][0].update(path="../suspicious-email.svg"))
            errors = validate_package(package)
            self.assertTrue(any("unsafe" in e or "outside package" in e for e in errors), errors)

    def test_rejects_script_in_svg(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            svg = package / "assets" / "suspicious-email.svg"
            content = svg.read_text(encoding="utf-8").replace("</svg>", "<script>alert(1)</script></svg>")
            svg.write_text(content, encoding="utf-8")
            self.edit_yaml(package, "asset-manifest.yaml", lambda d: d["assets"][0].update(
                sha256=__import__("hashlib").sha256(content.encode("utf-8")).hexdigest()
            ))
            errors = validate_package(package)
            self.assertTrue(any("forbidden SVG element <script>" in e for e in errors), errors)

    def test_rejects_foreign_object_in_svg(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            svg = package / "assets" / "suspicious-email.svg"
            content = svg.read_text(encoding="utf-8").replace(
                "</svg>", "<foreignObject><div xmlns='http://www.w3.org/1999/xhtml'>unsafe</div></foreignObject></svg>"
            )
            svg.write_text(content, encoding="utf-8")
            self.edit_yaml(package, "asset-manifest.yaml", lambda d: d["assets"][0].update(
                sha256=__import__("hashlib").sha256(content.encode("utf-8")).hexdigest()
            ))
            errors = validate_package(package)
            self.assertTrue(any("forbidden SVG element <foreignobject>" in e for e in errors), errors)

    def test_rejects_style_element_in_svg(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            svg = package / "assets" / "suspicious-email.svg"
            content = svg.read_text(encoding="utf-8").replace(
                "</svg>", "<style>@import url('https://example.invalid/remote.css');</style></svg>"
            )
            svg.write_text(content, encoding="utf-8")
            self.edit_yaml(package, "asset-manifest.yaml", lambda d: d["assets"][0].update(
                sha256=__import__("hashlib").sha256(content.encode("utf-8")).hexdigest()
            ))
            errors = validate_package(package)
            self.assertTrue(any("forbidden SVG element <style>" in e for e in errors), errors)


    def test_rejects_mixed_internal_and_external_css_urls_in_svg(self):
        tmp, package = self.copy_fixture("spot-the-bait")
        with tmp:
            svg = package / "assets" / "suspicious-email.svg"
            content = svg.read_text(encoding="utf-8").replace(
                "<svg ",
                '<svg style="fill:url(#safe) url(https://example.invalid/remote.svg)" ',
                1,
            )
            svg.write_text(content, encoding="utf-8")
            self.edit_yaml(package, "asset-manifest.yaml", lambda d: d["assets"][0].update(
                sha256=__import__("hashlib").sha256(content.encode("utf-8")).hexdigest()
            ))
            errors = validate_package(package)
            self.assertTrue(any("CSS url() must refer only to internal fragments" in e for e in errors), errors)



if __name__ == "__main__":
    unittest.main()
