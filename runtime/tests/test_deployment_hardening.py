"""Static assertions on the hardened deployment configuration (BQ-R3.1).

These tests guard the deployment contract that cannot be exercised from inside
the Python process: the container must drop to UID 10001, the internal runtime
port must stay unpublished, the reverse proxy must keep emitting security
headers while remaining reachable over raw IP, and no secret may be committed.
"""
from __future__ import annotations

import re
import subprocess
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]

# Skip the entire module when running inside the container — Dockerfile,
# docker-compose.yml, .gitignore etc. are excluded by .dockerignore.
_REPO_FILES_AVAILABLE = (REPO_ROOT / "Dockerfile").exists()

APP_UID = "10001"
APP_GID = "10001"
APP_USER = "appuser"


def read(relative: str) -> str:
    return (REPO_ROOT / relative).read_text(encoding="utf-8")


@unittest.skipUnless(_REPO_FILES_AVAILABLE, "repo meta-files absent (container)")
class DockerfileNonRootTests(unittest.TestCase):
    """Scope A — non-root Docker execution."""

    def setUp(self):
        self.dockerfile = read("Dockerfile")

    def test_dedicated_group_and_user_created_with_uid_10001(self):
        self.assertRegex(self.dockerfile, rf"groupadd\s+-g\s+{APP_UID}\s+appgroup")
        self.assertRegex(
            self.dockerfile,
            rf"useradd\s+-u\s+{APP_UID}\s+-g\s+appgroup\b.*\b{APP_USER}\b",
        )

    def test_container_switches_to_the_non_root_user(self):
        self.assertRegex(self.dockerfile, rf"(?m)^USER\s+{APP_USER}(:appgroup)?\s*$")

    def test_user_directive_is_the_last_privilege_change(self):
        """No instruction may re-escalate to root after the USER switch."""
        lines = [l.strip() for l in self.dockerfile.splitlines()]
        user_index = next(i for i, l in enumerate(lines) if l.startswith("USER "))
        after = [l for l in lines[user_index + 1:] if l.startswith(("USER ", "RUN "))]
        self.assertEqual(
            after, [], f"privileged instructions found after USER switch: {after}"
        )

    def test_data_and_backup_directories_are_owned_by_the_app_user(self):
        self.assertIn("/app/runtime/data/backups", self.dockerfile)
        self.assertRegex(self.dockerfile, r"chown\s+-R\s+appuser:appgroup\s+/app")

    def test_only_the_internal_runtime_port_is_exposed(self):
        self.assertRegex(self.dockerfile, r"(?m)^EXPOSE\s+8000\s*$")
        self.assertNotIn("EXPOSE 8080", self.dockerfile)


@unittest.skipUnless(_REPO_FILES_AVAILABLE, "repo meta-files absent (container)")
class ComposeHardeningTests(unittest.TestCase):
    """Scope A/B/D — compose-level privilege, secret and port posture."""

    def setUp(self):
        self.compose = read("docker-compose.yml")

    def test_runtime_service_pins_uid_and_gid_10001(self):
        self.assertIn(f'user: "{APP_UID}:{APP_GID}"', self.compose)

    def test_no_new_privileges_is_set(self):
        self.assertIn("no-new-privileges:true", self.compose)

    def test_internal_runtime_port_is_not_published_to_the_host(self):
        self.assertNotRegex(
            self.compose,
            r"(?m)^\s*-\s*\"?\d+:8000\"?\s*$",
            "runtime port 8000 must stay internal to the compose network",
        )
        self.assertIn("expose:", self.compose)

    def test_port_8080_not_published_after_gateway_migration(self):
        """The standalone Caddy on port 8080 was retired; no port 8080 mapping should exist.

        Public ingress is now via the shared gateway at https://play.baitcheck.io/.
        """
        self.assertNotIn('- "8080:8080"', self.compose,
            "Port 8080 was retired when ingress moved to the shared gateway")

    def test_secrets_are_externalised_not_literal(self):
        """Every BAITQUEST_* value must come from the environment, not be baked in."""
        for match in re.finditer(r"- (BAITQUEST_[A-Z_]+)=(.*)", self.compose):
            name, value = match.group(1), match.group(2).strip()
            self.assertTrue(
                value.startswith("${"),
                f"{name} must be supplied via environment interpolation, got {value!r}",
            )

    def test_operator_key_has_no_production_value_committed(self):
        self.assertIn(
            "BAITQUEST_OPERATOR_API_KEY=${BAITQUEST_OPERATOR_API_KEY:-dev-operator-key-insecure}",
            self.compose,
        )

    def test_named_data_volume_is_declared_for_persistence(self):
        self.assertIn("baitquest-data:/app/runtime/data", self.compose)
        self.assertRegex(self.compose, r"(?m)^\s+baitquest-data:\s*$")

    def test_mission_packages_are_mounted_read_only(self):
        self.assertIn("./examples/missions:/app/examples/missions:ro", self.compose)

    def test_runtime_declares_a_healthcheck(self):
        self.assertIn("healthcheck:", self.compose)
        self.assertIn("/health", self.compose)


