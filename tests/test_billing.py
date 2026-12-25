"""What one scan costs, and how the billing service hears about it. No network."""

import asyncio
import threading
import time

import httpx
import pytest

from fake_billing import KEY, TOKEN, URL, FakeBilling

from backend import billing as module
from backend.billing import BillingClient, ScanCharge
from backend.maxplus import AnalysisError

JOB = "11111111-2222-3333-4444-555555555555"
EMPTY = {"calls": 0, "promptTokens": 0, "completionTokens": 0}


class Time:
    """A clock that only sleeping moves."""

    def __init__(self):
        self.now, self.pauses = 1000.0, []

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.pauses.append(seconds)
        self.now += seconds


@pytest.fixture
def clock(monkeypatch):
    fake = Time()
    monkeypatch.setattr(module, "time", fake)
    return fake


@pytest.fixture
def service():
    return FakeBilling()


@pytest.fixture
def charge(service, clock):
    return ScanCharge(service.client, JOB)


def hold(charge):
    asyncio.run(charge.hold(TOKEN))
    return charge


def started(charge):
    assert hold(charge).mark_started()
    return charge


# --- The client ------------------------------------------------------------------------------------------------

def test_what_is_sent(service, charge):
    started(charge).note_result("result")
    charge.usage |= {"calls": 7, "promptTokens": 5000, "completionTokens": 3500}
    assert charge.close()
    assert service.calls == [
        ("PUT", f"/v1/holds/{JOB}", {"token": TOKEN, "serverRun": "server-run-1"}),
        ("POST", f"/v1/holds/{JOB}/settle", {"reason": "result", "usage": {"calls": 7, "promptTokens": 5000, "completionTokens": 3500}})]
    assert service.client.report_usage("choice_run", charge.usage) is None
    assert service.calls[-1] == ("POST", "/v1/usage", {"kind": "choice_run", "usage": charge.usage})


@pytest.mark.parametrize("answer, code", [
    (httpx.Response(402, json={"code": "insufficient_credits", "balance": 2}), "insufficient_credits"),
    (httpx.Response(401, json={"code": "token_invalid"}), "account_required"),
    (httpx.Response(401, json={"code": "service_key_invalid"}), "billing_unavailable"), (httpx.Response(401), "billing_unavailable"),
    (httpx.Response(402), "billing_unavailable"), (httpx.Response(402, json=["insufficient_credits"]), "billing_unavailable"),
    (httpx.Response(409, json={"code": "hold_closed"}), "billing_unavailable"), (httpx.Response(429, json={"code": "too_many_open"}), "billing_unavailable"),
    (httpx.Response(500), "billing_unavailable"), (httpx.Response(200, text="<html>"), "billing_unavailable"), (httpx.Response(200, json=[]), "billing_unavailable"),
    (httpx.Response(200, json={"state": "released", "credits": 3, "balance": 1}), "billing_unavailable"),
    (httpx.Response(200, json={"state": "open", "credits": "3", "balance": 1}), "billing_unavailable"),
    (httpx.Response(200, json={"state": "open", "credits": 0, "balance": 1}), "billing_unavailable"),
    (httpx.Response(200, json={"state": "open", "credits": True, "balance": 1}), "billing_unavailable"),
    (httpx.Response(200, content=b'{"state":"open","credits":3,"x":"' + b"x" * 17000 + b'"}'), "billing_unavailable"),
    (httpx.Response(307, headers={"location": "https://evil.example/"}), "billing_unavailable"),
    (httpx.ConnectError("x"), "billing_unavailable"), (httpx.ReadTimeout("x"), "billing_unavailable"), (RuntimeError("x"), "billing_unavailable")])
def test_a_hold_that_did_not_work(service, charge, answer, code):
    service.answers["hold"] = answer
    with pytest.raises(AnalysisError) as error:
        hold(charge)
    assert error.value.code == code and charge.price == 0 and len(service.calls) == 1, "nothing is asked twice"


