"""From the button in the app to a session, with Google and with a mail."""
from dataclasses import replace
import json
from urllib.parse import parse_qs, urlsplit

from google.api_core.exceptions import ServiceUnavailable
import httpx
import jwt
import pytest

from billing_api.mail import MailFailed
from billing_api.tests.conftest import APP
from billing_api.tests.fakes import BILLING, FakeGoogle
from billing_api.tests.person import Person
from billing_api.tests.test_accounts import documents, everything
from billing_api.transactions import StoreBusy

LINK = "a" * 43
WARNING = {"en": "Type this code only in the NutriAI app you opened yourself. NutriAI never asks for it in a chat or a call.",
           "th": "ใส่รหัสนี้เฉพาะในแอป NutriAI ที่คุณเปิดเองเท่านั้น NutriAI ไม่เคยขอรหัสนี้ทางแชตหรือโทรศัพท์"}


def answer(response):
    return response.status_code, response.json()


# ---------------------------------------------------------------------------------- Google

def test_from_the_button_to_the_session(person, client):
    done = person.sign_in()
    assert done["isNew"] and done["trialGranted"] and "deletionStopped" not in done and len(done["session"]) == 43
    assert done["account"] == {"email": "ann@gmail.com", "providers": ["google"], "createdAt": "2026-12-25T05:00:00Z", "deleteAfter": None}
    again = person.sign_in()
    assert (again["isNew"], again["trialGranted"], again["account"]) == (False, False, done["account"])


def test_the_way_to_google(person):
    link = person.new_secret()
    start = person.http.get("/signin/google", params={"link": link, "lang": "th"})
    assert start.status_code == 302 and start.headers["cache-control"] == "no-store"
    address = urlsplit(start.headers["location"])
    asked = {name: values[0] for name, values in parse_qs(address.query).items()}
    assert address.netloc == "accounts.google.com" and asked["scope"] == "openid email" and asked["hl"] == "th"
    assert asked["redirect_uri"] == f"{BILLING}/signin/google/callback" and asked["code_challenge_method"] == "S256"
    cookie = start.headers["set-cookie"]
    assert cookie.startswith("__Host-signin=") and all(part in cookie for part in ("HttpOnly", "Secure", "SameSite=lax", "Path=/", "Max-Age=600"))
    assert "Domain" not in cookie
    # Neither the link nor the secret goes to Google.
    assert link not in start.headers["location"] and person.secret not in start.headers["location"] + cookie
    # What proves that the answer belongs to this browser cannot be guessed, and the proof for Google stays with us.
    kept = jwt.decode(cookie.split("=", 1)[1].split(";")[0], options={"verify_signature": False})
    assert [len(kept[name]) for name in ("state", "nonce", "verifier")] == [43] * 3 and len({kept["state"], kept["nonce"], kept["verifier"]}) == 3
    assert (asked["state"], asked["nonce"]) == (kept["state"], kept["nonce"]) and kept["verifier"] not in start.headers["location"]


def test_codes_are_made_with_the_token_key(person, accounts, clock):
    """With a key that everybody knows, whoever sees the database could try all codes."""
    code = person.google_code()
    assert accounts.finish_link(person.secret, code, clock()).is_new


@pytest.mark.parametrize("language", ["en", "th"])
def test_the_page_with_the_code(person, language, client):
    start = person.http.get("/signin/google", params={"link": person.new_secret(), "lang": language})
    page = person.http.get("/signin/google/callback", params=person.google.agree(start.headers["location"]))
    assert page.status_code == 200 and WARNING[language] in page.text and f'<html lang="{language}">' in page.text
    assert page.headers["cache-control"] == "no-store" and "Max-Age=0" in page.headers["set-cookie"] and "Secure" in page.headers["set-cookie"]
    # The address is not on the page, and the page is of no use to somebody who sees the link.
    assert person.secret not in page.text and documents(client, "sessions") == []


@pytest.mark.parametrize("params", [{}, {"link": "short"}, {"link": LINK + "a"}, {"link": "a" * 42 + "!"}, {"lang": "en"}])
def test_a_button_without_a_proper_link(person, params):
    page = person.http.get("/signin/google", params=params)
    assert page.status_code == 400 and "set-cookie" not in page.headers and "location" not in page.headers


def nothing_happened(person, client, page):
    assert page.status_code in (400, 503) and not any(part.isdigit() and len(part) == 6 for part in page.text.replace("<", ">").split(">"))
    assert everything(client) == {}


@pytest.mark.parametrize("change", [{"state": "another"}, {"state": ""}, {"state": None}, {"code": ""}, {"code": None}, {"error": "access_denied", "code": None}, {"code": "guessed"}])
def test_a_wrong_answer_shows_no_code_and_stores_nothing(person, client, change):
    start = person.http.get("/signin/google", params={"link": person.new_secret()})
    back = {name: value for name, value in {**person.google.agree(start.headers["location"]), **change}.items() if value is not None}
    nothing_happened(person, client, person.http.get("/signin/google/callback", params=back))


