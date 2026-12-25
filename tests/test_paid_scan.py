"""Scans that use credits, from the page's message to the calls the billing service gets. Every test looks at both the calls
and what is left at the end. No network."""

import asyncio
import json
import math
import time
from types import SimpleNamespace

import httpx
import pytest

from fake_billing import TOKEN, FakeBilling
from test_food_cache import OFF, ON, SETTINGS, TURNED, FakeEmbedder, FakeStore, Phone, Provider, photo, settle_threads
from test_off_library import bridge

from backend import billing as billing_module
from backend import streamlit_transport
from backend.billing_settings import BillingSettings
from backend.billing_settings import OFF as NO_BILLING
from backend.food_cache import FoodLibrary
from backend.maxplus import AnalysisError
from backend.paid_scans import PaidScanStore
from backend.settings import with_billing
from backend.streamlit_transport import BrowserSession, ScanBudget

KEY, OTHER_KEY = "resume-key-secret-1234567890", "resume-key-secret-0987654321"
OPTIONAL, REQUIRED = (BillingSettings(mode, "https://billing.example", "service-key-secret-" + "k" * 20) for mode in ("optional", "required"))


class Cook(Provider):
    """Provider that lets other work go on while it answers. It can be held, fail, or leave nutrients out."""

    def __init__(self):
        super().__init__()
        self.held = False
        self.held_from = math.inf  # The number of the first request that is held
        self.trouble: Exception | str | None = None

    async def __call__(self, method, url, key, payload=None):
        answer = await super().__call__(method, url, key, payload)
        await asyncio.sleep(0)
        while self.held or len(self.requests) >= self.held_from:
            await asyncio.sleep(0.001)
        if isinstance(self.trouble, Exception):
            raise self.trouble
        if self.trouble:
            return {"choices": [{"message": {"content": self.trouble}}]}
        return {**answer, "usage": {"prompt_tokens": 100, "completion_tokens": 10}}


class PaidPhone(Phone):
    """Phone of a page that is signed in. `new_tab` is another browser session of the same person, on the same server."""

    def __init__(self, library, service, mode=OPTIONAL, scans=None, budget=None):
        self.service, self.scans = service, scans or PaidScanStore()
        super().__init__(library, with_billing(ON if library else OFF, mode), budget)

    def boot(self, frame):
        if "accept" not in vars(self.session):
            accept = self.session.accept
            self.session.accept = lambda *message: accept(*message, None, None, self.service.client, self.scans)
        super().boot(frame)

    def new_tab(self):
        other = PaidPhone(self.library, self.service, OPTIONAL, self.scans, self.budget)
        other.boot("frame-secret-9")
        other.count = 1000  # Other request numbers
        return other

    def say(self, **message):
        self.count += 1
        self.session.accept({"frame": self.frame, "nonce": f"n{self.count}", "ack": 0, **message}, self.settings, self.budget, self.library)

    def pay(self, key=KEY, **fields):
        return self.start("analyze", **{"photo": photo(), "billing": {"token": TOKEN, "resumeKey": key}, **fields})

    def scan(self, **fields):
        job = self.pay(**fields)
        event = self.answer(job)
        settle_threads()
        return job, event.get("result") or event["code"]

    def ask(self, action, **payload):
        """The two actions beside a scan. They have no consent fields."""
        self.session.last_resume = -math.inf
        self.count += 1
        request_id = f"aside-{self.count}"
        self.session.accept({"frame": self.frame, "nonce": f"n{self.count}", "ack": 0, "requests": [
            {"id": request_id, "action": action, "payload": payload}]}, self.settings, self.budget, self.library)
        return request_id

    def resume(self, job, key=KEY):
        event = self.answer(self.ask("resume_scan", jobId=job, resumeKey=key))
        return event.get("result") or event["code"]

    def events(self, job):
        return [event for event in self.session.snapshot()["events"] if event["id"] == job]

    def kinds(self, job):
        return [event["kind"] for event in self.events(job) if event["kind"] != "progress"]


@pytest.fixture
def cook(monkeypatch):
    fake = Cook()
    monkeypatch.setattr("backend.maxplus._request_json", fake)
    # Pauses between two tries, a hundred times shorter.
    monkeypatch.setattr(billing_module, "time", SimpleNamespace(monotonic=time.monotonic, sleep=lambda seconds: time.sleep(seconds / 100)))
    yield fake
    fake.held, fake.held_from = False, math.inf
    settle_threads()


@pytest.fixture
def service():
    return FakeBilling()


@pytest.fixture
def store():
    return FakeStore()


@pytest.fixture(params=["library off", "library on"])
def phone(request, store, service, cook):
    return PaidPhone(None if request.param == "library off" else FoodLibrary(SETTINGS, store, FakeEmbedder()), service)


@pytest.fixture
def library_phone(store, service, cook):
    return PaidPhone(FoodLibrary(SETTINGS, store, FakeEmbedder()), service)


def wait_for(done):
    deadline = time.monotonic() + 5
    while not done():
        assert time.monotonic() < deadline, "It never happened"
        time.sleep(0.001)


def working(phone, cook, **fields):
    """A paid scan whose photo is with the AI."""
    cook.held, before = True, len(cook.requests)
    job = phone.pay(**fields)
    wait_for(lambda: len(cook.requests) > before)
    return job


def go_on(cook):
    cook.held = False
    settle_threads()


def nothing_was_used(phone, service, cook):
    assert cook.requests == [] and service.balance == 15 and (phone.budget.active, phone.budget.count) == (0, 0)


# --- What needs no credits -------------------------------------------------------------------------------------

