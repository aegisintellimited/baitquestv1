"""Unit tests for BaitQuest configuration management and production validation."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from runtime.config import ConfigurationError, RuntimeConfig, load_config


class ConfigTests(unittest.TestCase):
    def test_default_development_config(self):
        with patch.dict(os.environ, {"BAITQUEST_ENV": "development"}, clear=True):
            cfg = load_config()
            self.assertEqual(cfg.env, "development")
            self.assertFalse(cfg.is_production)
            self.assertEqual(cfg.operator_api_key, "dev-operator-key-insecure")
            self.assertEqual(cfg.safe_dict()["operator_api_key"], "***")

    def test_production_config_rejects_missing_key(self):
        with patch.dict(os.environ, {"BAITQUEST_ENV": "production", "BAITQUEST_OPERATOR_API_KEY": ""}, clear=True):
            with self.assertRaises(ConfigurationError) as ctx:
                load_config()
            self.assertIn("BAITQUEST_OPERATOR_API_KEY must be set", str(ctx.exception))

    def test_production_config_rejects_insecure_placeholder(self):
        with patch.dict(
            os.environ,
            {"BAITQUEST_ENV": "production", "BAITQUEST_OPERATOR_API_KEY": "dev-operator-key-insecure"},
            clear=True,
        ):
            with self.assertRaises(ConfigurationError) as ctx:
                load_config()
            self.assertIn("known insecure placeholder", str(ctx.exception))

    def test_production_config_rejects_short_key(self):
        with patch.dict(
            os.environ,
            {"BAITQUEST_ENV": "production", "BAITQUEST_OPERATOR_API_KEY": "short_key_12345"},
            clear=True,
        ):
            with self.assertRaises(ConfigurationError) as ctx:
                load_config()
            self.assertIn("at least 32 characters", str(ctx.exception))

    def test_production_config_accepts_valid_key(self):
        valid_key = "a" * 32
        with patch.dict(
            os.environ,
            {"BAITQUEST_ENV": "production", "BAITQUEST_OPERATOR_API_KEY": valid_key},
            clear=True,
        ):
            cfg = load_config()
            self.assertTrue(cfg.is_production)
            self.assertEqual(cfg.operator_api_key, valid_key)

    def test_safe_dict_masks_secrets(self):
        cfg = RuntimeConfig(
            env="production",
            operator_api_key="super_secret_production_key_12345678",
            db_path=Path("/tmp/test.db"),
            backup_dir=Path("/tmp/backups"),
            missions_dir=Path("/tmp/missions"),
            log_level="info",
            domain="localhost",
            tls_mode="disabled",
        )
        safe = cfg.safe_dict()
        self.assertEqual(safe["operator_api_key"], "***")
        self.assertNotIn("super_secret", str(safe))


class CorsConfigTests(unittest.TestCase):
    """Cross-origin policy must never pair a wildcard origin with credentials."""

    def test_cors_defaults_to_same_origin_only(self):
        with patch.dict(os.environ, {"BAITQUEST_ENV": "development"}, clear=True):
            cfg = load_config()
            self.assertEqual(cfg.cors_allow_origins, ())
            self.assertEqual(cfg.safe_dict()["cors_allow_origins"], "(same-origin only)")

    def test_explicit_origins_are_parsed_and_trimmed(self):
        with patch.dict(
            os.environ,
            {
                "BAITQUEST_ENV": "development",
                "BAITQUEST_CORS_ALLOW_ORIGINS": "https://a.example, https://b.example ,",
            },
            clear=True,
        ):
            cfg = load_config()
            self.assertEqual(
                cfg.cors_allow_origins, ("https://a.example", "https://b.example")
            )

    def test_wildcard_rejected_in_production(self):
        with patch.dict(
            os.environ,
            {
                "BAITQUEST_ENV": "production",
                "BAITQUEST_OPERATOR_API_KEY": "b" * 48,
                "BAITQUEST_CORS_ALLOW_ORIGINS": "*",
            },
            clear=True,
        ):
            with self.assertRaises(ConfigurationError) as ctx:
                load_config()
            self.assertIn("explicit origins in production", str(ctx.exception))

    def test_wildcard_cannot_be_mixed_with_explicit_origins(self):
        with patch.dict(
            os.environ,
            {
                "BAITQUEST_ENV": "development",
                "BAITQUEST_CORS_ALLOW_ORIGINS": "*,https://a.example",
            },
            clear=True,
        ):
            with self.assertRaises(ConfigurationError) as ctx:
                load_config()
            self.assertIn("cannot combine", str(ctx.exception))



class ProductionOIDCCompletenessTests(unittest.TestCase):
    """Production participant OIDC configuration must be all-or-nothing.

    Gating completeness on the client ID alone allowed a production deployment
    to boot with participant authentication silently disabled when the client
    ID was the missing value.
    """

    CLIENT_ID = "123-abc.apps.googleusercontent.com"
    SECRET = "GOCSPX-" + "s" * 28
    REDIRECT = "https://play.baitcheck.io/auth/google/callback"
    SESSION_SECRET = "f3a9" * 16  # 64 chars

    def setUp(self):
        # Pin persistence away from the source tree so these tests never depend
        # on the checkout being writable (validate() creates the db parent and
        # backup directories before it reaches the OIDC checks).
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)

    def _env(self, **overrides):
        env = {
            "BAITQUEST_ENV": "production",
            "BAITQUEST_OPERATOR_API_KEY": "k" * 48,
            "BAITQUEST_DB_PATH": os.path.join(self._tmp.name, "baitquest.db"),
            "BAITQUEST_BACKUP_DIR": os.path.join(self._tmp.name, "backups"),
        }
        env.update({k: v for k, v in overrides.items() if v is not None})
        return env

    def test_no_oidc_settings_at_all_is_still_valid(self):
        """An operator-only production deployment must keep starting."""
        with patch.dict(os.environ, self._env(), clear=True):
            cfg = load_config()
            self.assertTrue(cfg.is_production)
            self.assertFalse(cfg.oidc_enabled)

    def test_complete_oidc_configuration_is_valid_and_enabled(self):
        with patch.dict(
            os.environ,
            self._env(
                BAITQUEST_OIDC_GOOGLE_CLIENT_ID=self.CLIENT_ID,
                BAITQUEST_OIDC_GOOGLE_CLIENT_SECRET=self.SECRET,
                BAITQUEST_OIDC_GOOGLE_REDIRECT_URI=self.REDIRECT,
                BAITQUEST_SESSION_SECRET=self.SESSION_SECRET,
            ),
            clear=True,
        ):
            cfg = load_config()
            self.assertTrue(cfg.oidc_enabled)

    def test_missing_client_id_is_rejected_when_other_settings_present(self):
        """Regression: previously passed, leaving auth silently disabled."""
        with patch.dict(
            os.environ,
            self._env(
                BAITQUEST_OIDC_GOOGLE_CLIENT_SECRET=self.SECRET,
                BAITQUEST_OIDC_GOOGLE_REDIRECT_URI=self.REDIRECT,
                BAITQUEST_SESSION_SECRET=self.SESSION_SECRET,
            ),
            clear=True,
        ):
            with self.assertRaises(ConfigurationError) as ctx:
                load_config()
            self.assertIn("BAITQUEST_OIDC_GOOGLE_CLIENT_ID", str(ctx.exception))

    def test_missing_client_secret_is_rejected(self):
        with patch.dict(
            os.environ,
            self._env(
                BAITQUEST_OIDC_GOOGLE_CLIENT_ID=self.CLIENT_ID,
                BAITQUEST_OIDC_GOOGLE_REDIRECT_URI=self.REDIRECT,
                BAITQUEST_SESSION_SECRET=self.SESSION_SECRET,
            ),
            clear=True,
        ):
            with self.assertRaises(ConfigurationError) as ctx:
                load_config()
            self.assertIn("BAITQUEST_OIDC_GOOGLE_CLIENT_SECRET", str(ctx.exception))

    def test_missing_redirect_uri_is_rejected(self):
        with patch.dict(
            os.environ,
            self._env(
                BAITQUEST_OIDC_GOOGLE_CLIENT_ID=self.CLIENT_ID,
                BAITQUEST_OIDC_GOOGLE_CLIENT_SECRET=self.SECRET,
                BAITQUEST_SESSION_SECRET=self.SESSION_SECRET,
            ),
            clear=True,
        ):
            with self.assertRaises(ConfigurationError) as ctx:
                load_config()
            self.assertIn("BAITQUEST_OIDC_GOOGLE_REDIRECT_URI", str(ctx.exception))

    def test_missing_session_secret_is_rejected(self):
        with patch.dict(
            os.environ,
            self._env(
                BAITQUEST_OIDC_GOOGLE_CLIENT_ID=self.CLIENT_ID,
                BAITQUEST_OIDC_GOOGLE_CLIENT_SECRET=self.SECRET,
                BAITQUEST_OIDC_GOOGLE_REDIRECT_URI=self.REDIRECT,
            ),
            clear=True,
        ):
            with self.assertRaises(ConfigurationError) as ctx:
                load_config()
            self.assertIn("BAITQUEST_SESSION_SECRET", str(ctx.exception))

    def test_short_session_secret_is_rejected(self):
        with patch.dict(
            os.environ,
            self._env(
                BAITQUEST_OIDC_GOOGLE_CLIENT_ID=self.CLIENT_ID,
                BAITQUEST_OIDC_GOOGLE_CLIENT_SECRET=self.SECRET,
                BAITQUEST_OIDC_GOOGLE_REDIRECT_URI=self.REDIRECT,
                BAITQUEST_SESSION_SECRET="tooshort",
            ),
            clear=True,
        ):
            with self.assertRaises(ConfigurationError) as ctx:
                load_config()
            self.assertIn("at least 32 characters", str(ctx.exception))

    def test_cleartext_redirect_uri_is_rejected_in_production(self):
        with patch.dict(
            os.environ,
            self._env(
                BAITQUEST_OIDC_GOOGLE_CLIENT_ID=self.CLIENT_ID,
                BAITQUEST_OIDC_GOOGLE_CLIENT_SECRET=self.SECRET,
                BAITQUEST_OIDC_GOOGLE_REDIRECT_URI="http://play.baitcheck.io/auth/google/callback",
                BAITQUEST_SESSION_SECRET=self.SESSION_SECRET,
            ),
            clear=True,
        ):
            with self.assertRaises(ConfigurationError) as ctx:
                load_config()
            self.assertIn("https://", str(ctx.exception))

    def test_partial_oidc_outside_production_does_not_block_startup(self):
        """Development keeps its permissive behaviour."""
        with patch.dict(
            os.environ,
            {
                "BAITQUEST_ENV": "development",
                "BAITQUEST_OIDC_GOOGLE_CLIENT_SECRET": self.SECRET,
                "BAITQUEST_DB_PATH": os.path.join(self._tmp.name, "baitquest.db"),
                "BAITQUEST_BACKUP_DIR": os.path.join(self._tmp.name, "backups"),
            },
            clear=True,
        ):
            cfg = load_config()
            self.assertFalse(cfg.oidc_enabled)

    def test_error_message_does_not_disclose_configured_secret_values(self):
        with patch.dict(
            os.environ,
            self._env(
                BAITQUEST_OIDC_GOOGLE_CLIENT_SECRET=self.SECRET,
                BAITQUEST_OIDC_GOOGLE_REDIRECT_URI=self.REDIRECT,
                BAITQUEST_SESSION_SECRET=self.SESSION_SECRET,
            ),
            clear=True,
        ):
            with self.assertRaises(ConfigurationError) as ctx:
                load_config()
            message = str(ctx.exception)
            self.assertNotIn(self.SECRET, message)
            self.assertNotIn(self.SESSION_SECRET, message)


if __name__ == "__main__":
    unittest.main()
