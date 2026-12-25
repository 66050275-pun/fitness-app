"""The endpoints for the AI backend, over HTTP and against the Firestore emulator."""
import asyncio
from dataclasses import replace
from datetime import timedelta
import json
import logging

from fastapi.testclient import TestClient
from google.api_core.exceptions import RetryError, ServiceUnavailable
import jwt
import pytest

from billing_api import __version__, service_auth
from billing_api import wallet as rules
from billing_api import app as app_module
from billing_api import http_tools
from billing_api.app import create_app, from_environment
from billing_api.store import StoreBusy
from billing_api.tests.conftest import EMAIL, OLD_SERVICE_KEY, SERVICE_KEY, SETTINGS, TOKEN_KEY

KEY = {"X-Service-Key": SERVICE_KEY}
USED = {"calls": 7, "promptTokens": 5000, "completionTokens": 3500}
ENDPOINTS = [("PUT", "/v1/holds/job-1"), ("POST", "/v1/holds/job-1/settle"), ("POST", "/v1/holds/job-1/release"),
             ("POST", "/v1/holds/job-1/lost"), ("POST", "/v1/usage")]


@pytest.fixture
def http(store, clock):
    return TestClient(create_app(SETTINGS, store, clock), headers=KEY)


@pytest.fixture
def scan(http, store, clock, account):
    """Asks for a hold the way the AI backend does."""
    store.grant(account, "topup", 9, "test", "lot-1", clock())

    def ask(job="job-1", price=3, **body):
        token = service_auth.issue_scan_token(TOKEN_KEY, account, job, price, clock())
        return http.put(f"/v1/holds/{job}", json={"token": token, "serverRun": "run-1", **body})
    return ask


def answer(response):
    return response.status_code, response.json()


def balance(store, account, clock):
    return rules.balance(store.read_wallet(account), clock())


def test_health_needs_no_key(store, clock):
    assert answer(TestClient(create_app(SETTINGS, store, clock)).get("/health")) == (200, {"ok": True, "version": __version__})


def test_from_hold_to_settle(http, scan):
    assert answer(scan()) == (200, {"state": "open", "credits": 3, "balance": 6})
    for _ in range(2):
        assert answer(http.post("/v1/holds/job-1/settle", json={"reason": "result", "usage": USED})) == (200, {"state": "settled", "credits": 3})
    assert answer(http.post("/v1/holds/job-1/release", json={"reason": "system", "usage": USED})) == (200, {"state": "settled", "credits": 3})
    assert answer(scan()) == (409, {"code": "hold_closed"})


def test_from_hold_to_release(http, scan, store, account, clock):
    scan()
    assert answer(http.post("/v1/holds/job-1/release", json={"reason": "system", "usage": USED})) == (200, {"state": "released", "credits": 3})
    assert balance(store, account, clock) == 9


def test_reasons_and_usage_are_passed_on(http, scan, store, clock):
    scan("a")
    http.post("/v1/holds/a/settle", json={"reason": "user_cancel", "usage": USED})
    scan("b")
    once = {"calls": 1, "promptTokens": 2, "completionTokens": 3}
    http.post("/v1/holds/b/release", json={"reason": "not_started", "usage": once})
    assert store.read_stats(1, clock()) == [{"settle": {"user_cancel": {"count": 1, **USED}}, "release": {"not_started": {"count": 1, **once}}}]


def test_refusals_of_a_hold(scan):
    assert answer(scan("dear", price=10)) == (402, {"code": "insufficient_credits", "balance": 9})
    for job in ("a", "b", "c", "d", "e"):
        assert scan(job, price=1).status_code == 200
    assert answer(scan("f", price=1)) == (429, {"code": "too_many_open"})


def test_a_lost_result(http, scan, clock):
    scan()
    http.post("/v1/holds/job-1/settle", json={"reason": "choices", "usage": USED})
    assert answer(http.post("/v1/holds/job-1/lost", json={"serverRun": "run-1"})) == (200, {"state": "settled", "returned": 0})
    clock.pass_time(minutes=19)
    assert answer(http.post("/v1/holds/job-1/lost", json={"serverRun": "run-2"})) == (200, {"state": "released", "returned": 3})
    assert answer(http.post("/v1/holds/job-9/lost", json={"serverRun": "run-2"})) == (200, {"state": "unknown", "returned": 0})


def test_usage(http, store, clock):
    response = http.post("/v1/usage", json={"kind": "free_run", "usage": USED})
    assert response.status_code == 204 and response.content == b""
    assert store.read_stats(1, clock())[0]["run"]["free_run"]["calls"] == 7


