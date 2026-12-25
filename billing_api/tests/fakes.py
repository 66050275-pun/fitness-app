"""Google and the mail server, played by the tests. No network."""
from __future__ import annotations

import base64
import hashlib
import json
from typing import Any
from urllib.parse import parse_qs, urlsplit

from cryptography.hazmat.primitives.asymmetric import rsa
import httpx
import jwt

CLIENT_ID = "client-1.apps.googleusercontent.com"
CLIENT_SECRET = "google-secret-for-tests"
BILLING = "https://billing.example"
CRON = "nutriai-billing-cron@demo.iam.gserviceaccount.com"


class FakeGoogle:
    """Signs ID tokens and answers at Google's addresses. `claims` and `says` change what comes back."""

    def __init__(self, clock: Any):
        self.clock = clock
        self.keys = {"key-1": rsa.generate_private_key(65537, 2048)}
        self.kid = "key-1"
        self.requests: list[httpx.Request] = []
        self.never_logged: list[str] = []
        self.claims: dict[str, Any] = {}
        self.says: httpx.Response | Exception | None = None
        self.nonce = ""
        self.challenge = ""
        self.http = httpx.Client(transport=httpx.MockTransport(self._answer))

    def token(self, **claims: Any) -> str:
        now = int(self.clock().timestamp())
        everything = {"iss": "https://accounts.google.com", "aud": CLIENT_ID, "sub": "google-1", "email": "ann@gmail.com", "email_verified": True,
                      "iat": now, "exp": now + 3600, "nonce": self.nonce, **self.claims, **claims}
        return jwt.encode({name: value for name, value in everything.items() if value is not None}, self.keys[self.kid],
                          algorithm="RS256", headers={"kid": self.kid})

    def agree(self, address: str) -> dict[str, str]:
        """The person agrees on Google's page. Returns what Google sends back to the service."""
        asked = {name: values[0] for name, values in parse_qs(urlsplit(address).query).items()}
        self.nonce, self.challenge = asked["nonce"], asked["code_challenge"]
        return {"state": asked["state"], "code": "auth-code-1", "scope": "openid email"}

    def _answer(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if request.url == "https://www.googleapis.com/oauth2/v3/certs":
            keys = [json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key())) | {"kid": kid, "use": "sig", "alg": "RS256"}
                    for kid, key in self.keys.items()]
            return httpx.Response(200, json={"keys": keys})
        assert request.url == "https://oauth2.googleapis.com/token"
        if isinstance(self.says, Exception):
            raise self.says
        if self.says is not None:
            return self.says
        form = {name: values[0] for name, values in parse_qs(request.content.decode()).items()}
        if (form.get("grant_type"), form.get("redirect_uri")) != ("authorization_code", f"{BILLING}/signin/google/callback"):
            return httpx.Response(400, json={"error": "redirect_uri_mismatch"})
        proof = base64.urlsafe_b64encode(hashlib.sha256(form["code_verifier"].encode()).digest()).decode().rstrip("=")
        if (form["client_id"], form["client_secret"], form["code"], proof) != (CLIENT_ID, CLIENT_SECRET, "auth-code-1", self.challenge):
            return httpx.Response(400, json={"error": "invalid_grant"})
        return httpx.Response(200, json={"access_token": "access-1", "id_token": self.token(), "token_type": "Bearer"})


class FakeMailer:
    def __init__(self) -> None:
        self.sent: list[tuple[str, str, str]] = []
        self.texts: list[str] = []
        self.trouble: Exception | None = None

    def send_code(self, address: str, code: str, language: str, text: str = "mail") -> None:
        if self.trouble:
            raise self.trouble
        self.sent.append((address, code, language))
        self.texts.append(text)