def test_a_library_dish_never_reaches_the_billing_service(library_phone, store, service, cook):
    store.put("known", 0.01)
    assert library_phone.lookup()["foodName"] == "Known"
    job, result = library_phone.scan()  # The phone could not make a fingerprint, so the server does.
    assert result["analysisProvider"] == "NutriAI food library" and service.calls == []
    nothing_was_used(library_phone, service, cook)
    # Nothing was used, and nothing is kept for later.
    library_phone.say(cancel=[job])
    assert library_phone.events(job)[-1] | {"seq": 0} == {"id": job, "seq": 0, "kind": "cancelled", "creditsUsed": 0} and service.calls == []


def test_library_choices_need_none_either(library_phone, store, service, cook):
    store.put("near", 0.10)
    job, result = library_phone.scan()
    assert result["source"] == "library" and library_phone.send("confirm_food", selectionToken=job, candidateId="option-1")["foodName"] == "Near"
    assert service.calls == [] and cook.requests == []


@pytest.mark.parametrize("paid", [True, False])
def test_only_the_library(library_phone, store, service, cook, paid):
    """Not enough credits, no account, or no billing service: the app may still look."""
    fields = {"photo": photo(), "libraryOnly": True, **({"billing": {"token": TOKEN, "resumeKey": KEY}} if paid else {})}
    assert library_phone.analyze(**fields) == {"kind": "food_library_miss"}
    assert library_phone.analyze(**fields, dishHint="basil") == {"kind": "food_library_miss"}
    assert library_phone.analyze(**fields, skipCache=True) == {"kind": "food_library_miss"}
    store.put("known", 0.01)
    assert library_phone.analyze(**fields)["foodName"] == "Known"
    assert service.calls == []
    nothing_was_used(library_phone, service, cook)


def test_only_the_library_when_there_is_none(service, cook):
    phone = PaidPhone(None, service)
    assert phone.analyze(libraryOnly=True) == {"kind": "food_library_miss"} and service.calls == [] and cook.requests == []
    assert phone.analyze(libraryOnly="yes") == "request_invalid"


def test_who_is_not_signed_in_scans_as_before(phone, service, cook):
    result = phone.analyze()
    assert result["analysisProvider"] == "Maxplus" and len(cook.requests) == 7 and phone.budget.count == 1
    cook.recognition["overallConfidence"] = 0.3
    token = phone.analyze(dishHint="basil")["selectionToken"]  # Not from the library, which knows the dish by now
    assert phone.send("confirm_food", selectionToken=token, candidateId="option-1")["foodName"] == "Pork basil rice"
    assert service.calls == [] and phone.scans._known == {}
    # Today's order for them: a scan is counted before its photo is opened, and a cancel is not answered.
    assert phone.analyze(photo="AAAA") == "photo_invalid" and phone.budget.count == (2 if phone.library else 3)
    cook.held = True
    job = phone.start("analyze", photo=photo(), dishHint="basil")
    wait_for(lambda: phone.budget.active)
    phone.say(cancel=[job])
    go_on(cook)
    assert phone.kinds(job) == []


def test_required_means_everybody(store, service, cook):
    phone = PaidPhone(FoodLibrary(SETTINGS, store, FakeEmbedder()), service, REQUIRED)
    assert phone.analyze() == "account_required" and phone.lookup() == {"kind": "food_library_miss"}
    nothing_was_used(phone, service, cook)
    store.put("known", 0.01)
    assert phone.analyze()["foodName"] == "Known" and phone.lookup()["foodName"] == "Known"
    store.documents.clear()
    assert phone.scan()[1]["analysisProvider"] == "Maxplus" and service.names() == ["hold", "settle result"]


# --- What a scan costs -----------------------------------------------------------------------------------------

def test_a_clear_dish(phone, service, cook):
    job, result = phone.scan()
    assert result["foodName"] == "Pork basil rice" and len(cook.requests) == 7
    assert service.names() == ["hold", "settle result"] and service.ending(job) == ("settled", "result")
    assert service.holds[job]["usage"] == {"calls": 7, "promptTokens": 700, "completionTokens": 70}
    assert service.balance == 12 and (phone.budget.active, phone.budget.count) == (0, 1)
    started = [event for event in phone.events(job) if "credits" in event]
    assert [event["credits"] for event in started] == [{"charged": 3, "started": True}] and started[0]["kind"] == "progress"
    assert started[0]["progress"]["stage"] == "meal" and [event["kind"] for event in phone.events(job)][-1] == "result"


def test_choices_are_settled_before_any_pick(phone, service, cook):
    cook.recognition["overallConfidence"] = 0.3
    job, result = phone.scan()
    assert result["kind"] == "food_choices" and result["selectionToken"] == job
    assert service.names() == ["hold", "settle choices"] and service.balance == 12
    # The pick fails and is repeated. Both are free, and only counted.
    cook.trouble = RuntimeError("broken")
    assert phone.send("confirm_food", selectionToken=job, candidateId="option-1") == "service_error"
    cook.trouble = None
    phone.session.choices[job].last_run -= 5
    assert phone.send("confirm_food", selectionToken=job, candidateId="option-1")["foodName"] == "Pork basil rice"
    assert service.names()[2:] == ["usage choice_run", "usage choice_retry"] and service.balance == 12
    assert [item["usage"]["calls"] for item in service.usage] == [1, 6]


