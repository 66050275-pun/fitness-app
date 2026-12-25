"""What the app asks for with a session."""
from datetime import timedelta
import json

from google.api_core.exceptions import ServiceUnavailable
import jwt
import pytest

from billing_api import __version__
from billing_api.accounts import AccountStore, SignedOut
from billing_api.service_auth import read_scan_token
from billing_api.tests.conftest import APP, SERVICE_KEY, START, TOKEN_KEY
from billing_api.tests.person import Person
from billing_api.tests.test_accounts import documents

NO_USAGE = {"calls": 0, "promptTokens": 0, "completionTokens": 0}
WITH_SESSION = [("GET", "/v1/me"), ("GET", "/v1/history"), ("POST", "/v1/scan-token"), ("POST", "/v1/signout"), ("POST", "/v1/account/delete"),
                ("POST", "/v1/account/keep")]


def answer(response):
    return response.status_code, response.json()


@pytest.fixture
def account_id(person, client):
    person.sign_in()
    return next(client.collection("accounts").stream()).id


@pytest.fixture
def scan(person, store, account_id, clock):
    """One scan the way the app and the AI backend do it."""
    def run(job, end=None, reason="", price=3, wait=1):
        store.open_hold(account_id, job, "food_scan", price, "run-1", clock())
        clock.pass_time(seconds=wait)
        if end == "settle":
            store.settle_hold(job, reason, NO_USAGE, clock())
        if end == "release":
            store.release_hold(job, reason, NO_USAGE, clock())
        clock.pass_time(seconds=1)
    return run


# --------------------------------------------------------------------------------- reading

def test_what_everybody_may_know(serve):
    assert answer(serve().get("/v1/public")) == (200, {"providers": ["google", "email"], "price": {"foodScan": 3}, "trialCredits": 15})
    plain = serve(google_client_id="", mail_user="", trial_credits=0, price_food_scan=5).get("/v1/public")
    assert plain.json() == {"providers": [], "price": {"foodScan": 5}, "trialCredits": 0}


def test_me(person, account_id, scan, store, clock):
    assert answer(person.get("/v1/me")) == (200, {
        "account": {"email": "ann@gmail.com", "providers": ["google"], "createdAt": "2026-12-25T05:00:00Z", "deleteAfter": None},
        "wallet": {"monthly": 0, "other": 15, "total": 15, "held": 0, "nextExpiry": None}, "price": {"foodScan": 3}, "trialCredits": 15})
    scan("job-1")
    store.grant(account_id, "ad_reward", 3, "ad", "ad-1", clock(), START + timedelta(days=30))
    store.grant(account_id, "ad_reward", 2, "ad", "ad-2", clock(), START + timedelta(days=30))
    store.grant(account_id, "ad_reward", 4, "ad", "ad-3", clock(), START + timedelta(days=31))
    assert person.get("/v1/me").json()["wallet"] == {"monthly": 0, "other": 21, "total": 21, "held": 3,
                                                     "nextExpiry": {"credits": 5, "at": "2027-01-24T05:00:00Z"}}
    clock.pass_time(days=30)
    # Expired credits are not shown, also before anybody has written them off, and a forgotten hold holds nothing any more.
    assert person.get("/v1/me").json()["wallet"] == {"monthly": 0, "other": 19, "total": 19, "held": 0,
                                                     "nextExpiry": {"credits": 4, "at": "2027-01-25T05:00:00Z"}}


def test_credits_that_are_all_held_do_not_expire_next(serve, google, mailer, client, store, clock):
    person = Person(serve(trial_credits=0), google, mailer)
    person.sign_in()
    account_id = next(client.collection("accounts").stream()).id
    store.grant(account_id, "ad_reward", 3, "ad", "ad-1", clock(), START + timedelta(days=30))
    store.open_hold(account_id, "job-1", "food_scan", 3, "run-1", clock())
    assert person.get("/v1/me").json()["wallet"] == {"monthly": 0, "other": 0, "total": 0, "held": 3, "nextExpiry": None}