def test_a_redirect_is_not_followed(clock):
    asked = []

    def elsewhere(request):
        asked.append(str(request.url))
        return httpx.Response(307, headers={"location": "https://evil.example/"})
    with pytest.raises(AnalysisError, match="billing_unavailable"):
        hold(ScanCharge(BillingClient(URL, KEY, "server-run-1", httpx.MockTransport(elsewhere)), JOB))
    assert asked == [f"{URL}/v1/holds/{JOB}"], "the key and the token go nowhere else"


def test_a_slow_service_is_not_waited_for(service, charge, monkeypatch):
    assert module.ANSWER_SECONDS == 8
    monkeypatch.setattr(module, "ANSWER_SECONDS", 0.05)
    service.slow["hold"] = 5
    begun = time.perf_counter()
    with pytest.raises(AnalysisError, match="billing_unavailable"):
        hold(charge)
    assert time.perf_counter() - begun < 1


def test_the_key_and_the_token_are_never_shown(service, charge, caplog, capfd):
    caplog.set_level("DEBUG")
    service.answers["hold"] = httpx.Response(401, json={"code": "service_key_invalid", "token": TOKEN})
    with pytest.raises(AnalysisError):
        hold(charge)
    charge.close()
    shown = "".join(record.getMessage() for record in caplog.records) + "".join(capfd.readouterr()) + repr(service.client) + repr(charge) + repr(vars(charge))
    assert KEY not in shown and "secret" not in shown
    # The owner has to be able to find out what is wrong.
    assert "BILLING_SERVICE_KEY" in caplog.text


def test_the_log_says_what_kind_of_trouble_it_was(service, charge, caplog):
    service.answers["hold"] = httpx.Response(503)
    with pytest.raises(AnalysisError):
        hold(charge)
    assert "HTTP 503" in caplog.text and JOB not in "".join(record.getMessage() for record in caplog.records if record.name.startswith("backend"))


# --- What a scan costs -----------------------------------------------------------------------------------------

def result(charge): charge.note_result("result")
def choices(charge): charge.note_result("choices")
def fail(charge): charge.note_failure()
def cancel(charge): charge.note_user_cancel()


@pytest.mark.parametrize("events, ending, credits, balance", [
    ([result], ("settled", "result"), 3, 12), ([choices], ("settled", "choices"), 3, 12),
    ([cancel], ("settled", "user_cancel"), 3, 12), ([fail], ("released", "system"), 0, 15), ([], ("released", "system"), 0, 15),
    ([fail, cancel], ("released", "system"), 0, 15), ([cancel, fail], ("settled", "user_cancel"), 3, 12),
    ([result, cancel], ("settled", "result"), 3, 12), ([choices, cancel], ("settled", "choices"), 3, 12), ([result, fail], ("settled", "result"), 3, 12)])
def test_how_a_scan_that_has_started_ends(service, charge, events, ending, credits, balance):
    started(charge)
    for event in events:
        event(charge)
    assert charge.credits_used == credits and charge.close()
    assert service.ending(JOB) == ending and service.balance == balance and len(service.calls) == 2


@pytest.mark.parametrize("events", [[], [cancel], [fail], [cancel, fail]])
def test_a_scan_that_has_not_started_costs_nothing(service, charge, events):
    hold(charge)
    for event in events:
        event(charge)
    assert charge.credits_used == 0 and charge.close()
    assert service.ending(JOB) == ("released", "not_started") and service.balance == 15


def test_a_cancel_comes_before_the_start_or_after_it(charge):
    hold(charge).note_user_cancel()
    assert not charge.mark_started() and not charge.started and charge.credits_used == 0


def test_after_a_cancel_there_is_no_result(service, charge):
    started(charge).note_user_cancel()
    assert not charge.note_result("result") and charge.credits_used == 3
    charge.close()
    assert service.ending(JOB) == ("settled", "user_cancel")