def test_the_free_run_is_free(phone, service, cook):
    cook.failed_batches = {2}
    _, result = phone.scan()
    assert phone.send("complete_nutrients", resultToken=result["missingNutrients"]["token"])["missing"] == 0
    assert service.names() == ["hold", "settle result", "usage free_run"] and service.balance == 12
    assert service.usage[0]["usage"] == {"calls": 1, "promptTokens": 100, "completionTokens": 10}


def test_trouble_with_the_statistics_changes_nothing(phone, service, cook):
    cook.recognition["overallConfidence"] = 0.3
    job, _ = phone.scan()
    service.answers["usage"] = httpx.ConnectError("x")
    assert phone.send("confirm_food", selectionToken=job, candidateId="option-1")["foodName"] == "Pork basil rice"
    assert service.names()[2:] == ["usage choice_run"]


# --- The user cancels ------------------------------------------------------------------------------------------

def cancel_at(phone, service, monkeypatch, moment):
    """Cancels the scan of `phone` at this moment, from the thread that got there."""
    def cancel(*_):
        phone.say(cancel=list(phone.session.jobs))
    if moment == "before the hold":
        real = streamlit_transport.prepare_server_photo
        monkeypatch.setattr(streamlit_transport, "prepare_server_photo", lambda encoded: (cancel(), real(encoded))[1])
    elif moment == "on its way":
        service.on_hold = cancel
    elif moment == "held":
        service.after_hold = cancel
    else:
        hold = billing_module.ScanCharge.hold

        async def then_cancel(self, token):
            await hold(self, token)
            cancel()
        monkeypatch.setattr(billing_module.ScanCharge, "hold", then_cancel)


@pytest.mark.parametrize("moment, asked", [("before the hold", []), ("on its way", ["hold"]), ("held", ["hold"]), ("before the start", ["hold"])])
def test_a_cancel_before_the_photo_is_sent_is_free(phone, service, cook, monkeypatch, moment, asked):
    cancel_at(phone, service, monkeypatch, moment)
    job = phone.pay(skipCache=True) if phone.library else phone.pay()
    settle_threads()
    assert service.names() == asked + ["release not_started"] and service.ending(job) == ("released", "not_started")
    assert [(event["kind"], event.get("creditsUsed")) for event in phone.events(job) if event["kind"] != "progress"] == [("cancelled", 0)]
    nothing_was_used(phone, service, cook)
    assert phone.session.jobs == {} and phone.scans.find(job, KEY) is None


def test_a_cancel_after_the_photo_is_sent_costs_the_full_price(phone, service, cook):
    job = working(phone, cook)
    phone.say(cancel=[job])
    assert phone.events(job)[-1]["kind"] == "cancelled" and phone.events(job)[-1]["creditsUsed"] == 3, "the user does not wait for the billing service"
    go_on(cook)
    assert service.names() == ["hold", "settle user_cancel"] and service.balance == 12 and len(cook.requests) == 1
    assert service.holds[job]["usage"] == {"calls": 1, "promptTokens": 0, "completionTokens": 0}
    assert phone.kinds(job) == ["cancelled"] and phone.budget.active == 0 and phone.budget.count == 1


def test_the_moment_of_the_start(phone, service, cook, monkeypatch):
    """The cancel arrives together with the start. Whatever the page is told is what the service hears."""
    emit = phone.session._emit

    def cancel_then(request_id, frame, **payload):
        emit(request_id, frame, **payload)
        if "credits" in payload:
            phone.say(cancel=[request_id])
    monkeypatch.setattr(phone.session, "_emit", cancel_then)
    job = phone.pay()
    settle_threads()
    assert phone.events(job)[-1]["creditsUsed"] == 3 and service.ending(job) == ("settled", "user_cancel") and phone.kinds(job) == ["cancelled"]
    assert len(cook.requests) <= 1


def test_a_cancel_during_the_nutrients(phone, service, cook):
    job = working(phone, cook)
    cook.held_from = 3
    cook.held = False
    wait_for(lambda: len(cook.requests) == 3)
    phone.say(cancel=[job])
    settle_threads()
    assert service.ending(job) == ("settled", "user_cancel") and service.balance == 12 and len(cook.requests) == 3
    assert phone.events(job)[-1]["creditsUsed"] == 3 and phone.kinds(job) == ["cancelled"]


@pytest.mark.parametrize("unsure", [False, True])
def test_a_cancel_when_the_scan_has_just_finished(phone, service, cook, unsure):
    """The page has not seen the result yet, or throws the choices away."""
    if unsure:
        cook.recognition["overallConfidence"] = 0.3
    job, _ = phone.scan()
    phone.say(cancel=[job])
    assert phone.kinds(job) == ["result", "cancelled"] and phone.events(job)[-1]["creditsUsed"] == 3
    assert service.names() == ["hold", "settle choices" if unsure else "settle result"] and service.balance == 12
    assert phone.session.choices == {} and phone.scans.find(job, KEY) is None


def test_a_cancel_is_answered_once(phone, service, cook):
    job = working(phone, cook)
    for _ in range(3):  # The page repeats it until it sees it confirmed.
        phone.say(cancel=[job])
    go_on(cook)
    phone.say(cancel=[job])
    assert phone.kinds(job) == ["cancelled"] and job in phone.session.snapshot()["accepted"]


def test_a_scan_that_was_canceled_before_it_arrived(phone, service, cook):
    phone.say(cancel=["never-sent"])
    assert phone.events("never-sent")[-1]["creditsUsed"] == 0
    # It stays canceled, should the photo still come.
    phone.say(requests=[{"id": "never-sent", "action": "analyze", "payload": {"photo": photo(), "billing": {"token": TOKEN, "resumeKey": KEY}}}])
    settle_threads()
    assert service.calls == [] and phone.kinds("never-sent") == ["cancelled"]
    nothing_was_used(phone, service, cook)