def test_a_forgotten_hold_does_not_lock_the_last_credits(person, account_id, store, clock, client):
    """The AI backend is gone, and nobody has closed the hold. The next one would give the credits back, but it needs a token."""
    store.open_hold(account_id, "job-1", "food_scan", 15, "run-1", clock())
    clock.pass_time(minutes=9)
    assert person.post("/v1/scan-token", jobId="job-2").status_code == 402
    clock.pass_time(minutes=2)
    before = store.read_wallet(account_id)
    assert person.get("/v1/me").json()["wallet"] == {"monthly": 0, "other": 15, "total": 15, "held": 0, "nextExpiry": None}
    token = person.post("/v1/scan-token", jobId="job-2").json()["token"]
    assert store.read_wallet(account_id) == before, "looking changes nothing"
    held = person.http.put("/v1/holds/job-2", headers={"X-Service-Key": SERVICE_KEY}, json={"token": token, "serverRun": "run-2"})
    assert answer(held) == (200, {"state": "open", "credits": 3, "balance": 12})


def test_a_monthly_quota_is_shown_apart(person, account_id, client):
    client.document(f"wallets/{account_id}").update({"monthly": {"periodKey": "2026-12", "granted": 100, "remaining": 40}})
    assert person.get("/v1/me").json()["wallet"] == {"monthly": 40, "other": 15, "total": 55, "held": 0, "nextExpiry": None}


@pytest.mark.parametrize("header", [None, "", "Bearer", "Bearer ", "Bearer " + "a" * 43, "Basic " + "a" * 43, SERVICE_KEY])
@pytest.mark.parametrize("method, path", WITH_SESSION)
def test_without_a_session(serve, client, method, path, header):
    headers = {} if header is None else {"Authorization": header}
    for body in (b"{}", b"not json", b"x" * 5000):  # nothing is read before that
        assert answer(serve().request(method, path, headers=headers, content=body)) == (401, {"code": "session_invalid"})
    assert list(client.collections()) == []


def test_a_session_is_no_service_key_and_the_other_way_round(person, account_id):
    assert person.http.post("/v1/usage", headers={"X-Service-Key": person.session}, json={}).status_code == 401
    assert person.http.get("/v1/me", headers={"X-Service-Key": SERVICE_KEY}).status_code == 401


# --------------------------------------------------------------------------------- history

def test_history_has_one_line_for_each_job(person, scan, store, account_id, clock):
    clock.pass_time(minutes=1)
    scan("job-1", "settle", "result")
    scan("job-2", "settle", "user_cancel")
    scan("job-3", "release", "system")
    scan("job-4", "settle", "choices")
    store.refund_lost("job-4", "run-2", clock())
    scan("job-5")
    store.grant(account_id, "adjustment", 5, "said sorry", "adjust-1", clock())
    clock.pass_time(seconds=1)
    body = person.get("/v1/history").json()
    assert body["next"] is None
    assert [(line["kind"], line["credits"], line["returned"], line["reason"]) for line in body["entries"]] == [
        ("adjustment", 5, 0, None), ("food_scan", 3, 0, None), ("food_scan", 3, 3, "result_lost"), ("food_scan", 3, 3, "system"),
        ("food_scan", 3, 0, "user_cancel"), ("food_scan", 3, 0, "result"), ("trial", 15, 0, None)]
    assert [line["at"] for line in body["entries"][5:]] == ["2026-12-25T05:01:00Z", "2026-12-25T05:00:00Z"], "a job is where it began"
    # The owner's own words and all numbers stay on the server.
    assert "sorry" not in json.dumps(body) and "job-" not in json.dumps(body) and all(set(line) == {"at", "kind", "credits", "returned", "reason"} for line in body["entries"])


def test_expired_credits_are_in_the_history(person, store, account_id, clock):
    clock.pass_time(seconds=1)
    store.grant(account_id, "ad_reward", 3, "ad", "ad-1", clock(), START + timedelta(days=30))
    clock.pass_time(days=30)
    store.write_off_expired(account_id, clock())
    assert [(line["kind"], line["credits"]) for line in person.get("/v1/history").json()["entries"]] == [("expired", 3), ("grant", 3), ("trial", 15)]


def test_history_in_pages(person, scan, store, account_id, clock):
    clock.pass_time(seconds=1)
    store.grant(account_id, "topup", 100, "test", "lot-1", clock())
    clock.pass_time(seconds=1)
    for number in range(33):
        scan(f"job-{number:02}", "settle" if number % 2 else "release", "result" if number % 2 else "system", price=1, wait=0)
    first = person.get("/v1/history").json()
    assert len(first["entries"]) == 30 and first["next"]
    second = person.get("/v1/history", before=first["next"]).json()
    assert len(second["entries"]) == 5 and second["next"] is None
    lines = first["entries"] + second["entries"]
    assert [line["at"] for line in lines] == sorted((line["at"] for line in lines), reverse=True)
    assert [line["kind"] for line in lines] == ["food_scan"] * 33 + ["grant", "trial"] and sum(line["returned"] for line in lines) == 17


