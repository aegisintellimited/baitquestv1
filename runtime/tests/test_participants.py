"""Tests for participant management storage and API endpoints (BQ-R3.2 Phase 2)."""
from __future__ import annotations

import unittest

from fastapi.testclient import TestClient

from runtime.api import create_app
from runtime.storage import (
    ParticipantConflictError,
    ParticipantNotFoundError,
    SQLiteAttemptStorage,
)
from runtime.tests.support import IsolatedRuntime, TEST_OPERATOR_KEY


def _headers():
    return {"Authorization": f"Bearer {TEST_OPERATOR_KEY}"}


class ParticipantStorageTests(unittest.TestCase):
    def setUp(self):
        self.rt = IsolatedRuntime()
        self.storage = self.rt.service.storage
        self.org = self.storage.create_organisation(name="Test Org")
        self.org_id = self.org["organisation_id"]

    def tearDown(self):
        self.rt.cleanup()

    def test_create_participant_returns_dict(self):
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id="EMP001",
            full_name="Alice",
        )
        self.assertEqual(p["external_id"], "EMP001")
        self.assertEqual(p["full_name"], "Alice")
        self.assertEqual(p["status"], "active")

    def test_create_participant_unique_constraint(self):
        self.storage.create_participant(organisation_id=self.org_id, external_id="EMP001")
        with self.assertRaises(ParticipantConflictError):
            self.storage.create_participant(organisation_id=self.org_id, external_id="EMP001")

    def test_get_participant_not_found(self):
        with self.assertRaises(ParticipantNotFoundError):
            self.storage.get_participant("does-not-exist")

    def test_get_participant_found(self):
        created = self.storage.create_participant(organisation_id=self.org_id, external_id="EMP002")
        fetched = self.storage.get_participant(created["participant_id"])
        self.assertEqual(fetched["participant_id"], created["participant_id"])

    def test_get_participant_by_external_id(self):
        self.storage.create_participant(organisation_id=self.org_id, external_id="EMP003")
        found = self.storage.get_participant_by_external_id(self.org_id, "EMP003")
        self.assertIsNotNone(found)
        self.assertEqual(found["external_id"], "EMP003")

    def test_get_participant_by_external_id_not_found(self):
        result = self.storage.get_participant_by_external_id(self.org_id, "GHOST")
        self.assertIsNone(result)

    def test_list_participants(self):
        for i in range(3):
            self.storage.create_participant(organisation_id=self.org_id, external_id=f"E{i:03d}")
        result = self.storage.list_participants(self.org_id)
        self.assertEqual(result["total"], 3)
        self.assertEqual(len(result["participants"]), 3)

    def test_list_participants_filter_by_status(self):
        self.storage.create_participant(organisation_id=self.org_id, external_id="A1", status="active")
        self.storage.create_participant(organisation_id=self.org_id, external_id="I1", status="inactive")
        result = self.storage.list_participants(self.org_id, status="active")
        self.assertEqual(result["total"], 1)
        self.assertEqual(result["participants"][0]["external_id"], "A1")

    def test_list_participants_search(self):
        self.storage.create_participant(organisation_id=self.org_id, external_id="EMP010", full_name="Bob Smith")
        self.storage.create_participant(organisation_id=self.org_id, external_id="EMP011", full_name="Carol Jones")
        result = self.storage.list_participants(self.org_id, search="Bob")
        self.assertEqual(result["total"], 1)

    def test_list_participants_pagination(self):
        for i in range(5):
            self.storage.create_participant(organisation_id=self.org_id, external_id=f"P{i:03d}")
        p1 = self.storage.list_participants(self.org_id, page=1, page_size=3)
        p2 = self.storage.list_participants(self.org_id, page=2, page_size=3)
        self.assertEqual(len(p1["participants"]), 3)
        self.assertEqual(len(p2["participants"]), 2)
        self.assertEqual(p1["total"], 5)

    def test_update_participant(self):
        p = self.storage.create_participant(organisation_id=self.org_id, external_id="UPD001")
        updated = self.storage.update_participant(p["participant_id"], full_name="Updated Name")
        self.assertEqual(updated["full_name"], "Updated Name")

    def test_update_participant_not_found(self):
        with self.assertRaises(ParticipantNotFoundError):
            self.storage.update_participant("ghost-id", full_name="X")

    def test_set_participant_status(self):
        p = self.storage.create_participant(organisation_id=self.org_id, external_id="STS001")
        updated = self.storage.set_participant_status(p["participant_id"], "inactive")
        self.assertEqual(updated["status"], "inactive")

    def test_set_participant_status_not_found(self):
        with self.assertRaises(ParticipantNotFoundError):
            self.storage.set_participant_status("ghost-id", "inactive")

    def test_bulk_upsert_creates_new(self):
        rows = [{"external_id": "B001", "name": "Bob"}, {"external_id": "B002"}]
        result = self.storage.bulk_upsert_participants(self.org_id, rows)
        self.assertEqual(result["created"], 2)
        self.assertEqual(result["failed"], 0)

    def test_bulk_upsert_default_skips_existing(self):
        """Default mode must not overwrite existing participants."""
        self.storage.create_participant(organisation_id=self.org_id, external_id="EXIST")
        result = self.storage.bulk_upsert_participants(
            self.org_id, [{"external_id": "EXIST", "name": "New Name"}]
        )
        self.assertEqual(result["updated"], 0)
        self.assertEqual(result["conflicts"], 1)
        self.assertEqual(result["created"], 0)

    def test_bulk_upsert_explicit_upsert_updates_existing(self):
        """Explicit upsert mode must update existing participants."""
        self.storage.create_participant(organisation_id=self.org_id, external_id="EXIST2")
        result = self.storage.bulk_upsert_participants(
            self.org_id, [{"external_id": "EXIST2", "name": "New Name"}], mode="upsert"
        )
        self.assertEqual(result["updated"], 1)
        self.assertEqual(result["created"], 0)
        self.assertEqual(result.get("conflicts", 0), 0)

    def test_bulk_upsert_skips_empty_external_id(self):
        result = self.storage.bulk_upsert_participants(self.org_id, [{"external_id": ""}])
        self.assertEqual(result["failed"], 0)

    def test_full_name_column_exists(self):
        """Migration 006 must have added full_name to participants."""
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id="FN001",
            full_name="Full Name Test",
        )
        self.assertEqual(p["full_name"], "Full Name Test")


