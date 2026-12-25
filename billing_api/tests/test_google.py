"""What we ask Google for, and which of its answers count."""
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import threading
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
import pytest

from billing_api import google as google_module
from billing_api.accounts import Identity
from billing_api.google import GoogleRefusedUs, GoogleSignIn, GoogleTokens, GoogleUnavailable, SignInRefused, TokenRefused
from billing_api.tests.fakes import BILLING, CLIENT_ID, CLIENT_SECRET, FakeGoogle


@pytest.fixture
def google(clock, secrets_seen):
    secrets_seen += [CLIENT_SECRET, "ann@gmail.com", "ann@work.example"]
    return FakeGoogle(clock)


@pytest.fixture
def sign_in(google, clock):
    return GoogleSignIn(CLIENT_ID, CLIENT_SECRET, f"{BILLING}/signin/google/callback", GoogleTokens(google.http, clock), google.http)


def finish(google, sign_in, nonce="nonce-1", expected="nonce-1"):
    google.agree(sign_in.address("state-1", nonce, "verifier-1", "th"))
    return sign_in.identity("auth-code-1", "verifier-1", expected)


def test_we_ask_for_the_address_and_nothing_else(sign_in):
    address = urlsplit(sign_in.address("state-1", "nonce-1", "verifier-1", "th"))
    asked = {name: values for name, values in parse_qs(address.query).items()}
    assert f"{address.scheme}://{address.netloc}{address.path}" == "https://accounts.google.com/o/oauth2/v2/auth"
    assert asked == {"client_id": [CLIENT_ID], "redirect_uri": [f"{BILLING}/signin/google/callback"], "response_type": ["code"],
                     "scope": ["openid email"], "state": ["state-1"], "nonce": ["nonce-1"], "code_challenge_method": ["S256"],
                     "code_challenge": [base64.urlsafe_b64encode(hashlib.sha256(b"verifier-1").digest()).decode().rstrip("=")],
                     "prompt": ["select_account"], "hl": ["th"]}
    assert "verifier-1" not in address.query and CLIENT_SECRET not in address.query


def test_a_good_answer(google, sign_in):
    assert finish(google, sign_in) == Identity("google", "google-1", "ann@gmail.com", True)
    google.claims = {"email": "Ann@Work.example", "hd": "work.example"}
    assert finish(google, sign_in) == Identity("google", "google-1", "ann@work.example", True)
    google.claims = {"email": "ann@work.example"}
    assert finish(google, sign_in) == Identity("google", "google-1", "ann@work.example", False)


def test_a_name_and_a_picture_are_not_taken_even_when_they_come(google, sign_in):
    google.claims = {"name": "Ann Example", "picture": "https://example.com/ann.jpg", "given_name": "Ann"}
    assert "Example" not in str(finish(google, sign_in)) and "jpg" not in str(finish(google, sign_in))


@pytest.mark.parametrize("claims", [
    {"aud": "another-client"}, {"aud": [CLIENT_ID, "another-client"]}, {"iss": "https://accounts.example"}, {"iss": None}, {"aud": None}, {"sub": None},
    {"sub": ""}, {"sub": 5}, {"email": None}, {"email": ""}, {"email": 5}, {"email_verified": False}, {"email_verified": None}, {"email_verified": "false"},
    {"email_verified": "true"}, {"email": "ann@gmail.com\n"},
    {"nonce": None}, {"nonce": "another"}, {"exp": None}, {"iat": None}])
def test_claims_that_are_refused(google, sign_in, claims):
    google.claims = claims
    with pytest.raises(SignInRefused):
        finish(google, sign_in)


def test_the_nonce_of_another_sign_in(google, sign_in):
    with pytest.raises(SignInRefused):
        finish(google, sign_in, nonce="nonce-1", expected="nonce-2")


def test_time(google, clock):
    tokens = GoogleTokens(google.http, clock)
    token = google.token()
    clock.pass_time(seconds=3599)
    assert tokens.check(token, CLIENT_ID)["sub"] == "google-1"
    clock.pass_time(seconds=1)
    with pytest.raises(TokenRefused):
        tokens.check(token, CLIENT_ID)
    with pytest.raises(TokenRefused):  # Made an hour from now
        tokens.check(google.token(iat=int(clock().timestamp()) + 3600, exp=int(clock().timestamp()) + 7200), CLIENT_ID)
    # Two clocks are never quite the same.
    assert tokens.check(google.token(iat=int(clock().timestamp()) + 5), CLIENT_ID)["sub"] == "google-1"


def test_google_has_two_names(google, clock):
    assert GoogleTokens(google.http, clock).check(google.token(iss="accounts.google.com"), CLIENT_ID)["sub"] == "google-1"


def test_tokens_that_google_did_not_sign(google, clock):
    tokens = GoogleTokens(google.http, clock)
    stranger = FakeGoogle(clock)
    good = google.token()
    head, body, _ = good.split(".")
    unsigned = jwt.encode(jwt.decode(good, options={"verify_signature": False}), None, algorithm="none", headers={"kid": "key-1"})
    with_our_id = jwt.encode(jwt.decode(good, options={"verify_signature": False}), CLIENT_ID * 2, algorithm="HS256", headers={"kid": "key-1"})
    without_kid = jwt.encode(jwt.decode(good, options={"verify_signature": False}), google.keys["key-1"], algorithm="RS256")
    for bad in (stranger.token(), f"{head}.{body}.", unsigned, with_our_id, without_kid, "", "a.b.c", "x" * 20_000):
        with pytest.raises(TokenRefused):
            tokens.check(bad, CLIENT_ID)