@pytest.mark.parametrize("headers", [{}, {"X-Service-Key": ""}, {"X-Service-Key": SERVICE_KEY[:-1]}, {"X-Service-Key": f"{SERVICE_KEY},{OLD_SERVICE_KEY}"}])
@pytest.mark.parametrize("method, path", ENDPOINTS)
def test_without_the_service_key(store, clock, client, method, path, headers):
    outsider = TestClient(create_app(SETTINGS, store, clock))
    for body in (b"{}", b"not json", b"x" * 5000):  # the key is checked before anything is read
        assert answer(outsider.request(method, path, headers=headers, content=body)) == (401, {"code": "service_key_invalid"})
    assert list(client.collections()) == []


def test_the_second_key_works_too(store, clock):
    http = TestClient(create_app(SETTINGS, store, clock), headers={"X-Service-Key": OLD_SERVICE_KEY})
    assert http.post("/v1/usage", json={"kind": "free_run", "usage": USED}).status_code == 204


def test_a_wrong_token_holds_nothing(http, scan, store, client, account, clock):
    def token(key=TOKEN_KEY, job="job-1", **change):
        claims = jwt.decode(service_auth.issue_scan_token(TOKEN_KEY, account, job, 3, clock()), options={"verify_signature": False})
        return jwt.encode({**claims, **change}, key, algorithm="HS256")

    expired = token()
    clock.pass_time(minutes=5)
    for wrong in (expired, token("k" * 40), token(job="job-2"), token(aud="app"), token(sub="a/b"), "nonsense"):
        assert answer(http.put("/v1/holds/job-1", json={"token": wrong, "serverRun": "run-1"})) == (401, {"code": "token_invalid"})
    assert balance(store, account, clock) == 9 and list(client.collection("holds").stream()) == []


def test_the_price_the_user_saw_counts(store, clock, account):
    store.grant(account, "topup", 9, "test", "lot-1", clock())
    token = service_auth.issue_scan_token(TOKEN_KEY, account, "job-1", 3, clock())
    dearer = TestClient(create_app(replace(SETTINGS, price_food_scan=5), store, clock), headers=KEY)
    assert dearer.put("/v1/holds/job-1", json={"token": token, "serverRun": "run-1"}).json()["credits"] == 3


@pytest.mark.parametrize("method, path, body", [
    ("PUT", "/v1/holds/job-1", {"token": "t"}), ("PUT", "/v1/holds/job-1", {"token": "t", "serverRun": "run-1", "price": 1}),
    ("PUT", "/v1/holds/job-1", {"token": "t", "serverRun": "run 1"}), ("PUT", "/v1/holds/job_1", {"token": "t", "serverRun": "run-1"}),
    ("PUT", "/v1/holds/" + "j" * 81, {"token": "t", "serverRun": "run-1"}),
    ("POST", "/v1/holds/job-1/settle", {"reason": "system", "usage": USED}), ("POST", "/v1/holds/job-1/settle", {"reason": "result"}),
    ("POST", "/v1/holds/job-1/settle", {"reason": "result", "usage": {**USED, "calls": -1}}),
    ("POST", "/v1/holds/job-1/settle", {"reason": "result", "usage": {**USED, "calls": "7"}}),
    ("POST", "/v1/holds/job-1/settle", {"reason": "result", "usage": {**USED, "calls": 10 ** 30}}),
    ("POST", "/v1/holds/job-1/settle", {"reason": "result", "usage": {**USED, "dish": 1}}),
    ("POST", "/v1/holds/job-1/release", {"reason": "stale", "usage": USED}), ("POST", "/v1/holds/job-1/release", {"reason": "result", "usage": USED}),
    ("POST", "/v1/holds/job_1/settle", {"reason": "result", "usage": USED}), ("POST", "/v1/holds/job_1/lost", {"serverRun": "run-1"}),
    ("POST", "/v1/holds/job-1/lost", {}), ("POST", "/v1/usage", {"kind": "scan", "usage": USED}), ("POST", "/v1/usage", []),
])
def test_wrong_requests_are_refused_and_not_repeated_back(http, client, method, path, body):
    assert answer(http.request(method, path, json=body)) == (400, {"code": "request_invalid"})
    assert list(client.collections()) == []


def test_a_body_over_4_kb_is_refused(http):
    def body(size):
        text = json.dumps({"kind": "free_run", "usage": USED}).encode()
        return text + b" " * (size - len(text))

    assert http.post("/v1/usage", content=body(4096)).status_code == 204
    assert answer(http.post("/v1/usage", content=body(4097))) == (400, {"code": "request_invalid"})
    in_pieces = (piece for piece in [body(4096), b" " * 4096])  # no Content-Length
    assert http.post("/v1/usage", content=in_pieces).status_code == 400
    assert http.post("/v1/usage", content=b"").status_code == 400