def test_a_cancel_of_something_free_is_not_answered(phone, service, cook):
    cook.recognition["overallConfidence"] = 0.3
    job, _ = phone.scan()
    cook.held = True
    pick = phone.start("confirm_food", selectionToken=job, candidateId="option-1")
    wait_for(lambda: len(cook.requests) == 2)
    phone.say(cancel=[pick])
    go_on(cook)
    assert phone.kinds(pick) == [] and service.names() == ["hold", "settle choices", "usage choice_run"]
    # The choices are still there.
    phone.session.choices[job].last_run -= 5
    cook.failed_batches = {len(cook.requests)}
    result = phone.send("confirm_food", selectionToken=job, candidateId="option-1")
    phone.say(cancel=[result["missingNutrients"]["token"]])
    assert phone.kinds(result["missingNutrients"]["token"]) == []


# --- Something fails -------------------------------------------------------------------------------------------

TROUBLE = [(AnalysisError("provider_timeout"), "provider_timeout"), (AnalysisError("provider_unavailable"), "provider_unavailable"),
           (RuntimeError("x"), "service_error"), ("not json", "response_invalid"), ('{"foodName": 5}', "response_invalid"), ('{"error": "no_food"}', "food_not_recognized")]


@pytest.mark.parametrize("trouble, code", TROUBLE)
def test_a_failure_gives_the_credits_back(phone, service, cook, trouble, code):
    cook.trouble = trouble
    job, answer = phone.scan()
    assert answer == code and service.names() == ["hold", "release system"] and service.balance == 15
    assert service.holds[job]["usage"]["calls"] == 1 and phone.budget.count == 1, "the AI was asked, so it counts for the day"
    # The user presses cancel before they see it.
    phone.say(cancel=[job])
    assert phone.events(job)[-1]["creditsUsed"] == 0 and service.names() == ["hold", "release system"]


def test_a_cancel_right_after_the_failure_is_still_free(phone, service, cook, monkeypatch):
    cook.trouble = AnalysisError("provider_timeout")
    note = billing_module.ScanCharge.note_failure

    def then_cancel(self):
        note(self)
        phone.say(cancel=[self.job_id])
    monkeypatch.setattr(billing_module.ScanCharge, "note_failure", then_cancel)
    job = phone.pay()
    settle_threads()
    assert [(event["kind"], event.get("creditsUsed")) for event in phone.events(job) if event["kind"] != "progress"] == [("cancelled", 0)]
    assert service.names() == ["hold", "release system"] and service.balance == 15


def test_some_missing_nutrients_are_no_failure(phone, service, cook):
    cook.failed_batches = {2, 5}
    job, result = phone.scan()
    assert result["missingNutrients"]["batches"] == 2 and service.ending(job) == ("settled", "result")


@pytest.mark.parametrize("trouble, code", [
    ("empty", "insufficient_credits"), (httpx.Response(401, json={"code": "token_invalid"}), "account_required"), (httpx.Response(503), "billing_unavailable"),
    (httpx.ConnectError("x"), "billing_unavailable"), ("slow", "billing_unavailable")])
def test_without_a_hold_there_is_no_scan(phone, service, cook, monkeypatch, trouble, code):
    if trouble == "empty":
        service.balance = 2
    elif trouble == "slow":
        monkeypatch.setattr(billing_module, "ANSWER_SECONDS", 0.05)
        service.slow["hold"] = 5
    else:
        service.answers["hold"] = trouble
    phone.budget.count = 0
    before = service.balance
    job, answer = phone.scan(skipCache=True) if phone.library else phone.scan()
    assert answer == code and cook.requests == [] and service.balance == before
    assert (phone.budget.active, phone.budget.count) == (0, 0) and phone.session.jobs == {}
    assert all(name in ("hold", "release not_started") for name in service.names()) and service.names().count("hold") == 1
    phone.say(cancel=[job])
    assert phone.events(job)[-1]["creditsUsed"] == 0


@pytest.mark.parametrize("full", ["busy", "day"])
def test_no_room_means_no_hold(phone, service, cook, full):
    if full == "busy":
        phone.budget.active = 4
    else:
        phone.budget.day, phone.budget.count = phone.budget.today(), phone.settings.daily_limit
    before = phone.budget.count
    assert phone.scan()[1] == ("service_busy" if full == "busy" else "daily_limit_reached")
    assert service.calls == [] and cook.requests == [] and phone.budget.count == before


@pytest.mark.parametrize("fields, code", [({"photo": "AAAA"}, "photo_invalid"), ({"sidePhoto": "AAAA"}, "request_invalid"), ({"dishHint": "x" * 161}, "request_invalid"),
                                          ({"consent": False}, "consent_required"), ({"configVersion": "0" * 24}, "consent_required"),
                                          ({"billing": {"token": TOKEN}}, "request_invalid"), ({"billing": None}, "request_invalid"),
                                          ({"billing": {"token": TOKEN, "resumeKey": "short"}}, "request_invalid")])
def test_what_is_wrong_with_the_request_is_found_before_the_hold(phone, service, cook, fields, code):
    assert phone.scan(**fields)[1] == code and service.calls == []
    nothing_was_used(phone, service, cook)


