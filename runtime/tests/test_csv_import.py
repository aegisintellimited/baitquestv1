"""Tests for CSV import utilities and API endpoint (BQ-R3.2 Phase 2)."""
from __future__ import annotations

import io
import unittest

from fastapi.testclient import TestClient

from runtime.api import create_app
from runtime.csv_import import (
    CSV_TEMPLATE_HEADERS,
    MAX_CSV_BYTES,
    REQUIRED_HEADERS,
    generate_csv_template,
    parse_csv,
)
from runtime.tests.support import IsolatedRuntime, TEST_OPERATOR_KEY


def _headers():
    return {"Authorization": f"Bearer {TEST_OPERATOR_KEY}"}


def _make_csv(*rows, header=None):
    if header is None:
        header = "external_id,name,email,department,business_unit,display_alias"
    lines = [header] + list(rows)
    return "\n".join(lines).encode("utf-8")


class ParseCsvTests(unittest.TestCase):
    def test_valid_csv_returns_rows(self):
        content = _make_csv("EMP001,Alice,,Eng,,alice_e")
        result = parse_csv(content)
        self.assertTrue(result.ok)
        self.assertEqual(len(result.rows), 1)
        self.assertEqual(result.rows[0]["external_id"], "EMP001")
        self.assertEqual(result.rows[0]["full_name"], "Alice")

    def test_missing_required_header_rejected(self):
        content = b"name,email\nAlice,a@b.com\n"
        result = parse_csv(content)
        self.assertFalse(result.ok)
        self.assertTrue(any("external_id" in e for e in result.errors))

    def test_formula_injection_equals_rejected(self):
        content = _make_csv("=FORMULA,Alice,,,,")
        result = parse_csv(content)
        self.assertEqual(result.skipped, 1)
        self.assertTrue(any("formula" in e.lower() for e in result.errors))

    def test_formula_injection_plus_rejected(self):
        content = _make_csv("+CMD,Bob,,,,")
        result = parse_csv(content)
        self.assertEqual(result.skipped, 1)

    def test_formula_injection_minus_rejected(self):
        content = _make_csv("-1+1,Carol,,,,")
        result = parse_csv(content)
        self.assertEqual(result.skipped, 1)

    def test_formula_injection_at_rejected(self):
        content = _make_csv("@SUM,Dave,,,,")
        result = parse_csv(content)
        self.assertEqual(result.skipped, 1)

    def test_safe_external_id_accepted(self):
        content = _make_csv("EMP-123,Eve,,,,")
        result = parse_csv(content)
        self.assertEqual(len(result.rows), 1)

    def test_empty_external_id_skipped(self):
        content = _make_csv(",Alice,,,,")
        result = parse_csv(content)
        self.assertEqual(result.skipped, 1)
        self.assertEqual(len(result.rows), 0)

    def test_exceeds_max_size(self):
        big = b"external_id,name\n" + b"X" * (MAX_CSV_BYTES + 1)
        result = parse_csv(big)
        self.assertFalse(result.ok)
        self.assertTrue(any("size" in e.lower() or "MiB" in e for e in result.errors))

    def test_invalid_utf8_rejected(self):
        result = parse_csv(b"\xff\xfe invalid bytes")
        self.assertFalse(result.ok)

    def test_bom_stripped(self):
        content = b"\xef\xbb\xbfexternal_id,name\nE001,Alice\n"
        result = parse_csv(content)
        self.assertTrue(result.ok)
        self.assertEqual(len(result.rows), 1)

    def test_empty_file(self):
        result = parse_csv(b"")
        self.assertFalse(result.ok)

    def test_multiple_rows(self):
        content = _make_csv("A001,Alice,,,,", "B002,Bob,,Eng,,")
        result = parse_csv(content)
        self.assertEqual(len(result.rows), 2)

    def test_optional_fields_mapped(self):
        content = _make_csv("EMP100,Full Name,,Dept,BU,Alias")
        result = parse_csv(content)
        row = result.rows[0]
        self.assertEqual(row["department"], "Dept")
        self.assertEqual(row["business_unit"], "BU")
        self.assertEqual(row["display_alias"], "Alias")

    def test_optional_fields_none_when_blank(self):
        content = _make_csv("EMP200,,,,, ")
        result = parse_csv(content)
        row = result.rows[0]
        self.assertIsNone(row["full_name"])
        self.assertIsNone(row["department"])

    def test_duplicate_external_id_within_file_skipped(self):
        content = _make_csv("DUP001,Alice,,,,", "DUP001,Alice2,,,,")
        result = parse_csv(content)
        self.assertEqual(len(result.rows), 1)
        self.assertEqual(result.skipped, 1)
        self.assertIn("DUP001", result.duplicate_ids)
        self.assertTrue(any("duplicate" in e.lower() for e in result.errors))

    def test_duplicate_error_includes_row_numbers(self):
        content = _make_csv("D001,Alice,,,,", "D001,Bob,,,,")
        result = parse_csv(content)
        error_text = " ".join(result.errors)
        self.assertIn("row 2", error_text.lower())

    def test_triplicate_reports_two_duplicates(self):
        content = _make_csv("T001,A,,,,", "T001,B,,,,", "T001,C,,,,")
        result = parse_csv(content)
        self.assertEqual(len(result.rows), 1)
        self.assertEqual(result.skipped, 2)
        self.assertEqual(len(result.duplicate_ids), 2)