def test_googles_keys_are_kept_for_an_hour_and_new_ones_are_found(google, clock):
    tokens = GoogleTokens(google.http, clock)
    for _ in range(3):
        tokens.check(google.token(), CLIENT_ID)
    assert len(google.requests) == 1
    # Google signs with a new key.
    google.keys["key-2"] = FakeGoogle(clock).keys["key-1"]
    google.kid = "key-2"
    clock.pass_time(minutes=2)
    tokens.check(google.token(), CLIENT_ID)
    assert len(google.requests) == 2
    # Made-up keys do not make us ask again and again.
    stranger = FakeGoogle(clock)
    stranger.keys = {"made-up": stranger.keys["key-1"]}
    stranger.kid = "made-up"
    for _ in range(3):
        with pytest.raises(TokenRefused):
            tokens.check(stranger.token(), CLIENT_ID)
    assert len(google.requests) == 2
    # A key that Google took back is gone after an hour.
    old = google.keys.pop("key-1")
    clock.pass_time(hours=1)
    signer = FakeGoogle(clock)
    signer.keys = {"key-1": old}
    with pytest.raises(TokenRefused):
        tokens.check(signer.token(), CLIENT_ID)


@pytest.mark.parametrize("says, error", [
    (httpx.Response(400, json={"error": "invalid_grant"}), SignInRefused), (httpx.Response(400, json={"error": "redirect_uri_mismatch"}), GoogleUnavailable), (httpx.Response(401, json={"error": "invalid_client"}), GoogleUnavailable),
    (httpx.Response(503), GoogleUnavailable), (httpx.ConnectTimeout("x"), GoogleUnavailable), (httpx.Response(200, text="<html>"), GoogleUnavailable),
    (httpx.Response(200, json=[]), GoogleUnavailable), (httpx.Response(200, json={"access_token": "x"}), GoogleUnavailable),
    (httpx.Response(302, headers={"location": "https://example.com"}), GoogleUnavailable)])
def test_trouble_at_google(google, sign_in, says, error):
    google.says = says
    with pytest.raises(error):
        finish(google, sign_in)


@pytest.mark.parametrize("says, word", [
    (httpx.Response(401, json={"error": "invalid_client", "error_description": "for ann@gmail.com"}), "invalid_client"),
    (httpx.Response(400, json={"error": "redirect_uri_mismatch"}), "redirect_uri_mismatch"),
    (httpx.Response(400, json={"error": "Something else, for ann@gmail.com"}), "HTTP 400"), (httpx.Response(403, json={"error": {"code": 403}}), "HTTP 403")])
def test_when_google_refuses_the_service_itself_the_log_says_why(google, sign_in, caplog, says, word):
    """Trying again does not help then: the owner has to change something."""
    google.says = says
    with pytest.raises(GoogleRefusedUs):
        finish(google, sign_in)
    assert f"Google refuses our sign-in: {word}" in caplog.text


@pytest.mark.parametrize("says", [httpx.Response(503, json={"error": "backend_error"}), httpx.Response(429, json={"error": "rate_limited"}), httpx.ConnectTimeout("x")])
def test_trouble_that_passes_is_not_a_refusal(google, sign_in, caplog, says):
    google.says = says
    with pytest.raises(GoogleUnavailable) as error:
        finish(google, sign_in)
    assert type(error.value) is GoogleUnavailable and "refuses" not in caplog.text


def test_without_googles_keys_nobody_gets_in(clock):
    for answer in (httpx.Response(500), httpx.Response(200, json={"keys": "x"}), httpx.Response(200, json={"keys": [{"kid": "key-1", "kty": "oct"}]})):
        google = FakeGoogle(clock)
        tokens = GoogleTokens(httpx.Client(transport=httpx.MockTransport(lambda _, answer=answer: answer)), clock)
        with pytest.raises((GoogleUnavailable, TokenRefused)):
            tokens.check(google.token(), CLIENT_ID)


def test_one_failure_is_not_remembered(google, clock):
    tokens = GoogleTokens(httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(503))), clock)
    with pytest.raises(GoogleUnavailable):
        tokens.check(google.token(), CLIENT_ID)
    tokens._http = google.http
    assert tokens.check(google.token(), CLIENT_ID)["sub"] == "google-1"


def test_while_google_is_slow_the_others_do_not_wait_for_ever(google, clock, monkeypatch):
    monkeypatch.setattr(google_module, "WAIT_FOR_KEYS", 0.05)
    asked, answer = threading.Event(), threading.Event()

    def slow(request):
        asked.set()
        assert answer.wait(10)
        return google._answer(request)
    tokens = GoogleTokens(httpx.Client(transport=httpx.MockTransport(slow)), clock)
    with ThreadPoolExecutor(1) as pool:
        first = pool.submit(tokens.check, google.token(), CLIENT_ID)
        assert asked.wait(10)
        with pytest.raises(GoogleUnavailable):
            tokens.check(google.token(), CLIENT_ID)
        answer.set()
        assert first.result()["sub"] == "google-1"
    assert tokens.check(google.token(), CLIENT_ID)["sub"] == "google-1"


def test_keys_that_we_have_still_work_while_google_is_down(google, clock):
    tokens = GoogleTokens(google.http, clock)
    tokens.check(google.token(), CLIENT_ID)
    tokens._http = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(503)))
    clock.pass_time(minutes=30)
    tokens.check(google.token(), CLIENT_ID)
    clock.pass_time(minutes=31)
    with pytest.raises(GoogleUnavailable):
        tokens.check(google.token(), CLIENT_ID)
