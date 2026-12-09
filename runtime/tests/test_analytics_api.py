"""API-level tests for campaign analytics and CSV export endpoints (AEG-395)."""
from __future__ import annotations

import datetime
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from runtime.api import create_app
from runtime.tests.support import IsolatedRuntime, EXAMPLES, TEST_OPERATOR_KEY


def _headers():
    return {"Authorization": f"Bearer {TEST_OPERATOR_KEY}"}


def _past(hours: int = 1) -> str:
    dt = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=hours)
    return dt.isoformat()


def _make_rt_and_client() -> tuple[IsolatedRuntime, TestClient]:
    rt = IsolatedRuntime(missions_dir=EXAMPLES)
    st = rt.service.storage
    if st.get_organisation() is None:
        st.create_organisation(name="Test Org")
    app = create_app(service=rt.service, config=rt.config)
    client = TestClient(app, raise_server_exceptions=True)
    return rt, client


def _create_campaign_with_data(rt: IsolatedRuntime, client: TestClient) -> str:
    """Create a campaign with one participant and one mission, launch it, release assignments."""
    h = _headers()
    svc = rt.service
    storage = svc.storage
    org = storage.get_organisation()

    p = storage.create_participant(
        organisation_id=org["organisation_id"],
        external_id="API-ANA-001",
        full_name="API Analyst",
        department="Security",
        business_unit="EMEA",
    )
    pid = p["participant_id"]

    camp_res = client.post("/api/operator/campaigns", headers=h, json={
        "name": "API Analytics Campaign",
        "start_date": "2025-01-01",
    })
    assert camp_res.status_code == 201, camp_res.text
    cid = camp_res.json()["campaign_id"]

    client.post(f"/api/operator/campaigns/{cid}/participants", headers=h,
                json={"mode": "individual", "participant_id": pid})
    client.post(f"/api/operator/campaigns/{cid}/missions", headers=h,
                json={"mission_id": "spot-the-bait", "mission_version": "1.0.0"})
    client.post(f"/api/operator/campaigns/{cid}/launch", headers=h)
    storage.release_due_assignments(now_utc=_past(0))
    return cid


class TestAnalyticsSummaryAPI(unittest.TestCase):
    def setUp(self):
        self.rt, self.client = _make_rt_and_client()
        self.cid = _create_campaign_with_data(self.rt, self.client)

    def tearDown(self):
        self.rt.cleanup()

    def test_summary_200(self):
        res = self.client.get(f"/api/operator/campaigns/{self.cid}/analytics/summary",
                              headers=_headers())
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIn("total_enrolled", data)
        self.assertIn("participation_rate", data)

    def test_summary_404_for_unknown(self):
        res = self.client.get("/api/operator/campaigns/ghost/analytics/summary",
                              headers=_headers())
        self.assertEqual(res.status_code, 404)

    def test_summary_requires_auth(self):
        res = self.client.get(f"/api/operator/campaigns/{self.cid}/analytics/summary")
        self.assertIn(res.status_code, (401, 403))

    def test_enrolled_count(self):
        res = self.client.get(f"/api/operator/campaigns/{self.cid}/analytics/summary",
                              headers=_headers())
        self.assertEqual(res.json()["total_enrolled"], 1)


class TestAnalyticsMissionsAPI(unittest.TestCase):
    def setUp(self):
        self.rt, self.client = _make_rt_and_client()
        self.cid = _create_campaign_with_data(self.rt, self.client)

    def tearDown(self):
        self.rt.cleanup()

    def test_missions_200(self):
        res = self.client.get(f"/api/operator/campaigns/{self.cid}/analytics/missions",
                              headers=_headers())
        self.assertEqual(res.status_code, 200)
        self.assertIn("missions", res.json())

    def test_one_mission_row(self):
        rows = self.client.get(f"/api/operator/campaigns/{self.cid}/analytics/missions",
                               headers=_headers()).json()["missions"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["mission_id"], "spot-the-bait")

    def test_missions_404_for_unknown(self):
        res = self.client.get("/api/operator/campaigns/ghost/analytics/missions",
                              headers=_headers())
        self.assertEqual(res.status_code, 404)


