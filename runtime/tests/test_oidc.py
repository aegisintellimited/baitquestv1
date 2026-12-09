"""Tests for Google OIDC client (BQ-R3.2 Phase 3)."""
from __future__ import annotations

import time
import unittest
import warnings
from unittest.mock import MagicMock, patch

# Suppress authlib deprecation warnings in tests
warnings.filterwarnings("ignore", category=DeprecationWarning)

from cryptography.hazmat.backends import default_backend
from cryptography.hazmat.primitives.asymmetric import rsa

with warnings.catch_warnings():
    warnings.simplefilter("ignore")
    from authlib.jose import JsonWebKey, jwt as authlib_jwt
    from authlib.jose.errors import JoseError

from runtime.oidc import GOOGLE_ISSUER, GoogleOIDCClient, OIDCError


def _generate_rsa_key(kid: str = "test-key-1"):
    private_key = rsa.generate_private_key(
        public_exponent=65537, key_size=2048, backend=default_backend()
    )
    private_jwk = JsonWebKey.import_key(private_key, {"kty": "RSA", "kid": kid})
    public_jwk = JsonWebKey.import_key(private_key.public_key(), {"kty": "RSA", "kid": kid})
    return private_jwk, public_jwk


def _make_id_token(
    private_jwk,
    client_id: str = "test-client-id",
    iss: str = GOOGLE_ISSUER,
    sub: str = "user-sub-123",
    email: str = "test@example.com",
    email_verified: bool = True,
    nonce: str = "test-nonce",
    exp_offset: int = 3600,
) -> str:
    header = {"alg": "RS256", "kid": "test-key-1"}
    payload = {
        "iss": iss,
        "aud": client_id,
        "sub": sub,
        "email": email,
        "email_verified": email_verified,
        "nonce": nonce,
        "exp": int(time.time()) + exp_offset,
        "iat": int(time.time()),
    }
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        return authlib_jwt.encode(header, payload, private_jwk).decode()


