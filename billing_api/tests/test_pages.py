"""The pages of the service: what it is, what it keeps, and deleting the account without the app."""
import html
from pathlib import Path
import re

import pytest

from billing_api.tests.conftest import APP
from billing_api.tests.fakes import BILLING
from billing_api.tests.test_accounts import documents, everything
from billing_api.texts import TEXTS

PLAN = Path(__file__).resolve().parents[2] / "docs/PAYMENT_AND_CREDIT_PLAN.md"
PAGES = ["/", "/privacy", "/account/delete"]


def words(page: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]*>", " ", page)))


# ---------------------------------------------------------------------------- every page

@pytest.mark.parametrize("path", PAGES + ["/signin/google", "/signin/google/callback"])
def test_a_page_loads_nothing_and_runs_nothing(serve, path):
    page = serve().get(path)
    rules = dict(part.strip().split(" ", 1) for part in page.headers["content-security-policy"].split(";"))
    assert rules.pop("style-src").startswith("'sha256-")
    assert rules == {"default-src": "'none'", "form-action": "'self'", "base-uri": "'none'", "frame-ancestors": "'none'"}
    assert page.headers["x-content-type-options"] == "nosniff" and page.headers["referrer-policy"] == "same-origin"
    assert page.headers["content-type"] == "text/html; charset=utf-8" and page.headers["cache-control"] == "no-store"
    assert "<script" not in page.text and " on" not in re.sub(r">[^<]*<", "><", page.text).replace("autocomplete=\"on", "") and " src=" not in page.text
    for address in re.findall(r'(?:href|action)="([^"]*)"', page.text):
        assert address.startswith("/") and not address.startswith("//"), address


def test_the_style_is_the_one_in_the_policy(serve):
    import base64
    import hashlib
    page = serve().get("/")
    style = re.search(r"<style>(.*?)</style>", page.text, re.S)[1]
    assert f"'sha256-{base64.b64encode(hashlib.sha256(style.encode()).digest()).decode()}'" in page.headers["content-security-policy"]
    assert page.text.count("style") == 2, "a style anywhere else would not be used"


@pytest.mark.parametrize("path", PAGES)
def test_languages(serve, path):
    http = serve()
    assert '<html lang="th">' in http.get(path).text
    assert '<html lang="en">' in http.get(path, headers={"Accept-Language": "en-US,en;q=0.9,th;q=0.8"}).text
    assert '<html lang="th">' in http.get(path, headers={"Accept-Language": "de,th;q=0.8"}).text
    assert '<html lang="en">' in http.get(path, params={"lang": "en"}).text and '<html lang="th">' in http.get(path, params={"lang": "<x>"}).text
    assert f'href="{path}?lang=en"' in http.get(path).text and f'href="{path}?lang=th"' in http.get(path, params={"lang": "en"}).text


def test_every_text_is_there_in_both_languages():
    for name, (english, thai) in TEXTS.items():
        assert english.strip() and re.search(r"[฀-๿]", thai), name
        assert set(re.findall(r"{\w+}", english)) == set(re.findall(r"{\w+}", thai)), name


# ----------------------------------------------------------------------------- what we keep

