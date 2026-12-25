"""The ways to sign in that the owner has switched on.

Another one needs a place here and an Identity with its own `provider` and `subject`. Nothing that is stored has to change for
it. Sign in with Apple is not built: it needs a paid membership.
"""
from __future__ import annotations

from datetime import datetime
import logging

from .accounts import EMAIL, GOOGLE, AccountStore, Identity
from .google import GoogleSignIn
from .mail import Mailer, MailFailed

LOG = logging.getLogger("billing_api")


class Providers:
    def __init__(self, accounts: AccountStore, google: GoogleSignIn | None, mailer: Mailer | None):
        self.accounts = accounts
        self.google = google
        self.mailer = mailer

    @property
    def names(self) -> list[str]:
        return [name for name, way in ((GOOGLE, self.google), (EMAIL, self.mailer)) if way]

    def mail_code(self, address: str, link: str, language: str, ip: str, now: datetime, text: str = "mail") -> None:
        """The answer is always the same, so nobody learns here whether an address has an account. That a limit was reached
        shows in the time it takes, and tells only how many mails somebody has asked for. `text` is "mail" or "delete_mail"."""
        assert self.mailer
        if not self.accounts.may_mail(address, ip, now):
            return
        code = self.accounts.start_link(link, Identity(EMAIL, address, address, False), now)
        try:
            self.mailer.send_code(address, code, language, text)
        except MailFailed as error:
            # The link stays: the mail may have arrived although the server went away at the end.
            LOG.warning("A mail with a code could not be sent: %s", error)
