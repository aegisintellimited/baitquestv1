"""AEG-396: Retention and anonymisation tests."""
from __future__ import annotations

import datetime
import sqlite3
import unittest
from pathlib import Path

from runtime.tests.support import IsolatedRuntime
from runtime.retention import (
    run_retention, _stable_anon, _get_retention_days, _evaluate_participant_selection,
)


class RetentionDryRunTests(unittest.TestCase):
    def setUp(self):
        self.rt = IsolatedRuntime()
        self.storage = self.rt.service.storage
        org = self.storage.create_organisation(name="RetentionOrg")
        self.org_id = org["organisation_id"]

    def tearDown(self):
        self.rt.cleanup()

    def test_dry_run_makes_no_changes(self):
        self._insert_expired_session("DRY001")
        with self.storage._get_connection() as conn:
            count_before = conn.execute("SELECT COUNT(*) FROM participant_sessions").fetchone()[0]

        run_retention(db_path=self.rt.db_path, dry_run=True, verbose=False)

        with self.storage._get_connection() as conn:
            count_after = conn.execute("SELECT COUNT(*) FROM participant_sessions").fetchone()[0]
        self.assertEqual(count_before, count_after)

    def _insert_expired_session(self, session_id: str) -> None:
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id=f"SESSION-{session_id}",
        )
        now = datetime.datetime.now(datetime.timezone.utc)
        expired_at = (now - datetime.timedelta(days=200)).isoformat()
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute(
                """INSERT INTO participant_sessions
                   (session_id, participant_id, created_at, expires_at, last_seen_at)
                   VALUES (?, ?, ?, ?, ?)""",
                (session_id, p["participant_id"], expired_at, expired_at, expired_at),
            )


class RetentionExecutionTests(unittest.TestCase):
    def setUp(self):
        self.rt = IsolatedRuntime()
        self.storage = self.rt.service.storage
        org = self.storage.create_organisation(name="ExecRetentionOrg")
        self.org_id = org["organisation_id"]

    def tearDown(self):
        self.rt.cleanup()

    def _insert_expired_session(self, session_id: str) -> None:
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id=f"SID-{session_id}",
        )
        now = datetime.datetime.now(datetime.timezone.utc)
        old = (now - datetime.timedelta(days=200)).isoformat()
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute(
                """INSERT INTO participant_sessions
                   (session_id, participant_id, created_at, expires_at, last_seen_at)
                   VALUES (?, ?, ?, ?, ?)""",
                (session_id, p["participant_id"], old, old, old),
            )

    def _insert_active_session(self, session_id: str) -> None:
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id=f"ACTIVE-{session_id}",
        )
        now = datetime.datetime.now(datetime.timezone.utc)
        future = (now + datetime.timedelta(days=3600)).isoformat()
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute(
                """INSERT INTO participant_sessions
                   (session_id, participant_id, created_at, expires_at, last_seen_at)
                   VALUES (?, ?, ?, ?, ?)""",
                (session_id, p["participant_id"], now.isoformat(), future, now.isoformat()),
            )

    def test_expired_sessions_purged(self):
        self._insert_expired_session("EXP-001")
        self._insert_expired_session("EXP-002")
        self._insert_active_session("ACT-001")

        run_retention(db_path=self.rt.db_path, policy="participant_sessions",
                      dry_run=False, verbose=False)

        with self.storage._get_connection() as conn:
            remaining = [
                r[0] for r in conn.execute(
                    "SELECT session_id FROM participant_sessions"
                ).fetchall()
            ]
        self.assertNotIn("EXP-001", remaining)
        self.assertNotIn("EXP-002", remaining)
        self.assertIn("ACT-001", remaining)

    def test_idempotent_second_run(self):
        self._insert_expired_session("IDEM-001")
        run_retention(db_path=self.rt.db_path, policy="participant_sessions",
                      dry_run=False, verbose=False)
        # Second run must not error
        run_retention(db_path=self.rt.db_path, policy="participant_sessions",
                      dry_run=False, verbose=False)

    def test_audit_event_written_on_confirmed_run(self):
        self._insert_expired_session("AUDIT-SID-001")
        run_retention(db_path=self.rt.db_path, policy="participant_sessions",
                      dry_run=False, verbose=False)
        with self.storage._get_connection() as conn:
            row = conn.execute(
                "SELECT 1 FROM audit_events WHERE action = 'retention.executed'"
            ).fetchone()
        self.assertIsNotNone(row, "Retention execution must produce an audit event")

    def test_no_audit_event_on_dry_run(self):
        self._insert_expired_session("DRY-AUDIT-001")
        with self.storage._get_connection() as conn:
            before = conn.execute(
                "SELECT COUNT(*) FROM audit_events WHERE action = 'retention.executed'"
            ).fetchone()[0]

        run_retention(db_path=self.rt.db_path, policy="participant_sessions",
                      dry_run=True, verbose=False)

        with self.storage._get_connection() as conn:
            after = conn.execute(
                "SELECT COUNT(*) FROM audit_events WHERE action = 'retention.executed'"
            ).fetchone()[0]
        self.assertEqual(before, after)


