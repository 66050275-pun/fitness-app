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


def test_the_result_that_ended_first_makes_room(store, clock):
    scans = [scan(number) for number in range(200)]
    for one in scans:
        store.enter(one)
    for one in reversed(scans):
        clock.now += 1
        store.done(one, {})
    assert store.enter(scan(200))
    assert store.find("job-199", KEY) is None and store.find("job-0", KEY) and store.find("job-198", KEY)


def test_a_result_somebody_paid_for_stays_when_others_send_nonsense(store, clock):
    paid = scan("paid")
    store.enter(paid)
    store.done(paid, {"foodName": "Rice"})
    for number in range(500):
        clock.now += 1
        one = scan(number)
        store.enter(one)
        store.failed(one, "account_required")
    assert store.find("job-paid", KEY) is paid and len(store._scans) == 200


def test_every_result_goes_on_its_own_time(store, clock, monkeypatch):
    alarms = []

    class Alarm:
        def __init__(self, seconds, work):
            self.at, self.work = clock.now + seconds, work
            alarms.append(self)

        def start(self): pass
        def cancel(self): pass
    monkeypatch.setattr(module.threading, "Timer", Alarm)
    for number in range(3):
        one = scan(number)
        store.enter(one)
        store.done(one, {"foodName": "Rice"})
        clock.now += 300
    left = []
    while alarms and len(left) < 5:
        alarm = alarms.pop(0)
        clock.now = alarm.at
        alarm.work()
        left.append((round(alarm.at) - 5000, len(store._scans)))
    assert left == [(1200, 2), (1500, 1), (1800, 0)]


@pytest.mark.parametrize("how", ["forgotten", "too old", "pushed out"])
def test_who_still_has_the_scan_finds_nothing_in_it(store, clock, how):
    """Browser sessions keep it, to say what it has cost."""
    one = scan()
    store.enter(one)
    store.done(one, {"foodName": "Rice"}, choice="choice", unfinished="record")
    assert store.read(one) == ("done", {"foodName": "Rice"}, "choice", "record")
    if how == "forgotten":
        store.forget(one)
    elif how == "too old":
        clock.now += 1201
        store.find("other", KEY)
    else:
        for number in range(100, 300):
            other = scan(number)
            store.enter(other)
            store.done(other, {})
    assert store.read(one) == ("gone", None, None, None) and store.knows("job-1")


def test_a_job_that_was_asked_about_cannot_start_any_more(store):
    """The answer of the billing service closes its hold, whenever it comes."""
    assert store.ask("job-1") and store.ask("job-1") and not store.enter(scan(1)) and not store.knows("job-1")
    assert store.enter(scan(2)) and not store.ask("job-2")


def test_a_scan_that_is_still_here_keeps_its_number(store, monkeypatch):
    """Also when so many others have come since that the list of used numbers has forgotten it."""
    monkeypatch.setattr(module, "KNOWN_JOBS", 3)
    one = scan(1)
    store.enter(one)
    store.done(one, {"foodName": "Rice"})
    for number in range(10, 20):
        store.enter(scan(number))
    assert not store.knows("job-1") and not store.enter(scan(1)) and not store.ask("job-1") and store.find("job-1", KEY) is one


def test_a_scan_that_is_gone_is_not_filled_again(store):
    """The user picks a dish, and meanwhile another tab says that it has the result."""
    one = scan()
    store.enter(one)
    store.done(one, {"kind": "food_choices"}, choice="choice")
    store.forget(one)
    store.done(one, {"foodName": "Rice"}, unfinished="record")
    assert store.read(one) == ("gone", None, None, None)


def test_reading_a_scan_is_one_step(store):
    one = scan()
    store.enter(one)
    with store._lock:
        thread = threading.Thread(target=store.read, args=(one,), daemon=True)
        thread.start()
        thread.join(0.05)
        assert thread.is_alive()
    thread.join(5)


def test_the_other_lists_have_limits_too(store):
    for number in range(module.KNOWN_JOBS + 5):
        store.ask(f"asked-{number}")
    assert len(store._asked) == module.KNOWN_JOBS
    for number in range(module.MOST + 5):  # None of them has ended.
        assert store.enter(scan(number))
    assert len(store._scans) == module.MOST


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


def test_the_process_has_one_store():
    from backend.paid_scans import STORE
    assert isinstance(STORE, PaidScanStore) and STORE is module.STORE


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