def test_a_job_with_three_entries_is_one_line(person, scan, store, account_id, clock):
    """31 jobs that were charged and refunded. Their entries fill more than one search."""
    clock.pass_time(seconds=1)
    for number in range(31):
        scan(f"job-{number:02}", "settle", "choices", wait=0)
        store.refund_lost(f"job-{number:02}", "run-2", clock())
    first = person.get("/v1/history").json()
    second = person.get("/v1/history", before=first["next"]).json()
    assert [line["kind"] for line in first["entries"]] == ["food_scan"] * 30 and {line["returned"] for line in first["entries"]} == {3}
    assert [line["kind"] for line in second["entries"]] == ["food_scan", "trial"] and second["next"] is None


def test_a_full_last_page_has_no_next_one(person, store, account_id, clock):
    for number in range(29):
        clock.pass_time(seconds=1)
        store.grant(account_id, "topup", 1, "test", f"lot-{number:02}", clock())
    body = person.get("/v1/history").json()
    assert len(body["entries"]) == 30 and body["next"] is None


def test_history_pages_with_moments_that_are_very_close(person, store, account_id, clock):
    for number in range(35):
        clock.pass_time(microseconds=1)
        store.grant(account_id, "topup", number + 1, "test", f"lot-{number:02}", clock())
    first = person.get("/v1/history").json()
    second = person.get("/v1/history", before=first["next"]).json()
    assert [line["credits"] for line in first["entries"] + second["entries"]] == [*range(35, 0, -1), 15]


def test_history_pages_do_not_lose_lines_of_the_same_moment(person, store, account_id, clock):
    for number in range(35):
        store.grant(account_id, "topup", number + 1, "test", f"lot-{number:02}", clock())
    first = person.get("/v1/history").json()
    second = person.get("/v1/history", before=first["next"]).json()
    assert sorted(line["credits"] for line in first["entries"] + second["entries"]) == sorted([*range(1, 36), 15])


@pytest.mark.parametrize("before", ["x", "2026-12-25", "1_", "_a", "9" * 40 + "_a", "9" * 18 + "_a", "1_../x", "1_a/b"])
def test_a_page_that_does_not_exist(person, account_id, before):
    assert answer(person.get("/v1/history", before=before)) == (400, {"code": "request_invalid"})


# ------------------------------------------------------------------------------ scan token

def test_a_scan_token(person, account_id, clock):
    body = person.post("/v1/scan-token", jobId="job-1").json()
    assert (body["price"], body["expiresAt"]) == (3, "2026-12-25T05:05:00Z") and set(body) == {"token", "price", "expiresAt"}
    assert read_scan_token(TOKEN_KEY, body["token"], "job-1", clock()) == (account_id, "job-1", "food_scan", 3)
    held = person.http.put("/v1/holds/job-1", headers={"X-Service-Key": SERVICE_KEY}, json={"token": body["token"], "serverRun": "run-1"})
    assert answer(held) == (200, {"state": "open", "credits": 3, "balance": 12})


def test_the_token_has_the_owners_price(serve, google, mailer, clock):
    person = Person(serve(price_food_scan=5), google, mailer)
    person.sign_in()
    body = person.post("/v1/scan-token", jobId="job-1").json()
    assert body["price"] == read_scan_token(TOKEN_KEY, body["token"], "job-1", clock()).price == 5


def test_the_last_credits_can_be_used(person, account_id, scan):
    scan("job-1", "settle", "result", price=12)
    assert person.post("/v1/scan-token", jobId="job-2").status_code == 200


def test_not_enough_credits(person, account_id, scan):
    scan("job-1", "settle", "result", price=13)
    assert answer(person.post("/v1/scan-token", jobId="job-2")) == (402, {"code": "insufficient_credits", "balance": 2})


def test_no_wallet_at_all(serve, google, mailer):
    person = Person(serve(trial_credits=0), google, mailer)
    person.sign_in()
    assert answer(person.post("/v1/scan-token", jobId="job-1")) == (402, {"code": "insufficient_credits", "balance": 0})
    assert person.get("/v1/history").json() == {"entries": [], "next": None}