class GenerateCsvTemplateTests(unittest.TestCase):
    def test_template_is_bytes(self):
        self.assertIsInstance(generate_csv_template(), bytes)

    def test_template_has_all_headers(self):
        content = generate_csv_template().decode("utf-8")
        first_line = content.splitlines()[0]
        for h in CSV_TEMPLATE_HEADERS:
            self.assertIn(h, first_line)

    def test_template_has_example_row(self):
        content = generate_csv_template().decode("utf-8")
        lines = [l for l in content.splitlines() if l.strip()]
        self.assertGreaterEqual(len(lines), 2)


class CSVImportAPITests(unittest.TestCase):
    def setUp(self):
        self.rt = IsolatedRuntime()
        self.rt.service.storage.create_organisation(name="CSV Org")
        self.app = create_app(service=self.rt.service, config=self.rt.config)
        self.client = TestClient(self.app, raise_server_exceptions=True)

    def tearDown(self):
        self.rt.cleanup()

    def test_csv_template_download(self):
        res = self.client.get("/api/operator/participants/csv-template", headers=_headers())
        self.assertEqual(res.status_code, 200)
        self.assertIn("text/csv", res.headers.get("content-type", ""))
        content = res.content.decode("utf-8")
        for h in CSV_TEMPLATE_HEADERS:
            self.assertIn(h, content)

    def test_csv_template_requires_key(self):
        res = self.client.get("/api/operator/participants/csv-template")
        self.assertIn(res.status_code, (401, 403))

    def test_import_valid_csv(self):
        csv_content = _make_csv("IMP001,Import User,,Eng,,")
        res = self.client.post(
            "/api/operator/participants/import",
            headers=_headers(),
            files={"file": ("participants.csv", csv_content, "text/csv")},
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["created"], 1)
        self.assertEqual(data["failed"], 0)

    def test_import_invalid_csv_missing_header(self):
        csv_content = b"name,email\nAlice,alice@example.com\n"
        res = self.client.post(
            "/api/operator/participants/import",
            headers=_headers(),
            files={"file": ("bad.csv", csv_content, "text/csv")},
        )
        self.assertEqual(res.status_code, 422)

    def test_import_formula_injection_skipped(self):
        csv_content = _make_csv("=FORMULA,Evil,,,,", "GOOD001,Good,,,,")
        res = self.client.post(
            "/api/operator/participants/import",
            headers=_headers(),
            files={"file": ("inject.csv", csv_content, "text/csv")},
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["created"], 1)
        self.assertGreaterEqual(data["parse_skipped"], 1)

    def test_import_default_skips_existing(self):
        """Default mode must not silently overwrite existing participants."""
        csv1 = _make_csv("SKIP001,Original Name,,,,")
        self.client.post(
            "/api/operator/participants/import",
            headers=_headers(),
            files={"file": ("p1.csv", csv1, "text/csv")},
        )
        csv2 = _make_csv("SKIP001,Changed Name,,,,")
        res = self.client.post(
            "/api/operator/participants/import",
            headers=_headers(),
            files={"file": ("p2.csv", csv2, "text/csv")},
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["updated"], 0)
        self.assertEqual(data["conflicts"], 1)
        self.assertEqual(data["created"], 0)

    def test_import_explicit_upsert_updates_existing(self):
        """Explicit upsert mode must update existing participants."""
        csv1 = _make_csv("UPSERT001,First Name,,,,")
        self.client.post(
            "/api/operator/participants/import",
            headers=_headers(),
            files={"file": ("p1.csv", csv1, "text/csv")},
        )
        csv2 = _make_csv("UPSERT001,Updated Name,,,,")
        res = self.client.post(
            "/api/operator/participants/import",
            headers=_headers(),
            files={"file": ("p2.csv", csv2, "text/csv")},
            data={"mode": "upsert"},
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["updated"], 1)
        self.assertEqual(data["created"], 0)
        self.assertEqual(data.get("conflicts", 0), 0)

    def test_import_invalid_mode_rejected(self):
        csv_content = _make_csv("EMP001,Alice,,,,")
        res = self.client.post(
            "/api/operator/participants/import",
            headers=_headers(),
            files={"file": ("t.csv", csv_content, "text/csv")},
            data={"mode": "delete_all"},
        )
        self.assertEqual(res.status_code, 422)

    def test_import_returns_import_id(self):
        csv_content = _make_csv("IDTEST001,Test,,,,")
        res = self.client.post(
            "/api/operator/participants/import",
            headers=_headers(),
            files={"file": ("test.csv", csv_content, "text/csv")},
        )
        self.assertIn("import_id", res.json())

    def test_import_duplicate_external_id_in_file(self):
        """In-file duplicates are caught before DB writes; only first row is processed."""
        csv_content = _make_csv("INDUP001,First,,,,", "INDUP001,Second,,,,")
        res = self.client.post(
            "/api/operator/participants/import",
            headers=_headers(),
            files={"file": ("dup.csv", csv_content, "text/csv")},
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["created"], 1)
        self.assertGreaterEqual(data["parse_skipped"], 1)
        self.assertIn("INDUP001", data.get("parse_duplicates", []))

    def test_import_no_org_returns_422(self):
        rt = IsolatedRuntime()
        app = create_app(service=rt.service, config=rt.config)
        client = TestClient(app, raise_server_exceptions=True)
        csv_content = _make_csv("EMP001,Alice,,,,")
        res = client.post(
            "/api/operator/participants/import",
            headers=_headers(),
            files={"file": ("t.csv", csv_content, "text/csv")},
        )
        self.assertEqual(res.status_code, 422)
        rt.cleanup()


if __name__ == "__main__":
    unittest.main()