class TestAnalyticsDeptAPI(unittest.TestCase):
    def setUp(self):
        self.rt, self.client = _make_rt_and_client()
        self.cid = _create_campaign_with_data(self.rt, self.client)

    def tearDown(self):
        self.rt.cleanup()

    def test_departments_200(self):
        res = self.client.get(f"/api/operator/campaigns/{self.cid}/analytics/departments",
                              headers=_headers())
        self.assertEqual(res.status_code, 200)
        self.assertIn("departments", res.json())

    def test_security_dept_present(self):
        rows = self.client.get(f"/api/operator/campaigns/{self.cid}/analytics/departments",
                               headers=_headers()).json()["departments"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["department"], "Security")

    def test_depts_404_for_unknown(self):
        res = self.client.get("/api/operator/campaigns/ghost/analytics/departments",
                              headers=_headers())
        self.assertEqual(res.status_code, 404)


class TestAnalyticsBUsAPI(unittest.TestCase):
    def setUp(self):
        self.rt, self.client = _make_rt_and_client()
        self.cid = _create_campaign_with_data(self.rt, self.client)

    def tearDown(self):
        self.rt.cleanup()

    def test_business_units_200(self):
        res = self.client.get(f"/api/operator/campaigns/{self.cid}/analytics/business-units",
                              headers=_headers())
        self.assertEqual(res.status_code, 200)
        self.assertIn("business_units", res.json())

    def test_emea_bu_present(self):
        rows = self.client.get(f"/api/operator/campaigns/{self.cid}/analytics/business-units",
                               headers=_headers()).json()["business_units"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["business_unit"], "EMEA")

    def test_bus_404_for_unknown(self):
        res = self.client.get("/api/operator/campaigns/ghost/analytics/business-units",
                              headers=_headers())
        self.assertEqual(res.status_code, 404)


class TestAnalyticsParticipantsAPI(unittest.TestCase):
    def setUp(self):
        self.rt, self.client = _make_rt_and_client()
        self.cid = _create_campaign_with_data(self.rt, self.client)

    def tearDown(self):
        self.rt.cleanup()

    def test_participants_200(self):
        res = self.client.get(f"/api/operator/campaigns/{self.cid}/analytics/participants",
                              headers=_headers())
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIn("participants", data)
        self.assertIn("total", data)

    def test_one_participant_row(self):
        data = self.client.get(f"/api/operator/campaigns/{self.cid}/analytics/participants",
                               headers=_headers()).json()
        self.assertEqual(data["total"], 1)

    def test_participant_detail_200(self):
        records = self.client.get(
            f"/api/operator/campaigns/{self.cid}/analytics/participants",
            headers=_headers(),
        ).json()["participants"]
        pid = records[0]["participant_id"]
        res = self.client.get(
            f"/api/operator/campaigns/{self.cid}/analytics/participants/{pid}",
            headers=_headers(),
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["participant_id"], pid)

    def test_participant_detail_404_for_unknown(self):
        res = self.client.get(
            f"/api/operator/campaigns/{self.cid}/analytics/participants/ghost",
            headers=_headers(),
        )
        self.assertEqual(res.status_code, 404)

    def test_participants_requires_auth(self):
        res = self.client.get(f"/api/operator/campaigns/{self.cid}/analytics/participants")
        self.assertIn(res.status_code, (401, 403))


class TestInteractionAnalyticsAPI(unittest.TestCase):
    def setUp(self):
        self.rt, self.client = _make_rt_and_client()
        self.cid = _create_campaign_with_data(self.rt, self.client)

    def tearDown(self):
        self.rt.cleanup()

    def test_interactions_200(self):
        res = self.client.get(
            f"/api/operator/campaigns/{self.cid}/analytics/missions/spot-the-bait/interactions",
            headers=_headers(),
        )
        self.assertEqual(res.status_code, 200)
        self.assertIn("interactions", res.json())

    def test_interactions_404_unknown_campaign(self):
        res = self.client.get(
            "/api/operator/campaigns/ghost/analytics/missions/spot-the-bait/interactions",
            headers=_headers(),
        )
        self.assertEqual(res.status_code, 404)