@pytest.mark.parametrize("body", [{}, {"jobId": ""}, {"jobId": "a/b"}, {"jobId": 5}, {"jobId": "a", "price": 1}, {"jobId": "a" * 81}])
def test_a_scan_token_for_nothing(person, account_id, body):
    assert answer(person.post("/v1/scan-token", **body)) == (400, {"code": "request_invalid"})


# ---------------------------------------------------------------------- sign out and delete

def test_sign_out(person, client):
    person.sign_in()
    other = person.session
    person.sign_in()
    assert person.post("/v1/signout", everywhere=False).status_code == 204 and person.get("/v1/me").status_code == 401
    person.session = other
    assert person.get("/v1/me").status_code == 200
    person.sign_in()
    assert person.post("/v1/signout", everywhere=True).status_code == 204 and documents(client, "sessions") == []


def delete(person, **claims):
    code = person.google_code(**claims)
    return person.post("/v1/account/delete", secret=person.secret, code=code)


def test_deleting_the_account(person, account_id, client, clock):
    assert answer(delete(person)) == (200, {"deleteAfter": "2027-01-01T05:00:00Z"})
    assert person.get("/v1/me").status_code == 401 and documents(client, "sessions") == []


def test_deleting_needs_a_new_sign_in_of_the_same_account(person, account_id, serve, google, mailer, client):
    other = Person(serve(), google, mailer)
    other.sign_in(sub="google-2", email="bob@gmail.com")
    code = other.google_code(sub="google-2", email="bob@gmail.com")
    assert answer(person.post("/v1/account/delete", secret=other.secret, code=code)) == (403, {"code": "other_account"})
    # Somebody who has no account yet does not get one this way.
    assert answer(delete(person, sub="google-3", email="cid@gmail.com")) == (403, {"code": "other_account"})
    assert answer(person.post("/v1/account/delete", secret=person.new_secret() and person.secret, code="123456")) == (410, {"code": "link_expired"})
    good = person.google_code()
    wrong = f"{(int(good) + 1) % 10 ** 6:06d}"
    assert answer(person.post("/v1/account/delete", secret=person.secret, code=wrong)) == (400, {"code": "code_wrong", "left": 4})
    assert [account["deleteAfter"] for account in documents(client, "accounts")] == [None, None] and person.get("/v1/me").status_code == 200


def test_the_other_way_to_sign_in_counts_as_the_same_account(person, account_id):
    code = person.email_code("ann@gmail.com")
    assert person.post("/v1/account/delete", secret=person.secret, code=code).status_code == 200


def test_not_while_a_scan_is_running(person, account_id, scan, clock):
    scan("job-1")
    assert answer(delete(person)) == (409, {"code": "open_hold"})
    assert person.get("/v1/me").json()["account"]["deleteAfter"] is None


def test_an_account_that_goes_while_it_is_deleted(person, account_id, monkeypatch):
    def request_deletion(*_):
        raise SignedOut
    monkeypatch.setattr(AccountStore, "request_deletion", request_deletion)
    assert answer(delete(person)) == (401, {"code": "session_invalid"})


def test_a_closing_account_gets_no_scan_token(person, account_id, client, clock):
    client.document(f"accounts/{account_id}").update({"deleteAfter": clock() + timedelta(days=7)})
    assert answer(person.post("/v1/scan-token", jobId="job-1")) == (403, {"code": "account_closing"})
    assert person.get("/v1/me").json()["account"]["deleteAfter"] == "2027-01-01T05:00:00Z"
    assert answer(person.post("/v1/account/keep")) == (200, {"deletionStopped": True})
    assert answer(person.post("/v1/account/keep")) == (200, {"deletionStopped": False})
    assert person.post("/v1/scan-token", jobId="job-1").status_code == 200


# ------------------------------------------------------------------------------- the browser

def cors(response):
    return {name: value for name, value in response.headers.items() if name.startswith("access-control-")}


def test_the_app_may_read_the_answers(person, account_id):
    for response in (person.get("/v1/public"), person.get("/v1/me"), person.post("/v1/scan-token"), person.post("/v1/links/complete")):
        assert cors(response) == {"access-control-allow-origin": APP} and "origin" in response.headers["vary"].lower()
        assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("path", ["/v1/me", "/v1/links/email", "/v1/account/delete"])