def _make_jwks_response(public_jwk):
    """Return a JWKS dict that GoogleOIDCClient.import_key_set can consume."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        return {"keys": [public_jwk.as_dict()]}


class GoogleOIDCClientTests(unittest.TestCase):

    def setUp(self):
        self.private_jwk, self.public_jwk = _generate_rsa_key()
        self.client_id = "test-client-id"
        self.oidc = GoogleOIDCClient(
            client_id=self.client_id,
            client_secret="test-secret",
            redirect_uri="https://example.com/auth/google/callback",
        )
        # Pre-populate JWKS cache with the test key
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            self.oidc._jwks_cache = JsonWebKey.import_key_set(_make_jwks_response(self.public_jwk))
        self.oidc._jwks_fetched_at = time.monotonic()

    def test_build_auth_url_includes_required_params(self):
        url = self.oidc.build_auth_url(state="state123", nonce="nonce456")
        self.assertIn("state=state123", url)
        self.assertIn("nonce=nonce456", url)
        self.assertIn("client_id=test-client-id", url)
        self.assertIn("openid", url)

    def test_validate_id_token_valid(self):
        token = _make_id_token(self.private_jwk, client_id=self.client_id, nonce="mynonce")
        claims = self.oidc.validate_id_token(token, nonce="mynonce")
        self.assertEqual(claims["sub"], "user-sub-123")
        self.assertEqual(claims["email"], "test@example.com")

    def test_validate_id_token_wrong_nonce_raises(self):
        token = _make_id_token(self.private_jwk, nonce="correct-nonce")
        with self.assertRaises(OIDCError) as ctx:
            self.oidc.validate_id_token(token, nonce="wrong-nonce")
        self.assertIn("nonce", str(ctx.exception).lower())

    def test_validate_id_token_wrong_audience_raises(self):
        token = _make_id_token(self.private_jwk, client_id="other-client", nonce="n1")
        with self.assertRaises(OIDCError) as ctx:
            self.oidc.validate_id_token(token, nonce="n1")
        self.assertIn("audience", str(ctx.exception).lower())

    def test_validate_id_token_wrong_issuer_raises(self):
        token = _make_id_token(self.private_jwk, iss="https://evil.com", nonce="n1")
        with self.assertRaises(OIDCError) as ctx:
            self.oidc.validate_id_token(token, nonce="n1")
        self.assertIn("issuer", str(ctx.exception).lower())

    def test_validate_id_token_expired_raises(self):
        token = _make_id_token(self.private_jwk, nonce="n1", exp_offset=-3600)
        with self.assertRaises(OIDCError):
            self.oidc.validate_id_token(token, nonce="n1")

    def test_validate_id_token_unverified_email_raises(self):
        token = _make_id_token(self.private_jwk, nonce="n1", email_verified=False)
        with self.assertRaises(OIDCError) as ctx:
            self.oidc.validate_id_token(token, nonce="n1")
        self.assertIn("email", str(ctx.exception).lower())

    def test_validate_id_token_missing_email_raises(self):
        token = _make_id_token(self.private_jwk, nonce="n1", email="")
        with self.assertRaises(OIDCError) as ctx:
            self.oidc.validate_id_token(token, nonce="n1")
        self.assertIn("email", str(ctx.exception).lower())

    def test_jwks_cache_used_when_fresh(self):
        token = _make_id_token(self.private_jwk, nonce="n1")
        with patch("httpx.get") as mock_get:
            self.oidc.validate_id_token(token, nonce="n1")
            mock_get.assert_not_called()

    def test_jwks_fetch_error_raises_oidc_error(self):
        self.oidc._jwks_fetched_at = 0.0  # expire cache
        self.oidc._jwks_cache = None
        mock_resp = MagicMock()
        mock_resp.raise_for_status.side_effect = Exception("Network error")
        with patch("httpx.get", return_value=mock_resp):
            with self.assertRaises(OIDCError) as ctx:
                self.oidc._get_jwks()
            self.assertIn("JWKS", str(ctx.exception))

    def test_exchange_code_returns_token_response(self):
        mock_resp = MagicMock()
        mock_resp.raise_for_status.return_value = None
        mock_resp.json.return_value = {"access_token": "at123", "id_token": "it456"}
        with patch("httpx.post", return_value=mock_resp) as mock_post:
            result = self.oidc.exchange_code("auth-code")
            self.assertEqual(result["id_token"], "it456")
            mock_post.assert_called_once()

    def test_exchange_code_network_error_raises_oidc_error(self):
        import httpx
        with patch("httpx.post", side_effect=httpx.HTTPError("timeout")):
            with self.assertRaises(OIDCError):
                self.oidc.exchange_code("code")

    def test_audience_as_list_accepted(self):
        """Google sometimes returns aud as a list."""
        header = {"alg": "RS256", "kid": "test-key-1"}
        payload = {
            "iss": GOOGLE_ISSUER,
            "aud": [self.client_id, "other-client"],
            "sub": "user-sub-list-aud",
            "email": "list@example.com",
            "email_verified": True,
            "nonce": "n-list",
            "exp": int(time.time()) + 3600,
            "iat": int(time.time()),
        }
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            token = authlib_jwt.encode(header, payload, self.private_jwk).decode()
        claims = self.oidc.validate_id_token(token, nonce="n-list")
        self.assertEqual(claims["sub"], "user-sub-list-aud")


    def _token_with(self, **payload_overrides) -> str:
        payload = {
            "iss": GOOGLE_ISSUER,
            "aud": self.client_id,
            "sub": "user-sub-azp",
            "email": "azp@example.com",
            "email_verified": True,
            "nonce": "n-azp",
            "exp": int(time.time()) + 3600,
            "iat": int(time.time()),
        }
        payload.update(payload_overrides)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            return authlib_jwt.encode(
                {"alg": "RS256", "kid": "test-key-1"}, payload, self.private_jwk
            ).decode()

    def test_matching_azp_accepted(self):
        token = self._token_with(azp=self.client_id)
        claims = self.oidc.validate_id_token(token, nonce="n-azp")
        self.assertEqual(claims["sub"], "user-sub-azp")

    def test_absent_azp_accepted(self):
        """azp is optional; its absence must not break validation."""
        claims = self.oidc.validate_id_token(self._token_with(), nonce="n-azp")
        self.assertEqual(claims["sub"], "user-sub-azp")

    def test_mismatched_azp_rejected(self):
        token = self._token_with(azp="attacker-client.apps.googleusercontent.com")
        with self.assertRaises(OIDCError) as ctx:
            self.oidc.validate_id_token(token, nonce="n-azp")
        self.assertIn("azp", str(ctx.exception).lower())

    def test_mismatched_azp_rejected_even_when_aud_list_contains_client(self):
        """Token minted for another client that lists us in aud must not pass."""
        token = self._token_with(
            aud=[self.client_id, "attacker-client"],
            azp="attacker-client",
        )
        with self.assertRaises(OIDCError) as ctx:
            self.oidc.validate_id_token(token, nonce="n-azp")
        self.assertIn("azp", str(ctx.exception).lower())


if __name__ == "__main__":
    unittest.main()