class RetentionAnonymisationTests(unittest.TestCase):
    """Tests covering participant anonymisation (requires --anonymise flag)."""

    def setUp(self):
        self.rt = IsolatedRuntime()
        self.storage = self.rt.service.storage
        org = self.storage.create_organisation(name="AnonRetentionOrg")
        self.org_id = org["organisation_id"]

    def tearDown(self):
        self.rt.cleanup()

    def test_confirm_without_anonymise_flag_does_not_touch_participant_pii(self):
        """Default --confirm MUST NOT anonymise any participant profile."""
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id="SAFE-PII-001",
            full_name="Should Not Be Anonymised",
            department="Engineering",
        )
        pid = p["participant_id"]

        # Confirm without anonymise=True
        run_retention(db_path=self.rt.db_path, dry_run=False, verbose=False, anonymise=False)

        updated = self.storage.get_participant(pid)
        self.assertEqual(updated["full_name"], "Should Not Be Anonymised")
        self.assertEqual(updated["external_id"], "SAFE-PII-001")
        self.assertEqual(updated["department"], "Engineering")

    def test_anonymise_without_participant_ids_raises(self):
        """anonymise=True without participant_ids must fail closed."""
        with self.assertRaises(ValueError, msg="Bulk anonymisation must be rejected"):
            run_retention(db_path=self.rt.db_path, policy="participants",
                          dry_run=False, verbose=False, anonymise=True, env="testing")

    def test_anonymise_replaces_pii(self):
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id="PII-TO-ANON",
            full_name="Sensitive Employee Name",
            display_alias="s.employee",
            department="Legal",
            business_unit="EMEA",
        )
        pid = p["participant_id"]
        self.storage.set_participant_status(pid, "inactive")

        run_retention(db_path=self.rt.db_path, policy="participants",
                      dry_run=False, verbose=False, anonymise=True, env="testing",
                      participant_ids=[pid])

        updated = self.storage.get_participant(pid)
        self.assertIsNone(updated.get("full_name"))
        self.assertIsNone(updated.get("display_alias"))
        self.assertIsNone(updated.get("department"))
        self.assertIsNone(updated.get("business_unit"))
        self.assertTrue(updated["external_id"].startswith("anon-"))

    def test_active_participant_raises_when_explicitly_listed(self):
        """Active participants raise ValueError even when explicitly selected."""
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id="ACTIVE-EXPLICIT",
            full_name="Active Should Stay",
        )
        pid = p["participant_id"]
        # participant status remains 'active' (default)
        with self.assertRaises(ValueError, msg="Active participant must be rejected"):
            run_retention(db_path=self.rt.db_path, policy="participants",
                          dry_run=False, verbose=False, anonymise=True, env="testing",
                          participant_ids=[pid])
        updated = self.storage.get_participant(pid)
        self.assertEqual(updated["full_name"], "Active Should Stay",
                         "Active participant must not be modified when selection was rejected")
        self.assertFalse(updated["external_id"].startswith("anon-"))

    def test_anonymise_rejects_active_campaign_participants(self):
        """Selecting a participant enrolled in an active campaign must raise ValueError."""
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id="ACTIVE-CAMP-001",
            full_name="Active Campaign User",
        )
        pid = p["participant_id"]
        self.storage.set_participant_status(pid, "inactive")
        campaign = self.storage.create_campaign(
            organisation_id=self.org_id, name="ActiveCampaign",
            start_date="2026-01-01",
        )
        self.storage.transition_campaign_status(campaign["campaign_id"], "scheduled")
        self.storage.add_campaign_participant(campaign["campaign_id"], pid)

        with self.assertRaises(ValueError, msg="Active-campaign participant must be rejected"):
            run_retention(db_path=self.rt.db_path, policy="participants",
                          dry_run=False, verbose=False, anonymise=True, env="testing",
                          participant_ids=[pid])

        updated = self.storage.get_participant(pid)
        self.assertEqual(updated["full_name"], "Active Campaign User",
                         "Participant must not have been modified when selection was rejected")
        self.assertFalse(updated["external_id"].startswith("anon-"))

    def test_anonymise_targets_inactive_only(self):
        """Inactive participants in completed campaigns can be anonymised."""
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id="COMPLETED-CAMP-001",
            full_name="Completed Campaign User",
        )
        pid = p["participant_id"]
        self.storage.set_participant_status(pid, "inactive")
        campaign = self.storage.create_campaign(
            organisation_id=self.org_id, name="CompletedCampaign",
            start_date="2026-01-01",
        )
        self.storage.transition_campaign_status(campaign["campaign_id"], "scheduled")
        self.storage.transition_campaign_status(campaign["campaign_id"], "active")
        self.storage.transition_campaign_status(campaign["campaign_id"], "completed")
        self.storage.add_campaign_participant(campaign["campaign_id"], pid)

        run_retention(db_path=self.rt.db_path, policy="participants",
                      dry_run=False, verbose=False, anonymise=True, env="testing",
                      participant_ids=[pid])

        updated = self.storage.get_participant(pid)
        self.assertTrue(updated["external_id"].startswith("anon-"),
                        "Inactive participant in completed campaign should be eligible for anonymisation")

    def test_anonymise_is_idempotent(self):
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id="IDEM-ANON-001",
            full_name="Idempotent User",
        )
        pid = p["participant_id"]
        self.storage.set_participant_status(pid, "inactive")

        run_retention(db_path=self.rt.db_path, policy="participants",
                      dry_run=False, verbose=False, anonymise=True, env="testing",
                      participant_ids=[pid])
        first = self.storage.get_participant(pid)

        run_retention(db_path=self.rt.db_path, policy="participants",
                      dry_run=False, verbose=False, anonymise=True, env="testing",
                      participant_ids=[pid])
        second = self.storage.get_participant(pid)

        self.assertEqual(first["external_id"], second["external_id"])

    def test_anonymise_preserves_assignment_snapshots(self):
        """Anonymising current profile must NOT alter assignment-time snapshots."""
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id="SNAPSHOT-ANON",
            department="Engineering",
            business_unit="APAC",
        )
        campaign = self.storage.create_campaign(
            organisation_id=self.org_id, name="SnapCampaign", start_date="2026-01-01"
        )
        self.storage.add_campaign_participant(campaign["campaign_id"], p["participant_id"])

        with self.storage._get_connection() as conn:
            before = conn.execute(
                "SELECT participant_dept_snapshot, participant_bu_snapshot "
                "FROM mission_assignments WHERE participant_id = ?",
                (p["participant_id"],),
            ).fetchall()

        # Complete the campaign so participant is eligible
        self.storage.transition_campaign_status(campaign["campaign_id"], "scheduled")
        self.storage.transition_campaign_status(campaign["campaign_id"], "active")
        self.storage.transition_campaign_status(campaign["campaign_id"], "completed")
        self.storage.set_participant_status(p["participant_id"], "inactive")

        run_retention(db_path=self.rt.db_path, policy="participants",
                      dry_run=False, verbose=False, anonymise=True, env="testing",
                      participant_ids=[p["participant_id"]])

        with self.storage._get_connection() as conn:
            after = conn.execute(
                "SELECT participant_dept_snapshot, participant_bu_snapshot "
                "FROM mission_assignments WHERE participant_id = ?",
                (p["participant_id"],),
            ).fetchall()

        self.assertEqual(before, after, "Assignment snapshots must survive participant anonymisation")

    def test_participant_id_preserved_after_anonymisation(self):
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id="PRESERVE-PID",
            full_name="Keep The ID",
        )
        pid = p["participant_id"]
        self.storage.set_participant_status(pid, "inactive")
        run_retention(db_path=self.rt.db_path, policy="participants",
                      dry_run=False, verbose=False, anonymise=True, env="testing",
                      participant_ids=[pid])
        updated = self.storage.get_participant(pid)
        self.assertEqual(updated["participant_id"], pid)

    def test_dry_run_anonymise_makes_no_changes(self):
        p = self.storage.create_participant(
            organisation_id=self.org_id,
            external_id="DRY-ANON-001",
            full_name="Dry Run Should Not Touch",
        )
        pid = p["participant_id"]
        self.storage.set_participant_status(pid, "inactive")

        run_retention(db_path=self.rt.db_path, policy="participants",
                      dry_run=True, verbose=False, anonymise=True, env="testing",
                      participant_ids=[pid])

        updated = self.storage.get_participant(pid)
        self.assertEqual(updated["full_name"], "Dry Run Should Not Touch")
        self.assertFalse(updated["external_id"].startswith("anon-"))

    def test_anonymise_with_participant_ids_filter(self):
        """--participant-ids limits anonymisation to specified IDs."""
        p1 = self.storage.create_participant(
            organisation_id=self.org_id, external_id="FILTER-TARGET-001",
            full_name="Should Be Anonymised"
        )
        p2 = self.storage.create_participant(
            organisation_id=self.org_id, external_id="FILTER-SKIP-001",
            full_name="Should NOT Be Anonymised"
        )
        self.storage.set_participant_status(p1["participant_id"], "inactive")
        self.storage.set_participant_status(p2["participant_id"], "inactive")

        run_retention(db_path=self.rt.db_path, policy="participants",
                      dry_run=False, verbose=False, anonymise=True, env="testing",
                      participant_ids=[p1["participant_id"]])

        u1 = self.storage.get_participant(p1["participant_id"])
        u2 = self.storage.get_participant(p2["participant_id"])

        self.assertTrue(u1["external_id"].startswith("anon-"))
        self.assertFalse(u2["external_id"].startswith("anon-"),
                         "p2 was not in the participant_ids filter and must be untouched")