@unittest.skipUnless(_REPO_FILES_AVAILABLE, "repo meta-files absent (container)")
class CaddyConfigurationTests(unittest.TestCase):
    """Scope D — reverse proxy configuration for current and future deployment."""

    def setUp(self):
        self.caddyfile = read("deploy/Caddyfile")
        self.production = read("deploy/Caddyfile.production")

    def test_current_site_binds_port_8080_for_raw_ip_access(self):
        self.assertIn("{$BAITQUEST_DOMAIN::8080}", self.caddyfile)

    def test_current_config_does_not_activate_tls_or_force_https(self):
        self.assertNotIn("tls ", self.caddyfile)
        self.assertNotIn("redir", self.caddyfile)
        self.assertNotIn(
            "Strict-Transport-Security",
            self.caddyfile,
            "HSTS must not be sent over plain HTTP on the raw-IP deployment",
        )

    def test_current_config_sets_security_headers(self):
        for header in (
            'X-Content-Type-Options "nosniff"',
            'X-Frame-Options "DENY"',
            'Referrer-Policy "strict-origin-when-cross-origin"',
            "Content-Security-Policy",
            "Permissions-Policy",
        ):
            self.assertIn(header, self.caddyfile)

    def test_server_banner_is_suppressed(self):
        self.assertIn("-Server", self.caddyfile)

    def test_proxies_to_the_internal_runtime_service(self):
        self.assertIn("reverse_proxy runtime:8000", self.caddyfile)

    def test_forwarding_headers_are_set(self):
        for directive in (
            "header_up Host {host}",
            "header_up X-Real-IP {remote_host}",
            "header_up X-Forwarded-For {remote_host}",
            "header_up X-Forwarded-Proto {scheme}",
        ):
            self.assertIn(directive, self.caddyfile)

    def test_production_template_is_fqdn_driven_and_adds_hsts(self):
        self.assertIn("{$BAITQUEST_DOMAIN}", self.production)
        self.assertNotIn("{$BAITQUEST_DOMAIN::8080}", self.production)
        self.assertIn("Strict-Transport-Security", self.production)

    def test_production_template_keeps_the_same_proxy_target(self):
        self.assertIn("reverse_proxy runtime:8000", self.production)


