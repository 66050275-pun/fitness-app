"""Results of paid scans that wait for their page. Who paid and then lost the connection gets the result without paying again.

In memory only, and for 20 minutes. No photo, no billing token and no account: a result belongs to whoever has the key that
the app made for it, and here is only the hash of that.
"""

from __future__ import annotations

from collections import OrderedDict
from collections.abc import Callable
import hashlib
import hmac
import re
import threading
import time
from typing import Any
import uuid
import weakref

from .billing import ScanCharge

WAIT_SECONDS = 1200
MOST = 200
KNOWN_JOBS = 5000
TOKEN = re.compile(r"[A-Za-z0-9._~+/=-]{1,2048}")
RESUME_KEY = re.compile(r"[A-Za-z0-9_-]{22,128}")


def read_paid_request(value: Any) -> tuple[str, str] | None:
    """The billing token and the key for the result, or None when it is not exactly that."""
    if not isinstance(value, dict) or set(value) != {"token", "resumeKey"}:
        return None
    token, key = value["token"], value["resumeKey"]
    if not isinstance(token, str) or not TOKEN.fullmatch(token) or not isinstance(key, str) or not RESUME_KEY.fullmatch(key):
        return None
    return token, key


def _hash(key: str) -> bytes:
    return hashlib.sha256(key.encode()).digest()


class PaidScan:
    def __init__(self, job_id: str, resume_key: str, charge: ScanCharge, stop: Callable[[], None]):
        """`stop` is a method of the running job. It is not kept: the job has the photo."""
        self.job_id = job_id
        self.charge = charge
        self.state = "running"  # then "done" or "failed", and "gone" when the store has let it go
        self.payload: dict | None = None
        self.code = ""
        # What a pick, or the free run for missing nutrients, goes on from.
        self.choice: Any = None
        self.unfinished: Any = None
        self.ended_at: float | None = None
        self._key_hash = _hash(resume_key)
        self._stop = weakref.WeakMethod(stop)

    def belongs_to(self, resume_key: Any) -> bool:
        return isinstance(resume_key, str) and hmac.compare_digest(self._key_hash, _hash(resume_key))

    def stop(self) -> None:
        stop = self._stop()
        if stop is not None:
            stop()


