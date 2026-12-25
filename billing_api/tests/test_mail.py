"""The mail with the code. A fake takes the place of the mail server."""
from dataclasses import replace
import smtplib
import ssl

import pytest

from billing_api.mail import Mailer, MailFailed, read_address
from billing_api.tests.conftest import FULL

WARNING = {"en": "Type this code only in the NutriAI app you opened yourself. NutriAI never asks for it in a chat or a call.",
           "th": "ใส่รหัสนี้เฉพาะในแอป NutriAI ที่คุณเปิดเองเท่านั้น NutriAI ไม่เคยขอรหัสนี้ทางแชตหรือโทรศัพท์"}
DELETE_WARNING = {"en": "Type this code only on the NutriAI page for deleting the account, which you opened yourself. NutriAI never asks for it in a chat or a call.",
                  "th": "ใส่รหัสนี้เฉพาะในหน้าลบบัญชีของ NutriAI ที่คุณเปิดเองเท่านั้น NutriAI ไม่เคยขอรหัสนี้ทางแชตหรือโทรศัพท์"}


class Server:
    trouble: dict = {}

    def __init__(self, host, port, timeout, context):
        self.made = (host, port, timeout)
        assert context.verify_mode == ssl.CERT_REQUIRED and context.check_hostname
        Server.last = self
        self.messages = []
        self._step("connect")

    def _step(self, name):
        if name in Server.trouble:
            raise Server.trouble[name]

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.closed = True

    def login(self, user, password):
        self.user = (user, password)
        self._step("login")

    def send_message(self, message):
        self.messages.append(message)
        self._step("send")


@pytest.fixture
def server(monkeypatch, secrets_seen):
    secrets_seen += ["codes@example.com", "app-password-1", "ann@gmail.com", "314159"]
    monkeypatch.setattr(smtplib, "SMTP_SSL", Server)
    Server.trouble = {}
    return Server


@pytest.mark.parametrize("language", ["en", "th"])
def test_the_mail(server, language):
    Mailer("codes@example.com", "app-password-1", "smtp.gmail.com").send_code("ann@gmail.com", "314159", language)
    assert server.last.made[:2] == ("smtp.gmail.com", 465) and server.last.made[2] <= 10
    assert server.last.user == ("codes@example.com", "app-password-1") and server.last.closed
    (message,) = server.last.messages
    assert (message["To"], message["From"]) == ("ann@gmail.com", "NutriAI <codes@example.com>")
    text = message.get_content()
    assert "314159" in text and WARNING[language] in text and "10" in text
    # The subject is shown on locked phones.
    assert "314159" not in message["Subject"] and message["Auto-Submitted"] == "auto-generated"
    assert message.get_content_type() == "text/plain" and message.as_bytes()
    assert message["Date"] and message["Message-ID"].endswith("@example.com>")


@pytest.mark.parametrize("language", ["en", "th"])
def test_the_mail_for_deleting_says_what_the_code_does(server, language):
    """Somebody who is talked into passing the code on has to see what it is for."""
    Mailer("codes@example.com", "app-password-1", "smtp.gmail.com").send_code("ann@gmail.com", "314159", language, "delete_mail")
    (message,) = server.last.messages
    text = message.get_content()
    assert "314159" in text and DELETE_WARNING[language] in text and WARNING[language] not in text
    assert {"en": "deleting", "th": "ลบบัญชี"}[language] in message["Subject"] and "314159" not in message["Subject"]


def test_the_service_uses_the_owners_mailbox(server, store, clock, google):
    from fastapi.testclient import TestClient

    from billing_api.app import create_app
    app = create_app(replace(FULL, mail_host="smtp.example.com"), store, clock, http=google.http)
    answer = TestClient(app).post("/v1/links/email", json={"link": "a" * 43, "email": "ann@gmail.com", "language": "en"})
    assert answer.status_code == 202 and server.last.made[0] == "smtp.example.com"
    assert server.last.user == (FULL.mail_user, FULL.mail_password) and server.last.messages[0]["To"] == "ann@gmail.com"


@pytest.mark.parametrize("step", ["connect", "login", "send"])
@pytest.mark.parametrize("trouble", [smtplib.SMTPAuthenticationError(535, b"ann@gmail.com is wrong"), smtplib.SMTPRecipientsRefused({"ann@gmail.com": (550, b"no")}),
                                     TimeoutError("x"), ssl.SSLError("x"), ConnectionRefusedError("x")])
def test_trouble_with_the_mail_server_has_a_name_and_no_address(server, step, trouble):
    server.trouble = {step: trouble}
    with pytest.raises(MailFailed) as error:
        Mailer("codes@example.com", "app-password-1", "smtp.gmail.com").send_code("ann@gmail.com", "314159", "en")
    assert str(error.value) == type(trouble).__name__ and error.value.__suppress_context__ and error.value.__cause__ is None


@pytest.mark.parametrize("given, address", [("ann@gmail.com", "ann@gmail.com"), (" Ann.B+x@Gmail.COM ", "ann.b+x@gmail.com"), ("o'neil_1@sub.work.example", "o'neil_1@sub.work.example")])
def test_addresses(given, address):
    assert read_address(given) == address


@pytest.mark.parametrize("given", ["", "ann", "@gmail.com", "ann@", "ann@gmail", "a b@gmail.com", "ann@gmail.com\nBcc: x@example.com", "ann@gmail.com, bob@gmail.com",
                                   "Ann <ann@gmail.com>", "ann@@gmail.com", "ann@-gmail.com", "ann@gmail..com", "อีเมล@gmail.com", "a" * 250 + "@gmail.com", "a" * 65 + "@gmail.com", "ann@" + ("b" * 60 + ".") * 5 + "com",
                                   ".ann@gmail.com", "ann@gmail.com.", "ann\x00@gmail.com", '"ann"@gmail.com'])
def test_not_an_address(given):
    assert read_address(given) is None