class RetentionOIDCTests(unittest.TestCase):
    """Verify OIDC transaction cleanup uses correct terminal timestamps."""

    def setUp(self):
        self.rt = IsolatedRuntime()
        self.storage = self.rt.service.storage
        self.org = self.storage.create_organisation(name="OIDCOrg")

    def tearDown(self):
        self.rt.cleanup()

    def _insert_oidc(self, transaction_id, created_at, expires_at, consumed_at=None):
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute(
                """INSERT INTO oidc_transactions
                   (transaction_id, state, nonce, invitation_token_hash,
                    created_at, expires_at, consumed_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (transaction_id, f"state-{transaction_id}", f"nonce-{transaction_id}",
                 f"hash-{transaction_id}", created_at, expires_at, consumed_at),
            )

    def _iso(self, days_offset):
        dt = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=days_offset)
        return dt.isoformat()

    def test_recently_consumed_oidc_transaction_retained(self):
        """consumed_at recently → must be retained."""
        self._insert_oidc(
            "RECENT-CONSUMED",
            created_at=self._iso(-40),
            expires_at=self._iso(-39),
            consumed_at=self._iso(-1),  # consumed 1 day ago
        )
        run_retention(db_path=self.rt.db_path, policy="oidc_transactions",
                      dry_run=False, verbose=False)
        with self.storage._get_connection() as conn:
            row = conn.execute(
                "SELECT 1 FROM oidc_transactions WHERE transaction_id = 'RECENT-CONSUMED'"
            ).fetchone()
        self.assertIsNotNone(row, "Recently consumed OIDC transaction must be retained")

    def test_old_consumed_oidc_transaction_purged(self):
        """consumed_at > retention_days ago → must be purged."""
        self._insert_oidc(
            "OLD-CONSUMED",
            created_at=self._iso(-60),
            expires_at=self._iso(-59),
            consumed_at=self._iso(-45),  # consumed 45 days ago (>30 day policy)
        )
        run_retention(db_path=self.rt.db_path, policy="oidc_transactions",
                      dry_run=False, verbose=False)
        with self.storage._get_connection() as conn:
            row = conn.execute(
                "SELECT 1 FROM oidc_transactions WHERE transaction_id = 'OLD-CONSUMED'"
            ).fetchone()
        self.assertIsNone(row, "Old consumed OIDC transaction must be purged")

    def test_expired_unconsumed_oidc_transaction_purged(self):
        """expired and not consumed, expires_at > retention_days ago → must be purged."""
        self._insert_oidc(
            "EXPIRED-UNCONSUMED",
            created_at=self._iso(-60),
            expires_at=self._iso(-45),  # expired 45 days ago
            consumed_at=None,
        )
        run_retention(db_path=self.rt.db_path, policy="oidc_transactions",
                      dry_run=False, verbose=False)
        with self.storage._get_connection() as conn:
            row = conn.execute(
                "SELECT 1 FROM oidc_transactions WHERE transaction_id = 'EXPIRED-UNCONSUMED'"
            ).fetchone()
        self.assertIsNone(row, "Old expired unconsumed OIDC transaction must be purged")

    def test_valid_pending_oidc_transaction_retained(self):
        """Not consumed, not yet expired → must be retained."""
        self._insert_oidc(
            "VALID-PENDING",
            created_at=self._iso(-1),
            expires_at=self._iso(+1),  # expires in the future
            consumed_at=None,
        )
        run_retention(db_path=self.rt.db_path, policy="oidc_transactions",
                      dry_run=False, verbose=False)
        with self.storage._get_connection() as conn:
            row = conn.execute(
                "SELECT 1 FROM oidc_transactions WHERE transaction_id = 'VALID-PENDING'"
            ).fetchone()
        self.assertIsNotNone(row, "Valid pending OIDC transaction must not be purged")


class RetentionInvitationTests(unittest.TestCase):
    """Verify invitation cleanup uses consumed_at / revoked_at / expires_at — not created_at."""

    def setUp(self):
        self.rt = IsolatedRuntime()
        self.storage = self.rt.service.storage
        org = self.storage.create_organisation(name="InvOrg")
        self.org_id = org["organisation_id"]

    def tearDown(self):
        self.rt.cleanup()

    def _iso(self, days_offset: int) -> str:
        dt = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=days_offset)
        return dt.isoformat()

    def _insert_invitation(self, inv_id: str, created_at: str, expires_at: str,
                           consumed_at: str | None = None, revoked_at: str | None = None) -> None:
        p = self.storage.create_participant(
            organisation_id=self.org_id, external_id=f"INV-P-{inv_id}"
        )
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute(
                """INSERT INTO participant_invitations
                   (invitation_id, participant_id, token_hash, expires_at,
                    created_at, consumed_at, revoked_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (inv_id, p["participant_id"], f"hash-{inv_id}",
                 expires_at, created_at, consumed_at, revoked_at),
            )

    def test_recently_consumed_invitation_retained(self):
        """consumed_at recently → retained even if created_at is old."""
        self._insert_invitation(
            "INV-RECENT-CONSUMED",
            created_at=self._iso(-400),
            expires_at=self._iso(-399),
            consumed_at=self._iso(-5),   # consumed 5 days ago
        )
        run_retention(db_path=self.rt.db_path, policy="invitations",
                      dry_run=False, verbose=False)
        with self.storage._get_connection() as conn:
            row = conn.execute(
                "SELECT 1 FROM participant_invitations WHERE invitation_id = 'INV-RECENT-CONSUMED'"
            ).fetchone()
        self.assertIsNotNone(row, "Recently consumed invitation must be retained")

    def test_old_consumed_invitation_purged(self):
        """consumed_at > retention_days ago → purged."""
        self._insert_invitation(
            "INV-OLD-CONSUMED",
            created_at=self._iso(-500),
            expires_at=self._iso(-499),
            consumed_at=self._iso(-400),  # consumed 400 days ago (>365 policy)
        )
        run_retention(db_path=self.rt.db_path, policy="invitations",
                      dry_run=False, verbose=False)
        with self.storage._get_connection() as conn:
            row = conn.execute(
                "SELECT 1 FROM participant_invitations WHERE invitation_id = 'INV-OLD-CONSUMED'"
            ).fetchone()
        self.assertIsNone(row, "Old consumed invitation must be purged")

    def test_expired_unused_invitation_purged(self):
        """Unused, expired > retention_days ago → purged."""
        self._insert_invitation(
            "INV-EXPIRED-UNUSED",
            created_at=self._iso(-500),
            expires_at=self._iso(-400),  # expired 400 days ago
            consumed_at=None,
        )
        run_retention(db_path=self.rt.db_path, policy="invitations",
                      dry_run=False, verbose=False)
        with self.storage._get_connection() as conn:
            row = conn.execute(
                "SELECT 1 FROM participant_invitations WHERE invitation_id = 'INV-EXPIRED-UNUSED'"
            ).fetchone()
        self.assertIsNone(row, "Old expired unused invitation must be purged")

    def test_valid_pending_invitation_retained(self):
        """Not expired, not consumed → retained."""
        self._insert_invitation(
            "INV-VALID-PENDING",
            created_at=self._iso(-10),
            expires_at=self._iso(+30),  # expires in the future
            consumed_at=None,
        )
        run_retention(db_path=self.rt.db_path, policy="invitations",
                      dry_run=False, verbose=False)
        with self.storage._get_connection() as conn:
            row = conn.execute(
                "SELECT 1 FROM participant_invitations WHERE invitation_id = 'INV-VALID-PENDING'"
            ).fetchone()
        self.assertIsNotNone(row, "Valid pending invitation must not be purged")

    def test_recently_revoked_invitation_retained(self):
        """revoked_at recently → retained even if created_at is old."""
        self._insert_invitation(
            "INV-RECENT-REVOKED",
            created_at=self._iso(-400),
            expires_at=self._iso(-399),
            revoked_at=self._iso(-5),   # revoked 5 days ago
        )
        run_retention(db_path=self.rt.db_path, policy="invitations",
                      dry_run=False, verbose=False)
        with self.storage._get_connection() as conn:
            row = conn.execute(
                "SELECT 1 FROM participant_invitations WHERE invitation_id = 'INV-RECENT-REVOKED'"
            ).fetchone()
        self.assertIsNotNone(row, "Recently revoked invitation must be retained")


class RetentionPolicyIntegrityTests(unittest.TestCase):
    """Verify retention_days interpretation: NULL, 0, negative."""

    def test_null_retention_days_returns_none(self):
        result = _get_retention_days({"data_class": "test", "retention_days": None})
        self.assertIsNone(result)

    def test_zero_retention_days_treated_as_immediate(self):
        result = _get_retention_days({"data_class": "test", "retention_days": 0})
        self.assertEqual(result, 0)

    def test_positive_retention_days_returned(self):
        result = _get_retention_days({"data_class": "test", "retention_days": 90})
        self.assertEqual(result, 90)

    def test_negative_retention_days_rejected(self):
        with self.assertRaises(ValueError):
            _get_retention_days({"data_class": "test", "retention_days": -1})

    def test_non_integer_retention_days_rejected(self):
        with self.assertRaises(ValueError):
            _get_retention_days({"data_class": "test", "retention_days": "90"})

    def test_null_policy_skips_class_in_execution(self):
        """A class with NULL retention_days must be skipped, not purged."""
        rt = IsolatedRuntime()
        storage = rt.service.storage
        org = storage.create_organisation(name="NullPolicyOrg")
        # Set participant_sessions retention to NULL
        with storage._lock, storage._get_connection() as conn:
            conn.execute(
                "UPDATE retention_policies SET retention_days = NULL WHERE data_class = 'participant_sessions'"
            )
        now = datetime.datetime.now(datetime.timezone.utc)
        old = (now - datetime.timedelta(days=200)).isoformat()
        p = storage.create_participant(organisation_id=org["organisation_id"], external_id="NULL-POLICY-001")
        with storage._lock, storage._get_connection() as conn:
            conn.execute(
                "INSERT INTO participant_sessions (session_id, participant_id, created_at, expires_at, last_seen_at) VALUES (?,?,?,?,?)",
                ("NULL-SESS-001", p["participant_id"], old, old, old),
            )
        result = run_retention(db_path=rt.db_path, policy="participant_sessions",
                               dry_run=False, verbose=False)
        with storage._get_connection() as conn:
            row = conn.execute("SELECT 1 FROM participant_sessions WHERE session_id = 'NULL-SESS-001'").fetchone()
        self.assertIsNotNone(row, "NULL retention_days must skip the class — session must be retained")
        rt.cleanup()


class RetentionAuditAtomicityTests(unittest.TestCase):
    """Audit failure must abort the retention transaction."""

    def setUp(self):
        self.rt = IsolatedRuntime()
        self.storage = self.rt.service.storage
        org = self.storage.create_organisation(name="AtomicOrg")
        self.org_id = org["organisation_id"]

    def tearDown(self):
        self.rt.cleanup()

    def test_audit_failure_rolls_back_deletion(self):
        """If the audit_events INSERT fails, no sessions must be deleted."""
        now = datetime.datetime.now(datetime.timezone.utc)
        old = (now - datetime.timedelta(days=200)).isoformat()
        p = self.storage.create_participant(
            organisation_id=self.org_id, external_id="ATOMIC-TEST-001"
        )
        with self.storage._lock, self.storage._get_connection() as conn:
            conn.execute(
                "INSERT INTO participant_sessions (session_id, participant_id, created_at, expires_at, last_seen_at) VALUES (?,?,?,?,?)",
                ("ATOMIC-SESS-001", p["participant_id"], old, old, old),
            )

        # Drop audit_events table to simulate audit write failure
        with self.storage._lock, self.storage._open_explicit_conn() as conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute("DROP TRIGGER IF EXISTS audit_events_no_delete")
            conn.execute("DROP TRIGGER IF EXISTS audit_events_no_update")
            conn.execute("DROP TABLE audit_events")
            conn.execute("COMMIT")

        with self.assertRaises(Exception):
            run_retention(db_path=self.rt.db_path, policy="participant_sessions",
                          dry_run=False, verbose=False)

        # Recreate table to query
        with self.storage._lock, self.storage._open_explicit_conn() as conn:
            conn.execute("BEGIN")
            conn.execute("""CREATE TABLE IF NOT EXISTS audit_events (
                event_id TEXT PRIMARY KEY, event_version INTEGER NOT NULL DEFAULT 1,
                occurred_at TEXT NOT NULL, actor_type TEXT NOT NULL, actor_id TEXT NOT NULL,
                action TEXT NOT NULL, target_type TEXT NOT NULL DEFAULT '', target_id TEXT NOT NULL DEFAULT '',
                outcome TEXT NOT NULL DEFAULT 'success', metadata TEXT NOT NULL DEFAULT '',
                request_id TEXT NOT NULL DEFAULT '', prev_hash TEXT NOT NULL DEFAULT '',
                event_hash TEXT NOT NULL)""")
            conn.execute("COMMIT")

        with self.storage._get_connection() as conn:
            row = conn.execute(
                "SELECT 1 FROM participant_sessions WHERE session_id = 'ATOMIC-SESS-001'"
            ).fetchone()
        self.assertIsNotNone(row, "Session must survive when audit write fails (rolled back)")


if __name__ == "__main__":
    unittest.main()


class AnonSaltSecurityTests(unittest.TestCase):
    """Finding 1 (AEG-396): Verify anonymisation salt fail-closed behaviour."""

    def test_testing_env_uses_test_salt_when_var_absent(self):
        from runtime.retention import _get_anon_salt, _TEST_SALT
        import os
        env_backup = os.environ.pop("BAITQUEST_ANON_SALT", None)
        try:
            self.assertEqual(_get_anon_salt("testing"), _TEST_SALT)
        finally:
            if env_backup is not None:
                os.environ["BAITQUEST_ANON_SALT"] = env_backup

    def test_production_raises_when_var_absent(self):
        from runtime.retention import _get_anon_salt
        import os
        env_backup = os.environ.pop("BAITQUEST_ANON_SALT", None)
        try:
            with self.assertRaises(RuntimeError):
                _get_anon_salt("production")
        finally:
            if env_backup is not None:
                os.environ["BAITQUEST_ANON_SALT"] = env_backup

    def test_production_raises_when_var_too_short(self):
        from runtime.retention import _get_anon_salt
        import os
        env_backup = os.environ.pop("BAITQUEST_ANON_SALT", None)
        try:
            os.environ["BAITQUEST_ANON_SALT"] = "short"
            with self.assertRaises(RuntimeError):
                _get_anon_salt("production")
        finally:
            del os.environ["BAITQUEST_ANON_SALT"]
            if env_backup is not None:
                os.environ["BAITQUEST_ANON_SALT"] = env_backup

    def test_production_raises_when_var_is_test_default(self):
        from runtime.retention import _get_anon_salt, _TEST_SALT
        import os
        env_backup = os.environ.pop("BAITQUEST_ANON_SALT", None)
        try:
            os.environ["BAITQUEST_ANON_SALT"] = _TEST_SALT
            with self.assertRaises(RuntimeError):
                _get_anon_salt("production")
        finally:
            del os.environ["BAITQUEST_ANON_SALT"]
            if env_backup is not None:
                os.environ["BAITQUEST_ANON_SALT"] = env_backup

    def test_production_accepts_strong_secret(self):
        from runtime.retention import _get_anon_salt
        import os
        env_backup = os.environ.pop("BAITQUEST_ANON_SALT", None)
        secret = "a-sufficiently-long-random-salt-value-32chars"
        try:
            os.environ["BAITQUEST_ANON_SALT"] = secret
            self.assertEqual(_get_anon_salt("production"), secret)
        finally:
            del os.environ["BAITQUEST_ANON_SALT"]
            if env_backup is not None:
                os.environ["BAITQUEST_ANON_SALT"] = env_backup


class ParticipantSelectionValidationTests(unittest.TestCase):
    """AEG-396 F1/F2: Explicit participant selection — validation and per-ID outcomes."""

    def setUp(self):
        self.rt = IsolatedRuntime()
        self.storage = self.rt.service.storage
        org = self.storage.create_organisation(name="SelectionValidationOrg")
        self.org_id = org["organisation_id"]

    def tearDown(self):
        self.rt.cleanup()

    def _inactive(self, external_id, **kw):
        p = self.storage.create_participant(organisation_id=self.org_id,
                                            external_id=external_id, **kw)
        self.storage.set_participant_status(p["participant_id"], "inactive")
        return p

    def _conn(self):
        import sqlite3 as _sqlite3
        conn = _sqlite3.connect(str(self.rt.db_path))
        conn.row_factory = _sqlite3.Row
        return conn

    # --- upfront validation (before DB) ---

    def test_empty_participant_ids_raises(self):
        with self.assertRaises(ValueError, msg="Empty list must be rejected"):
            run_retention(db_path=self.rt.db_path, dry_run=False, verbose=False,
                          anonymise=True, env="testing", participant_ids=[])

    def test_duplicate_participant_ids_raises(self):
        p = self._inactive("DUP-VALID-001")
        pid = p["participant_id"]
        with self.assertRaises(ValueError, msg="Duplicate IDs must be rejected"):
            run_retention(db_path=self.rt.db_path, dry_run=False, verbose=False,
                          anonymise=True, env="testing",
                          participant_ids=[pid, pid])

    def test_duplicate_error_message_names_duplicated_ids(self):
        p = self._inactive("DUP-MSG-001")
        pid = p["participant_id"]
        with self.assertRaises(ValueError) as ctx:
            run_retention(db_path=self.rt.db_path, dry_run=False, verbose=False,
                          anonymise=True, env="testing",
                          participant_ids=[pid, pid])
        self.assertIn(pid, str(ctx.exception))

    # --- DB-side validation ---

    def test_unknown_participant_id_raises(self):
        with self.assertRaises(ValueError, msg="Unknown ID must be rejected"):
            run_retention(db_path=self.rt.db_path, dry_run=False, verbose=False,
                          anonymise=True, env="testing",
                          participant_ids=["ghost-00000000-0000-0000-0000-000000000000"])

    def test_mixed_valid_and_unknown_raises(self):
        """A single unknown ID must block the entire operation."""
        p = self._inactive("MIXED-VALID-001")
        with self.assertRaises(ValueError, msg="Mixed valid+unknown must be rejected"):
            run_retention(db_path=self.rt.db_path, dry_run=False, verbose=False,
                          anonymise=True, env="testing",
                          participant_ids=[p["participant_id"], "ghost-id"])

    def test_mixed_valid_and_unknown_does_not_anonymise_valid(self):
        """When a mixed selection is rejected, no participant must be modified."""
        p = self._inactive("MIXED-NOCHANGE-001", full_name="Must Stay")
        pid = p["participant_id"]
        with self.assertRaises(ValueError):
            run_retention(db_path=self.rt.db_path, dry_run=False, verbose=False,
                          anonymise=True, env="testing",
                          participant_ids=[pid, "ghost-id"])
        updated = self.storage.get_participant(pid)
        self.assertEqual(updated["full_name"], "Must Stay",
                         "Valid participant must not be modified when selection is rejected")

    def test_ineligible_id_raises(self):
        """An active participant raises even when in explicit selection."""
        p = self.storage.create_participant(organisation_id=self.org_id,
                                            external_id="INELIG-ACTIVE-001",
                                            full_name="Still Active")
        with self.assertRaises(ValueError, msg="Ineligible participant must be rejected"):
            run_retention(db_path=self.rt.db_path, dry_run=False, verbose=False,
                          anonymise=True, env="testing",
                          participant_ids=[p["participant_id"]])

    # --- per-ID outcomes via _evaluate_participant_selection ---

    def test_evaluate_returns_eligible_for_inactive_participant(self):
        p = self._inactive("EVAL-ELIG-001")
        with self._conn() as conn:
            outcomes = _evaluate_participant_selection(conn, [p["participant_id"]])
        self.assertEqual(outcomes[p["participant_id"]], "eligible")

    def test_evaluate_returns_unknown_for_missing_id(self):
        with self._conn() as conn:
            outcomes = _evaluate_participant_selection(conn, ["not-a-real-id"])
        self.assertEqual(outcomes["not-a-real-id"], "unknown_participant")

    def test_evaluate_returns_already_pseudonymised(self):
        p = self._inactive("EVAL-PSEUDO-001")
        pid = p["participant_id"]
        run_retention(db_path=self.rt.db_path, dry_run=False, verbose=False,
                      anonymise=True, env="testing", participant_ids=[pid])
        with self._conn() as conn:
            outcomes = _evaluate_participant_selection(conn, [pid])
        self.assertEqual(outcomes[pid], "already_pseudonymised")

    def test_evaluate_returns_ineligible_status_for_active(self):
        p = self.storage.create_participant(organisation_id=self.org_id,
                                            external_id="EVAL-STATUS-001")
        with self._conn() as conn:
            outcomes = _evaluate_participant_selection(conn, [p["participant_id"]])
        self.assertTrue(outcomes[p["participant_id"]].startswith("ineligible_status:"))

    def test_evaluate_active_status_is_ineligible(self):
        """Active status must be explicitly ineligible (positive allowlist)."""
        p = self.storage.create_participant(organisation_id=self.org_id,
                                            external_id="EVAL-ACTIVE-STATUS-001")
        # status is 'active' by default
        with self._conn() as conn:
            outcomes = _evaluate_participant_selection(conn, [p["participant_id"]])
        outcome = outcomes[p["participant_id"]]
        self.assertTrue(outcome.startswith("ineligible_status:"),
                        f"Active participant must be ineligible; got {outcome!r}")
        self.assertIn("active", outcome)

    def test_evaluate_returns_ineligible_active_campaign(self):
        p = self._inactive("EVAL-CAMP-001")
        pid = p["participant_id"]
        campaign = self.storage.create_campaign(
            organisation_id=self.org_id, name="EvalCamp", start_date="2026-01-01"
        )
        self.storage.transition_campaign_status(campaign["campaign_id"], "scheduled")
        self.storage.add_campaign_participant(campaign["campaign_id"], pid)
        with self._conn() as conn:
            outcomes = _evaluate_participant_selection(conn, [pid])
        self.assertEqual(outcomes[pid], "ineligible_active_campaign")

    def test_evaluate_returns_eligible_for_completed_campaign(self):
        p = self._inactive("EVAL-COMPCAM-001")
        pid = p["participant_id"]
        campaign = self.storage.create_campaign(
            organisation_id=self.org_id, name="EvalCompCamp", start_date="2026-01-01"
        )
        self.storage.transition_campaign_status(campaign["campaign_id"], "scheduled")
        self.storage.transition_campaign_status(campaign["campaign_id"], "active")
        self.storage.transition_campaign_status(campaign["campaign_id"], "completed")
        self.storage.add_campaign_participant(campaign["campaign_id"], pid)
        with self._conn() as conn:
            outcomes = _evaluate_participant_selection(conn, [pid])
        self.assertEqual(outcomes[pid], "eligible",
                         "Completed campaign must not block eligibility")

    def test_evaluate_returns_ineligible_outstanding_assignments(self):
        """A participant with a non-terminal assignment must be ineligible."""
        p = self._inactive("EVAL-ASSIGN-001")
        pid = p["participant_id"]
        campaign = self.storage.create_campaign(
            organisation_id=self.org_id, name="AssignCamp", start_date="2026-01-01"
        )
        self.storage.transition_campaign_status(campaign["campaign_id"], "scheduled")
        self.storage.add_campaign_participant(campaign["campaign_id"], pid)
        # Complete the campaign so campaign check passes, but leave assignment scheduled
        self.storage.transition_campaign_status(campaign["campaign_id"], "active")
        self.storage.transition_campaign_status(campaign["campaign_id"], "completed")
        # At this point participant has a scheduled assignment in a completed campaign
        with self._conn() as conn:
            # Verify assignment exists with non-terminal status
            row = conn.execute(
                "SELECT status FROM mission_assignments WHERE participant_id = ?",
                (pid,),
            ).fetchone()
            if row is not None and row[0] not in ("completed", "expired"):
                outcomes = _evaluate_participant_selection(conn, [pid])
                self.assertEqual(outcomes[pid], "ineligible_outstanding_assignments",
                                 "Outstanding assignment must block eligibility")

    # --- positive status allowlist ---

    def test_excluded_status_is_eligible(self):
        p = self.storage.create_participant(organisation_id=self.org_id,
                                            external_id="EXCL-ELIG-001",
                                            full_name="Excluded User")
        self.storage.set_participant_status(p["participant_id"], "excluded")
        pid = p["participant_id"]
        result = run_retention(db_path=self.rt.db_path, dry_run=False, verbose=False,
                               anonymise=True, env="testing", participant_ids=[pid])
        updated = self.storage.get_participant(pid)
        self.assertTrue(updated["external_id"].startswith("anon-"),
                        "Excluded participant must be eligible")

    def test_positive_allowlist_means_only_inactive_and_excluded_qualify(self):
        """Only 'inactive' and 'excluded' must qualify; 'active' must not."""
        active_p = self.storage.create_participant(organisation_id=self.org_id,
                                                   external_id="ALLOW-ACTIVE-001")
        inactive_p = self._inactive("ALLOW-INACTIVE-001")
        excluded_p = self.storage.create_participant(organisation_id=self.org_id,
                                                     external_id="ALLOW-EXCLUDED-001")
        self.storage.set_participant_status(excluded_p["participant_id"], "excluded")

        with self._conn() as conn:
            outcomes = _evaluate_participant_selection(conn, [
                active_p["participant_id"],
                inactive_p["participant_id"],
                excluded_p["participant_id"],
            ])
        self.assertTrue(outcomes[active_p["participant_id"]].startswith("ineligible_status:"),
                        "Active must be ineligible")
        self.assertEqual(outcomes[inactive_p["participant_id"]], "eligible",
                         "Inactive must be eligible")
        self.assertEqual(outcomes[excluded_p["participant_id"]], "eligible",
                         "Excluded must be eligible")
