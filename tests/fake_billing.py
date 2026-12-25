"""The billing service, played by the tests at the HTTP boundary. It keeps holds the way billing_api/store.py does."""

from __future__ import annotations

import asyncio
import json
import threading

import httpx

from backend.billing import BillingClient

URL, KEY = "https://billing.example", "service-key-secret-" + "k" * 20
TOKEN = "eyJhbGciOiJIUzI1NiJ9.token-secret.signature-secret"


class FakeBilling:
    """`calls` is every request that arrived: (method, path, body). `on_hold` runs while a hold is on its way."""

    def __init__(self, balance: int = 15, price: int = 3, server_run: str = "server-run-1"):
        self.balance, self.price = balance, price
        self.calls: list[tuple[str, str, dict]] = []
        self.holds: dict[str, dict] = {}
        self.usage: list[dict] = []
        self.answers: dict[str, httpx.Response | Exception | list] = {}
        self.slow: dict[str, float] = {}
        self.on_hold = None
        self.after_hold = None
        self.lock = threading.Lock()
        self.client = BillingClient(URL, KEY, server_run, httpx.MockTransport(self._answer))

    def names(self) -> list[str]:
        """The calls as 'hold', 'settle result', 'release not_started', 'lost' or 'usage choice_run'."""
        return [" ".join(filter(None, (path.rsplit("/", 1)[1] if method == "POST" else "hold", body.get("reason") or body.get("kind"))))
                for method, path, body in self.calls]

    def ending(self, job_id: str) -> tuple[str, str | None] | None:
        hold = self.holds.get(job_id)
        return (hold["state"], hold["reason"]) if hold else None

    async def _answer(self, request: httpx.Request) -> httpx.Response:
        assert request.headers["x-service-key"] == KEY and str(request.url).startswith(URL + "/v1/")
        assert request.headers["content-type"] == "application/json"
        path, body = request.url.path, json.loads(request.content)
        kind = "hold" if request.method == "PUT" else path.rsplit("/", 1)[1]
        with self.lock:
            self.calls.append((request.method, path, body))
        if kind == "hold" and self.on_hold:
            self.on_hold()
        if self.slow.get(kind):
            try:
                await asyncio.sleep(self.slow[kind])
            except asyncio.CancelledError:
                # Nobody waits for the answer any more, and the real service does the work all the same.
                self._work(kind, path, body)
                raise
        answer = self.answers.get(kind)
        if isinstance(answer, list):
            answer = answer.pop(0) if answer else None
        if isinstance(answer, Exception):
            raise answer
        if answer is not None:
            return answer
        done = self._work(kind, path, body)
        if kind == "hold" and self.after_hold:
            self.after_hold()
        return done

    def _work(self, kind: str, path: str, body: dict) -> httpx.Response:
        with self.lock:
            return getattr(self, "_" + kind)(path.split("/")[3] if path.startswith("/v1/holds/") else "", body)

    def _hold(self, job_id: str, body: dict) -> httpx.Response:
        assert set(body) == {"token", "serverRun"} and body["token"] == TOKEN
        known = self.holds.get(job_id)
        if known and known["state"] != "open":
            return httpx.Response(409, json={"code": "hold_closed"})
        if not known:
            if self.balance < self.price:
                return httpx.Response(402, json={"code": "insufficient_credits", "balance": self.balance})
            self.balance -= self.price
            self.holds[job_id] = {"state": "open", "reason": None, "credits": self.price, "serverRun": body["serverRun"], "usage": None}
        return httpx.Response(200, json={"state": "open", "credits": self.price, "balance": self.balance})

    def _close(self, job_id: str, state: str, body: dict) -> httpx.Response:
        assert set(body) == {"reason", "usage"} and set(body["usage"]) == {"calls", "promptTokens", "completionTokens"}
        hold = self.holds.get(job_id)
        if hold is None:
            if state == "settled":
                return httpx.Response(200, json={"state": "unknown", "credits": 0})
            hold = self.holds[job_id] = {"state": "open", "reason": None, "credits": 0, "serverRun": None, "usage": None}
        if hold["state"] == "open":
            hold |= {"state": state, "reason": body["reason"], "usage": body["usage"]}
            if state == "released":
                self.balance += hold["credits"]
        return httpx.Response(200, json={"state": hold["state"], "credits": hold["credits"]})

    def _settle(self, job_id: str, body: dict) -> httpx.Response:
        assert body["reason"] in ("result", "choices", "user_cancel")
        return self._close(job_id, "settled", body)

    def _release(self, job_id: str, body: dict) -> httpx.Response:
        assert body["reason"] in ("system", "not_started")
        return self._close(job_id, "released", body)

    def _lost(self, job_id: str, body: dict) -> httpx.Response:
        assert set(body) == {"serverRun"}
        hold = self.holds.get(job_id)
        if hold is None:
            return httpx.Response(200, json={"state": "unknown", "returned": 0})
        gives_back = hold["state"] == "open" or (hold["state"] == "settled" and hold["reason"] != "user_cancel" and hold["serverRun"] != body["serverRun"])
        if not gives_back:
            return httpx.Response(200, json={"state": hold["state"], "returned": 0})
        hold |= {"state": "released", "reason": "result_lost"}
        self.balance += hold["credits"]
        return httpx.Response(200, json={"state": "released", "returned": hold["credits"]})

    def _usage(self, _: str, body: dict) -> httpx.Response:
        assert set(body) == {"kind", "usage"} and body["kind"] in ("choice_run", "choice_retry", "free_run")
        self.usage.append(body)
        return httpx.Response(204)