def test_the_answer_does_not_wait_for_the_billing_service(phone, service, cook):
    service.answers["settle"] = [httpx.Response(503), httpx.ConnectError("x"), httpx.Response(500)]
    service.slow["settle"] = 0.1
    begun = time.perf_counter()
    job = phone.pay()
    assert phone.answer(job)["kind"] == "result" and time.perf_counter() - begun < 0.4
    wait_for(lambda: phone.budget.active == 0 and phone.session.jobs == {})
    settle_threads()
    assert service.names() == ["hold"] + ["settle result"] * 4 and service.ending(job) == ("settled", "result") and service.balance == 12


def test_a_new_dish_reaches_the_library_while_the_billing_service_is_down(library_phone, service, store, cook):
    library_phone.library._embedder.extra = TURNED
    service.answers["settle"] = [httpx.Response(503)] * 3
    library_phone.scan()
    assert len(store.documents) == 6 and service.names()[-1] == "settle result"


def test_the_day_gets_its_scan_back_only_on_the_same_day():
    budget = ScanBudget()
    day = budget.reserve(20)
    assert (budget.count, budget.active) == (1, 1)
    budget.release(day)
    assert (budget.count, budget.active) == (0, 0)
    day = budget.reserve(20)
    budget.day, budget.count = "2026-12-26", 5
    budget.release(day)
    assert (budget.count, budget.active) == (5, 0)
    budget.reserve(20)
    budget.release()
    assert budget.count == 1


# --- The page goes away ----------------------------------------------------------------------------------------

def leave(phone, how, job):
    if how == "gone":
        phone.say(gone=[job])
    elif how == "reload":
        phone.boot("frame-secret-2")
    # With "lost" nothing arrives at all, and the page comes back in a new session.


@pytest.mark.parametrize("how", ["gone", "reload", "lost"])
def test_a_scan_that_has_started_goes_on_without_its_page(phone, service, cook, how):
    job = working(phone, cook)
    leave(phone, how, job)
    back = phone.new_tab() if how == "lost" else phone
    if how == "gone":
        phone.boot("frame-secret-2")
    assert phone.budget.active == 1, "it keeps its slot"
    assert back.resume(job) == {"kind": "scan_running"} and back.resume(job, OTHER_KEY) == {"kind": "scan_gone", "creditsReturned": 0}
    go_on(cook)
    assert service.names() == ["hold", "settle result"] and service.balance == 12 and phone.budget.active == 0
    assert back.resume(job, OTHER_KEY) == {"kind": "scan_gone", "creditsReturned": 0}
    result = back.resume(job)
    assert result["foodName"] == "Pork basil rice" and result["analysisProvider"] == "Maxplus" and back.resume(job) == result
    back.ask("scan_received", jobId=job)
    assert back.resume(job) == {"kind": "scan_gone", "creditsReturned": 0}
    assert service.names() == ["hold", "settle result"] and service.balance == 12


def test_the_new_page_can_work_while_the_old_scan_goes_on(phone, service, cook):
    job = working(phone, cook)
    phone.boot("frame-secret-2")
    other = phone.pay(key=OTHER_KEY)
    wait_for(lambda: len(cook.requests) == 2)
    assert phone.budget.active == 2
    go_on(cook)
    assert phone.kinds(other) == ["result"] and phone.kinds(job) == [], "the old answer is not for this page"
    assert phone.resume(job)["foodName"] == "Pork basil rice" and service.balance == 9


@pytest.mark.parametrize("how", ["gone", "reload"])
def test_the_page_goes_during_the_hold(phone, service, cook, how):
    service.on_hold = lambda: leave(phone, how, next(iter(phone.session.jobs)))
    job = phone.pay(skipCache=True) if phone.library else phone.pay()
    settle_threads()
    assert service.names() == ["hold", "release not_started"] and service.ending(job) == ("released", "not_started") and phone.kinds(job) == []
    nothing_was_used(phone, service, cook)
    if how == "gone":
        phone.boot("frame-secret-2")
    assert phone.resume(job) == {"kind": "scan_failed", "code": "service_error"} and "lost" not in service.names()


def test_a_scan_without_credits_stops_with_its_page_as_before(phone, service, cook):
    cook.held = True
    for leave_now in (lambda job: phone.say(gone=[job]), lambda job: phone.boot("frame-secret-2")):
        before = len(cook.requests)
        job = phone.start("analyze", photo=photo())
        wait_for(lambda: len(cook.requests) > before)
        leave_now(job)
        settle_threads()
        assert phone.budget.active == 0 and phone.kinds(job) == [] and len(cook.requests) == before + 1
    assert service.calls == [] and phone.session.jobs == {}


def test_twenty_minutes_later(phone, service, cook, monkeypatch):
    job, _ = phone.scan()
    phone.scans._scans[job].ended_at -= 1199
    assert phone.resume(job)["foodName"] == "Pork basil rice"
    phone.scans._scans[job].ended_at -= 2
    assert phone.resume(job) == {"kind": "scan_gone", "creditsReturned": 0}
    assert service.names() == ["hold", "settle result"] and service.balance == 12


def test_a_failure_while_the_page_is_away(phone, service, cook):
    job = working(phone, cook)
    phone.boot("frame-secret-2")
    cook.trouble = AnalysisError("provider_timeout")
    go_on(cook)
    assert phone.resume(job) == {"kind": "scan_failed", "code": "provider_timeout"} and service.balance == 15


def test_the_vault_locks_and_unlocks(phone, service, cook):
    """The page is the same one, and it has sent no cancel."""
    job = working(phone, cook)
    assert phone.resume(job) == {"kind": "scan_running"}
    go_on(cook)
    assert phone.resume(job)["foodName"] == "Pork basil rice" and service.names() == ["hold", "settle result"]


