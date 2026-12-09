"""Automated tests for operator API key bearer authentication and security headers."""
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from runtime.api import create_app
from runtime.config import RuntimeConfig
from runtime.service import MissionRuntimeService
from runtime.tests.support import TEST_OPERATOR_KEY


class OperatorAuthTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self.tmpdir.name)
        self.db_path = self.tmp_path / "test.db"
        self.backup_dir = self.tmp_path / "backups"
        self.backup_dir.mkdir(parents=True, exist_ok=True)
        self.missions_dir = Path(__file__).resolve().parents[2] / "examples" / "missions"

        self.config = RuntimeConfig(
            env="testing",
            operator_api_key=TEST_OPERATOR_KEY,
            db_path=self.db_path,
            backup_dir=self.backup_dir,
            missions_dir=self.missions_dir,
            log_level="info",
            domain="localhost",
            tls_mode="disabled",
        )
        self.service = MissionRuntimeService(
            missions_dir=self.missions_dir,
            db_path=self.db_path,
        )
        self.app = create_app(service=self.service, config=self.config)
        self.client = TestClient(self.app)

    def tearDown(self):
        self.tmpdir.cleanup()

    def test_public_health_endpoint_requires_no_auth(self):
        res = self.client.get("/health")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["status"], "ok")
        self.assertEqual(data["service"], "baitquest-runtime")
        self.assertIn("database", data)
        self.assertIn("attempts_count", data["database"])

    def test_public_missions_endpoint_requires_no_auth(self):
        res = self.client.get("/api/missions")
        self.assertEqual(res.status_code, 200)
        self.assertIn("missions", res.json())

    def test_operator_status_missing_auth_returns_401(self):
        res = self.client.get("/api/operator/status")
        self.assertEqual(res.status_code, 401)
        self.assertIn("WWW-Authenticate", res.headers)
        self.assertIn("Bearer", res.headers["WWW-Authenticate"])

    def test_operator_status_invalid_scheme_returns_401(self):
        res = self.client.get("/api/operator/status", headers={"Authorization": f"Basic {TEST_OPERATOR_KEY}"})
        self.assertEqual(res.status_code, 401)

    def test_operator_status_invalid_token_returns_401(self):
        res = self.client.get("/api/operator/status", headers={"Authorization": "Bearer wrong-secret-token"})
        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.json()["detail"], "Invalid operator credentials")

    def test_operator_status_valid_token_returns_200(self):
        res = self.client.get(
            "/api/operator/status",
            headers={"Authorization": f"Bearer {TEST_OPERATOR_KEY}"},
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["status"], "ok")
        self.assertEqual(data["environment"], "testing")
        self.assertIn("attempts_count", data["database"])
        self.assertIn("snapshots_count", data["database"])

    def test_legacy_admin_alias_route_is_protected(self):
        # Unauthenticated
        res = self.client.get("/api/admin/status")
        self.assertEqual(res.status_code, 401)

        # Authenticated
        res = self.client.get(
            "/api/admin/status",
            headers={"Authorization": f"Bearer {TEST_OPERATOR_KEY}"},
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["status"], "ok")

    def test_operator_discover_missions_protected(self):
        # Unauthenticated
        res = self.client.post("/api/operator/missions/discover")
        self.assertEqual(res.status_code, 401)

        # Authenticated
        res = self.client.post(
            "/api/operator/missions/discover",
            headers={"Authorization": f"Bearer {TEST_OPERATOR_KEY}"},
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["status"], "discovered")
        self.assertGreater(data["missions_count"], 0)

    def test_x_operator_key_header_rejected(self):
        """Admin UI must use Authorization: Bearer, not X-Operator-Key."""
        res = self.client.get(
            "/api/operator/status",
            headers={"X-Operator-Key": TEST_OPERATOR_KEY},
        )
        self.assertEqual(res.status_code, 401)

    def test_security_headers_present_on_all_responses(self):
        for path in ["/health", "/api/missions", "/api/operator/status"]:
            res = self.client.get(
                path,
                headers={"Authorization": f"Bearer {TEST_OPERATOR_KEY}"},
            )
            self.assertEqual(res.headers.get("X-Content-Type-Options"), "nosniff")
            self.assertEqual(res.headers.get("X-Frame-Options"), "DENY")
            self.assertEqual(res.headers.get("Referrer-Policy"), "strict-origin-when-cross-origin")