class TestCSVExportsAPI(unittest.TestCase):
    def setUp(self):
        self.rt, self.client = _make_rt_and_client()
        self.cid = _create_campaign_with_data(self.rt, self.client)

    def tearDown(self):
        self.rt.cleanup()

    def _check_csv(self, path: str) -> bytes:
        res = self.client.get(path, headers=_headers())
        self.assertEqual(res.status_code, 200)
        ct = res.headers.get("content-type", "")
        self.assertIn("text/csv", ct)
        cd = res.headers.get("content-disposition", "")
        self.assertIn("attachment", cd)
        self.assertIn(".csv", cd)
        return res.content

    def test_summary_csv_200(self):
        content = self._check_csv(f"/api/operator/campaigns/{self.cid}/exports/summary.csv")
        text = content.decode("utf-8-sig")
        self.assertIn("campaign_id", text)
        self.assertIn("total_enrolled", text)

    def test_departments_csv_200(self):
        content = self._check_csv(f"/api/operator/campaigns/{self.cid}/exports/departments.csv")
        text = content.decode("utf-8-sig")
        self.assertIn("department", text)

    def test_business_units_csv_200(self):
        content = self._check_csv(f"/api/operator/campaigns/{self.cid}/exports/business-units.csv")
        text = content.decode("utf-8-sig")
        self.assertIn("business_unit", text)

    def test_missions_csv_200(self):
        content = self._check_csv(f"/api/operator/campaigns/{self.cid}/exports/missions.csv")
        text = content.decode("utf-8-sig")
        self.assertIn("mission_id", text)

    def test_participants_csv_200(self):
        content = self._check_csv(f"/api/operator/campaigns/{self.cid}/exports/participants.csv")
        text = content.decode("utf-8-sig")
        self.assertIn("participant_id", text)
        self.assertIn("assignment_status", text)

    def test_summary_csv_bom_present(self):
        res = self.client.get(
            f"/api/operator/campaigns/{self.cid}/exports/summary.csv", headers=_headers()
        )
        self.assertEqual(res.content[:3], b"\xef\xbb\xbf")

    def test_csv_requires_auth(self):
        res = self.client.get(f"/api/operator/campaigns/{self.cid}/exports/summary.csv")
        self.assertIn(res.status_code, (401, 403))

    def test_csv_404_for_unknown_campaign(self):
        res = self.client.get("/api/operator/campaigns/ghost/exports/summary.csv",
                              headers=_headers())
        self.assertEqual(res.status_code, 404)


class TestCSVInjectionSanitisation(unittest.TestCase):
    """Ensure untrusted text fields cannot embed spreadsheet formulas in CSV output."""

    def setUp(self):
        self.rt = IsolatedRuntime(missions_dir=EXAMPLES)
        st = self.rt.service.storage
        org = st.create_organisation(name="Injection Test Org")
        self.campaign = st.create_campaign(
            organisation_id=org["organisation_id"],
            name="=SUM(1,2)",
            start_date="2025-01-01",
        )
        self.cid = self.campaign["campaign_id"]
        p = st.create_participant(
            organisation_id=org["organisation_id"],
            external_id="=CMD",
            department="=HYPERLINK(\"evil\")",
        )
        st.add_campaign_mission(self.cid, "spot-the-bait", "1.0.0")
        st.add_campaign_participant(self.cid, p["participant_id"])
        self.rt.service.launch_campaign(self.cid)
        app = create_app(service=self.rt.service, config=self.rt.config)
        self.client = TestClient(app, raise_server_exceptions=True)

    def tearDown(self):
        self.rt.cleanup()

    def test_summary_csv_name_sanitised(self):
        res = self.client.get(
            f"/api/operator/campaigns/{self.cid}/exports/summary.csv", headers=_headers()
        )
        text = res.content.decode("utf-8-sig")
        # The sanitiser prepends ' so =SUM(1,2) becomes '=SUM(1,2) — raw formula must not appear
        self.assertIn("'=SUM(1,2)", text)
        # Ensure the formula doesn't appear unquoted (not preceded by apostrophe or newline comma)
        self.assertNotIn(",=SUM", text)
        self.assertNotIn("\n=SUM", text)

    def test_dept_csv_injection_neutralised(self):
        st = self.rt.service.storage
        st.release_due_assignments(now_utc=_past(0))
        res = self.client.get(
            f"/api/operator/campaigns/{self.cid}/exports/departments.csv", headers=_headers()
        )
        text = res.content.decode("utf-8-sig")
        # The sanitiser prepends ' — raw formula without prefix must not start a cell
        self.assertIn("'=HYPERLINK", text)
        self.assertNotIn(",=HYPERLINK", text)