def test_without_the_cookie(person, client):
    start = person.http.get("/signin/google", params={"link": person.new_secret()})
    back = person.google.agree(start.headers["location"])
    person.http.cookies.clear()
    nothing_happened(person, client, person.http.get("/signin/google/callback", params=back))


def test_with_the_cookie_of_somebody_else(person, client, serve):
    """Somebody lures a person to the end of their own sign-in, or changes the link in the cookie."""
    victim = serve()
    start = person.http.get("/signin/google", params={"link": person.new_secret()})
    back = person.google.agree(start.headers["location"])
    victim.get("/signin/google", params={"link": LINK})
    nothing_happened(person, client, victim.get("/signin/google/callback", params=back))
    signed = person.http.cookies["__Host-signin"]
    head, body, signature = signed.split(".")
    for forged in (f"{head}.{body}x.{signature}", f"{head}.{body}.", "x", signed[:-2]):
        victim.cookies.clear()
        victim.cookies.set("__Host-signin", forged)
        nothing_happened(person, client, victim.get("/signin/google/callback", params=back))


def test_after_ten_minutes_at_google(person, client, clock):
    start = person.http.get("/signin/google", params={"link": person.new_secret()})
    back = person.google.agree(start.headers["location"])
    clock.pass_time(minutes=10)
    nothing_happened(person, client, person.http.get("/signin/google/callback", params=back))


@pytest.mark.parametrize("claims", [{"nonce": "another"}, {"aud": "another-client"}, {"exp": 1}, {"iss": "https://accounts.example"}, {"email_verified": False}])
def test_a_token_that_is_not_for_this_sign_in(person, client, claims):
    start = person.http.get("/signin/google", params={"link": person.new_secret()})
    back = person.google.agree(start.headers["location"])
    person.google.claims = claims
    nothing_happened(person, client, person.http.get("/signin/google/callback", params=back))


def test_a_token_with_another_signature(person, client, clock):
    start = person.http.get("/signin/google", params={"link": person.new_secret()})
    back = person.google.agree(start.headers["location"])
    person.google.http.get("https://www.googleapis.com/oauth2/v3/certs")
    person.http.get("/")
    # The keys that we read are the real ones, and somebody else signs.
    stranger = FakeGoogle(clock)
    stranger.nonce = person.google.nonce
    person.google.says = httpx.Response(200, json={"id_token": stranger.token()})
    nothing_happened(person, client, person.http.get("/signin/google/callback", params=back))


def test_google_is_down(person, client):
    start = person.http.get("/signin/google", params={"link": person.new_secret()})
    back = person.google.agree(start.headers["location"])
    person.google.says = httpx.Response(503)
    page = person.http.get("/signin/google/callback", params=back)
    assert page.status_code == 503 and "Google ไม่ตอบ" in page.text
    nothing_happened(person, client, page)


def test_the_secret_of_the_service_is_wrong(person, client):
    """What the owner sees after pasting the wrong secret. "Google does not answer" would send them the wrong way."""
    start = person.http.get("/signin/google", params={"link": person.new_secret(), "lang": "en"})
    back = person.google.agree(start.headers["location"])
    person.google.says = httpx.Response(401, json={"error": "invalid_client"})
    page = person.http.get("/signin/google/callback", params=back)
    assert page.status_code == 503 and "not set up correctly" in page.text and "does not answer" not in page.text
    nothing_happened(person, client, page)


def test_a_name_or_a_picture_is_stored_nowhere(person, client):
    person.sign_in(name="Ann Example", picture="https://example.com/ann.jpg", given_name="Ann", family_name="Example", locale="th")
    person.google_code(name="Ann Example", picture="https://example.com/ann.jpg")
    stored = everything(client)

    def names(value):
        if isinstance(value, dict):
            for name, inner in value.items():
                yield name.lower()
                yield from names(inner)
        elif isinstance(value, list):
            for inner in value:
                yield from names(inner)
    found = set(names(stored))
    assert not any("name" in name or "picture" in name or "photo" in name for name in found)
    assert "Example" not in json.dumps(stored, default=str) and "jpg" not in json.dumps(stored, default=str)


def test_the_button_pressed_twice_with_the_same_link(person):
    link = person.new_secret()
    for _ in range(2):
        start = person.http.get("/signin/google", params={"link": link, "lang": "en"})
        page = person.http.get("/signin/google/callback", params=person.google.agree(start.headers["location"]))
    code = page.text.split('class="code">')[1][:6]
    assert person.complete(code).status_code == 200