@pytest.mark.parametrize("where", ["same session", "new session"])
def test_choices_can_be_picked_after_coming_back(phone, service, cook, where):
    cook.recognition["overallConfidence"] = 0.3
    job = working(phone, cook)
    phone.boot("frame-secret-2")
    go_on(cook)
    back = phone if where == "same session" else phone.new_tab()
    choices = back.resume(job)
    assert choices["kind"] == "food_choices" and service.names() == ["hold", "settle choices"]
    result = back.send("confirm_food", selectionToken=choices["selectionToken"], candidateId="option-1")
    assert result["foodName"] == "Pork basil rice" and service.names()[2:] == ["usage choice_run"] and service.balance == 12
    # The dish takes the place of the choices, so nobody picks twice from one payment.
    assert back.resume(job) == result and back.send("confirm_food", selectionToken=job, candidateId="option-1") == "selection_expired"
    back.ask("scan_received", jobId=job)
    assert back.resume(job) == {"kind": "scan_gone", "creditsReturned": 0}


def test_the_choices_move_to_the_new_page(phone, service, cook):
    cook.recognition["overallConfidence"] = 0.3
    job, _ = phone.scan()
    other = phone.new_tab()
    assert other.resume(job)["kind"] == "food_choices"
    assert phone.send("confirm_food", selectionToken=job, candidateId="option-1") == "selection_expired"
    # Two tries stay five seconds apart, wherever they come from.
    cook.trouble = RuntimeError("x")
    assert other.send("confirm_food", selectionToken=job, candidateId="option-1") == "service_error"
    assert phone.resume(job)["kind"] == "food_choices"
    assert phone.send("confirm_food", selectionToken=job, candidateId="option-1") == "session_rate_limit"


def test_the_free_run_after_coming_back(phone, service, cook):
    cook.failed_batches = {2}
    job = working(phone, cook)
    go_on(cook)
    back = phone.new_tab()
    token = back.resume(job)["missingNutrients"]["token"]
    answer = back.send("complete_nutrients", resultToken=token)
    assert answer["missing"] == 0 and service.names() == ["hold", "settle result", "usage free_run"]
    again = back.resume(job)
    assert "missingNutrients" not in again and again["micronutrients"] == answer["micronutrients"]
    assert back.send("complete_nutrients", resultToken=token) == "selection_expired"


def test_a_pick_with_missing_nutrients_after_coming_back(phone, service, cook):
    cook.recognition["overallConfidence"] = 0.3
    cook.failed_batches = {3}
    job, _ = phone.scan()
    phone.send("confirm_food", selectionToken=job, candidateId="option-1")
    back = phone.new_tab()
    assert back.send("complete_nutrients", resultToken=back.resume(job)["missingNutrients"]["token"])["missing"] == 0
    assert service.names()[2:] == ["usage choice_run", "usage free_run"]


def test_settings_that_changed_while_the_page_was_away(phone, cook):
    cook.recognition["overallConfidence"] = 0.3
    job, _ = phone.scan()
    back = phone.new_tab()
    back.settings = with_billing(ON if phone.library else OFF, REQUIRED)
    assert back.resume(job)["kind"] == "food_choices"
    assert back.send("confirm_food", selectionToken=job, candidateId="option-1")["foodName"] == "Pork basil rice"


def test_the_user_cancels_from_the_new_page(phone, service, cook):
    job = working(phone, cook)
    back = phone.new_tab()
    # Without the key nobody can stop it, and nobody is told that it was free.
    back.say(cancel=[job])
    assert back.events(job) == [] and phone.budget.active == 1
    assert back.resume(job) == {"kind": "scan_running"}
    back.session.seen.clear()
    back.say(cancel=[job])
    assert back.events(job)[-1]["creditsUsed"] == 3
    settle_threads()
    assert service.names() == ["hold", "settle user_cancel"] and len(cook.requests) == 1 and phone.budget.active == 0
    assert back.resume(job) == {"kind": "scan_gone", "creditsReturned": 0}


def test_one_job_number_pays_for_one_scan(phone, service, cook):
    """The same message from two tabs. The service would say yes to both, because it is the same hold."""
    job = working(phone, cook)
    other = phone.new_tab()
    payload = {"photo": photo(), "language": "en", "consent": True, "configVersion": phone.settings.public_config()["version"],
               "billing": {"token": TOKEN, "resumeKey": KEY}}
    other.say(requests=[{"id": job, "action": "analyze", "payload": payload}])
    assert other.answer(job)["code"] == "request_invalid"
    other.say(cancel=[job])
    assert phone.resume(job) == {"kind": "scan_running"} and phone.budget.active == 1
    go_on(cook)
    assert service.names() == ["hold", "settle result"] and len(cook.requests) == 7 and phone.kinds(job) == ["result"]
    # The scan of the first tab is still there.
    assert phone.resume(job)["foodName"] == "Pork basil rice"


# --- The server has restarted ----------------------------------------------------------------------------------

def restarted(phone):
    """A new process: another memory with another name."""
    service, scans = phone.service, PaidScanStore()
    later = FakeBilling(server_run=scans.server_run)
    later.holds, later.balance = service.holds, service.balance
    return PaidPhone(phone.library, later, OPTIONAL, scans), later


def test_a_result_that_is_lost_gives_the_credits_back(phone, service, cook):
    job, _ = phone.scan()
    page, later = restarted(phone)
    assert page.resume(job) == {"kind": "scan_gone", "creditsReturned": 3} and later.balance == 15
    # Asked again, it says the same and does not ask the service again.
    assert page.resume(job) == {"kind": "scan_gone", "creditsReturned": 3} and later.names() == ["lost"]
    assert later.calls[0][2] == {"serverRun": page.scans.server_run}