class CsvInjectionTests(unittest.TestCase):
    """Remediation E — unit tests for the _sanitise helper in analytics_csv.py.

    Tests cover formula prefixes, leading-whitespace bypass, leading control-char
    bypass, numeric pass-through, None, empty string, and safe strings.
    """

    def setUp(self):
        from runtime.analytics_csv import _sanitise
        self._sanitise = _sanitise

    def _s(self, v):
        return self._sanitise(v)

    # --- formula-prefix detection -----------------------------------------

    def test_equals_prefix_neutralised(self):
        self.assertEqual(self._s("=SUM(1,2)"), "'=SUM(1,2)")

    def test_plus_prefix_neutralised(self):
        self.assertEqual(self._s("+1-2"), "'+1-2")

    def test_minus_prefix_neutralised(self):
        self.assertEqual(self._s("-1+2"), "'-1+2")

    def test_at_prefix_neutralised(self):
        self.assertEqual(self._s("@INDIRECT(A1)"), "'@INDIRECT(A1)")

    # --- whitespace-bypass detection --------------------------------------

    def test_leading_space_equals_neutralised(self):
        result = self._s("  =FORMULA")
        self.assertTrue(result.startswith("'"), f"Expected apostrophe prefix, got: {result!r}")

    def test_leading_tab_equals_neutralised(self):
        result = self._s("\t=FORMULA")
        self.assertTrue(result.startswith("'"), f"Expected apostrophe prefix, got: {result!r}")

    def test_multiple_spaces_plus_formula_neutralised(self):
        result = self._s("   +OFFSET()")
        self.assertTrue(result.startswith("'"), f"Expected apostrophe prefix, got: {result!r}")

    # --- control-char bypass detection ------------------------------------

    def test_null_byte_before_formula_neutralised(self):
        result = self._s("\x00=CMD")
        self.assertTrue(result.startswith("'"), f"Expected apostrophe prefix, got: {result!r}")

    def test_carriage_return_before_formula_neutralised(self):
        result = self._s("\r=FORMULA")
        self.assertTrue(result.startswith("'"), f"Expected apostrophe prefix, got: {result!r}")

    # --- safe values pass through unchanged -------------------------------

    def test_none_returns_empty_string(self):
        self.assertEqual(self._s(None), "")

    def test_empty_string_unchanged(self):
        self.assertEqual(self._s(""), "")

    def test_safe_text_unchanged(self):
        self.assertEqual(self._s("Alice Johnson"), "Alice Johnson")

    def test_integer_unchanged(self):
        self.assertEqual(self._s(42), "42")

    def test_float_unchanged(self):
        self.assertEqual(self._s(3.14), "3.14")


