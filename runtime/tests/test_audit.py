"""AEG-396: Audit trail — record, chain verification, immutability, concurrency tests."""
from __future__ import annotations

import json
import sqlite3
import unittest

from fastapi.testclient import TestClient

from runtime.api import create_app
from runtime.audit import AuditWriter, ACTOR_OPERATOR, ACTOR_SYSTEM, _compute_event_hash
from runtime.tests.support import IsolatedRuntime, TEST_OPERATOR_KEY

_OP = {"Authorization": f"Bearer {TEST_OPERATOR_KEY}"}


class AuditWriterTests(unittest.TestCase):
    def setUp(self):
        self.rt = IsolatedRuntime()
        self.storage = self.rt.service.storage
        self.audit = AuditWriter(self.storage)

    def tearDown(self):
        self.rt.cleanup()

    def test_record_returns_event_id(self):
        eid = self.audit.record(ACTOR_OPERATOR, "operator", "test.action")
        self.assertTrue(eid)

    def test_recorded_event_retrievable(self):
        eid = self.audit.record(
            ACTOR_OPERATOR, "operator", "participant.created",
            target_type="participant", target_id="pid-001",
            metadata={"participant_id": "pid-001"},
        )
        result = self.storage.get_audit_events(action="participant.created")
        events = result["events"]
        self.assertTrue(any(e["event_id"] == eid for e in events))

    def test_metadata_stored_correctly(self):
        self.audit.record(
            ACTOR_OPERATOR, "operator", "export.summary_csv",
            metadata={"export_type": "summary", "campaign_id": "cid-1"},
        )
        result = self.storage.get_audit_events(action="export.summary_csv")
        e = result["events"][0]
        meta = json.loads(e["metadata"])
        self.assertEqual(meta["export_type"], "summary")

    def test_chain_valid_on_single_event(self):
        self.audit.record(ACTOR_OPERATOR, "operator", "test.single")
        ok, msg = self.audit.verify_chain()
        self.assertTrue(ok, msg)

    def test_chain_valid_on_multiple_events(self):
        for i in range(10):
            self.audit.record(ACTOR_OPERATOR, "operator", f"test.event_{i}")
        ok, msg = self.audit.verify_chain()
        self.assertTrue(ok, msg)

    def test_chain_valid_on_empty(self):
        ok, msg = self.audit.verify_chain()
        self.assertTrue(ok, msg)

    def test_update_blocked_by_trigger(self):
        """Direct UPDATE on audit_events must be rejected."""
        self.audit.record(ACTOR_OPERATOR, "operator", "test.immutable")
        with self.storage._get_connection() as conn:
            with self.assertRaises((sqlite3.OperationalError, sqlite3.IntegrityError)) as ctx:
                conn.execute(
                    "UPDATE audit_events SET action = 'tampered' WHERE action = 'test.immutable'"
                )
        self.assertIn("immutable", str(ctx.exception).lower())

    def test_delete_blocked_by_trigger(self):
        """Direct DELETE on audit_events must be rejected."""
        self.audit.record(ACTOR_OPERATOR, "operator", "test.nodelete")
        with self.storage._get_connection() as conn:
            with self.assertRaises((sqlite3.OperationalError, sqlite3.IntegrityError)) as ctx:
                conn.execute(
                    "DELETE FROM audit_events WHERE action = 'test.nodelete'"
                )
        self.assertIn("immutable", str(ctx.exception).lower())

    def test_chain_detects_modified_hash(self):
        """Manually altering event_hash (bypassing trigger) breaks chain verification."""
        self.audit.record(ACTOR_OPERATOR, "operator", "test.tamper")
        # Bypass trigger to simulate privileged tampering
        with self.storage._lock, self.storage._open_explicit_conn() as conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute("DROP TRIGGER IF EXISTS audit_events_no_update")
            conn.execute(
                "UPDATE audit_events SET event_hash = 'deadbeef' || substr(event_hash, 9)"
                " WHERE action = 'test.tamper'"
            )
            conn.execute("COMMIT")
        ok, msg = self.audit.verify_chain()
        self.assertFalse(ok)
        self.assertIn("mismatch", msg.lower())

    def test_50_sequential_events_verify(self):
        for i in range(50):
            self.audit.record(ACTOR_SYSTEM, "system", f"test.bulk_{i:02d}")
        ok, msg = self.audit.verify_chain()
        self.assertTrue(ok, f"Chain broken after 50 events: {msg}")

    def test_filter_by_action(self):
        self.audit.record(ACTOR_OPERATOR, "operator", "campaign.created", target_id="cid-1")
        self.audit.record(ACTOR_OPERATOR, "operator", "participant.created", target_id="pid-1")
        result = self.storage.get_audit_events(action="campaign.created")
        self.assertTrue(all(e["action"] == "campaign.created" for e in result["events"]))

    def test_filter_by_target_type(self):
        self.audit.record(ACTOR_OPERATOR, "operator", "x.action", target_type="campaign", target_id="c1")
        self.audit.record(ACTOR_OPERATOR, "operator", "y.action", target_type="participant", target_id="p1")
        result = self.storage.get_audit_events(target_type="campaign")
        self.assertTrue(all(e["target_type"] == "campaign" for e in result["events"]))

    def test_pagination(self):
        for i in range(15):
            self.audit.record(ACTOR_OPERATOR, "operator", f"page.event_{i:02d}")
        p1 = self.storage.get_audit_events(limit=10, offset=0)
        p2 = self.storage.get_audit_events(limit=10, offset=10)
        self.assertEqual(p1["total"], 15)
        self.assertEqual(len(p1["events"]), 10)
        self.assertEqual(len(p2["events"]), 5)

    # ------------------------------------------------------------------
    # Concurrency tests
    # ------------------------------------------------------------------

    def test_sequential_writes_produce_valid_chain(self):
        for i in range(20):
            self.audit.record(ACTOR_OPERATOR, "operator", f"concurrent.seq_{i:02d}")
        ok, msg = self.audit.verify_chain()
        self.assertTrue(ok, f"Sequential chain invalid: {msg}")

    def test_concurrent_writes_produce_valid_chain(self):
        """Multiple rapid writes must still produce a valid, unforked chain."""
        import threading

        errors = []

        def write_events(label: str, count: int) -> None:
            try:
                for i in range(count):
                    self.audit.record(ACTOR_OPERATOR, "operator", f"concurrent.{label}_{i:02d}")
            except Exception as exc:
                errors.append(exc)

        threads = [
            threading.Thread(target=write_events, args=(f"t{t}", 5))
            for t in range(4)
        ]
        for th in threads:
            th.start()
        for th in threads:
            th.join()

        self.assertFalse(errors, f"Errors during concurrent writes: {errors}")
        ok, msg = self.audit.verify_chain()
        self.assertTrue(ok, f"Concurrent chain invalid: {msg}")

    def test_concurrent_writes_no_chain_fork(self):
        """Concurrent writers must not produce two events with the same prev_hash (fork)."""
        import threading

        errors = []

        def write_events(label: str, count: int) -> None:
            try:
                for i in range(count):
                    self.audit.record(ACTOR_OPERATOR, "operator", f"fork.{label}_{i:02d}")
            except Exception as exc:
                errors.append(exc)

        threads = [threading.Thread(target=write_events, args=(f"w{t}", 8)) for t in range(4)]
        for th in threads:
            th.start()
        for th in threads:
            th.join()

        self.assertFalse(errors, f"Errors during concurrent writes: {errors}")

        with self.storage._get_connection() as conn:
            rows = conn.execute(
                "SELECT prev_hash FROM audit_events ORDER BY rowid"
            ).fetchall()

        prev_hashes = [r[0] for r in rows]
        # Each prev_hash must appear at most once — duplicates indicate a fork
        seen = set()
        duplicates = []
        for ph in prev_hashes:
            if ph in seen:
                duplicates.append(ph)
            seen.add(ph)
        self.assertEqual(duplicates, [], f"Chain fork detected — duplicate prev_hash values: {duplicates}")

        ok, msg = self.audit.verify_chain()
        self.assertTrue(ok, f"Chain invalid after concurrent writes: {msg}")

    def test_failed_write_does_not_corrupt_chain(self):
        """A failed INSERT must not leave the chain in an invalid state."""
        self.audit.record(ACTOR_OPERATOR, "operator", "pre.failure")

        # Force a failure by passing an invalid conn (already closed)
        import sqlite3 as sq
        tmp_conn = sq.connect(":memory:")
        tmp_conn.close()
        try:
            self.audit.record(ACTOR_OPERATOR, "operator", "should.fail",
                              conn=tmp_conn)
        except Exception:
            pass  # expected

        # Chain must still be valid (only the pre-failure event exists)
        ok, msg = self.audit.verify_chain()
        self.assertTrue(ok, f"Chain corrupted after failed write: {msg}")

    # ------------------------------------------------------------------
    # Tampering detection
    # ------------------------------------------------------------------

    def test_chain_verification_detects_modified_content(self):
        """Changing action field (bypassing trigger) must be detected."""
        for i in range(3):
            self.audit.record(ACTOR_OPERATOR, "operator", f"detect.content_{i}")

        with self.storage._lock, self.storage._open_explicit_conn() as conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute("DROP TRIGGER IF EXISTS audit_events_no_update")
            conn.execute("UPDATE audit_events SET action = 'injected' WHERE rowid = 2")
            conn.execute("COMMIT")

        ok, _ = self.audit.verify_chain()
        self.assertFalse(ok)

    def test_chain_verification_detects_inserted_orphan(self):
        """An inserted row with wrong prev_hash must be detected."""
        self.audit.record(ACTOR_OPERATOR, "operator", "before.orphan")

        # Insert a row with a bogus prev_hash (does not chain from the real last event)
        import uuid, datetime
        from runtime.audit import _compute_event_hash
        fake_base = {
            "event_id": str(uuid.uuid4()),
            "event_version": 1,
            "occurred_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "actor_type": "operator",
            "actor_id": "operator",
            "action": "orphan.inserted",
            "target_type": "",
            "target_id": "",
            "outcome": "success",
            "metadata": "",
            "request_id": "",
        }
        fake_prev = "0" * 64
        fake_hash = _compute_event_hash(fake_base, fake_prev)
        with self.storage._lock, self.storage._open_explicit_conn() as conn:
            conn.execute("BEGIN")
            conn.execute(
                """INSERT INTO audit_events
                     (event_id, event_version, occurred_at, actor_type, actor_id,
                      action, target_type, target_id, outcome, metadata,
                      request_id, prev_hash, event_hash)
                   VALUES
                     (:event_id, :event_version, :occurred_at, :actor_type, :actor_id,
                      :action, :target_type, :target_id, :outcome, :metadata,
                      :request_id, :prev_hash, :event_hash)""",
                {**fake_base, "prev_hash": fake_prev, "event_hash": fake_hash},
            )
            conn.execute("COMMIT")

        ok, _ = self.audit.verify_chain()
        self.assertFalse(ok, "Orphan row with wrong prev_hash must break chain verification")

    # ------------------------------------------------------------------
    # Data minimisation
    # ------------------------------------------------------------------

    def test_participant_creation_audit_does_not_log_external_id(self):
        """Participant creation audit metadata must not contain external_id."""
        rt = IsolatedRuntime()
        rt.service.storage.create_organisation(name="MinimiseOrg")
        app = create_app(service=rt.service, config=rt.config)
        client = TestClient(app, raise_server_exceptions=True)

        res = client.post(
            "/api/operator/participants",
            headers=_OP,
            json={"external_id": "SENSITIVE-EID-001"},
        )
        self.assertEqual(res.status_code, 201)
        pid = res.json()["participant_id"]

        audit_res = client.get(
            f"/api/operator/audit-log?action=participant.created&target_id={pid}",
            headers=_OP,
        )
        events = audit_res.json()["events"]
        self.assertTrue(any(e["target_id"] == pid for e in events))
        for e in events:
            if e["target_id"] == pid:
                meta = json.loads(e["metadata"]) if e["metadata"] else {}
                self.assertNotIn("external_id", meta,
                                 "external_id must not appear in participant.created audit metadata")
                self.assertNotIn("SENSITIVE-EID-001", json.dumps(meta))
        rt.cleanup()

    def test_audit_metadata_contains_no_sensitive_values(self):
        """No audit event metadata must contain tokens, keys, passwords or OAuth material."""
        rt = IsolatedRuntime()
        storage = rt.service.storage
        storage.create_organisation(name="SensitiveOrg")
        app = create_app(service=rt.service, config=rt.config)
        client = TestClient(app, raise_server_exceptions=True)

        # Trigger several audit events
        client.post("/api/operator/participants", headers=_OP, json={"external_id": "SENS-001"})
        campaign = storage.create_campaign(
            organisation_id=storage.get_organisation()["organisation_id"],
            name="SensCamp", start_date="2026-01-01",
        )
        client.get(f"/api/operator/campaigns/{campaign['campaign_id']}/analytics/summary", headers=_OP)

        audit_res = client.get("/api/operator/audit-log", headers=_OP)
        all_events = audit_res.json()["events"]

        forbidden_patterns = ["token", "key", "secret", "password", "oauth", "bearer", "cookie"]
        for event in all_events:
            raw = json.dumps(event).lower()
            for pattern in forbidden_patterns:
                self.assertNotIn(
                    f'"{pattern}"', raw,
                    f"Audit event contains sensitive key '{pattern}': {event['action']}"
                )
        rt.cleanup()


