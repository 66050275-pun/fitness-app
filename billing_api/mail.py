"""The mail with a sign-in code."""
from __future__ import annotations

from email.message import EmailMessage
from email.utils import formatdate, make_msgid
import re
import smtplib
import ssl

from .texts import say

PORT = 465
TIMEOUT = 10
_LABEL = r"[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?"
_ADDRESS = re.compile(rf"[a-z0-9_%+'&=~-]+(\.[a-z0-9_%+'&=~-]+)*@({_LABEL}\.)+{_LABEL}")


class MailFailed(Exception):
    """Holds the kind of trouble only: the server's own words often repeat the address."""


def read_address(text: str) -> str | None:
    """The address in small letters, or None when it is none. Plain ones only: what is refused here cannot get into a mail header."""
    address = text.strip(" ").lower()
    is_address = len(address) <= 254 and _ADDRESS.fullmatch(address) and len(address.split("@")[0]) <= 64
    return address if is_address else None


class Mailer:
    def __init__(self, user: str, password: str, host: str):
        self._user = user
        self._password = password
        self._host = host

    def send_code(self, address: str, code: str, language: str, text: str = "mail") -> None:
        """`text` says what the code is for: "mail" to sign in to the app, "delete_mail" for the page that deletes the account."""
        message = EmailMessage()
        message["From"] = f"NutriAI <{self._user}>"
        message["To"] = address
        message["Subject"] = say(f"{text}_subject", language)
        message["Date"] = formatdate()
        message["Message-ID"] = make_msgid(domain=self._user.rpartition("@")[2] or None)
        message["Auto-Submitted"] = "auto-generated"
        message.set_content(say(f"{text}_body", language, code=code))
        try:
            with smtplib.SMTP_SSL(self._host, PORT, timeout=TIMEOUT, context=ssl.create_default_context()) as server:
                server.login(self._user, self._password)
                server.send_message(message)
        except (smtplib.SMTPException, OSError) as error:
            raise MailFailed(type(error).__name__) from None