def test_the_service_does_not_answer_about_a_lost_result(phone, service, cook):
    job, _ = phone.scan()
    page, later = restarted(phone)
    later.answers["lost"] = [httpx.Response(503)]
    assert page.resume(job) == "billing_unavailable" and page.resume(job) == {"kind": "scan_gone", "creditsReturned": 3}


def test_a_page_asks_about_a_few_lost_scans_only(phone, service):
    for number in range(20):
        phone.resume(f"unknown-{number}")
    assert len(service.calls) == streamlit_transport.MAX_LOST_SCANS
    assert phone.resume("unknown-99") == "session_rate_limit"


def test_asking_has_a_pace(phone, service, cook):
    job, _ = phone.scan()
    assert phone.resume(job)["foodName"] == "Pork basil rice"
    phone.count += 1
    request = {"id": f"aside-{phone.count}", "action": "resume_scan", "payload": {"jobId": job, "resumeKey": KEY}}
    phone.say(requests=[request])
    assert phone.answer(request["id"])["code"] == "session_rate_limit"


@pytest.mark.parametrize("payload", [None, {}, {"jobId": "a/b", "resumeKey": KEY}, {"jobId": "job"}, {"jobId": "job", "resumeKey": 5}, {"jobId": 5, "resumeKey": KEY},
                                     {"jobId": "job", "resumeKey": KEY, "more": 1}])
def test_a_question_that_is_not_understood(phone, service, payload):
    phone.count += 1
    phone.say(requests=[{"id": f"aside-{phone.count}", "action": "resume_scan", "payload": payload}])
    assert phone.answer(f"aside-{phone.count - 1}")["code"] == "request_invalid" and service.calls == []


def test_asking_needs_no_free_slot(phone, service, cook):
    job = working(phone, cook)
    assert phone.resume("another-job") == {"kind": "scan_gone", "creditsReturned": 0} and len(phone.session.jobs) == 1
    go_on(cook)
    assert phone.kinds(job) == ["result"]


def test_only_who_has_the_result_can_let_it_go(phone, service, cook):
    job, _ = phone.scan()
    other = phone.new_tab()
    other.ask("scan_received", jobId=job)
    for wrong in ({}, None, {"jobId": 5}, {"jobId": job, "x": 1}):
        other.ask("scan_received", **(wrong or {}))
    assert other.resume(job)["foodName"] == "Pork basil rice"
    phone.ask("scan_received", jobId=job)
    assert other.resume(job) == {"kind": "scan_gone", "creditsReturned": 0}


def test_every_session_has_a_name_that_stays(phone):
    name = phone.session.snapshot()["session"]
    phone.boot("frame-secret-2")
    assert phone.session.snapshot()["session"] == name and phone.new_tab().session.snapshot()["session"] != name and len(name) == 36


# --- The switch ------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("settings", [OFF, ON], ids=["library off", "library on"])
def test_off_knows_nothing_of_credits(settings, store, service, cook):
    phone = PaidPhone(FoodLibrary(SETTINGS, store, FakeEmbedder()) if settings is ON else None, service, NO_BILLING)
    assert phone.settings is settings
    assert phone.scan()[1] == "request_invalid" and phone.analyze(libraryOnly=True) == "request_invalid"
    phone.session.last_attempt = 0.0
    assert phone.resume("job-1") == "request_invalid"
    phone.say(cancel=["never-sent"])
    assert phone.events("never-sent") == [] and service.calls == [] and cook.requests == []
    assert phone.analyze()["analysisProvider"] == "Maxplus" and service.calls == []


def test_without_the_notice_on_the_page_there_are_no_credits(service, cook):
    """The settings carry the notice, as for the library."""
    phone = PaidPhone(None, service)
    phone.settings = OFF
    assert phone.scan()[1] == "request_invalid" and service.calls == []


# --- What nobody may see ---------------------------------------------------------------------------------------

def reachable(value, seen=None):
    """Everything that can be reached from here, as text. Only through data and our own objects."""
    seen = set() if seen is None else seen
    if id(value) in seen:
        return ""
    seen.add(id(value))
    if isinstance(value, (str, bytes, int, float, type(None))):
        return repr(value) + "\n"
    if isinstance(value, dict):
        return "".join(reachable(key, seen) + reachable(item, seen) for key, item in list(value.items()))
    if isinstance(value, (list, tuple, set, frozenset)):
        return "".join(reachable(item, seen) for item in value)
    return reachable(vars(value), seen) if type(value).__module__.startswith("backend") else ""


@pytest.mark.parametrize("unsure", [False, True])
def test_the_token_and_the_key_are_nowhere(library_phone, service, store, cook, caplog, capfd, unsure):
    caplog.set_level("DEBUG")
    if unsure:
        cook.recognition["overallConfidence"] = 0.3
    job = working(library_phone, cook)
    during = reachable(library_phone.scans)
    go_on(cook)
    if unsure:
        library_phone.send("confirm_food", selectionToken=job, candidateId="option-1")
    kept = reachable(library_phone.scans)
    assert '"kind"' not in during and job in kept and "Pork basil rice" in kept
    shown = "".join(record.getMessage() for record in caplog.records) + "".join(capfd.readouterr())
    places = {"the AI": json.dumps(cook.requests), "the library": json.dumps(store.documents, default=str), "the store": during + kept, "the log": shown,
              "the page": json.dumps(library_phone.session.snapshot()), "the session": reachable(library_phone.session)}
    for place, text in places.items():
        for secret in (TOKEN, "token-secret", KEY):
            assert secret not in text, place
        assert "service-key-secret" not in text or place in ("the store", "the session"), "only our own client has it"
    assert photo()[:40] not in kept and "accountId" not in kept
    assert "Pork" not in shown and store.documents