def test_google_is_off(serve):
    http = serve(google_client_secret="")
    assert http.get("/signin/google", params={"link": LINK}).status_code == 404
    assert http.get("/signin/google/callback", params={"state": "x", "code": "y"}).status_code == 404


# ------------------------------------------------------------------------------------ mail

@pytest.mark.parametrize("language", ["en", "th"])
def test_with_a_mail(person, language):
    response = person.post("/v1/links/email", link=person.new_secret(), email=" Ann@Gmail.com", language=language)
    assert response.status_code == 202 and response.json() == {}
    ((address, code, spoken),) = person.mailer.sent
    assert (address, spoken, person.mailer.texts) == ("ann@gmail.com", language, ["mail"])
    done = person.complete(code).json()
    assert done["isNew"] and done["account"]["providers"] == ["email"] and done["account"]["email"] == "ann@gmail.com"


def test_the_answer_is_the_same_for_known_and_unknown_addresses(person):
    person.sign_in()
    answers = [person.post("/v1/links/email", link=person.new_secret(), email=email, language="en") for email in ("ann@gmail.com", "bob@gmail.com")]
    assert [(response.status_code, response.content, {name: value for name, value in response.headers.items()}) for response in answers][0] == \
        [(response.status_code, response.content, {name: value for name, value in response.headers.items()}) for response in answers][1]
    assert len(person.mailer.sent) == 2


def test_the_limit_for_one_address_is_kept_and_not_told(person, client):
    for _ in range(4):
        response = person.post("/v1/links/email", link=person.new_secret(), email="ann@gmail.com", language="en")
        assert (response.status_code, response.json()) == (202, {})
    assert len(person.mailer.sent) == 3
    # Nothing waits for a code that was never sent.
    assert answer(person.complete("123456")) == (410, {"code": "link_expired"})


def test_the_limit_for_one_ip_counts_the_address_that_google_added(person):
    """Whoever asks can put anything in front of it, and the last one is from Cloud Run."""
    for number in range(12):
        person.http.headers["X-Forwarded-For"] = f"198.51.100.{number}, 203.0.113.9"
        person.post("/v1/links/email", link=person.new_secret(), email=f"ann{number}@gmail.com", language="en")
    assert len(person.mailer.sent) == 10
    person.http.headers["X-Forwarded-For"] = "203.0.113.9, 198.51.100.1"
    person.post("/v1/links/email", link=person.new_secret(), email="ann@gmail.com", language="en")
    assert len(person.mailer.sent) == 11


def test_a_second_header_with_an_address_does_not_help(serve, mailer):
    """Whoever asks sends one of their own. Cloud Run's comes after it."""
    http = serve()
    del http.headers["X-Forwarded-For"]
    for number in range(12):
        http.post("/v1/links/email", json={"link": "a" * 43, "email": f"ann{number}@gmail.com", "language": "en"},
                  headers=[("X-Forwarded-For", f"198.51.100.{number}"), ("X-Forwarded-For", "203.0.113.9")])
    assert len(mailer.sent) == 10


def test_neighbours_are_not_one_home(person):
    for number in range(12):
        person.http.headers["X-Forwarded-For"] = f"2001:db8:1:{number:x}::1"
        person.post("/v1/links/email", link=person.new_secret(), email=f"ann{number}@gmail.com", language="en")
    assert len(person.mailer.sent) == 12


def test_one_home_with_many_ipv6_addresses_is_one_ip(person):
    for number in range(12):
        person.http.headers["X-Forwarded-For"] = f"2001:db8:1:2::{number:x}"
        person.post("/v1/links/email", link=person.new_secret(), email=f"ann{number}@gmail.com", language="en")
    assert len(person.mailer.sent) == 10


@pytest.mark.parametrize("email", ["", "ann", "ann@gmail.com\r\nBcc: x@example.com", "a" * 300 + "@gmail.com"])
def test_not_an_address(person, client, email):
    assert answer(person.post("/v1/links/email", link=person.new_secret(), email=email, language="en")) == (400, {"code": "email_invalid"})
    assert person.mailer.sent == [] and everything(client) == {}


def test_the_mail_server_is_down(person, monkeypatch, caplog):
    codes = []

    def send_code(address, code, *_):
        codes.append(code)
        raise MailFailed("SMTPServerDisconnected")
    monkeypatch.setattr(person.mailer, "send_code", send_code)
    assert answer(person.post("/v1/links/email", link=person.new_secret(), email="ann@gmail.com", language="en")) == (202, {})
    assert "A mail with a code could not be sent: SMTPServerDisconnected" in caplog.text
    # The server may have taken the mail before it went away. Then the code in it works.
    assert person.complete(codes[0]).status_code == 200


def test_mail_is_off(serve):
    response = serve(mail_password="").post("/v1/links/email", json={"link": LINK, "email": "ann@gmail.com", "language": "en"})
    assert answer(response) == (404, {"code": "provider_off"})


