"""Running a Firestore transaction until it is through, for everything that keeps documents here."""
from __future__ import annotations

from collections.abc import Callable
import random
import threading
import time
from typing import Any

from google.api_core.exceptions import Conflict, GoogleAPICallError, RetryError
from google.api_core.retry import Retry
from google.cloud import firestore

ATTEMPTS = 5


class StoreBusy(Exception):
    """Too many changes of the same documents at once. Nothing was changed."""


class Transactions:
    def __init__(self, client: firestore.Client, quick_seconds: float = 5):
        self.client = client
        # The AI backend waits 8 seconds and then asks again. The library would go on for a minute, and such requests pile up.
        self._quick_seconds = quick_seconds
        self._quick = {"retry": Retry(initial=0.1, maximum=1, timeout=quick_seconds), "timeout": quick_seconds}
        # Changes of the same documents wait for each other here, because Firestore gives up on some of them when many meet.
        # This only saves retries. Several server instances do not share it; the transactions keep them right.
        self._locks = [threading.Lock() for _ in range(64)]

    def _run(self, lock_name: str, work: Callable[[firestore.Transaction], Any]) -> Any:
        """Runs a transaction until it is through. `work` may run several times, so it changes nothing but its transaction."""
        lock = self._locks[hash(lock_name) % len(self._locks)]
        if not lock.acquire(timeout=self._quick_seconds):
            raise StoreBusy
        try:
            for attempt in range(ATTEMPTS):
                try:
                    return firestore.transactional(work)(self.client.transaction())
                except Conflict:  # Aborted while reading, or a document that somebody else created meanwhile
                    pass
                except ValueError as error:
                    # The library hides what happened in a ValueError: when its own attempts are used up, and when a
                    # transaction could not even begin.
                    reason = error.__cause__ or error.__context__
                    if isinstance(reason, (GoogleAPICallError, RetryError)) and not isinstance(reason, Conflict):
                        raise reason from None
                    if not isinstance(reason, Conflict):
                        raise
                time.sleep(random.uniform(0, 0.05 * 2 ** attempt))
        finally:
            lock.release()
        raise StoreBusy
