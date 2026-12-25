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

    def mail_code(self, address: str, link: str, language: str, ip: str, now: datetime) -> None:
        """Whoever asked learns nothing from what happens here: not whether the address has an account, nor that a limit was reached."""
        assert self.mailer
        if not self.accounts.may_mail(address, ip, now):
            return
        code = self.accounts.start_link(link, Identity(EMAIL, address, address, False), now)
        try:
            self.mailer.send_code(address, code, language)
        except MailFailed as error:
            LOG.warning("A mail with a code could not be sent: %s", error)
            self.accounts.drop_link(link)
