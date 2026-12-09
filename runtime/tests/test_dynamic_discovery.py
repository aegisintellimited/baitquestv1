from __future__ import annotations

import concurrent.futures
import shutil
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from runtime.api import create_app
from runtime.importer import import_package_directory
from runtime.service import MissionRuntimeService, SemVer, ServiceError, parse_semver
from runtime.storage import SQLiteAttemptStorage
from runtime.tests.support import make_config, IsolatedRuntime
from runtime.player_session import COOKIE_NAME
from runtime.player_session import create_session as _create_session

REPO_ROOT = Path(__file__).resolve().parents[2]
EXAMPLES = REPO_ROOT / "examples" / "missions"


class DynamicDiscoveryTests(unittest.TestCase):

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.root_path = Path(self.tmp_dir.name)
        self.missions_dir = self.root_path / "missions"
        self.missions_dir.mkdir(parents=True, exist_ok=True)
        self.db_path = self.root_path / "test_discovery.db"
        self.storage = SQLiteAttemptStorage(self.db_path)

        # Pre-populate with two reference missions
        shutil.copytree(EXAMPLES / "spot-the-bait", self.missions_dir / "spot-the-bait")
        shutil.copytree(EXAMPLES / "sort-the-signals", self.missions_dir / "sort-the-signals")

        self.service = MissionRuntimeService(storage=self.storage, missions_dir=self.missions_dir)
        self.config = make_config(self.db_path, missions_dir=self.missions_dir)
        self.app = create_app(self.service, config=self.config)
        # Create a session for tests that create attempts
        dyn_org = self.storage.create_organisation(name="Dyn Org")
        dyn_p = self.storage.create_participant(organisation_id=dyn_org["organisation_id"], external_id="dyn-player")
        self._session_token = _create_session(self.storage, participant_id=dyn_p["participant_id"], lifetime_seconds=3600)
        self.client = TestClient(self.app, cookies={COOKIE_NAME: self._session_token})

    def tearDown(self):
        self.tmp_dir.cleanup()

    def test_01_new_mission_discovery_without_restart(self):
        """1. New mission discovery: add a valid mission and confirm it appears via API without restart."""
        res1 = self.client.get("/api/missions")
        self.assertEqual(res1.status_code, 200)
        mids1 = [m["id"] for m in res1.json()["missions"]]
        self.assertEqual(sorted(mids1), ["sort-the-signals", "spot-the-bait"])

        # Dynamically copy third mission into missions_dir
        shutil.copytree(EXAMPLES / "the-unknown-usb", self.missions_dir / "the-unknown-usb")

        # Query API without restarting service or app
        res2 = self.client.get("/api/missions")
        self.assertEqual(res2.status_code, 200)
        mids2 = [m["id"] for m in res2.json()["missions"]]
        self.assertEqual(sorted(mids2), ["sort-the-signals", "spot-the-bait", "the-unknown-usb"])

    @patch("runtime.service.import_package_directory", wraps=import_package_directory)
    def test_02_unchanged_directory_caching(self, mock_import):
        """2. Unchanged caching: instrumented proof that unchanged packages avoid re-import."""
        # Initial discovery imports both initial packages
        self.service.discover_missions()
        initial_calls = mock_import.call_count
        self.assertEqual(initial_calls, 2)
        pkg_sort_v1 = self.service._missions["sort-the-signals"]
        pkg_spot_v1 = self.service._missions["spot-the-bait"]

        # Repeated discovery with unchanged files causes zero re-imports
        self.service.discover_missions()
        self.assertEqual(mock_import.call_count, initial_calls)

        # Repeated API calls via client also make zero re-imports
        res = self.client.get("/api/missions")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(mock_import.call_count, initial_calls)

        # Touching/modifying spot-the-bait causes ONLY that affected package to be re-imported
        spot_manifest = self.missions_dir / "spot-the-bait" / "mission.yaml"
        content = spot_manifest.read_text(encoding="utf-8")
        time.sleep(0.01)  # ensure mtime tick
        spot_manifest.write_text(content + "\n# cache-bust\n", encoding="utf-8")

        self.service.discover_missions()
        self.assertEqual(mock_import.call_count, initial_calls + 1)

        # Unchanged package retains its existing imported object in memory
        pkg_sort_v2 = self.service._missions["sort-the-signals"]
        pkg_spot_v2 = self.service._missions["spot-the-bait"]
        self.assertIs(pkg_sort_v2, pkg_sort_v1)
        self.assertIsNot(pkg_spot_v2, pkg_spot_v1)

    def test_03_nested_package_changes(self):
        """3. Nested package changes: modify a file inside a mission directory and verify detection."""
        self.client.get("/api/missions")
        # Edit title in mission.yaml
        manifest_file = self.missions_dir / "spot-the-bait" / "mission.yaml"
        content = manifest_file.read_text(encoding="utf-8")
        updated_content = content.replace("Spot the Bait", "Spot the Bait (Updated Title)")
        manifest_file.write_text(updated_content, encoding="utf-8")

        res = self.client.get("/api/missions")
        self.assertEqual(res.status_code, 200)
        missions = {m["id"]: m for m in res.json()["missions"]}
        self.assertEqual(missions["spot-the-bait"]["title"], "Spot the Bait (Updated Title)")

    def test_04_invalid_package_isolation(self):
        """4. Invalid package isolation: corrupt package is skipped; valid missions remain healthy."""
        corrupt_dir = self.missions_dir / "corrupt-mission"
        corrupt_dir.mkdir(parents=True, exist_ok=True)
        (corrupt_dir / "mission.yaml").write_text("invalid: yaml: [syntax error", encoding="utf-8")

        res = self.client.get("/api/missions")
        self.assertEqual(res.status_code, 200)
        mids = [m["id"] for m in res.json()["missions"]]
        self.assertIn("spot-the-bait", mids)
        self.assertIn("sort-the-signals", mids)
        self.assertNotIn("corrupt-mission", mids)

    def test_05_duplicate_mission_id_handling(self):
        """5. Duplicate mission ID: conflicting duplicate with same version is deterministically rejected."""
        dup_dir = self.missions_dir / "spot-the-bait-clone"
        shutil.copytree(EXAMPLES / "spot-the-bait", dup_dir)

        # Tamper description in duplicate without changing version
        mfile = dup_dir / "mission.yaml"
        mfile.write_text(mfile.read_text().replace("Investigate a suspicious", "Different clone content"), encoding="utf-8")

        res = self.client.get("/api/missions")
        self.assertEqual(res.status_code, 200)
        # Should retain original
        missions = {m["id"]: m for m in res.json()["missions"]}
        self.assertIn("spot-the-bait", missions)
        self.assertIn("Investigate a suspicious", missions["spot-the-bait"]["description"])

    def test_06_changed_version_selection(self):
        """6. Changed version: higher semantic version becomes active for new attempts."""
        v2_dir = self.missions_dir / "spot-the-bait-v2"
        shutil.copytree(EXAMPLES / "spot-the-bait", v2_dir)
        mfile = v2_dir / "mission.yaml"
        sfile = v2_dir / "server.yaml"
        mfile.write_text(mfile.read_text().replace('version: "1.0.0"', 'version: "2.0.0"'), encoding="utf-8")
        sfile.write_text(sfile.read_text().replace('mission_version: "1.0.0"', 'mission_version: "2.0.0"'), encoding="utf-8")

        res = self.client.get("/api/missions")
        self.assertEqual(res.status_code, 200)
        missions = {m["id"]: m for m in res.json()["missions"]}
        self.assertEqual(missions["spot-the-bait"]["version"], "2.0.0")

    def test_07_active_attempt_snapshot_stability(self):
        """7. Active attempt snapshot: an attempt on version 1.0.0 continues safely after version 2.0.0 is published."""
        # 1. Start attempt on v1
        start_res = self.client.post("/api/missions/spot-the-bait/attempts")
        self.assertEqual(start_res.status_code, 201)
        att_id = start_res.json()["attempt_id"]
        v1_hash = start_res.json()["canonical_hash"]

        # 2. Publish v2
        v2_dir = self.missions_dir / "spot-the-bait-v2"
        shutil.copytree(EXAMPLES / "spot-the-bait", v2_dir)
        mfile = v2_dir / "mission.yaml"
        sfile = v2_dir / "server.yaml"
        mfile.write_text(mfile.read_text().replace('version: "1.0.0"', 'version: "2.0.0"'), encoding="utf-8")
        sfile.write_text(sfile.read_text().replace('mission_version: "1.0.0"', 'mission_version: "2.0.0"'), encoding="utf-8")

        # 3. Discover v2
        self.client.get("/api/missions")

        # 4. Resume and submit to v1 attempt
        sub_res = self.client.post(
            f"/api/attempts/{att_id}/interactions/identify-red-flags/submit",
            json={"response": {"evidence_ids": ["sender", "urgent-text"]}},
        )
        self.assertEqual(sub_res.status_code, 200)
        self.assertEqual(sub_res.json()["score_awarded"], 30.0)

        # 5. Check attempt state retains v1 hash
        state_res = self.client.get(f"/api/attempts/{att_id}")
        self.assertEqual(state_res.status_code, 200)
        self.assertEqual(state_res.json()["canonical_hash"], v1_hash)
        self.assertEqual(state_res.json()["mission_version"], "1.0.0")

    def test_08_snapshot_recovery_across_restart(self):
        """8. Snapshot recovery: older attempt resolves its package and assets from SQLite even after directory removal and service restart."""
        # 1. Start attempt on spot-the-bait (v1) and sort-the-signals
        start_res = self.client.post("/api/missions/spot-the-bait/attempts")
        self.assertEqual(start_res.status_code, 201)
        att_id = start_res.json()["attempt_id"]

        start_sort = self.client.post("/api/missions/sort-the-signals/attempts")
        self.assertEqual(start_sort.status_code, 201)
        att_sort_id = start_sort.json()["attempt_id"]

        # Regression check 1: Valid attempt ID returns the correct version's asset
        res_asset_orig = self.client.get(f"/api/missions/spot-the-bait/assets/suspicious-email?attempt_id={att_id}")
        self.assertEqual(res_asset_orig.status_code, 200)
        orig_bytes = res_asset_orig.content

        # Regression check 2: Unknown attempt ID returns 404 and does NOT fall back to active mission asset
        res_unknown = self.client.get("/api/missions/spot-the-bait/assets/suspicious-email?attempt_id=unknown-attempt-999")
        self.assertEqual(res_unknown.status_code, 404)

        # Regression check 3: Attempt belonging to another mission returns 400 client error and does not return an asset
        res_mismatch = self.client.get(f"/api/missions/spot-the-bait/assets/suspicious-email?attempt_id={att_sort_id}")
        self.assertEqual(res_mismatch.status_code, 400)

        # 2. Completely delete the spot-the-bait directory from disk
        shutil.rmtree(self.missions_dir / "spot-the-bait")

        # 3. Simulate service process restart pointing to same database
        restarted_service = MissionRuntimeService(storage=self.storage, missions_dir=self.missions_dir)
        restarted_service.discover_missions(force=True)
        restarted_client = TestClient(create_app(restarted_service, config=self.config), cookies={COOKIE_NAME: self._session_token})

        # Active catalogue no longer offers spot-the-bait
        mids = [m["id"] for m in restarted_service.list_missions()]
        self.assertNotIn("spot-the-bait", mids)

        # 4. Recover the attempt: survives and can be retrieved & evaluated from durable snapshot
        recovered_state = restarted_service.get_attempt_state(att_id)
        self.assertEqual(recovered_state["attempt_id"], att_id)
        self.assertEqual(recovered_state["mission_id"], "spot-the-bait")

        # Regression check 4: Retired mission attempt continues to receive its original snapshotted asset
        res_asset_recovered = restarted_client.get(f"/api/missions/spot-the-bait/assets/suspicious-email?attempt_id={att_id}")
        self.assertEqual(res_asset_recovered.status_code, 200)
        self.assertEqual(res_asset_recovered.content, orig_bytes)

        # Also accessible even without attempt_id parameter via fallback for retired mission
        res_asset_fallback = restarted_client.get("/api/missions/spot-the-bait/assets/suspicious-email")
        self.assertEqual(res_asset_fallback.status_code, 200)
        self.assertEqual(res_asset_fallback.content, orig_bytes)

        # 5. Deploy a newer version (2.0.0) with modified asset; attempt must NEVER silently serve v2 asset
        v2_dir = self.missions_dir / "spot-the-bait"
        shutil.copytree(EXAMPLES / "spot-the-bait", v2_dir)
        mfile = v2_dir / "mission.yaml"
        sfile = v2_dir / "server.yaml"
        afile = v2_dir / "asset-manifest.yaml"
        mfile.write_text(mfile.read_text().replace('version: "1.0.0"', 'version: "2.0.0"'), encoding="utf-8")
        sfile.write_text(sfile.read_text().replace('mission_version: "1.0.0"', 'mission_version: "2.0.0"'), encoding="utf-8")
        # Overwrite asset file with v2 content and update asset manifest with valid hash
        import hashlib
        v2_asset_bytes = b"<svg>v2-modified-content</svg>"
        (v2_dir / "assets" / "suspicious-email.svg").write_bytes(v2_asset_bytes)
        v2_asset_hash = hashlib.sha256(v2_asset_bytes).hexdigest()
        a_text = afile.read_text(encoding="utf-8")
        # replace the original sha256 with v2 hash
        orig_hash = "383c892513f658ea6baf33a87227f85464a3b74b20667e4e12d0e4b3b226f458"
        afile.write_text(a_text.replace(orig_hash, v2_asset_hash), encoding="utf-8")

        restarted_client.get("/api/missions")

        # Regression check 5: New mission version cannot leak assets into an older attempt
        res_asset_v1_scoped = restarted_client.get(f"/api/missions/spot-the-bait/assets/suspicious-email?attempt_id={att_id}")
        self.assertEqual(res_asset_v1_scoped.status_code, 200)
        self.assertEqual(res_asset_v1_scoped.content, orig_bytes)
        self.assertNotEqual(res_asset_v1_scoped.content, v2_asset_bytes)

        # Active catalogue without attempt_id serves the newer active version (v2)
        res_active_v2 = restarted_client.get("/api/missions/spot-the-bait/assets/suspicious-email")
        self.assertEqual(res_active_v2.status_code, 200)
        self.assertEqual(res_active_v2.content, v2_asset_bytes)

        # Can submit interaction against recovered snapshot
        sub = restarted_service.submit_interaction(
            attempt_id=att_id,
            interaction_id="identify-red-flags",
            response_payload={"evidence_ids": ["sender", "urgent-text"]},
        )
        self.assertEqual(sub["score_awarded"], 30.0)

    def test_09_removed_package_retires_from_catalogue(self):
        """9. Removed package: deleting directory removes mission from catalogue for new attempts."""
        self.client.get("/api/missions")
        shutil.rmtree(self.missions_dir / "sort-the-signals")

        res = self.client.get("/api/missions")
        mids = [m["id"] for m in res.json()["missions"]]
        self.assertNotIn("sort-the-signals", mids)
        self.assertIn("spot-the-bait", mids)

        # Starting new attempt on removed mission fails
        res_start = self.client.post("/api/missions/sort-the-signals/attempts")
        self.assertEqual(res_start.status_code, 404)

    def test_10_concurrent_discovery_and_attempt_operations(self):
        """10. Concurrent discovery: concurrent catalogue and attempt calls run safely without race conditions."""
        def worker(idx: int):
            if idx % 3 == 0:
                return self.client.get("/api/missions").status_code
            elif idx % 3 == 1:
                return self.client.post("/api/missions/spot-the-bait/attempts").status_code
            else:
                self.service.discover_missions()
                return 200

        with concurrent.futures.ThreadPoolExecutor(max_workers=10) as executor:
            futures = [executor.submit(worker, i) for i in range(20)]
            results = [f.result() for f in futures]

        for code in results:
            self.assertIn(code, (200, 201))

    def test_11_asset_delivery_for_dynamically_discovered_mission(self):
        """11. Asset delivery: newly discovered mission's asset is served correctly."""
        shutil.copytree(EXAMPLES / "the-unknown-usb", self.missions_dir / "the-unknown-usb")

        # Discover
        self.client.get("/api/missions")

        # Fetch asset
        res = self.client.get("/api/missions/the-unknown-usb/assets/usb-drive-visual")
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.headers["content-type"].startswith("image/svg+xml"))
        self.assertGreater(len(res.content), 200)

    def test_12_secret_sanitisation_on_dynamically_discovered_mission(self):
        """12. Secret sanitisation: player responses omit answers, scoring rules, and server-only keys."""
        shutil.copytree(EXAMPLES / "the-unknown-usb", self.missions_dir / "the-unknown-usb")

        res_list = self.client.get("/api/missions")
        self.assertEqual(res_list.status_code, 200)
        text_list = res_list.text.lower()
        self.assertNotIn("correct_option_id", text_list)
        self.assertNotIn("required_evidence_ids", text_list)

        res_start = self.client.post("/api/missions/the-unknown-usb/attempts")
        self.assertEqual(res_start.status_code, 201)
        text_start = res_start.text.lower()
        self.assertNotIn("correct_option_id", text_start)
        self.assertNotIn("required_evidence_ids", text_start)

    def test_13_fingerprint_nested_files_with_identical_basenames(self):
        """13. Regression: nested files with identical basenames use distinct relative paths and cannot collide."""
        pkg_dir = self.missions_dir / "spot-the-bait"
        # Create identical basenames in different subdirectories
        (pkg_dir / "assets" / "diagram.svg").write_text("<svg>diagram-1</svg>", encoding="utf-8")
        extra_dir = pkg_dir / "nested" / "sub"
        extra_dir.mkdir(parents=True, exist_ok=True)
        (extra_dir / "diagram.svg").write_text("<svg>diagram-2</svg>", encoding="utf-8")

        fp = self.service._compute_fingerprint()
        fp_dict = dict(fp)
        spot_stats = fp_dict["spot-the-bait"]

        # Extract all tracked relative paths
        tracked_paths = [stat[0] for stat in spot_stats]
        self.assertIn("assets/diagram.svg", tracked_paths)
        self.assertIn("nested/sub/diagram.svg", tracked_paths)
        # Ensure they are distinct relative paths
        self.assertEqual(len(tracked_paths), len(set(tracked_paths)))

        # Modifying the nested file alters the fingerprint
        time.sleep(0.01)
        (extra_dir / "diagram.svg").write_text("<svg>diagram-2-modified</svg>", encoding="utf-8")
        fp_after = self.service._compute_fingerprint()
        self.assertNotEqual(fp, fp_after)

    def test_14_semver_precedence_and_validation(self):
        """14. SemVer 2.0.0 compliance: ordering, prerelease precedence, and malformed version isolation."""
        # 1. Normal releases ordering
        self.assertTrue(SemVer("1.0.0") < SemVer("1.0.1") < SemVer("1.1.0") < SemVer("2.0.0"))

        # 2. Prerelease precedence (SemVer 2.0.0 rule 11: 1.0.0-alpha < ... < 1.0.0)
        self.assertTrue(
            SemVer("1.0.0-alpha")
            < SemVer("1.0.0-alpha.1")
            < SemVer("1.0.0-beta")
            < SemVer("1.0.0-beta.2")
            < SemVer("1.0.0-beta.11")
            < SemVer("1.0.0-rc.1")
            < SemVer("1.0.0")
        )

        # 3. Numeric vs non-numeric prerelease identifiers (numeric has lower precedence)
        self.assertTrue(SemVer("1.0.0-1") < SemVer("1.0.0-alpha"))

        # 4. Build metadata does not affect precedence
        self.assertEqual(SemVer("1.0.0+build.1"), SemVer("1.0.0+build.2"))
        self.assertEqual(SemVer("1.0.0"), SemVer("1.0.0+build.999"))

        # 5. Malformed/unsupported versions must raise ValueError
        invalid_versions = [
            "1.0",
            "v1.0.0",
            "1.0.0.0",
            "alpha",
            "01.1.1",
            "1.0.0-alpha..1",
            "1.0.0-01",
            "",
            "   ",
        ]
        for bad in invalid_versions:
            with self.subTest(bad_version=bad):
                with self.assertRaises(ValueError):
                    parse_semver(bad)

        # 6. Malformed semver in a discovered package is safely rejected and isolated
        bad_dir = self.missions_dir / "bad-version-mission"
        bad_dir.mkdir(parents=True, exist_ok=True)
        (bad_dir / "mission.yaml").write_text(
            "id: bad-version-mission\nversion: not-a-semver\ntitle: Bad Version\n",
            encoding="utf-8",
        )
        (bad_dir / "server.yaml").write_text(
            "mission_id: bad-version-mission\nmission_version: not-a-semver\n",
            encoding="utf-8",
        )
        (bad_dir / "asset-manifest.yaml").write_text("assets: []\n", encoding="utf-8")

        self.service.discover_missions()
        # Bad package must not be in active catalogue
        self.assertNotIn("bad-version-mission", self.service._missions)
        # Valid missions remain active
        self.assertIn("spot-the-bait", self.service._missions)

        # 7. Equal-version / different-hash duplicate conflict across separate directories
        clone_dir = self.missions_dir / "sort-the-signals-dup"
        shutil.copytree(self.missions_dir / "sort-the-signals", clone_dir)
        # Modify description in clone without changing version
        m_file = clone_dir / "mission.yaml"
        m_file.write_text(m_file.read_text().replace("Sort", "Different Content"), encoding="utf-8")

        self.service.discover_missions()
        # Original package is retained
        active_sort = self.service._missions["sort-the-signals"]
        self.assertIn("sort-the-signals", str(active_sort.package_dir))

    def test_15_attempt_scoped_asset_resolution_and_empty_id_edge_case(self):
        """15. Regression: explicit empty attempt_id must return 400 and never fall back to active or retired snapshots."""
        # 1. Start attempt on active mission spot-the-bait
        start_res = self.client.post("/api/missions/spot-the-bait/attempts")
        self.assertEqual(start_res.status_code, 201)
        att_id = start_res.json()["attempt_id"]

        # When parameter is genuinely absent, normal active-catalogue resolution works
        res_absent = self.client.get("/api/missions/spot-the-bait/assets/suspicious-email")
        self.assertEqual(res_absent.status_code, 200)

        # When parameter is explicitly supplied as empty string, it must return 400 and NOT fall back
        res_empty = self.client.get("/api/missions/spot-the-bait/assets/suspicious-email?attempt_id=")
        self.assertEqual(res_empty.status_code, 400)

        # Whitespace-only attempt_id must also return 400
        res_ws = self.client.get("/api/missions/spot-the-bait/assets/suspicious-email?attempt_id=%20")
        self.assertEqual(res_ws.status_code, 400)

        # 2. Retire spot-the-bait directory from disk
        shutil.rmtree(self.missions_dir / "spot-the-bait")
        restarted_service = MissionRuntimeService(storage=self.storage, missions_dir=self.missions_dir)
        restarted_service.discover_missions(force=True)
        restarted_client = TestClient(create_app(restarted_service, config=self.config), cookies={COOKIE_NAME: self._session_token})

        # With valid attempt_id, retired attempt receives original snapshotted asset
        res_retired_valid = restarted_client.get(f"/api/missions/spot-the-bait/assets/suspicious-email?attempt_id={att_id}")
        self.assertEqual(res_retired_valid.status_code, 200)

        # Without attempt_id, retired mission fallback succeeds
        res_retired_no_param = restarted_client.get("/api/missions/spot-the-bait/assets/suspicious-email")
        self.assertEqual(res_retired_no_param.status_code, 200)

        # With explicitly empty attempt_id on retired mission, must return 400 and NEVER fall back
        res_retired_empty = restarted_client.get("/api/missions/spot-the-bait/assets/suspicious-email?attempt_id=")
        self.assertEqual(res_retired_empty.status_code, 400)


if __name__ == "__main__":
    unittest.main()