class OperatorSecretExposureTests(unittest.TestCase):
    """The operator key must never leak through responses, schema or logs."""

    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        tmp = Path(self.tmpdir.name)
        self.config = RuntimeConfig(
            env="testing",
            operator_api_key=TEST_OPERATOR_KEY,
            db_path=tmp / "test.db",
            backup_dir=tmp / "backups",
            missions_dir=Path(__file__).resolve().parents[2] / "examples" / "missions",
            log_level="warning",
            domain="localhost",
            tls_mode="disabled",
        )
        self.service = MissionRuntimeService(
            missions_dir=self.config.missions_dir, db_path=self.config.db_path
        )
        self.client = TestClient(create_app(service=self.service, config=self.config))

    def tearDown(self):
        self.tmpdir.cleanup()

    def test_operator_key_absent_from_status_response(self):
        res = self.client.get(
            "/api/operator/status",
            headers={"Authorization": f"Bearer {TEST_OPERATOR_KEY}"},
        )
        self.assertEqual(res.status_code, 200)
        self.assertNotIn(TEST_OPERATOR_KEY, res.text)

    def test_health_response_discloses_no_configuration_or_secrets(self):
        res = self.client.get("/health")
        self.assertEqual(res.status_code, 200)
        body = res.text
        self.assertNotIn(TEST_OPERATOR_KEY, body)
        for leak in ("db_path", "backup_dir", "missions_dir", str(self.config.db_path)):
            self.assertNotIn(leak, body)

    def test_rejected_attempt_does_not_echo_the_supplied_token(self):
        res = self.client.get(
            "/api/operator/status", headers={"Authorization": "Bearer leaked-candidate-token"}
        )
        self.assertEqual(res.status_code, 401)
        self.assertNotIn("leaked-candidate-token", res.text)

    def test_rejection_log_records_no_token_material(self):
        with self.assertLogs("runtime.auth", level="WARNING") as captured:
            self.client.get(
                "/api/operator/status",
                headers={"Authorization": "Bearer another-secret-candidate"},
            )
        joined = "\n".join(captured.output)
        self.assertNotIn("another-secret-candidate", joined)
        self.assertNotIn(TEST_OPERATOR_KEY, joined)


class CorsPolicyTests(unittest.TestCase):
    """Default posture is same-origin; a wildcard never carries credentials."""

    def _client(self, origins: tuple[str, ...]) -> TestClient:
        tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(tmpdir.cleanup)
        tmp = Path(tmpdir.name)
        config = RuntimeConfig(
            env="testing",
            operator_api_key=TEST_OPERATOR_KEY,
            db_path=tmp / "test.db",
            backup_dir=tmp / "backups",
            missions_dir=Path(__file__).resolve().parents[2] / "examples" / "missions",
            log_level="warning",
            domain="localhost",
            tls_mode="disabled",
            cors_allow_origins=origins,
        )
        service = MissionRuntimeService(missions_dir=config.missions_dir, db_path=config.db_path)
        return TestClient(create_app(service=service, config=config))

    def test_no_cors_headers_emitted_by_default(self):
        res = self._client(()).get("/health", headers={"Origin": "https://evil.example"})
        self.assertEqual(res.status_code, 200)
        self.assertNotIn("access-control-allow-origin", res.headers)
        self.assertNotIn("access-control-allow-credentials", res.headers)

    def test_unlisted_origin_is_not_reflected(self):
        client = self._client(("https://trusted.example",))
        res = client.get("/health", headers={"Origin": "https://evil.example"})
        self.assertNotEqual(
            res.headers.get("access-control-allow-origin"), "https://evil.example"
        )

    def test_listed_origin_is_allowed_with_credentials(self):
        client = self._client(("https://trusted.example",))
        res = client.get("/health", headers={"Origin": "https://trusted.example"})
        self.assertEqual(
            res.headers.get("access-control-allow-origin"), "https://trusted.example"
        )
        self.assertEqual(res.headers.get("access-control-allow-credentials"), "true")

    def test_wildcard_never_grants_credentials(self):
        client = self._client(("*",))
        res = client.get("/health", headers={"Origin": "https://evil.example"})
        self.assertEqual(res.headers.get("access-control-allow-origin"), "*")
        self.assertIsNone(res.headers.get("access-control-allow-credentials"))


class ProductionSchemaExposureTests(unittest.TestCase):
    """Production must publish neither interactive docs nor the OpenAPI schema."""

    def _client(self, env: str) -> TestClient:
        tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(tmpdir.cleanup)
        tmp = Path(tmpdir.name)
        config = RuntimeConfig(
            env=env,
            operator_api_key="p" * 48,
            db_path=tmp / "test.db",
            backup_dir=tmp / "backups",
            missions_dir=Path(__file__).resolve().parents[2] / "examples" / "missions",
            log_level="warning",
            domain="localhost",
            tls_mode="disabled",
        )
        service = MissionRuntimeService(missions_dir=config.missions_dir, db_path=config.db_path)
        return TestClient(create_app(service=service, config=config))

    def test_schema_and_docs_withheld_in_production(self):
        client = self._client("production")
        self.assertEqual(client.get("/api/docs").status_code, 404)
        self.assertEqual(client.get("/openapi.json").status_code, 404)

    def test_schema_available_outside_production(self):
        client = self._client("development")
        self.assertEqual(client.get("/openapi.json").status_code, 200)


if __name__ == "__main__":
    unittest.main()