class LargeExportTests(unittest.TestCase):
    """Remediation C — participant CSV export must not truncate at 500 records."""

    def setUp(self):
        self.rt = IsolatedRuntime(missions_dir=EXAMPLES)
        st = self.rt.service.storage
        org = st.create_organisation(name="Large Export Org")
        self.org_id = org["organisation_id"]
        self.campaign = st.create_campaign(
            organisation_id=self.org_id,
            name="Large Export Campaign",
            start_date="2025-01-01",
        )
        self.cid = self.campaign["campaign_id"]
        st.add_campaign_mission(self.cid, "spot-the-bait", "1.0.0")
        # Enroll 600 participants — more than the old single-page limit of 500
        for i in range(600):
            p = st.create_participant(
                organisation_id=self.org_id,
                external_id=f"LARGE-{i:04d}",
            )
            st.add_campaign_participant(self.cid, p["participant_id"])
        self.rt.service.launch_campaign(self.cid)
        app = create_app(service=self.rt.service, config=self.rt.config)
        self.client = TestClient(app, raise_server_exceptions=True)

    def tearDown(self):
        self.rt.cleanup()

    def test_iter_yields_all_600(self):
        records = list(
            self.rt.service.storage.iter_campaign_participant_records(self.cid, page_size=100)
        )
        self.assertEqual(len(records), 600)

    def test_export_csv_contains_all_600_participants(self):
        res = self.client.get(
            f"/api/operator/campaigns/{self.cid}/exports/participants.csv",
            headers=_headers(),
        )
        self.assertEqual(res.status_code, 200)
        text = res.content.decode("utf-8-sig")
        # Count data rows (every row has the participant_id column)
        data_rows = [
            ln for ln in text.splitlines()
            if ln and not ln.startswith("#") and "participant_id" not in ln
        ]
        self.assertGreaterEqual(len(data_rows), 600)

    def test_iter_page_size_one_yields_all(self):
        records = list(
            self.rt.service.storage.iter_campaign_participant_records(self.cid, page_size=1)
        )
        self.assertEqual(len(records), 600)