@pytest.mark.parametrize("change", [{"language": "fr"}, {"link": "short"}, {"link": None}, {"more": 1}, {"email": 5}])
def test_a_request_that_is_not_understood(person, change):
    body = {"link": LINK, "email": "ann@gmail.com", "language": "en", **change}
    assert answer(person.http.post("/v1/links/email", json=body)) == (400, {"code": "request_invalid"})


# ----------------------------------------------------------------------------- the code

def test_wrong_codes(person):
    code = person.google_code()
    wrong = f"{(int(code) + 1) % 10 ** 6:06d}"
    for left in (4, 3, 2, 1, 0):
        assert answer(person.complete(wrong)) == (400, {"code": "code_wrong", "left": left})
    assert answer(person.complete(code)) == (410, {"code": "too_many_tries"})


@pytest.mark.parametrize("code", ["", "12345", "1234567", "12345a", "１２３４５６", 123456, None])
def test_something_that_is_no_code_costs_no_try(person, code):
    good = person.google_code()
    assert answer(person.post("/v1/links/complete", secret=person.secret, code=code)) == (400, {"code": "request_invalid"})
    assert person.complete(good).status_code == 200


def test_a_code_works_once_and_not_for_long(person, clock):
    code = person.google_code()
    assert person.complete(code).status_code == 200
    assert answer(person.complete(code)) == (410, {"code": "link_expired"})
    code = person.google_code()
    clock.pass_time(minutes=10)
    assert answer(person.complete(code)) == (410, {"code": "link_expired"})


def test_joining(person):
    first = person.sign_in()
    joined = person.complete(person.email_code("ann@gmail.com")).json()
    assert not joined["isNew"] and not joined["trialGranted"] and joined["account"]["providers"] == ["google", "email"]
    assert joined["account"]["createdAt"] == first["account"]["createdAt"]


def test_joining_a_company_address(person):
    assert person.complete(person.email_code("ann@work.example")).json()["isNew"]
    done = person.sign_in(email="ann@work.example", hd="work.example", sub="google-9")
    assert not done["isNew"] and done["account"]["providers"] == ["email", "google"]


def test_an_address_that_google_does_not_run(person, client):
    assert person.complete(person.email_code("ann@work.example")).json()["isNew"]
    before = documents(client, "accounts"), documents(client, "identities"), len(documents(client, "sessions"))
    assert answer(person.complete(person.google_code(email="ann@work.example"))) == (409, {"code": "use_first_method", "provider": "email"})
    assert before == (documents(client, "accounts"), documents(client, "identities"), len(documents(client, "sessions")))


@pytest.mark.parametrize("trouble", [ServiceUnavailable("x"), StoreBusy()])
def test_the_trial_waits_when_the_wallet_does_not_answer(person, store, monkeypatch, client, trouble):
    """A sign-in that worked is not lost because of the credits: they come with the next look at the account."""
    from billing_api.accounts import AccountStore
    real = AccountStore.grant_trial

    def grant_trial(*_):
        raise trouble
    monkeypatch.setattr(AccountStore, "grant_trial", grant_trial)
    assert not person.sign_in()["trialGranted"]
    monkeypatch.setattr(AccountStore, "grant_trial", real)
    assert person.get("/v1/me").json()["wallet"]["total"] == 15


def test_no_trial_credits_by_default(serve, google, mailer):
    person = Person(serve(trial_credits=0), google, mailer)
    assert not person.sign_in()["trialGranted"]
    assert person.get("/v1/me").json()["wallet"]["total"] == 0
    # The owner decides later.
    person.http = serve(trial_credits=15)
    assert person.get("/v1/me").json()["wallet"]["total"] == 15 == person.get("/v1/me").json()["wallet"]["total"]
    assert not person.sign_in()["trialGranted"]


def test_keeping_the_account_after_a_deletion_in_the_app_is_a_new_sign_in(person):
    """Deleting has ended the session, so /v1/account/keep cannot be asked with it any more."""
    person.sign_in()
    assert person.post("/v1/account/delete", **{"code": person.google_code(), "secret": person.secret}).status_code == 200
    assert answer(person.post("/v1/account/keep")) == (401, {"code": "session_invalid"})
    done = person.sign_in()
    assert done["deletionStopped"] is True and answer(person.post("/v1/account/keep")) == (200, {"deletionStopped": False})


def test_signing_in_stops_a_deletion_and_says_so(person, clock):
    person.sign_in()
    assert person.post("/v1/account/delete", **{"code": person.google_code(), "secret": person.secret}).status_code == 200
    clock.pass_time(days=6)
    done = person.sign_in()
    assert done["deletionStopped"] is True and done["account"]["deleteAfter"] is None and not done["isNew"]