class AuditApiTests(unittest.TestCase):
    def setUp(self):
        self.rt = IsolatedRuntime()
        self.rt.service.storage.create_organisation(name="AuditApiOrg")
        self.app = create_app(service=self.rt.service, config=self.rt.config)
        self.client = TestClient(self.app, raise_server_exceptions=True)

    def tearDown(self):
        self.rt.cleanup()

    def test_audit_log_200(self):
        res = self.client.get("/api/operator/audit-log", headers=_OP)
        self.assertEqual(res.status_code, 200)
        self.assertIn("events", res.json())

    def test_audit_log_401_unauthenticated(self):
        res = self.client.get("/api/operator/audit-log")
        self.assertEqual(res.status_code, 401)

    def test_audit_verify_200(self):
        res = self.client.get("/api/operator/audit-log/verify", headers=_OP)
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIn("ok", data)
        self.assertTrue(data["ok"])

    def test_audit_verify_401_unauthenticated(self):
        res = self.client.get("/api/operator/audit-log/verify")
        self.assertEqual(res.status_code, 401)

    def test_create_participant_generates_audit_event(self):
        res = self.client.post(
            "/api/operator/participants",
            headers=_OP,
            json={"external_id": "AUDIT-P001"},
        )
        self.assertEqual(res.status_code, 201)
        pid = res.json()["participant_id"]
        audit = self.client.get(
            f"/api/operator/audit-log?action=participant.created&target_id={pid}",
            headers=_OP,
        )
        self.assertEqual(audit.status_code, 200)
        events = audit.json()["events"]
        self.assertTrue(any(e["target_id"] == pid for e in events))

    def test_csv_export_generates_audit_event(self):
        campaign = self.rt.service.storage.create_campaign(
            organisation_id=self.rt.service.storage.get_organisation()["organisation_id"],
            name="AuditExportCampaign",
            start_date="2026-01-01",
        )
        cid = campaign["campaign_id"]
        self.client.get(f"/api/operator/campaigns/{cid}/exports/participants.csv", headers=_OP)
        result = self.client.get(
            f"/api/operator/audit-log?action=export.participants_csv&target_id={cid}",
            headers=_OP,
        )
        self.assertEqual(result.status_code, 200)
        events = result.json()["events"]
        self.assertTrue(any(e["action"] == "export.participants_csv" for e in events))