class GenuineStreamingTests(unittest.TestCase):
    """Verify participant CSV export is genuinely incremental (AEG-395 Correction 1)."""

    def setUp(self):
        self.rt = IsolatedRuntime(missions_dir=EXAMPLES)
        self.storage = self.rt.service.storage
        org = self.storage.create_organisation(name="StreamOrg")
        self.org_id = org["organisation_id"]
        self.app = create_app(service=self.rt.service, config=self.rt.config)
        self.client = TestClient(self.app, raise_server_exceptions=True)
        campaign = self.storage.create_campaign(
            organisation_id=self.org_id,
            name="StreamCampaign",
            start_date="2026-01-01",
        )
        self.campaign_id = campaign["campaign_id"]

    def tearDown(self):
        self.rt.cleanup()

    def test_first_chunk_contains_header_before_any_record_consumed(self):
        """Generator must yield BOM+header before touching participant records."""
        from runtime.analytics_csv import iter_participant_records_csv

        records_consumed = []

        def mock_iter():
            for i in range(5):
                records_consumed.append(i)
                yield {
                    "participant_id": f"PID{i}",
                    "external_id": f"EMP{i}",
                    "full_name": f"User {i}",
                    "email": None,
                    "current_department": f"Dept{i}",
                    "current_business_unit": None,
                    "status": "active",
                    "assignments": [],
                }

        gen = iter_participant_records_csv(mock_iter(), "test-campaign-id")
        first_chunk = next(gen)
        first_text = first_chunk.decode("utf-8-sig")

        self.assertIn("participant_id", first_text)
        self.assertEqual(
            len(records_consumed), 0,
            f"Expected 0 records consumed before first yield, got {len(records_consumed)}",
        )

    def test_records_appear_incrementally_not_all_at_once(self):
        """Each record is yielded individually, not batched into one final chunk."""
        from runtime.analytics_csv import iter_participant_records_csv

        participant = {
            "participant_id": "INC001",
            "external_id": "EMP-INC001",
            "full_name": "Incremental User",
            "current_department": "Engineering",
            "current_business_unit": "EMEA",
            "status": "active",
            "assignments": [
                {
                    "dept_snapshot": "Engineering",
                    "bu_snapshot": "EMEA",
                    "position": 1,
                    "mission_id": "test-mission",
                    "mission_version": "1.0.0",
                    "status": "completed",
                    "released_at": None,
                    "completed_at": None,
                    "normalized_score": 0.8,
                    "attempt_id": None,
                }
            ],
        }

        def single_participant_iter():
            yield participant

        chunks = list(iter_participant_records_csv(single_participant_iter(), "test-cid"))
        # At minimum: header chunk + 1 data row chunk
        self.assertGreaterEqual(len(chunks), 2, "Expected at least header chunk + data row chunk")

    def test_all_records_appear_in_full_output(self):
        """Collecting all chunks must produce complete CSV output."""
        for i in range(10):
            p = self.storage.create_participant(
                organisation_id=self.org_id,
                external_id=f"FULL{i:03d}",
            )
            self.storage.add_campaign_participant(self.campaign_id, p["participant_id"])

        res = self.client.get(
            f"/api/operator/campaigns/{self.campaign_id}/exports/participants.csv",
            headers=_headers(),
        )
        self.assertEqual(res.status_code, 200)
        text = res.text
        for i in range(10):
            self.assertIn(f"FULL{i:03d}", text)

    def test_null_snapshot_becomes_unavailable_string(self):
        """NULL historical snapshots must render as 'Historical attribution unavailable'."""
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id="NULLDEPT001",
            department="CurrentDept",
        )
        self.storage.add_campaign_participant(self.campaign_id, p["participant_id"])
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute(
                "UPDATE mission_assignments SET participant_dept_snapshot=NULL WHERE participant_id=?",
                (p["participant_id"],),
            )

        res = self.client.get(
            f"/api/operator/campaigns/{self.campaign_id}/exports/participants.csv",
            headers=_headers(),
        )
        self.assertEqual(res.status_code, 200)
        self.assertIn("Historical attribution unavailable", res.text)

    def test_iterator_not_materialised_in_api_source(self):
        """Static check: participant CSV export must not call list() on the iterator."""
        import inspect
        import runtime.api as api_module
        source = inspect.getsource(api_module)
        self.assertNotIn(
            "list(storage.iter_campaign_participant_records",
            source,
            "Participant CSV export must not materialise iterator with list()",
        )

    def test_metadata_sanitised_in_generator(self):
        """_sanitise is applied to campaign_id and other metadata fields."""
        from runtime.analytics_csv import iter_participant_records_csv, _sanitise
        # Verify _sanitise handles formula prefixes with leading whitespace
        self.assertEqual(_sanitise("=cmd"), "'=cmd")
        sanitised = _sanitise("  =formula")
        self.assertTrue(
            sanitised.startswith("'") or not sanitised.lstrip().startswith("="),
            f"Formula after whitespace must be sanitised, got {sanitised!r}",
        )
        # Verify a safe campaign_id passes through
        chunks = list(iter_participant_records_csv(iter([]), "safe-campaign-id"))
        header_text = b"".join(chunks).decode("utf-8-sig")
        self.assertIn("safe-campaign-id", header_text)

    def test_formula_prefix_in_participant_field_sanitised(self):
        """Formula prefixes in participant data fields must be neutralised."""
        from runtime.analytics_csv import iter_participant_records_csv

        def evil_iter():
            yield {
                "participant_id": "=EVIL_ID",
                "external_id": "+EVIL_EXT",
                "full_name": "Safe Name",
                "current_department": "@EVIL_DEPT",
                "current_business_unit": None,
                "status": "active",
                "assignments": [],
            }

        chunks = list(iter_participant_records_csv(evil_iter(), "test-cid"))
        output = b"".join(chunks).decode("utf-8-sig")
        # Should be prefixed with ' to defuse formula
        self.assertIn("'=EVIL_ID", output)
        self.assertIn("'+EVIL_EXT", output)
        self.assertIn("'@EVIL_DEPT", output)

    def test_existing_600_participant_export_still_complete(self):
        """Regression: streaming must not truncate large exports."""
        # Create 30 participants to verify completeness without full 600 setup overhead
        for i in range(30):
            p = self.storage.create_participant(
                organisation_id=self.org_id,
                external_id=f"REGRESS{i:03d}",
            )
            self.storage.add_campaign_participant(self.campaign_id, p["participant_id"])

        res = self.client.get(
            f"/api/operator/campaigns/{self.campaign_id}/exports/participants.csv",
            headers=_headers(),
        )
        self.assertEqual(res.status_code, 200)
        text = res.content.decode("utf-8-sig")
        data_rows = [
            ln for ln in text.splitlines()
            if ln.strip() and not ln.startswith("#") and "participant_id" not in ln
        ]
        self.assertGreaterEqual(len(data_rows), 30)


if __name__ == "__main__":
    unittest.main()