def test_the_privacy_page_has_the_plans_table(serve):
    section = PLAN.read_text(encoding="utf-8").split("### 1.2 ")[1].split("### 1.3 ")[0]
    rows = [[cell.strip() for cell in line.strip("| \n").split(" | ")] for line in section.splitlines() if line.startswith("|") and "---" not in line]
    page = serve().get("/privacy", params={"lang": "en"}).text
    shown = [[html.unescape(cell) for cell in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", row, re.S)] for row in re.findall(r"<tr>(.*?)</tr>", page, re.S)]
    assert len(rows) == 5 and shown == rows
    thai = serve().get("/privacy").text
    assert len(re.findall(r"<tr>", thai)) == 5 and len(re.findall(r"<td", thai)) == 12
    # On a phone the head of the table is not there. "Name, PIN" without its column would say the opposite.
    assert re.findall(r'<td data-column="([^"]*)"', page) == [html.escape(name) for name in rows[0]] * 4


@pytest.mark.parametrize("language, parts", [("en", ["IP addresses for a limited time", "when an account used AI", "10 minutes", "one day", "the day it was made",
                                                        "how it ended", "a result, canceled by you, or an error"]),
                                             ("th", ["IP", "เวลา", "10 นาที", "1 วัน", "วันที่สร้าง", "จบอย่างไร", "ได้ผล คุณยกเลิก หรือระบบผิดพลาด"])])
def test_the_privacy_page_says_the_rest(serve, language, parts):
    text = words(serve().get("/privacy", params={"lang": language}).text)
    for part in parts:
        assert part in text, part


# ------------------------------------------------------------------------ deleting the account

@pytest.fixture
def page(person):
    """The person signs in once in the app, and then uses only the page."""
    person.sign_in()

    class Page:
        http = person.http

        def open(self, **params):
            return self.http.get("/account/delete", params={"lang": "en", **params})

        def press(self, path, origin=BILLING, **form):
            return self.http.post(path, params={"lang": "en"}, data=form, headers={"Origin": origin} if origin else {})

        def google(self, **claims):
            person.google.claims = claims
            start = self.http.get("/account/delete/google", params={"lang": "en"})
            assert start.status_code == 302, start.text
            return self.http.get("/signin/google/callback", params=person.google.agree(start.headers["location"]))

        def email(self, address="ann@gmail.com"):
            assert self.press("/account/delete/email", email=address).status_code == 200
            return person.mailer.sent[-1][1]
    return Page()


def test_deleting_with_google(page, client, person):
    assert "Sign in with Google" in page.open().text and "ann@" not in page.open().text
    back = page.google()
    assert back.status_code == 303 and back.headers["location"] == "/account/delete?lang=en"
    shown = page.open().text
    assert "ann@gmail.com" in shown and "15" in words(shown) and documents(client, "accounts")[0]["deleteAfter"] is None
    done = page.press("/account/delete/confirm")
    assert done.status_code == 200 and "1 January 2027" in words(done.text) and "sign in to the app before then" in words(done.text)
    assert documents(client, "sessions") == []


def test_after_the_deletion_the_page_knows_nobody(page, client):
    """The next person at the same computer sees no address, and cannot go on from here."""
    page.google()
    done = page.press("/account/delete/confirm")
    assert "Max-Age=0" in done.headers["set-cookie"] and "Secure" in done.headers["set-cookie"] and "ann@" not in done.text and "<form" not in done.text
    assert "ann@" not in page.open().text and page.press("/account/delete/keep").status_code == 303
    assert documents(client, "accounts")[0]["deleteAfter"]


def test_keeping_the_account_on_the_page(page, client):
    page.google()
    page.press("/account/delete/confirm")
    page.google()
    shown = words(page.open().text)
    assert "1 January 2027" in shown and "Keep my account" in shown and "Delete my account" not in shown and "ann@gmail.com" in shown
    assert page.press("/account/delete/keep").status_code == 303
    assert documents(client, "accounts")[0]["deleteAfter"] is None and "Delete my account" in words(page.open().text)
    assert len(documents(client, "sessions")) == 0, "the page never signs in to the app"


def test_the_thai_page_has_a_thai_date(page):
    page.google()
    assert "1 มกราคม 2570" in words(page.http.post("/account/delete/confirm", params={"lang": "th"}, headers={"Origin": BILLING}).text)
    page.google()
    assert "1 มกราคม 2570" in words(page.open(lang="th").text)


def test_the_page_says_what_will_be_lost(page, client, store, clock):
    account_id = next(client.collection("accounts").stream()).id
    store.open_hold(account_id, "job-1", "food_scan", 4, "run-1", clock())
    store.settle_hold("job-1", "result", {"calls": 0, "promptTokens": 0, "completionTokens": 0}, clock())
    page.google()
    assert "What is lost: 11 unused credits" in words(page.open().text)


def test_deleting_with_a_mail(page, client, person):
    code = page.email()
    assert "code" in words(page.open().text) and person.mailer.texts == ["delete_mail"]
    back = page.press("/account/delete/code", code=code)
    # Their way to sign in was Google, and Google runs the address: the same person.
    assert back.status_code == 303 and "ann@gmail.com" in page.open().text
    assert len(documents(client, "identities")) == 1, "the page joins nothing"
    page.press("/account/delete/confirm")
    assert documents(client, "accounts")[0]["deleteAfter"]


def test_a_wrong_code_on_the_page(page):
    code = page.email()
    wrong = f"{(int(code) + 1) % 10 ** 6:06d}"
    again = page.press("/account/delete/code", code=wrong)
    assert again.status_code == 400 and "4" in words(again.text) and 'name="code"' in again.text
    for slip in ("x", code[:5], ""):  # These cost no try.
        assert page.press("/account/delete/code", code=slip).status_code == 400
    assert "Tries left: 3" in words(page.press("/account/delete/code", code=wrong).text)
    assert page.press("/account/delete/code", code=f" {code} ").status_code == 303
    code = page.email()
    for _ in range(5):
        last = page.press("/account/delete/code", code=wrong if wrong != code else "000000")
    assert page.press("/account/delete/code", code=code).status_code == 410
    assert 'name="email"' in page.open().text, "the page starts from the beginning"


def test_a_code_when_no_more_mails_are_sent(page):
    """The page cannot say that nothing was sent. Somebody types the code from the mail before."""
    code = page.email()
    for _ in range(3):
        page.press("/account/delete/email", email="ann@gmail.com")
    over = page.press("/account/delete/code", code=code)
    assert over.status_code == 410 and "Start again" in words(over.text)


def test_everybody_on_the_page_has_their_own_limit(page, person):
    for number in range(12):
        page.http.headers["X-Forwarded-For"] = f"198.51.100.{number}"
        page.press("/account/delete/email", email=f"ann{number}@gmail.com")
    assert len(person.mailer.sent) == 12


def test_the_page_answers_the_same_for_an_unknown_address(page, client):
    known, unknown = page.press("/account/delete/email", email="ann@gmail.com"), page.press("/account/delete/email", email="bob@gmail.com")
    assert known.text == unknown.text and known.status_code == unknown.status_code == 200


def test_somebody_without_an_account(page, client):
    before = len(documents(client, "accounts")), len(documents(client, "identities"))
    code = page.email("bob@gmail.com")
    shown = page.press("/account/delete/code", code=code)
    assert shown.status_code == 404 and "no credits account" in words(shown.text)
    assert page.google(sub="google-2", email="bob@gmail.com").status_code == 404
    assert (len(documents(client, "accounts")), len(documents(client, "identities"))) == before


def test_the_first_way_to_sign_in_on_the_page(page, person):
    person.complete(person.email_code("ann@work.example"))
    shown = page.google(sub="google-2", email="ann@work.example")
    assert shown.status_code == 409 and "made with an email code" in words(shown.text)


def test_the_other_way_round(page, person):
    person.sign_in(sub="google-3", email="ann@work.example")
    code = page.email("ann@work.example")
    shown = page.press("/account/delete/code", code=code)
    assert shown.status_code == 409 and "made with Google" in words(shown.text)


def test_an_address_that_is_none_and_limits(page, person):
    assert page.press("/account/delete/email", email="ann").status_code == 400
    sent = len(person.mailer.sent)
    for _ in range(5):
        assert page.press("/account/delete/email", email="ann@gmail.com").status_code == 200
    assert len(person.mailer.sent) == sent + 3


def test_while_a_scan_is_running(page, client, store, clock):
    account_id = next(client.collection("accounts").stream()).id
    store.open_hold(account_id, "job-1", "food_scan", 3, "run-1", clock())
    page.google()
    refused = page.press("/account/delete/confirm")
    assert refused.status_code == 409 and "scan" in words(refused.text) and documents(client, "accounts")[0]["deleteAfter"] is None


@pytest.mark.parametrize("path", ["/account/delete/confirm", "/account/delete/keep", "/account/delete/email", "/account/delete/code"])
def test_a_form_of_another_website(page, client, person, path):
    page.google()
    before, sent = everything(client), len(person.mailer.sent)
    for origin in ("https://evil.example", "null", APP, None, BILLING + ".evil.example", BILLING.replace("https", "http")):
        assert page.press(path, origin=origin, email="ann@gmail.com", code="123456").status_code == 403
    assert everything(client) == before and len(person.mailer.sent) == sent


@pytest.mark.parametrize("path", ["/account/delete/confirm", "/account/delete/keep", "/account/delete/code"])
def test_without_signing_in_on_the_page(page, client, path):
    for cookie in (None, "x", "a.b.c"):
        page.http.cookies.clear()
        if cookie:
            page.http.cookies.set("__Host-delete", cookie)
        answer = page.press(path, code="123456")
        assert answer.status_code == 303 and answer.headers["location"] == "/account/delete?lang=en"
    assert documents(client, "accounts")[0]["deleteAfter"] is None


def test_the_page_forgets_after_ten_minutes(page, clock, client):
    page.google()
    clock.pass_time(minutes=10)
    assert "ann@" not in page.open().text and page.press("/account/delete/confirm").status_code == 303
    assert documents(client, "accounts")[0]["deleteAfter"] is None


def test_the_cookie_of_the_page(page):
    back = page.google()
    cookie = next(value for name, value in back.headers.multi_items() if name == "set-cookie" and value.startswith("__Host-delete="))
    assert all(part in cookie for part in ("HttpOnly", "Secure", "SameSite=lax", "Path=/", "Max-Age=600")) and "Domain" not in cookie


def test_an_account_that_is_gone_since(page, client):
    page.google()
    next(client.collection("accounts").stream()).reference.delete()
    assert "Sign in with Google" in page.open().text and page.press("/account/delete/confirm").status_code == 303


def test_addresses_are_escaped(person, secrets_seen):
    secrets_seen.append("a'b&c@gmail.com")
    person.sign_in(email="a'b&c@gmail.com")
    start = person.http.get("/account/delete/google")
    person.http.get("/signin/google/callback", params=person.google.agree(start.headers["location"]))
    page = person.http.get("/account/delete").text
    assert "a&#x27;b&amp;c@gmail.com" in page and "a'b&c" not in page


def test_only_the_ways_that_are_on(serve):
    shown = serve(google_client_id="").get("/account/delete", params={"lang": "en"})
    assert "Google" not in words(shown.text) and 'name="email"' in shown.text
    assert serve(google_client_id="").get("/account/delete/google").status_code == 404
    http = serve(mail_user="")
    assert 'name="email"' not in http.get("/account/delete").text
    assert http.post("/account/delete/email", data={"email": "ann@gmail.com"}, headers={"Origin": BILLING}).status_code == 404
    assert serve(mail_user="", google_client_id="").get("/account/delete").status_code == 200


def test_without_its_own_address_the_service_takes_the_one_that_was_asked_for(serve, mailer):
    """With only the mail switched on, nobody has to set PUBLIC_URL."""
    http = serve(public_url="", google_client_id="", maintenance_account="")
    for origin, status in ((BILLING, 200), ("https://evil.example", 403)):
        assert http.post("/account/delete/email", data={"email": "ann@gmail.com"}, headers={"Origin": origin}).status_code == status
    assert len(mailer.sent) == 1


def test_a_form_that_is_too_long(page):
    assert page.press("/account/delete/email", email="a" * 5000).status_code == 400