@unittest.skipUnless(_REPO_FILES_AVAILABLE, "repo meta-files absent (container)")
class SecretHygieneTests(unittest.TestCase):
    """Scope B — no production secret may reach version control."""

    def test_env_example_documents_every_required_variable(self):
        env_example = read(".env.example")
        for name in (
            "BAITQUEST_ENV",
            "BAITQUEST_OPERATOR_API_KEY",
            "BAITQUEST_DB_PATH",
            "BAITQUEST_BACKUP_DIR",
            "BAITQUEST_LOG_LEVEL",
            "BAITQUEST_DOMAIN",
        ):
            self.assertIn(name, env_example)

    def test_env_example_ships_only_an_obvious_placeholder_key(self):
        env_example = read(".env.example")
        match = re.search(r"(?m)^BAITQUEST_OPERATOR_API_KEY=(.*)$", env_example)
        self.assertIsNotNone(match)
        self.assertEqual(match.group(1).strip(), "dev-operator-key-insecure")

    def test_gitignore_excludes_env_files_and_databases(self):
        gitignore = read(".gitignore")
        for pattern in (".env", "*.db", "*.db-wal", "*.db-shm", "runtime/data/"):
            self.assertIn(pattern, gitignore)

    def test_env_file_is_not_tracked_by_git(self):
        tracked = subprocess.run(
            ["git", "ls-files", "--error-unmatch", ".env"],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(
            tracked.returncode, 0, ".env is tracked by git and must be removed from the index"
        )


@unittest.skipUnless(_REPO_FILES_AVAILABLE, "repo meta-files absent (container)")
class DockerIgnoreTests(unittest.TestCase):
    """Scope B — runtime data and secrets must never enter the image layers."""

    def setUp(self):
        self.dockerignore = read(".dockerignore")
        self.patterns = {
            line.strip()
            for line in self.dockerignore.splitlines()
            if line.strip() and not line.strip().startswith("#")
        }

    def test_local_database_and_runtime_data_are_excluded(self):
        self.assertIn("runtime/data/", self.patterns)

    def test_database_files_are_excluded_recursively(self):
        for pattern in ("**/*.db", "**/*.db-wal", "**/*.db-shm"):
            self.assertIn(
                pattern,
                self.patterns,
                "database patterns must use '**/' because Docker ignore rules "
                "are not implicitly recursive",
            )

    def test_env_files_are_excluded_but_the_template_is_kept(self):
        self.assertIn(".env", self.patterns)
        self.assertIn("**/.env", self.patterns)
        self.assertIn("!.env.example", self.patterns)

    def test_bytecode_and_virtualenvs_are_excluded_recursively(self):
        for pattern in ("**/__pycache__", "**/*.py[cod]", ".venv/"):
            self.assertIn(pattern, self.patterns)

    def test_git_metadata_is_excluded(self):
        self.assertIn(".git/", self.patterns)


@unittest.skipUnless(_REPO_FILES_AVAILABLE, "repo meta-files absent (container)")
class CaddyRestrictionOrderTests(unittest.TestCase):
    """AEG-398: structural ordering tests for the operator/admin restriction.

    Text-search tests confirm a line is present; these tests confirm that the
    restriction is effective — the reject handler appears before the proxy,
    so there is no code path where an admin request reaches the upstream from
    an untrusted source.
    """

    def setUp(self):
        import re
        self.re = re
        self.caddyfile = read("deploy/Caddyfile")

    def _offset(self, pattern):
        """Return the character offset of the first match, or -1."""
        m = self.re.search(pattern, self.caddyfile)
        return m.start() if m else -1

    def test_operator_matcher_defined_before_respond_directive(self):
        matcher_pos = self._offset(r"@operator\s+path\b")
        respond_pos = self._offset(r"respond\s+@operator\s+404")
        self.assertNotEqual(matcher_pos, -1, "@operator matcher not found")
        self.assertNotEqual(respond_pos, -1, "respond @operator 404 not found")
        self.assertLess(
            matcher_pos,
            respond_pos,
            "@operator matcher must be defined before the respond directive",
        )

    def test_operator_restriction_before_reverse_proxy(self):
        """respond @operator 404 must appear before reverse_proxy runtime:8000.

        A proxy directive appearing first would route admin requests to the
        upstream before the restriction has a chance to refuse them.
        """
        respond_pos = self._offset(r"respond\s+@operator\s+404")
        proxy_pos = self._offset(r"reverse_proxy\s+runtime:8000")
        self.assertNotEqual(respond_pos, -1, "respond @operator 404 not found")
        self.assertNotEqual(proxy_pos, -1, "reverse_proxy runtime:8000 not found")
        self.assertLess(
            respond_pos,
            proxy_pos,
            "respond @operator 404 must precede reverse_proxy runtime:8000 "
            f"(restriction at offset {respond_pos}, proxy at {proxy_pos})",
        )

    def test_no_unconditional_proxy_before_operator_restriction(self):
        """No unconditional reverse_proxy may appear before the @operator restriction.

        An unconditional proxy at the top of the block would route all requests
        to the upstream, making the restriction dead code.
        """
        respond_pos = self._offset(r"respond\s+@operator\s+404")
        self.assertNotEqual(respond_pos, -1, "respond @operator 404 not found")
        before_restriction = self.caddyfile[:respond_pos]
        unconditional = self.re.search(
            r"^\s*reverse_proxy\b",
            before_restriction,
            self.re.MULTILINE,
        )
        self.assertIsNone(
            unconditional,
            "Unconditional reverse_proxy found before the operator restriction — "
            "this would bypass the 404 for admin paths",
        )

    def test_restriction_returns_404_not_401_or_403(self):
        """Restriction must return 404 to avoid confirming route existence."""
        m = self.re.search(r"respond\s+@operator\s+(\d+)", self.caddyfile)
        self.assertIsNotNone(m, "respond @operator not found")
        status = int(m.group(1))
        self.assertEqual(status, 404, f"Expected 404, got {status}")


if __name__ == "__main__":
    unittest.main()
