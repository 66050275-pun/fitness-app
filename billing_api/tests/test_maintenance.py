"""The cleanup that Cloud Scheduler starts every half hour."""
from concurrent.futures import ThreadPoolExecutor

import pytest

from billing_api.accounts import link_of
from billing_api.tests.fakes import BILLING, CRON, FakeGoogle
from billing_api.tests.test_accounts import by_google, documents, everything, new_secret

PATH = "/internal/maintenance"


@pytest.fixture
def cron(google):
    def token(**claims):
        return {"Authorization": "Bearer " + google.token(**{"aud": BILLING, "sub": "cron-1", "email": CRON, "nonce": None, **claims})}
    return token


@pytest.fixture
def leftovers(accounts, store, clock, account):
    """One of everything that is over."""
    secret = new_secret()
    code = accounts.start_link(link_of(secret), by_google(), clock())
    gone = accounts.finish_link(secret, code, clock()).account_id
    accounts.request_deletion(gone, clock())
    accounts.may_mail("ann@gmail.com", "203.0.113.9", clock())
    clock.pass_time(days=7)
    store.grant(account, "trial", 15, "trial", "trial", clock())
    store.open_hold(account, "job-1", "food_scan", 3, "run-1", clock())
    clock.pass_time(minutes=11)
    return gone


def test_everything_that_is_over_goes(serve, cron, leftovers, client, store, account):
    http = serve()
    first = http.post(PATH, headers=cron())
    assert (first.status_code, first.json()) == (200, {"released": 1, "erased": 1, "deleted": 3})
    assert documents(client, "accounts") == documents(client, "counters") == documents(client, "links") == []
    assert store.read_wallet(account)["open"] == {}
    assert http.post(PATH, headers=cron()).json() == {"released": 0, "erased": 0, "deleted": 0}


def test_two_at_once(serve, cron, leftovers, client):
    http, headers = serve(), cron()
    with ThreadPoolExecutor(2) as pool:
        answers = list(pool.map(lambda _: http.post(PATH, headers=headers), range(2)))
    assert [answer.status_code for answer in answers] == [200, 200]
    assert sum(answer.json()["released"] for answer in answers) == sum(answer.json()["erased"] for answer in answers) == 1
    assert documents(client, "accounts") == []


@pytest.mark.parametrize("claims", [{"aud": "https://other.example"}, {"aud": BILLING + "/"}, {"iss": "https://accounts.example"}, {"email": "somebody@demo.iam.gserviceaccount.com"},
                                    {"email": None}, {"email_verified": False}, {"email_verified": None}, {"exp": 1}])
def test_a_token_of_somebody_else(serve, cron, leftovers, client, claims):
    before = everything(client)
    answer = serve().post(PATH, headers=cron(**claims))
    assert (answer.status_code, answer.json()) == (401, {"code": "not_allowed"}) and everything(client) == before


def test_without_a_token(serve, leftovers, client, clock, person):
    before = everything(client)
    stranger = FakeGoogle(clock)
    for headers in ({}, {"Authorization": "Bearer "}, {"Authorization": "Bearer x"}, {"Authorization": "Bearer " + stranger.token(aud=BILLING, email=CRON)},
                    {"X-Service-Key": "x"}):
        assert serve().post(PATH, headers=headers).status_code == 401
    assert everything(client) == before


def test_nobody_may_when_no_account_is_set(serve, cron, leftovers):
    assert serve(maintenance_account="").post(PATH, headers=cron(email="")).status_code == 401
    assert serve(maintenance_account="").post(PATH, headers=cron(email=None)).status_code == 401


def test_when_google_does_not_give_its_keys(cron, leftovers, store, clock, client, caplog):
    """Not a refusal: Cloud Scheduler tries again."""
    from fastapi.testclient import TestClient
    import httpx

    from billing_api.app import create_app
    from billing_api.tests.conftest import FULL
    down = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(503)))
    before = everything(client)
    answer = TestClient(create_app(FULL, store, clock, http=down)).post(PATH, headers=cron())
    assert (answer.status_code, answer.json()) == (503, {"code": "unavailable"}) and everything(client) == before
    assert "Traceback" not in caplog.text


def test_the_sign_in_client_is_no_audience(serve, cron, google):
    from billing_api.tests.fakes import CLIENT_ID
    assert serve().post(PATH, headers=cron(aud=CLIENT_ID)).status_code == 401
