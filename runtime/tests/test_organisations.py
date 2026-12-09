"""Tests for organisation management storage and API endpoints (BQ-R3.2 Phase 2)."""
from __future__ import annotations

import unittest

from fastapi.testclient import TestClient

from runtime.api import create_app
from runtime.storage import (
    OrganisationExistsError,
    OrganisationNotFoundError,
    SQLiteAttemptStorage,
)
from runtime.tests.support import IsolatedRuntime, TEST_OPERATOR_KEY


def _headers():
    return {"Authorization": f"Bearer {TEST_OPERATOR_KEY}"}


class OrganisationStorageTests(unittest.TestCase):
    def setUp(self):
        self.rt = IsolatedRuntime()
        self.storage = self.rt.service.storage

    def tearDown(self):
        self.rt.cleanup()

    def test_get_organisation_returns_none_when_none(self):
        self.assertIsNone(self.storage.get_organisation())

    def test_create_organisation_returns_dict(self):
        org = self.storage.create_organisation(name="Test Corp")
        self.assertEqual(org["name"], "Test Corp")
        self.assertIn("organisation_id", org)
        self.assertEqual(org["timezone"], "UTC")

    def test_create_organisation_single_org_invariant(self):
        self.storage.create_organisation(name="First")
        with self.assertRaises(OrganisationExistsError):
            self.storage.create_organisation(name="Second")

    def test_get_organisation_after_create(self):
        self.storage.create_organisation(name="Acme")
        org = self.storage.get_organisation()
        self.assertIsNotNone(org)
        self.assertEqual(org["name"], "Acme")

    def test_create_organisation_with_all_fields(self):
        org = self.storage.create_organisation(
            name="Full Corp",
            timezone="America/Toronto",
            domain_whitelist="fullcorp.com",
            compliance_notes="SOC 2 Type II",
        )
        self.assertEqual(org["timezone"], "America/Toronto")
        self.assertEqual(org["domain_whitelist"], "fullcorp.com")
        self.assertEqual(org["compliance_notes"], "SOC 2 Type II")

    def test_update_organisation_name(self):
        self.storage.create_organisation(name="Old Name")
        org = self.storage.update_organisation(name="New Name")
        self.assertEqual(org["name"], "New Name")

    def test_update_organisation_not_found(self):
        with self.assertRaises(OrganisationNotFoundError):
            self.storage.update_organisation(name="Ghost")

    def test_update_organisation_no_fields_returns_current(self):
        self.storage.create_organisation(name="Stable Corp")
        org = self.storage.update_organisation()
        self.assertEqual(org["name"], "Stable Corp")

    def test_create_organisation_sets_timestamps(self):
        org = self.storage.create_organisation(name="Timestamps Corp")
        self.assertIsNotNone(org["created_at"])
        self.assertIsNotNone(org["updated_at"])


class OrganisationAPITests(unittest.TestCase):
    def setUp(self):
        self.rt = IsolatedRuntime()
        self.app = create_app(service=self.rt.service, config=self.rt.config)
        self.client = TestClient(self.app, raise_server_exceptions=True)

    def tearDown(self):
        self.rt.cleanup()

    def test_get_organisation_404_when_none(self):
        res = self.client.get("/api/operator/organisation", headers=_headers())
        self.assertEqual(res.status_code, 404)

    def test_create_organisation_201(self):
        res = self.client.post(
            "/api/operator/organisation",
            headers=_headers(),
            json={"name": "API Corp"},
        )
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.json()["name"], "API Corp")

    def test_create_organisation_conflict(self):
        self.client.post("/api/operator/organisation", headers=_headers(), json={"name": "First"})
        res = self.client.post("/api/operator/organisation", headers=_headers(), json={"name": "Second"})
        self.assertEqual(res.status_code, 409)

    def test_get_organisation_after_create(self):
        self.client.post("/api/operator/organisation", headers=_headers(), json={"name": "Get Corp"})
        res = self.client.get("/api/operator/organisation", headers=_headers())
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["name"], "Get Corp")

    def test_patch_organisation(self):
        self.client.post("/api/operator/organisation", headers=_headers(), json={"name": "Original"})
        res = self.client.patch(
            "/api/operator/organisation",
            headers=_headers(),
            json={"name": "Updated", "timezone": "Europe/London"},
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["name"], "Updated")
        self.assertEqual(res.json()["timezone"], "Europe/London")

    def test_patch_organisation_404_when_none(self):
        res = self.client.patch(
            "/api/operator/organisation",
            headers=_headers(),
            json={"name": "Ghost"},
        )
        self.assertEqual(res.status_code, 404)

    def test_requires_operator_key(self):
        res = self.client.get("/api/operator/organisation")
        self.assertIn(res.status_code, (401, 403))

    def test_create_organisation_requires_name(self):
        res = self.client.post(
            "/api/operator/organisation",
            headers=_headers(),
            json={"timezone": "UTC"},
        )
        self.assertEqual(res.status_code, 422)


if __name__ == "__main__":
    unittest.main()