def test_the_browser_asks_first(serve, path):
    ask = {"Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type"}
    allowed = serve().options(path, headers={"Origin": APP, **ask})
    assert allowed.status_code == 204 and cors(allowed) == {"access-control-allow-origin": APP, "access-control-allow-methods": "GET, POST",
                                                            "access-control-allow-headers": "authorization, content-type", "access-control-max-age": "600"}
    for origin in ("https://evil.example", APP + ".evil.example", "null", "http://localhost:8501", APP.replace("https", "http")):
        assert cors(serve().options(path, headers={"Origin": origin, **ask})) == {}, origin


def test_nobody_else_gets_a_header(person, account_id):
    for origin in ("https://evil.example", "null", "http://localhost:8501", None):
        response = person.http.get("/v1/me", headers={**({"Origin": origin} if origin else {}), "Authorization": f"Bearer {person.session}"})
        assert cors(response) == {} and "ann@gmail.com" in response.text
        # The address in the answer must not stay in a cache that others share.
        assert response.headers["cache-control"] == "no-store" and "origin" in response.headers["vary"].lower()
    for method, path in (("GET", "/"), ("GET", "/privacy"), ("GET", "/health"), ("GET", "/account/delete"), ("PUT", "/v1/holds/job-1"), ("POST", "/v1/usage"),
                         ("POST", "/internal/maintenance"), ("GET", "/signin/google"), ("GET", "/nowhere")):
        assert cors(person.http.request(method, path, headers={"Origin": APP})) == {}, path


def test_localhost_while_developing(serve):
    http = serve(dev=True)
    assert cors(http.get("/v1/public", headers={"Origin": "http://localhost:8501"})) == {"access-control-allow-origin": "http://localhost:8501"}


def test_the_app_can_read_trouble_too(person, account_id, monkeypatch):
    def signed_in(*_):
        raise ServiceUnavailable("x")
    monkeypatch.setattr(AccountStore, "signed_in", signed_in)
    response = person.get("/v1/me")
    assert answer(response) == (503, {"code": "unavailable"}) and cors(response) == {"access-control-allow-origin": APP}


@pytest.mark.parametrize("path", ["/v1/links/email", "/v1/links/complete"])
def test_another_website_cannot_use_its_visitors(serve, mailer, path):
    """A form of another website is sent without asking first, but never as JSON."""
    body = json.dumps({"link": "a" * 43, "email": "ann@gmail.com", "language": "en"})
    for kind in ("text/plain", "text/plain; application/json", "application/x-www-form-urlencoded", None):
        headers = {"Origin": "https://evil.example", **({"Content-Type": kind} if kind else {})}
        assert answer(serve().post(path, content=body, headers=headers)) == (400, {"code": "request_invalid"})
    assert mailer.sent == []
    assert serve().post("/v1/links/email", content=body, headers={"Content-Type": "application/json; charset=utf-8"}).status_code == 202


def test_a_code_counts_only_as_json(person):
    code = person.google_code()
    body = json.dumps({"secret": person.secret, "code": code})
    refused = person.http.post("/v1/links/complete", content=body, headers={"Content-Type": "text/plain; application/json"})
    assert answer(refused) == (400, {"code": "request_invalid"}) and person.complete(code).status_code == 200


def test_a_token_of_one_kind_is_not_taken_for_another(person, account_id, clock):
    """Everything is signed with one key, so the audience has to keep them apart."""
    scan = person.post("/v1/scan-token", jobId="job-1").json()["token"]
    person.http.cookies.set("__Host-signin", scan)
    assert person.http.get("/signin/google/callback", params={"state": "x", "code": "y"}).status_code == 400
    person.http.cookies.set("__Host-delete", scan)
    assert "ann@gmail.com" not in person.http.get("/account/delete").text
    cookie = jwt.encode({"aud": "signin", "sub": account_id, "exp": clock() + timedelta(minutes=5)}, TOKEN_KEY, algorithm="HS256")
    held = person.http.put("/v1/holds/job-1", headers={"X-Service-Key": SERVICE_KEY}, json={"token": cookie, "serverRun": "run-1"})
    assert answer(held) == (401, {"code": "token_invalid"})


def test_health_is_as_before(serve):
    assert answer(serve().get("/health")) == (200, {"ok": True, "version": __version__})