class PaidScanStore:
    """One for the whole process, so that a result can move to a new browser session."""

    def __init__(self) -> None:
        # Names this memory. The billing service gives credits back for a lost result only when the name has changed.
        self.server_run = uuid.uuid4().hex
        self._lock = threading.Lock()
        self._scans: dict[str, PaidScan] = {}
        # Every job this process has worked on, also after its result is gone.
        self._known: OrderedDict[str, None] = OrderedDict()
        # Jobs that the billing service was asked about, because this process has no result of them.
        self._asked: OrderedDict[str, None] = OrderedDict()
        self._returned: OrderedDict[str, int] = OrderedDict()
        self._timer: threading.Timer | None = None

    def enter(self, scan: PaidScan) -> bool:
        """When its request arrives, before anything can happen to it. False when this job number was used before.

        One hold pays for one scan. A second scan with the same number must not even get a charge: its end would close the
        hold of the first one, which then costs nothing.
        """
        with self._lock:
            self._prune()
            if scan.job_id in self._known or scan.job_id in self._scans or scan.job_id in self._asked:
                return False
            self._remember(self._known, scan.job_id)
            if len(self._scans) >= MOST:
                # Those that nobody has paid for go first. Anybody can send such ones.
                ended = [other for other in self._scans.values() if other.ended_at is not None]
                self._drop(min(ended, key=lambda other: (other.state != "failed", other.ended_at)) if ended else next(iter(self._scans.values())))
            self._scans[scan.job_id] = scan
            return True

    # A scan that is not in here (any more) stays out: the user has canceled it or has its result, or it is the second one
    # with the same job number.

    def done(self, scan: PaidScan, payload: dict, choice: Any = None, unfinished: Any = None) -> None:
        with self._lock:
            if self._scans.get(scan.job_id) is scan:
                scan.state, scan.payload, scan.choice, scan.unfinished = "done", payload, choice, unfinished
                self._end(scan)

    def failed(self, scan: PaidScan, code: str) -> None:
        with self._lock:
            if self._scans.get(scan.job_id) is scan and scan.state == "running":
                scan.state, scan.code = "failed", code
                self._end(scan)

    def used_up(self, scan: PaidScan, micronutrients: dict) -> None:
        """The free run for missing nutrients is over, also for the kept result."""
        with self._lock:
            if self._scans.get(scan.job_id) is scan and scan.payload is not None:
                scan.payload = {**{name: value for name, value in scan.payload.items() if name != "missingNutrients"}, "micronutrients": micronutrients}
                scan.unfinished = None

    def find(self, job_id: str, resume_key: Any) -> PaidScan | None:
        with self._lock:
            self._prune()
            scan = self._scans.get(job_id)
            return scan if scan is not None and scan.belongs_to(resume_key) else None

    def read(self, scan: PaidScan) -> tuple[str, dict | None, Any, Any]:
        """State, payload, choice and unfinished in one step: another session can finish the scan or let it go meanwhile."""
        with self._lock:
            return scan.state, scan.payload, scan.choice, scan.unfinished

    def ask(self, job_id: str) -> bool:
        """Before the billing service hears that a job is lost. Its answer closes the hold, so no scan may use the number after
        that. False when this process has the job after all."""
        with self._lock:
            if job_id in self._known or job_id in self._scans:
                return False
            self._remember(self._asked, job_id)
            return True

    def knows(self, job_id: str) -> bool:
        with self._lock:
            return job_id in self._known

    def forget(self, scan: PaidScan) -> None:
        with self._lock:
            if self._scans.get(scan.job_id) is scan:
                self._drop(scan)

    def returned(self, job_id: str) -> int | None:
        """What the billing service has said about a job that was lost, so that it is asked once."""
        with self._lock:
            return self._returned.get(job_id)

    def note_returned(self, job_id: str, credits: int) -> None:
        with self._lock:
            self._returned[job_id] = credits
            while len(self._returned) > MOST:
                self._returned.popitem(last=False)

    def close(self) -> None:
        with self._lock:
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None

    def _end(self, scan: PaidScan) -> None:
        scan.ended_at = time.monotonic()
        self._watch()

    def _drop(self, scan: PaidScan) -> None:
        """Browser sessions still point to the scan, to say what it has cost. Its answer goes now."""
        del self._scans[scan.job_id]
        scan.state, scan.payload, scan.choice, scan.unfinished = "gone", None, None, None

    def _prune(self) -> None:
        now = time.monotonic()
        for scan in list(self._scans.values()):
            if scan.ended_at is not None and now - scan.ended_at > WAIT_SECONDS:
                self._drop(scan)

    @staticmethod
    def _remember(numbers: OrderedDict[str, None], job_id: str) -> None:
        numbers[job_id] = None
        while len(numbers) > KNOWN_JOBS:
            numbers.popitem(last=False)

    def _watch(self) -> None:
        """Results go after their time also when nobody comes back and asks."""
        ends = [scan.ended_at for scan in self._scans.values() if scan.ended_at is not None]
        if self._timer is not None or not ends:
            return
        self._timer = threading.Timer(max(0.0, min(ends) + WAIT_SECONDS - time.monotonic()) + 0.01, self._look)
        self._timer.name, self._timer.daemon = "nutriai-paid-scans", True
        try:
            self._timer.start()
        except RuntimeError:
            self._timer = None  # The host has no thread to spare. The next visitor cleans up.

    def _look(self) -> None:
        with self._lock:
            self._timer = None
            self._prune()
            self._watch()


# One for the process. Not in st.cache_resource: any visitor's browser can empty that for everybody, and then the billing service
# would give credits back for results that people have.
STORE = PaidScanStore()
