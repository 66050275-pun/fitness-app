"""Somebody with the app in one tab and this service's pages in another."""
from __future__ import annotations

import base64
import re
import secrets
from typing import Any

from billing_api.accounts import link_of
from billing_api.tests.conftest import APP
from billing_api.tests.fakes import FakeGoogle, FakeMailer


class Person:
    def __init__(self, http: Any, google: FakeGoogle, mailer: FakeMailer):
        self.http, self.google, self.mailer = http, google, mailer
        self.session = ""

    def new_secret(self) -> str:
        self.secret = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
        self.google.never_logged.append(self.secret)
        return link_of(self.secret)

    def google_code(self, **claims: Any) -> str:
        """Presses "Sign in with Google" in the app, agrees at Google and reads the code on the page."""
        self.google.claims = claims
        start = self.http.get("/signin/google", params={"link": self.new_secret(), "lang": "en"})
        page = self.http.get("/signin/google/callback", params=self.google.agree(start.headers["location"]))
        assert page.status_code == 200, page.text
        return re.search(r">([0-9]{6})<", page.text)[1]

    def email_code(self, email: str = "ann@gmail.com") -> str:
        assert self.post("/v1/links/email", link=self.new_secret(), email=email, language="en").status_code == 202
        return self.mailer.sent[-1][1]

    def complete(self, code: str) -> Any:
        return self.post("/v1/links/complete", secret=self.secret, code=code)

    def sign_in(self, **claims: Any) -> dict[str, Any]:
        answer = self.complete(self.google_code(**claims))
        assert answer.status_code == 200, answer.text
        self.session = answer.json()["session"]
        return answer.json()

    def get(self, path: str, **params: Any) -> Any:
        return self.http.get(path, params=params, headers=self._headers())

    def post(self, path: str, **body: Any) -> Any:
        return self.http.post(path, json=body, headers=self._headers())

    def _headers(self) -> dict[str, str]:
        return {"Origin": APP, **({"Authorization": f"Bearer {self.session}"} if self.session else {})}