if __name__ == "__main__":
    unittest.main()


class AuditConcurrencyIndependentConnectionTests(unittest.TestCase):
    """Finding 4 (AEG-396): Audit writer must work from an independent DB connection."""

    def setUp(self):
        self.rt = IsolatedRuntime()
        self.storage = self.rt.service.storage

    def tearDown(self):
        self.rt.cleanup()

    def test_audit_writer_uses_independent_connection(self):
        """AuditWriter.record() must succeed when called with a separate connection,
        not the storage's internal pooled connection.  This ensures the audit log
        can be written even if the caller holds a different lock or transaction."""
        import sqlite3
        db_path = self.rt.db_path

        # Open an entirely independent connection to the same DB.
        conn = sqlite3.connect(str(db_path))
        conn.row_factory = sqlite3.Row
        try:
            eid = AuditWriter(self.storage).record(
                ACTOR_OPERATOR, "operator", "test.independent_conn",
                conn=conn,
            )
            conn.commit()
            self.assertTrue(eid, "record() must return a non-empty event_id")
        finally:
            conn.close()

        # Verify the event was persisted.
        with self.storage._get_connection() as c:
            row = c.execute(
                "SELECT 1 FROM audit_events WHERE action = 'test.independent_conn'"
            ).fetchone()
        self.assertIsNotNone(row, "Event written via independent connection must be persisted")

    def test_two_parallel_writers_produce_sequential_chain(self):
        """Two AuditWriter instances on separate threads must not corrupt the hash chain."""
        import threading

        errors = []
        event_ids = []
        lock = threading.Lock()

        def write_event(i):
            try:
                eid = AuditWriter(self.storage).record(
                    ACTOR_SYSTEM, "system", f"test.concurrent_{i}",
                )
                with lock:
                    event_ids.append(eid)
            except Exception as exc:
                with lock:
                    errors.append(exc)

        threads = [threading.Thread(target=write_event, args=(i,)) for i in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        self.assertEqual(errors, [], f"Concurrent writes produced errors: {errors}")
        self.assertEqual(len(event_ids), 4)

        ok, msg = self.storage.verify_audit_chain()
        self.assertTrue(ok, f"Hash chain is invalid after concurrent writes: {msg}")