def test_a_body_that_never_ends_is_not_waited_for(store, clock, monkeypatch):
    """Somebody opens many requests and sends one byte now and then."""
    monkeypatch.setattr(http_tools, "MAX_BODY_SECONDS", 0.05)
    answers = []

    async def receive():
        await asyncio.sleep(0.01)
        return {"type": "http.request", "body": b" ", "more_body": True}

    async def send(message):
        answers.append(message)
    for path, status in (("/v1/links/complete", 400), ("/account/delete/email", 404)):
        headers = [(b"host", b"billing.example"), (b"origin", b"https://billing.example"), (b"content-type", b"application/json")]
        scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST", "scheme": "https", "path": path, "raw_path": path.encode(),
                 "query_string": b"", "root_path": "", "headers": headers, "client": ("203.0.113.9", 1), "server": ("billing.example", 443)}
        asyncio.run(asyncio.wait_for(create_app(SETTINGS, store, clock)(scope, receive, send), 5))
        assert answers[0]["status"] == status
        answers.clear()


def test_no_pages_about_the_endpoints(http):
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert http.get(path).status_code == 404


@pytest.mark.parametrize("trouble", [ServiceUnavailable("down"), RetryError("too late", None), StoreBusy()])
def test_trouble_that_passes_is_a_503(clock, trouble):
    class Down:
        client = None

        def add_usage(self, *_):
            raise trouble

    response = TestClient(create_app(SETTINGS, Down(), clock), headers=KEY).post("/v1/usage", json={"kind": "free_run", "usage": USED})
    assert answer(response) == (503, {"code": "unavailable"})


def test_trouble_is_answered_and_logged_without_details(clock, caplog):
    class Broken:
        client = None

        def settle_hold(self, *_):
            raise RuntimeError(f"cannot save {EMAIL}")

    class Down:
        client = None

        def settle_hold(self, *_):
            raise ServiceUnavailable(f"wallet of {EMAIL}")

    body = {"reason": "result", "usage": USED}
    for broken, status, code in ((Broken(), 500, "server_error"), (Down(), 503, "unavailable")):
        response = TestClient(create_app(SETTINGS, broken, clock), headers=KEY).post("/v1/holds/job-1/settle", json=body)
        assert answer(response) == (status, {"code": code})
    messages = [record.getMessage() for record in caplog.records if record.name == "billing_api" and record.levelno >= logging.WARNING]
    assert len(messages) == 2 and "RuntimeError" in messages[0] and "test_app.py" in messages[0] and "ServiceUnavailable" in messages[1]


def test_the_service_does_not_start_with_a_bad_setting(monkeypatch):
    monkeypatch.setenv("BILLING_SERVICE_KEY", "too-short-to-be-a-key")
    monkeypatch.setenv("BILLING_TOKEN_KEY", TOKEN_KEY)
    with pytest.raises(SystemExit) as stop:
        from_environment()
    assert "BILLING_SERVICE_KEY" in str(stop.value) and "too-short" not in str(stop.value)


def test_a_way_to_sign_in_that_is_only_half_set_up_is_named(emulator, monkeypatch, caplog):
    monkeypatch.setenv("BILLING_SERVICE_KEY", SERVICE_KEY)
    monkeypatch.setenv("BILLING_TOKEN_KEY", TOKEN_KEY)
    monkeypatch.setenv("MAIL_USER", EMAIL)
    from_environment()
    assert "Sign-in with email is off: it needs MAIL_USER and MAIL_PASSWORD." in caplog.text and "Google" not in caplog.text


def test_the_service_starts_from_the_environment(emulator, monkeypatch):
    monkeypatch.setenv("BILLING_SERVICE_KEY", SERVICE_KEY)
    monkeypatch.setenv("BILLING_TOKEN_KEY", TOKEN_KEY)
    monkeypatch.setenv("HOLD_MAX_SECONDS", "900")
    made = []
    monkeypatch.setattr(app_module, "create_app", lambda *parts: made.append(parts) or create_app(*parts))
    http = TestClient(from_environment(), headers=KEY)
    (settings, store, clock), = made
    assert settings.hold_max_seconds == store.hold_max_seconds == 900 and clock().utcoffset() == timedelta(0)
    assert answer(http.post("/v1/holds/nobody/lost", json={"serverRun": "run-1"})) == (200, {"state": "unknown", "returned": 0})
