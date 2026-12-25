"""The billing service, seen from the scan server: hold credits for one scan, and say how it ended.

The service gets a random job number, the credits and what the AI has cost us in tokens. Never a photo, a dish or an answer.
Rules: docs/PAYMENT_AND_CREDIT_PLAN.md, Section 3. How a scan uses this: docs/FOOD_SCAN_BACKEND.md, "Scans that use credits".
"""

from __future__ import annotations

import asyncio
import json
import logging
import threading
import time
from typing import Any

import httpx

from .maxplus import AnalysisError, new_usage

logger = logging.getLogger(__name__)
ANSWER_SECONDS = 8
MAX_ANSWER_BYTES = 16 * 1024
# The service gives back a hold that nobody has closed after 10 minutes. From then on there is nothing left to say.
TELL_SECONDS = 8 * 60
LONGEST_PAUSE = 60
# With these the service has looked at the request and holds nothing for it.
CLEAR_NO = {400, 401, 402, 409, 429}


class BillingClient:
    def __init__(self, url: str, key: str, server_run: str, transport: httpx.AsyncBaseTransport | None = None):
        """`server_run` names the memory that the results are in: another one means that they are lost. `transport` is for tests."""
        self._url = url
        self._key = key
        self._server_run = server_run
        self._transport = transport

    async def hold(self, job_id: str, token: str) -> tuple[int, Any]:
        """The HTTP status and the answer. Status 0: there was none that can be read, and nobody knows what happened."""
        return await self._ask("PUT", f"/v1/holds/{job_id}", {"token": token, "serverRun": self._server_run})

    def close(self, job_id: str, how: str, reason: str, usage: dict[str, int]) -> bool:
        """`how` is "settle" or "release". Repeating it changes nothing. True when the service knows it now."""
        status, answer = asyncio.run(self._ask("POST", f"/v1/holds/{job_id}/{how}", {"reason": reason, "usage": usage}))
        return status == 200 and isinstance(answer, dict)

    def lost(self, job_id: str) -> int | None:
        """We have no result for this job. Returns the credits that came back because of that, or None without an answer."""
        status, answer = asyncio.run(self._ask("POST", f"/v1/holds/{job_id}/lost", {"serverRun": self._server_run}))
        returned = answer.get("returned") if status == 200 and isinstance(answer, dict) else None
        if returned == 0 and answer.get("state") == "released":
            # They came back before, perhaps for a question whose answer was too late. The answer to a release still has the
            # number, and it changes nothing any more.
            status, answer = asyncio.run(self._ask("POST", f"/v1/holds/{job_id}/release", {"reason": "system", "usage": new_usage()}))
            returned = answer.get("credits") if status == 200 and isinstance(answer, dict) else None
        return returned if type(returned) is int and returned >= 0 else None

    def report_usage(self, kind: str, usage: dict[str, int]) -> None:
        """What a run without credits has cost us. For the owner's statistics only, so nobody waits for it or repeats it."""
        if usage["calls"]:
            asyncio.run(self._ask("POST", "/v1/usage", {"kind": kind, "usage": usage}))

    async def _ask(self, method: str, path: str, body: dict) -> tuple[int, Any]:
        async def ask() -> tuple[int, Any]:
            async with httpx.AsyncClient(timeout=ANSWER_SECONDS, follow_redirects=False, transport=self._transport) as client:
                async with client.stream(method, self._url + path, headers={"X-Service-Key": self._key}, json=body) as response:
                    content = bytearray()
                    async for chunk in response.aiter_bytes():
                        content.extend(chunk)
                        if len(content) > MAX_ANSWER_BYTES:
                            return 0, None
                    return response.status_code, json.loads(content) if content else None

        try:
            # The limits of httpx are for each step. This one is for everything together.
            return await asyncio.wait_for(ask(), ANSWER_SECONDS)
        except Exception:
            return 0, None


