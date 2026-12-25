"""Sign-in with Google: what we ask for, and the check of what comes back.

The scope is "openid email" and nothing more, so Google never sends a name or a photo. The same check of a token that Google
signed is used for the cleanup job of Cloud Scheduler.
"""
from __future__ import annotations

import base64
from collections.abc import Callable
from datetime import datetime, timedelta
import hashlib
import logging
import re
import threading
from typing import Any
from urllib.parse import urlencode

import httpx
import jwt

from .accounts import GOOGLE, Identity, google_owns
from .mail import read_address

SIGN_IN_PAGE = "https://accounts.google.com/o/oauth2/v2/auth"
TOKENS = "https://oauth2.googleapis.com/token"
KEYS = "https://www.googleapis.com/oauth2/v3/certs"
ISSUERS = ("https://accounts.google.com", "accounts.google.com")
SCOPE = "openid email"
KEEP_KEYS = timedelta(hours=1)
ASK_AGAIN_AFTER = timedelta(minutes=1)
WAIT_FOR_KEYS = 2
CLOCK_DIFFERENCE = timedelta(minutes=5)
MAX_TOKEN = 10_000
ERROR_WORD = re.compile(r"[a-z_]{1,40}")
LOG = logging.getLogger("billing_api")


class GoogleUnavailable(Exception):
    """Google did not answer as it should, or refused us. That is nothing the person can change."""


class GoogleRefusedUs(GoogleUnavailable):
    """The service itself is set up wrongly at Google. Trying again does not help; the owner has to look at the log."""


class TokenRefused(Exception):
    pass


class SignInRefused(Exception):
    pass


class GoogleTokens:
    def __init__(self, http: httpx.Client, clock: Callable[[], datetime]):
        self._http = http
        self._clock = clock
        self._lock = threading.Lock()
        self._keys: dict[str, jwt.PyJWK] = {}
        self._read_at: datetime | None = None

    def check(self, token: str, audience: str) -> dict[str, Any]:
        """The claims of a token that Google signed for `audience`. Raises TokenRefused or GoogleUnavailable."""
        if len(token) > MAX_TOKEN:
            raise TokenRefused
        try:
            key = self._key(jwt.get_unverified_header(token).get("kid"))
            # The times are checked below against our own clock: the library would ask the computer's.
            claims = jwt.decode(token, key, algorithms=["RS256"], audience=audience, issuer=ISSUERS, options={
                "require": ["iss", "aud", "sub", "exp", "iat"], "strict_aud": True,
                "verify_exp": False, "verify_iat": False, "verify_nbf": False})
        except jwt.PyJWTError:
            raise TokenRefused from None
        now, expires, made = self._clock(), claims["exp"], claims["iat"]
        if type(expires) is not int or type(made) is not int or expires <= now.timestamp() or made > (now + CLOCK_DIFFERENCE).timestamp():
            raise TokenRefused
        return claims

    def _key(self, kid: object) -> jwt.PyJWK:
        # One reads the keys and the others wait for it, but not long: while Google is slow they would block all other requests.
        if not self._lock.acquire(timeout=WAIT_FOR_KEYS):
            raise GoogleUnavailable
        try:
            now = self._clock()
            age = now - self._read_at if self._read_at else None
            if age is None or age >= KEEP_KEYS or (kid not in self._keys and age >= ASK_AGAIN_AFTER):
                self._keys = self._read_keys()
                self._read_at = now
            if not isinstance(kid, str) or kid not in self._keys:
                raise TokenRefused
            return self._keys[kid]
        finally:
            self._lock.release()

    def _read_keys(self) -> dict[str, jwt.PyJWK]:
        try:
            answer = self._http.get(KEYS)
            if answer.status_code != 200:
                raise GoogleUnavailable
            return {key["kid"]: jwt.PyJWK(key) for key in answer.json()["keys"] if key.get("kty") == "RSA" and key.get("use") == "sig"}
        except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError, jwt.PyJWTError):
            raise GoogleUnavailable from None


class GoogleSignIn:
    def __init__(self, client_id: str, client_secret: str, callback: str, tokens: GoogleTokens, http: httpx.Client):
        self._client_id = client_id
        self._client_secret = client_secret
        self._callback = callback
        self._tokens = tokens
        self._http = http

    def address(self, state: str, nonce: str, verifier: str, language: str) -> str:
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        return SIGN_IN_PAGE + "?" + urlencode({
            "client_id": self._client_id, "redirect_uri": self._callback, "response_type": "code", "scope": SCOPE, "state": state, "nonce": nonce,
            "code_challenge": challenge, "code_challenge_method": "S256", "prompt": "select_account", "hl": language})

    def identity(self, code: str, verifier: str, nonce: str) -> Identity:
        """Raises SignInRefused or GoogleUnavailable."""
        try:
            claims = self._tokens.check(self._exchange(code, verifier), self._client_id)
        except TokenRefused:
            raise SignInRefused from None
        subject, email = claims["sub"], claims.get("email")
        address = read_address(email) if isinstance(email, str) and email == email.strip() else None
        # An address that nobody has checked could be anybody's.
        if claims.get("nonce") != nonce or not isinstance(subject, str) or not subject or address is None or claims.get("email_verified") is not True:
            raise SignInRefused
        return Identity(GOOGLE, subject, address, google_owns(address, True, claims.get("hd")))

    def _exchange(self, code: str, verifier: str) -> str:
        form = {"grant_type": "authorization_code", "code": code, "code_verifier": verifier, "client_id": self._client_id,
                "client_secret": self._client_secret, "redirect_uri": self._callback}
        try:
            answer = self._http.post(TOKENS, data=form)
            body = answer.json()
            if answer.status_code == 400 and body["error"] == "invalid_grant":  # The code is old, used or somebody else's.
                raise SignInRefused
            if 400 <= answer.status_code < 500 and answer.status_code != 429:
                word = body["error"]
                # Google's own word for it, like invalid_client. Anything longer could hold what was sent.
                known = isinstance(word, str) and ERROR_WORD.fullmatch(word)
                LOG.warning("Google refuses our sign-in: %s", word if known else f"HTTP {answer.status_code}")
                raise GoogleRefusedUs
            if answer.status_code != 200 or not isinstance(body["id_token"], str):
                raise GoogleUnavailable
            return body["id_token"]
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            raise GoogleUnavailable from None
