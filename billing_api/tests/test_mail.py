"""The mail with the code. A fake takes the place of the mail server."""
import smtplib
import ssl

import pytest

from billing_api.mail import Mailer, MailFailed, read_address

WARNING = {"en": "Type this code only in the NutriAI app you opened yourself. NutriAI never asks for it in a chat or a call.",
           "th": "ใส่รหัสนี้เฉพาะในแอป NutriAI ที่คุณเปิดเองเท่านั้น NutriAI ไม่เคยขอรหัสนี้ทางแชตหรือโทรศัพท์"}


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


@pytest.mark.parametrize("step", ["connect", "login", "send"])
@pytest.mark.parametrize("trouble", [smtplib.SMTPAuthenticationError(535, b"ann@gmail.com is wrong"), smtplib.SMTPRecipientsRefused({"ann@gmail.com": (550, b"no")}),
                                     TimeoutError("x"), ssl.SSLError("x"), ConnectionRefusedError("x")])
def test_trouble_with_the_mail_server_has_a_name_and_no_address(server, step, trouble):
    server.trouble = {step: trouble}
    with pytest.raises(MailFailed) as error:
        Mailer("codes@example.com", "app-password-1", "smtp.gmail.com").send_code("ann@gmail.com", "314159", "en")
    assert str(error.value) == type(trouble).__name__ and error.value.__suppress_context__


@pytest.mark.parametrize("given, address", [("ann@gmail.com", "ann@gmail.com"), (" Ann.B+x@Gmail.COM ", "ann.b+x@gmail.com"), ("o'neil_1@sub.work.example", "o'neil_1@sub.work.example")])
def test_addresses(given, address):
    assert read_address(given) == address


@pytest.mark.parametrize("given", ["", "ann", "@gmail.com", "ann@", "ann@gmail", "a b@gmail.com", "ann@gmail.com\nBcc: x@example.com", "ann@gmail.com, bob@gmail.com",
                                   "Ann <ann@gmail.com>", "ann@@gmail.com", "ann@-gmail.com", "ann@gmail..com", "อีเมล@gmail.com", "a" * 250 + "@gmail.com", "a" * 65 + "@gmail.com",
                                   ".ann@gmail.com", "ann@gmail.com.", "ann\x00@gmail.com", '"ann"@gmail.com'])
def test_not_an_address(given):
    assert read_address(given) is None