class ScanCharge:
    """The credits of one scan. This is the only place that decides what it costs.

    The page, a cancel and the scan itself speak to it from different threads. Whatever comes first counts.
    """

    def __init__(self, client: BillingClient, job_id: str):
        self.job_id = job_id
        self.price = 0
        self.started = False
        # Filled while the AI works, and sent along at the end.
        self.usage = new_usage()
        self._client = client
        self._lock = threading.Lock()
        self._first: str | None = None  # "result", "choices", "failure" or "cancel"
        self._may_be_held = False
        self._begun = time.monotonic()
        self._decided = False
        self._ending: tuple[str, str] | None = None
        self._pause = 0.0

    async def hold(self, token: str) -> None:
        """Raises AnalysisError with insufficient_credits, account_required or billing_unavailable. The token is not kept."""
        self._begun = time.monotonic()
        # Until there is an answer. A request that was cut off may still arrive.
        self._may_be_held = True
        status, answer = await self._client.hold(self.job_id, token)
        code = answer.get("code") if isinstance(answer, dict) else None
        if status == 200 and isinstance(answer, dict) and answer.get("state") == "open" and type(answer.get("credits")) is int and answer["credits"] > 0:
            self.price = answer["credits"]
            return
        self._may_be_held = status not in CLEAR_NO
        if (status, code) == (402, "insufficient_credits"):
            raise AnalysisError("insufficient_credits")
        if (status, code) == (401, "token_invalid"):
            raise AnalysisError("account_required")
        if (status, code) == (401, "service_key_invalid"):
            logger.warning("Credits: the billing service refuses our key. Check BILLING_SERVICE_KEY")
        else:
            logger.warning("Credits: no hold, so no scan: %s", f"HTTP {status}" if status else "the billing service gave no answer that can be read")
        raise AnalysisError("billing_unavailable")

    def mark_started(self) -> bool:
        """Right before the photo goes to the AI. From here on a cancel costs the full price. False: it was canceled before."""
        with self._lock:
            self.started = self._first is None and not self._decided
            return self.started

    def note_result(self, kind: str) -> bool:
        """`kind` is "result" or "choices". False: the user has canceled before, and gets nothing any more."""
        with self._lock:
            return self._note(kind)

    def note_failure(self) -> None:
        with self._lock:
            self._note("failure")

    def note_user_cancel(self) -> None:
        with self._lock:
            self._note("cancel")

    def _note(self, event: str) -> bool:
        if self._first is None and not self._decided:
            self._first = event
        return self._first == event

    @property
    def credits_used(self) -> int:
        """What the scan costs as far as it is known now. Final after a cancel, a failure or a result."""
        with self._lock:
            return self.price if self._cost() else 0

    def _cost(self) -> bool:
        return self._first in ("result", "choices") or (self.started and self._first == "cancel")

    def close(self, keep_trying: bool = True) -> bool:
        """After the scan, on its own thread: tells the service how it ended, again and again until it answers.

        With `keep_trying` False only once, for a caller with other work to do before it comes back. True when all is told.
        """
        with self._lock:
            if not self._decided:
                self._decided = True
                if self._cost():
                    self._ending = ("settle", "user_cancel" if self._first == "cancel" else str(self._first))
                elif self.started:
                    self._ending = ("release", "system")
                # Without a hold there is nothing to give back. Only a user who canceled was told that it costs nothing, so for
                # them the job is closed for good.
                elif self._may_be_held or self._first == "cancel":
                    self._ending = ("release", "not_started")
        while self._ending is not None:
            if self._pause:
                if time.monotonic() + self._pause - self._begun > TELL_SECONDS:
                    logger.warning("Credits: a scan could not be closed within %d minutes. The billing service gives its credits back", TELL_SECONDS // 60)
                    return False
                time.sleep(self._pause)
            self._pause = min(self._pause * 2, LONGEST_PAUSE) or 0.5
            if self._client.close(self.job_id, *self._ending, self.usage):
                self._ending = None
            elif not keep_trying:
                return False
        return True