def test_a_failure_and_a_cancel_at_the_same_time(service):
    """Whatever comes first counts, and both sides see the same."""
    for _ in range(50):
        one = ScanCharge(service.client, JOB)
        one.price, one.started = 3, True
        gate = threading.Barrier(3)
        seen = []

        def go(event):
            gate.wait()
            seen.append(event())
        threads = [threading.Thread(target=go, args=(event,)) for event in (one.note_failure, one.note_user_cancel, lambda: one.note_result("result"))]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        assert one.credits_used == (0 if one._first == "failure" else 3) and one.note_result("result") == (one._first == "result")


# --- Telling the service ---------------------------------------------------------------------------------------

def test_nothing_was_asked_so_nothing_is_told(service, charge):
    """A dish from the library, a photo that cannot be read, no free slot."""
    charge.note_failure()
    assert charge.close() and service.calls == []


def test_a_cancel_before_the_hold_closes_the_job_all_the_same(service, charge):
    """The user has been told "no credits used". That stays true whatever still arrives for this job."""
    charge.note_user_cancel()
    assert charge.close() and service.names() == ["release not_started"]


def test_a_hold_that_was_cut_off_is_released(service, charge):
    async def cut_off():
        service.slow["hold"] = 5
        task = asyncio.create_task(charge.hold(TOKEN))
        await asyncio.sleep(0.05)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    asyncio.run(cut_off())
    assert charge.close() and service.ending(JOB) == ("released", "not_started")


@pytest.mark.parametrize("answer, told", [
    (httpx.Response(500), True), (httpx.Response(502), True), (httpx.Response(503), True), (httpx.Response(504), True), (httpx.ReadTimeout("x"), True), (httpx.Response(200, json={}), True), (httpx.Response(200, text="?"), True),
    # A clear no: there is no hold of ours. With 409 the job may even be somebody else's.
    (httpx.Response(402, json={"code": "insufficient_credits"}), False), (httpx.Response(401, json={"code": "token_invalid"}), False),
    (httpx.Response(409, json={"code": "hold_closed"}), False), (httpx.Response(429, json={"code": "too_many_open"}), False)])
def test_a_hold_that_may_be_there_is_released_and_a_clear_no_is_not(service, charge, answer, told):
    service.answers["hold"] = answer
    with pytest.raises(AnalysisError):
        hold(charge)
    charge.note_failure()
    assert charge.close() and service.names() == (["hold", "release not_started"] if told else ["hold"])


def test_it_is_told_until_the_service_answers(service, charge, clock):
    started(charge).note_result("result")
    service.answers["settle"] = [httpx.Response(503), httpx.ConnectError("x"), httpx.Response(200, text="<html>"), httpx.Response(302)]
    assert charge.close()
    assert clock.pauses == [0.5, 1, 2, 4] and service.names() == ["hold"] + ["settle result"] * 5
    assert service.ending(JOB) == ("settled", "result") and service.balance == 12
    # Closed is closed.
    assert charge.close() and len(service.calls) == 6


@pytest.mark.parametrize("answer", [httpx.Response(401, json={"code": "service_key_invalid"}), httpx.Response(429), httpx.Response(404), httpx.Response(200)])
def test_only_the_services_own_yes_ends_the_telling(service, charge, clock, answer):
    started(charge).note_result("result")
    service.answers["settle"] = [answer]
    assert charge.close() and clock.pauses == [0.5] and service.ending(JOB) == ("settled", "result")


def test_a_cancel_after_the_end_changes_nothing(service, charge):
    assert started(charge).close() and service.ending(JOB) == ("released", "system")
    charge.note_user_cancel()
    assert charge.credits_used == 0


def test_every_word_about_the_end_waits_for_its_turn(charge):
    started(charge)
    for word in (charge.mark_started, charge.note_failure, charge.note_user_cancel, lambda: charge.note_result("result"), charge.close):
        with charge._lock:
            thread = threading.Thread(target=word, daemon=True)
            thread.start()
            thread.join(0.05)
            assert thread.is_alive()
        thread.join(5)


def test_the_first_try_does_not_wait(service, charge, clock):
    """Other work of the scan comes between the first try and the next ones."""
    started(charge).note_result("result")
    service.answers["settle"] = [httpx.Response(503), httpx.Response(503)]
    assert not charge.close(keep_trying=False) and clock.pauses == []
    assert charge.close() and clock.pauses == [0.5, 1] and service.names() == ["hold"] + ["settle result"] * 3


