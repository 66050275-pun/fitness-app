"""Results of paid scans that wait for their page to come back. No network."""

import gc
import threading
import time

import pytest

from fake_billing import FakeBilling

from backend import paid_scans as module
from backend.billing import ScanCharge
from backend.paid_scans import PaidScan, PaidScanStore, read_paid_request

KEY, OTHER_KEY = "resume-key-secret-1234567890", "resume-key-secret-0987654321"


class Work:
    def __init__(self):
        self.stopped = 0

    def stop(self):
        self.stopped += 1


@pytest.fixture
def clock(monkeypatch):
    class Time:
        now = 5000.0

        def monotonic(self):
            return self.now
    fake = Time()
    monkeypatch.setattr(module, "time", fake)
    return fake


@pytest.fixture
def store(clock):
    made = PaidScanStore()
    yield made
    made.close()


def scan(number=1, key=KEY):
    work = Work()
    made = PaidScan(f"job-{number}", key, ScanCharge(FakeBilling().client, f"job-{number}"), work.stop)
    made.work = work
    return made


# --- What the page sends along with a photo --------------------------------------------------------------------

def test_a_paid_request():
    assert read_paid_request({"token": "a.b-c_d", "resumeKey": KEY}) == ("a.b-c_d", KEY)


@pytest.mark.parametrize("value", [
    None, "x", [], {}, {"token": "a.b.c"}, {"resumeKey": KEY}, {"token": "a.b.c", "resumeKey": KEY, "price": 1}, {"token": "", "resumeKey": KEY},
    {"token": "a b", "resumeKey": KEY}, {"token": "a\r\nX: y", "resumeKey": KEY}, {"token": "x" * 2049, "resumeKey": KEY}, {"token": 5, "resumeKey": KEY},
    {"token": "a.b.c", "resumeKey": "short"}, {"token": "a.b.c", "resumeKey": "x" * 129}, {"token": "a.b.c", "resumeKey": KEY + "!"}, {"token": "a.b.c", "resumeKey": None}])
def test_something_else(value):
    assert read_paid_request(value) is None


# --- The store -------------------------------------------------------------------------------------------------

def test_a_scan_from_its_start_to_its_result(store):
    one = scan()
    assert store.enter(one) and store.find("job-1", KEY) is one and one.state == "running"
    store.done(one, {"foodName": "Rice"})
    assert (one.state, one.payload) == ("done", {"foodName": "Rice"})
    store.forget(one)
    assert store.find("job-1", KEY) is None and store.knows("job-1")


def test_only_with_its_key(store):
    store.enter(scan())
    for key in (OTHER_KEY, "", KEY[:-1], KEY + "a", None, 5):
        assert store.find("job-1", key) is None
    assert store.find("job-2", KEY) is None and not store.knows("job-2")


def test_the_key_is_not_kept(store):
    one = scan()
    store.enter(one)
    assert KEY not in repr(one) + repr(vars(one)) + repr(vars(store)) + repr(vars(one.charge))


def test_a_job_number_is_used_once(store):
    """One hold pays for one scan, also when two pages send the same request."""
    first, second = scan(), scan(key=OTHER_KEY)
    assert store.enter(first) and not store.enter(second)
    # The second one has no say about the first.
    store.failed(second, "request_invalid")
    store.done(second, {"foodName": "Other"})
    store.used_up(second, {})
    store.forget(second)
    assert store.find("job-1", KEY) is first and (first.state, first.payload) == ("running", None)
    store.forget(first)
    assert not store.enter(scan())


def test_a_scan_that_failed(store):
    one = scan()
    store.enter(one)
    store.failed(one, "provider_timeout")
    assert (one.state, one.code, one.payload) == ("failed", "provider_timeout", None)
    # The end comes once. The other one is the end of a job that nobody waits for any more.
    store.failed(one, "service_error")
    assert one.code == "provider_timeout"


def test_a_scan_that_nobody_wants_any_more_stays_gone(store):
    one = scan()
    store.enter(one)
    store.forget(one)
    store.done(one, {"foodName": "Rice"})
    store.failed(one, "service_error")
    store.used_up(one, {})
    assert store.find("job-1", KEY) is None


def test_twenty_minutes_after_its_end(store, clock):
    one, two = scan(1), scan(2)
    store.enter(one)
    store.enter(two)
    clock.now += 3000  # No limit while it runs
    assert store.find("job-1", KEY)
    store.done(one, {})
    store.failed(two, "service_error")
    clock.now += 1200
    assert store.find("job-1", KEY) and store.find("job-2", KEY)
    clock.now += 1
    assert store.find("job-1", KEY) is None and store.find("job-2", KEY) is None and store.knows("job-1")


def test_a_later_result_starts_the_time_anew(store, clock):
    """The dish that the user picked takes the place of the choices."""
    one = scan()
    store.enter(one)
    store.done(one, {"kind": "food_choices"}, choice="choice")
    clock.now += 1000
    store.done(one, {"foodName": "Rice"}, unfinished="record")
    assert (one.payload, one.choice, one.unfinished) == ({"foodName": "Rice"}, None, "record")
    clock.now += 1000
    assert store.find("job-1", KEY) is one


def test_the_free_run_is_used_up_in_the_kept_result_too(store):
    one = scan()
    store.enter(one)
    store.done(one, {"foodName": "Rice", "micronutrients": {"old": 1}, "missingNutrients": {"token": "t"}}, unfinished="record")
    store.used_up(one, {"new": 2})
    assert one.payload == {"foodName": "Rice", "micronutrients": {"new": 2}} and one.unfinished is None


def test_two_hundred_scans(store):
    for number in range(200):
        one = scan(number)
        store.enter(one)
        if number:
            store.done(one, {})
    assert store.enter(scan(200)) and store.find("job-1", KEY) is None, "the one that ended first goes"
    assert store.find("job-0", KEY) and store.find("job-2", KEY), "a running one stays"


def test_the_memory_of_used_job_numbers_has_a_limit(store):
    for number in range(module.KNOWN_JOBS + 5):
        one = scan(number)
        store.enter(one)
        store.forget(one)
    assert not store.knows("job-0") and store.knows("job-10") and len(store._known) == module.KNOWN_JOBS


def test_credits_that_came_back_are_remembered(store):
    assert store.returned("job-9") is None
    store.note_returned("job-9", 3)
    assert store.returned("job-9") == 3
    for number in range(300):
        store.note_returned(f"other-{number}", 0)
    assert store.returned("job-9") is None and len(store._returned) <= module.MOST


def test_every_process_has_its_own_number():
    assert PaidScanStore().server_run != PaidScanStore().server_run and len(PaidScanStore().server_run) <= 80


def test_the_work_can_be_stopped_and_is_not_kept(store):
    one = scan()
    work = one.work
    store.enter(one)
    one.stop()
    assert work.stopped == 1
    del one.work, work
    gc.collect()
    one.stop()  # The thread is gone, and with it the photo.


def test_results_go_also_when_nobody_comes_back(monkeypatch):
    monkeypatch.setattr(module, "WAIT_SECONDS", 0.05)
    store = PaidScanStore()
    one, two = scan(), scan(2)
    store.enter(one)
    store.done(one, {"foodName": "Rice"})
    deadline = time.monotonic() + 5
    while store._scans:
        assert time.monotonic() < deadline
        time.sleep(0.01)
    store.enter(two)
    store.failed(two, "x")
    while store._scans:
        assert time.monotonic() < deadline
        time.sleep(0.01)
    store.close()
    assert not [thread for thread in threading.enumerate() if thread.name == "nutriai-paid-scans" and thread.is_alive() and thread is store._timer]