class ParticipantAPITests(unittest.TestCase):
    def setUp(self):
        self.rt = IsolatedRuntime()
        self.rt.service.storage.create_organisation(name="API Org")
        self.app = create_app(service=self.rt.service, config=self.rt.config)
        self.client = TestClient(self.app, raise_server_exceptions=True)

    def tearDown(self):
        self.rt.cleanup()

    def test_create_participant_201(self):
        res = self.client.post(
            "/api/operator/participants",
            headers=_headers(),
            json={"external_id": "EMP001", "full_name": "Alice"},
        )
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.json()["external_id"], "EMP001")

    def test_create_participant_conflict_409(self):
        self.client.post("/api/operator/participants", headers=_headers(), json={"external_id": "DUP"})
        res = self.client.post("/api/operator/participants", headers=_headers(), json={"external_id": "DUP"})
        self.assertEqual(res.status_code, 409)

    def test_list_participants_200(self):
        self.client.post("/api/operator/participants", headers=_headers(), json={"external_id": "L01"})
        res = self.client.get("/api/operator/participants", headers=_headers())
        self.assertEqual(res.status_code, 200)
        self.assertGreaterEqual(res.json()["total"], 1)

    def test_get_participant_200(self):
        created = self.client.post(
            "/api/operator/participants", headers=_headers(), json={"external_id": "GET01"}
        ).json()
        pid = created["participant_id"]
        res = self.client.get(f"/api/operator/participants/{pid}", headers=_headers())
        self.assertEqual(res.status_code, 200)

    def test_get_participant_404(self):
        res = self.client.get("/api/operator/participants/ghost-id", headers=_headers())
        self.assertEqual(res.status_code, 404)

    def test_patch_participant_200(self):
        created = self.client.post(
            "/api/operator/participants", headers=_headers(), json={"external_id": "PATCH01"}
        ).json()
        pid = created["participant_id"]
        res = self.client.patch(
            f"/api/operator/participants/{pid}",
            headers=_headers(),
            json={"full_name": "Patched Name"},
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["full_name"], "Patched Name")

    def test_patch_participant_status(self):
        created = self.client.post(
            "/api/operator/participants", headers=_headers(), json={"external_id": "ST01"}
        ).json()
        pid = created["participant_id"]
        res = self.client.patch(
            f"/api/operator/participants/{pid}/status",
            headers=_headers(),
            json={"status": "inactive"},
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["status"], "inactive")

    def test_patch_participant_invalid_status(self):
        created = self.client.post(
            "/api/operator/participants", headers=_headers(), json={"external_id": "ST02"}
        ).json()
        pid = created["participant_id"]
        res = self.client.patch(
            f"/api/operator/participants/{pid}/status",
            headers=_headers(),
            json={"status": "invalid"},
        )
        self.assertEqual(res.status_code, 422)

    def test_csv_template_route_not_shadowed_by_participant_id(self):
        """GET /participants/csv-template must return CSV, not a 404 for participant_id='csv-template'."""
        res = self.client.get("/api/operator/participants/csv-template", headers=_headers())
        self.assertEqual(res.status_code, 200)
        self.assertIn("text/csv", res.headers.get("content-type", ""))

    def test_list_requires_operator_key(self):
        res = self.client.get("/api/operator/participants")
        self.assertIn(res.status_code, (401, 403))


if __name__ == "__main__":
    unittest.main()