def test_it_gives_up_before_the_service_releases_the_hold(service, charge, clock, caplog):
    started(charge).note_result("result")
    service.answers["settle"] = httpx.Response(503)
    clock.now += 200  # The scan itself
    assert not charge.close()
    assert clock.pauses == [0.5, 1, 2, 4, 8, 16, 32, 60, 60, 60] and clock.now - 1000 <= 8 * 60
    assert "8 minutes" in caplog.text and JOB not in "".join(record.getMessage() for record in caplog.records if record.name.startswith("backend"))
    calls = len(service.calls)
    assert not charge.close() and len(service.calls) <= calls + 1


def test_what_happens_after_the_first_try_changes_nothing(service, charge):
    started(charge)
    service.answers["release"] = [httpx.Response(503)]
    charge.note_failure()
    assert not charge.close(keep_trying=False)
    assert charge.note_user_cancel() is None and not charge.note_result("result")
    assert charge.close() and service.names() == ["hold", "release system", "release system"] and service.balance == 15


# --- A result that got lost, and usage -------------------------------------------------------------------------

def test_a_lost_result(service):
    charge = ScanCharge(service.client, JOB)
    started(charge).note_result("result")
    charge.close()
    assert service.client.lost(JOB) == 0 and service.balance == 12, "the same server still has the result, or had it"
    later = BillingClient(URL, KEY, "server-run-2", httpx.MockTransport(service._answer))
    assert later.lost(JOB) == 3 and later.lost("unknown-job") == 0 and service.balance == 15
    # Asked again it is still true that they came back, and they come back once.
    assert later.lost(JOB) == 3 and service.balance == 15 and service.names()[-2:] == ["lost", "release system"]


def test_the_answer_about_a_lost_result_comes_too_late(service, monkeypatch):
    """The service had to wake up. It gave the credits back, and nobody heard it."""
    charge = ScanCharge(service.client, JOB)
    started(charge).note_result("result")
    charge.close()
    later = BillingClient(URL, KEY, "server-run-2", httpx.MockTransport(service._answer))
    monkeypatch.setattr(module, "ANSWER_SECONDS", 0.05)
    service.slow["lost"] = 5
    assert later.lost(JOB) is None and service.balance == 15
    service.slow.clear()
    monkeypatch.setattr(module, "ANSWER_SECONDS", 5)
    assert later.lost(JOB) == 3 and service.balance == 15


@pytest.mark.parametrize("answer", [httpx.Response(503), httpx.ReadTimeout("x"), httpx.Response(200, json={}), httpx.Response(200, json={"returned": -1}),
                                    httpx.Response(200, json={"returned": "3"}), httpx.Response(200, json=None)])
def test_no_answer_about_a_lost_result(service, answer):
    service.answers["lost"] = answer
    assert service.client.lost(JOB) is None


@pytest.mark.parametrize("answer", [httpx.Response(503), httpx.ReadTimeout("x"), httpx.Response(200, json={}), httpx.Response(200, json=[])])
def test_no_answer_about_credits_that_came_back_before_is_not_zero(service, answer):
    service.answers["lost"] = httpx.Response(200, json={"state": "released", "returned": 0})
    service.answers["release"] = answer
    assert service.client.lost(JOB) is None


def test_usage_is_sent_once_and_trouble_changes_nothing(service):
    service.client.report_usage("free_run", EMPTY)
    assert service.calls == [], "nothing was used"
    for answer in (httpx.Response(503), httpx.ConnectError("x")):
        service.answers["usage"] = answer
        service.client.report_usage("free_run", {**EMPTY, "calls": 2})
    assert service.names() == ["usage free_run"] * 2


def test_the_real_transport_is_used_without_one(monkeypatch):
    """A request that never leaves this computer, to see that the client is put together well."""
    client = BillingClient("https://127.0.0.1:9", KEY, "server-run-1")
    assert client.lost(JOB) is None