# --- The page between the app and the server -------------------------------------------------------------------

PAID = """
const good = 'A'.repeat(43), billing = { token: 'aaa.bbb-c.d_d', resumeKey: good };
const last = () => { const value = toServer.at(-1); return [value.requests.map(item => item.id), value.cancel, value.gone]; };
"""


def test_the_page_sends_a_cancel_and_a_goodbye_apart():
    seen = bridge(PAID + """
ask('scan', 'analyze', { photo, billing }); seen.push(last());
leave(); seen.push(last());
render({ accepted: ['scan'] }); seen.push(last());
console.log(JSON.stringify(seen));
""")
    assert seen == [[["scan"], [], []], [[], [], ["scan"]], [[], [], []]]
    seen = bridge(PAID + """
ask('scan', 'analyze', { photo, billing });
say({ type: 'cancel', id: 'scan' }); seen.push(last());
render({ accepted: ['scan'] }); seen.push(last());
render({ events: [{ id: 'scan', seq: 1, kind: 'result', result: {} }] });
render({ events: [{ id: 'scan', seq: 2, kind: 'cancelled', creditsUsed: 3 }] });
render({ events: [{ id: 'scan', seq: 2, kind: 'cancelled', creditsUsed: 3 }] });
console.log(JSON.stringify([seen, toApp.filter(item => item.type === 'response')]));
""")
    assert seen[0] == [[[], ["scan"], []], [[], [], []]]
    assert [(item["id"], item["kind"], item["creditsUsed"]) for item in seen[1]] == [("scan", "cancelled", 3)]


def test_the_page_checks_what_belongs_to_credits():
    sent, answered = bridge(PAID + """
for (const wrong of [null, 'x', {}, { token: 'a' }, { ...billing, more: 1 }, { ...billing, token: 5 }, { ...billing, token: 'a b' }, { ...billing, token: 'a'.repeat(2049) },
  { ...billing, resumeKey: 'short' }, { ...billing, resumeKey: 'a'.repeat(129) }]) ask('bad', 'analyze', { photo, billing: wrong });
ask('bad', 'analyze', { photo, libraryOnly: 'yes' });
for (const wrong of [null, {}, { jobId: 'job' }, { jobId: 'a/b', resumeKey: good }, { jobId: 'job', resumeKey: 'short' }, { jobId: 'job', resumeKey: good, more: 1 }])
  ask('bad', 'resume_scan', wrong);
ask('silent', 'scan_received', { jobId: 'a/b' }); ask('silent', 'scan_received', { jobId: 'job', more: 1 });
ask('scan', 'analyze', { photo, billing, libraryOnly: true });
seen.push(...toServer.at(-1).requests.map(item => [item.id, item.payload.billing, item.payload.libraryOnly]));
console.log(JSON.stringify([seen, responses()]));
""")
    assert sent == [["scan", {"token": "aaa.bbb-c.d_d", "resumeKey": "A" * 43}, True]]
    assert answered == [["bad", "error", "request_invalid"]] * 17


def test_the_page_asks_for_a_result_next_to_a_scan():
    waiting, answered = bridge(PAID + """
ask('scan', 'analyze', { photo });
ask('r1', 'resume_scan', { jobId: 'job', resumeKey: good }); seen.push(waiting());
ask('r2', 'resume_scan', { jobId: 'job', resumeKey: good }); seen.push(waiting());
ask('got', 'scan_received', { jobId: 'job' }); seen.push(waiting());
render({ accepted: ['r2', 'got'], events: [{ id: 'r1', seq: 1, kind: 'result', result: {} }, { id: 'r2', seq: 2, kind: 'result', result: {} }] }); seen.push(waiting());
console.log(JSON.stringify([seen, responses()]));
""")
    # Only the newest question counts, and the scan keeps its place.
    assert waiting == [["scan", "r1"], ["scan", "r2"], ["scan", "r2", "got"], ["scan"]] and answered == [["r2", "result", None]]


def test_the_page_tells_the_app_which_session_it_has():
    seen = bridge("""
render({ config: { version: 'v1' }, session: 'session-1' }); render({ config: { version: 'v1' }, session: 'session-2' }); render({ config: { version: 'v1' } });
console.log(JSON.stringify(toApp.filter(item => item.type === 'config').map(item => item.session ?? null)));
""")
    assert seen[-3:] == ["session-1", "session-2", None]


def test_the_page_and_the_server_understand_each_other_about_credits(service, cook):
    settings, scans = with_billing(OFF, OPTIONAL), PaidScanStore()
    values = bridge(PAID.replace("aaa.bbb-c.d_d", TOKEN) + """
ask('scan', 'analyze', { photo, billing, language: 'en', consent: true, configVersion: '%s' });
say({ type: 'cancel', id: 'scan' });
console.log(JSON.stringify(toServer));
""" % settings.public_config()["version"], photo())
    session, budget = BrowserSession(), ScanBudget()
    cook.held = True
    session.accept(values[-2], settings, budget, None, None, None, service.client, scans)
    wait_for(lambda: cook.requests)
    session.accept(values[-1], settings, budget, None, None, None, service.client, scans)
    go_on(cook)
    assert [event["creditsUsed"] for event in session.snapshot()["events"] if event["kind"] == "cancelled"] == [3]
    assert service.names() == ["hold", "settle user_cancel"]
