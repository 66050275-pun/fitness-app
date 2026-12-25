"""Accounts, the ways to sign in to them, and sessions. All of it only for credits: nothing here knows of a diary.

  links/{link}              a sign-in on its way: {provider, subject, email, ownsEmail, codeHash, attempts, expiresAt}
  accounts/{accountId}      {email, identities: [{provider, subjectHash, ownsEmail}], createdAt, trialGrantedAt, deleteAfter}
  identities/{subjectHash}  {accountId}, where subjectHash is sha256(provider:subject)
  sessions/{sha256(token)}  {accountId, createdAt, lastUsedAt, expiresAt}
  counters/{HMAC}           {times, deleteAt}: the mails sent to one address, from one IP address, and in all

The app makes a random secret of 32 bytes, and only `link`, the hash of it, goes into an address. Whoever signs in gets a
6-digit code for that link. The code is worth nothing without the secret, and the secret nothing without the code.
Between the app and the service, the secret and the link are base64url without padding: 43 characters.
"""
from __future__ import annotations

import base64
import binascii
from collections.abc import Mapping
from datetime import datetime, timedelta
import hashlib
import hmac
import logging
import re
import secrets
from typing import Any, NamedTuple
import uuid

from google.api_core.exceptions import FailedPrecondition, GoogleAPICallError, NotFound, RetryError
from google.cloud import firestore
from google.cloud.firestore_v1.base_query import FieldFilter

from .store import WalletStore
from .transactions import StoreBusy, Transactions

LOG = logging.getLogger("billing_api")
GOOGLE, EMAIL = "google", "email"
LINK = re.compile(r"[A-Za-z0-9_-]{43}")
CODE = re.compile(r"[0-9]{6}")
LINK_LIFETIME = timedelta(minutes=10)
MAX_WRONG_CODES = 5
SESSION_LIFETIME = timedelta(days=90)
SESSION_TOUCH = timedelta(days=1)
TIME_TO_CHANGE_YOUR_MIND = timedelta(days=7)
HOUR, DAY = timedelta(hours=1), timedelta(days=1)
MAILS_PER_ADDRESS, MAILS_PER_IP, MAILS_IN_ALL = (3, HOUR), (10, HOUR), (200, DAY)
CLEAN_UP_AT_ONCE = 500


class LinkExpired(Exception):
    """Too late, used already, or never signed in."""


class TooManyTries(Exception):
    pass


class WrongCode(Exception):
    def __init__(self, left: int):
        super().__init__("Wrong code.")
        self.left = left


class UseFirstMethod(Exception):
    """This address has an account, and nobody proves that both belong to the same person."""

    def __init__(self, provider: str):
        super().__init__("Use the first way to sign in.")
        self.provider = provider


class SignedOut(Exception):
    pass


class HoldStillOpen(Exception):
    pass


class Identity(NamedTuple):
    """Who signed in. `subject` is what the provider calls this person: for Google its `sub`, for email the address."""
    provider: str
    subject: str
    email: str
    # True when Google runs the mailbox itself: whoever signs in with Google then also gets the mails to this address.
    owns_email: bool

    @property
    def hash(self) -> str:
        return hashlib.sha256(f"{self.provider}:{self.subject}".encode()).hexdigest()


class SignedIn(NamedTuple):
    session: str
    account_id: str
    account: dict[str, Any]
    is_new: bool
    deletion_stopped: bool


def link_of(secret: str) -> str | None:
    if not LINK.fullmatch(secret):
        return None
    try:
        raw = base64.urlsafe_b64decode(secret + "=")
    except (binascii.Error, ValueError):
        return None
    return base64.urlsafe_b64encode(hashlib.sha256(raw).digest()).decode().rstrip("=")


def new_code() -> str:
    return f"{secrets.randbelow(10 ** 6):06d}"


def new_session_token() -> str:
    return secrets.token_urlsafe(32)


class AccountStore(Transactions):
    def __init__(self, wallets: WalletStore, key: str, quick_seconds: float = 5):
        super().__init__(wallets.client, quick_seconds)
        self.wallets = wallets
        self._key = key.encode()

    # -------------------------------------------------------------- signing in

    def start_link(self, link: str, identity: Identity, now: datetime) -> str:
        """Somebody has signed in, or gets a mail. Returns the code that finishes it. A new start replaces an older one."""
        code = new_code()
        self._link(link).set({"provider": identity.provider, "subject": identity.subject, "email": identity.email,
                              "ownsEmail": identity.owns_email, "codeHash": self._code_hash(link, code), "attempts": 0,
                              "expiresAt": now + LINK_LIFETIME}, **self._quick)
        return code

    def finish_link(self, secret: str, code: str, now: datetime) -> SignedIn:
        """Raises LinkExpired, TooManyTries, WrongCode or UseFirstMethod. A sign-in also stops a deletion on its way."""

        def work(transaction: firestore.Transaction, link: str, identity: Identity) -> SignedIn:
            found = self._account_of(transaction, identity)
            token = new_session_token()
            if found is None:
                account_id, joins, stopped = str(uuid.uuid4()), True, False
                account = {"email": identity.email, "identities": [], "createdAt": now, "trialGrantedAt": None, "deleteAfter": None}
            else:
                account_id, account, joins = found
                stopped = account["deleteAfter"] is not None
                account = {**account, "deleteAfter": None}
            if joins:
                account["identities"] = [*account["identities"], {"provider": identity.provider, "subjectHash": identity.hash,
                                                                  "ownsEmail": identity.owns_email}]
                transaction.set(self._identity(identity.hash), {"accountId": account_id})
            if joins or stopped:
                transaction.set(self._account(account_id), account)
            transaction.create(self._session(token), {"accountId": account_id, "createdAt": now, "lastUsedAt": now,
                                                      "expiresAt": now + SESSION_LIFETIME})
            transaction.delete(self._link(link))
            return SignedIn(token, account_id, account, found is None, stopped)

        return self._with_link(secret, code, now, work)

    def owner_by_link(self, secret: str, code: str, now: datetime) -> str | None:
        """Whose account a finished sign-in belongs to, without signing in. Uses the link up. None: there is no account."""

        def work(transaction: firestore.Transaction, link: str, identity: Identity) -> str | None:
            found = self._account_of(transaction, identity)
            transaction.delete(self._link(link))
            return found[0] if found else None

        return self._with_link(secret, code, now, work)

    def owner(self, identity: Identity) -> str | None:
        """The same for somebody who has signed in on this service's own page. Raises UseFirstMethod."""

        def work(transaction: firestore.Transaction) -> str | None:
            found = self._account_of(transaction, identity)
            return found[0] if found else None

        self._identity(identity.hash).get(**self._quick)  # Only to notice soon when Firestore does not answer.
        return self._run(identity.hash, work)

    def may_mail(self, address: str, ip: str, now: datetime) -> bool:
        """Counts one more mail, unless a limit is reached. Addresses are kept only as an HMAC, for a day."""
        limits = [(self._counter(name), *limit) for name, limit in (
            (f"mail-to:{_mailbox(address)}", MAILS_PER_ADDRESS), (f"mail-from:{ip}", MAILS_PER_IP), ("mails", MAILS_IN_ALL))]

        def sent_before(**how: Any) -> list[list[datetime]] | None:
            """The mails that still count, for every limit. None when one of them is reached."""
            sent = []
            for counter, most, period in limits:
                times = (counter.get(**how).to_dict() or {"times": []})["times"]
                sent.append([time for time in times if time > now - period])
                if len(sent[-1]) >= most:
                    return None
            return sent

        def work(transaction: firestore.Transaction) -> bool:
            sent = sent_before(transaction=transaction)
            if sent is None:
                return False
            for times, (counter, _, _) in zip(sent, limits):
                transaction.set(counter, {"times": [*times, now], "deleteAt": now + DAY})
            return True

        # All mails wait for each other below, because all change the same counter. Somebody who only asks for more than
        # a limit allows must not make the others wait, so most refusals end here.
        return sent_before(**self._quick) is not None and self._run("mails", work)

    # ---------------------------------------------------------------- sessions

    def signed_in(self, token: str, now: datetime) -> tuple[str, dict[str, Any]]:
        """The account ID and the account. Raises SignedOut. A session lives on while it is used."""
        if not LINK.fullmatch(token):
            raise SignedOut
        session_ref = self._session(token)
        session = session_ref.get(**self._quick).to_dict()
        if session is None or session["expiresAt"] <= now:
            raise SignedOut
        account = self._account(session["accountId"]).get(**self._quick).to_dict()
        if account is None:
            raise SignedOut
        if now - session["lastUsedAt"] >= SESSION_TOUCH:
            try:
                session_ref.update({"lastUsedAt": now, "expiresAt": now + SESSION_LIFETIME}, **self._quick)
            except NotFound:  # Signed out in this very moment
                raise SignedOut from None
        return session["accountId"], account

    def read_account(self, account_id: str) -> dict[str, Any] | None:
        return self._account(account_id).get(**self._quick).to_dict()

    def sign_out(self, token: str) -> None:
        self._session(token).delete(**self._quick)

    def sign_out_everywhere(self, account_id: str) -> None:
        """All at once: half of them would look like all."""
        batch = self.client.batch()
        for session in self._sessions_of(account_id).stream():
            batch.delete(session.reference)
        batch.commit()

    # ----------------------------------------------------------- trial credits

    def grant_trial(self, account_id: str, credits: int, now: datetime) -> bool:
        """Once for each account, however many requests come at once. True when this call gave them."""
        if credits < 1:
            return False
        account_ref = self._account(account_id)

        def work(transaction: firestore.Transaction) -> bool:
            account = account_ref.get(transaction=transaction).to_dict()
            if account is None or account["trialGrantedAt"] is not None or account["deleteAfter"] is not None:
                return False
            change = self.wallets.change(transaction, account_id, now)
            change.write_off()
            change.grant("trial", "trial", credits, "trial", None)
            change.save()
            transaction.update(account_ref, {"trialGrantedAt": now})
            return True

        return self._run(account_id, work)

    # ---------------------------------------------------------------- deletion

    def request_deletion(self, account_id: str, now: datetime) -> datetime:
        """The account goes in 7 days, and every device is signed out now. Raises HoldStillOpen or SignedOut."""

        def work(transaction: firestore.Transaction) -> datetime | Exception:
            account = self._account(account_id).get(transaction=transaction).to_dict()
            if account is None:
                return SignedOut()
            sessions = [session.reference for session in self._sessions_of(account_id).stream(transaction=transaction)]
            change = self.wallets.change(transaction, account_id, now)
            change.write_off()
            change.release_stale()
            still_open = bool(change.wallet["open"])
            change.save()
            if still_open:
                return HoldStillOpen()
            phase_2_checks_before_deletion(account)
            delete_after = account["deleteAfter"] or now + TIME_TO_CHANGE_YOUR_MIND
            transaction.update(self._account(account_id), {"deleteAfter": delete_after})
            for session in sessions:
                transaction.delete(session)
            return delete_after

        self.read_account(account_id)  # Only to notice soon when Firestore does not answer.
        result = self._run(account_id, work)
        if isinstance(result, Exception):
            raise result
        return result

    def keep(self, account_id: str) -> bool:
        """Stops a deletion on its way. False: there was none."""

        def work(transaction: firestore.Transaction) -> bool:
            account = self._account(account_id).get(transaction=transaction).to_dict()
            if account is None or account["deleteAfter"] is None:
                return False
            transaction.update(self._account(account_id), {"deleteAfter": None})
            return True

        self.read_account(account_id)  # The same
        return self._run(account_id, work)

    def erase_due(self, now: datetime) -> int:
        """Erases the accounts whose 7 days are over. Returns how many. Safe to run twice at once.

        The ledger and the closed holds stay under the random account ID, which then leads to nobody.
        """
        due = self.client.collection("accounts").where(filter=FieldFilter("deleteAfter", "<=", now)).select([])
        erased = failed = 0
        for account_id in [account.id for account in due.stream()]:
            def work(transaction: firestore.Transaction) -> bool:
                account = self._account(account_id).get(transaction=transaction).to_dict()
                if account is None or account["deleteAfter"] is None or account["deleteAfter"] > now:
                    return False
                rest = [*self._sessions_of(account_id).stream(transaction=transaction),
                        *self.client.collection("links").where(filter=FieldFilter("email", "==", account["email"])).stream(transaction=transaction)]
                change = self.wallets.change(transaction, account_id, now)
                change.write_off()
                change.release_stale()
                still_open = bool(change.wallet["open"])
                change.save()
                if still_open:  # The next run finds the account again.
                    return False
                for document in rest:
                    transaction.delete(document.reference)
                for identity in account["identities"]:
                    transaction.delete(self._identity(identity["subjectHash"]))
                transaction.delete(self.wallets.document(account_id))
                transaction.delete(self._account(account_id))
                return True
            try:
                erased += self._run(account_id, work)
            except (GoogleAPICallError, RetryError, StoreBusy):
                failed += 1
        if failed:
            LOG.warning("%d accounts could not be erased yet.", failed)
        return erased

    def delete_expired(self, now: datetime) -> int:
        """Links, sessions and mail counters whose time is over."""
        deleted = 0
        for collection, field in (("links", "expiresAt"), ("sessions", "expiresAt"), ("counters", "deleteAt")):
            old = self.client.collection(collection).where(filter=FieldFilter(field, "<=", now)).select([]).limit(CLEAN_UP_AT_ONCE)
            for document in list(old.stream()):
                try:
                    # Only when nobody has used it again since: a link can be started anew, and a counter counts on.
                    document.reference.delete(self.client.write_option(last_update_time=document.update_time))
                    deleted += 1
                except (FailedPrecondition, NotFound):
                    pass
        return deleted

    # --------------------------------------------------------------- documents

    def _with_link(self, secret: str, code: str, now: datetime, finish: Any) -> Any:
        """Checks the code in one transaction with what it is for, so that a link works once and every wrong try counts."""
        link = link_of(secret)
        if link is None:
            raise LinkExpired

        def trouble(found: dict[str, Any] | None) -> Exception | None:
            if found is None or found["expiresAt"] <= now:
                return LinkExpired()
            return TooManyTries() if found["attempts"] >= MAX_WRONG_CODES else None

        def work(transaction: firestore.Transaction) -> Any:
            found = self._link(link).get(transaction=transaction).to_dict()
            if over := trouble(found):
                return over
            if not hmac.compare_digest(found["codeHash"], self._code_hash(link, code)):
                attempts = found["attempts"] + 1
                transaction.update(self._link(link), {"attempts": attempts})
                return WrongCode(MAX_WRONG_CODES - attempts)
            return finish(transaction, link, Identity(found["provider"], found["subject"], found["email"], found["ownsEmail"]))

        # A link that is over ends here, without a transaction. That is also how we notice soon when Firestore does not answer.
        if over := trouble(self._link(link).get(**self._quick).to_dict()):
            raise over
        result = self._run(link, work)
        if isinstance(result, Exception):
            raise result
        return result

    def _account_of(self, transaction: firestore.Transaction, identity: Identity) -> tuple[str, dict[str, Any], bool] | None:
        """The ID and the account this person has already, and whether this way to sign in joins it now. None: a new person."""
        known = self._identity(identity.hash).get(transaction=transaction).to_dict()
        if known and (account := self._account(known["accountId"]).get(transaction=transaction).to_dict()):
            return known["accountId"], account, False
        same_address = self.client.collection("accounts").where(filter=FieldFilter("email", "==", identity.email)).limit(1)
        for document in same_address.stream(transaction=transaction):
            account = document.to_dict()
            if not _may_join(account["identities"], identity):
                raise UseFirstMethod(account["identities"][0]["provider"])
            return document.id, account, True
        return None

    def _code_hash(self, link: str, code: str) -> str:
        return self._hmac(f"code:{link}:{code}")

    def _hmac(self, text: str) -> str:
        return hmac.new(self._key, text.encode(), hashlib.sha256).hexdigest()

    def _link(self, link: str) -> firestore.DocumentReference:
        if not LINK.fullmatch(link):
            raise ValueError("Not a link.")
        return self.client.collection("links").document(link)

    def _account(self, account_id: str) -> firestore.DocumentReference:
        return self.client.collection("accounts").document(account_id)

    def _identity(self, subject_hash: str) -> firestore.DocumentReference:
        return self.client.collection("identities").document(subject_hash)

    def _session(self, token: str) -> firestore.DocumentReference:
        return self.client.collection("sessions").document(hashlib.sha256(token.encode()).hexdigest())

    def _sessions_of(self, account_id: str) -> firestore.Query:
        return self.client.collection("sessions").where(filter=FieldFilter("accountId", "==", account_id)).select([])

    def _counter(self, name: str) -> firestore.DocumentReference:
        return self.client.collection("counters").document(self._hmac(name))


def _mailbox(address: str) -> str:
    """The same for all addresses that end in one mailbox: ann+1@ is ann@, and Gmail looks at no dots."""
    name, _, domain = address.partition("@")
    name = name.partition("+")[0] or name
    if domain in ("gmail.com", "googlemail.com"):
        name, domain = name.replace(".", ""), "gmail.com"
    return f"{name}@{domain}"


def google_owns(email: str, email_verified: object, hd: object) -> bool:
    """Google runs the mailbox itself, so its word about the address counts.

    That does not mean for ever: a company can give the address of somebody who left to a colleague. A second Google account
    never joins (_may_join), but a code from a mail opens the account to whoever reads that mailbox now.
    """
    return email.endswith("@gmail.com") or (email_verified is True and bool(hd))


def _may_join(identities: list[Mapping[str, Any]], new: Identity) -> bool:
    """One account can hold Google and email, when Google runs the address. Everything else stays apart."""
    known = {identity["provider"]: identity for identity in identities}
    if new.provider in known or {*known, new.provider} != {GOOGLE, EMAIL}:
        return False
    return new.owns_email if new.provider == GOOGLE else known[GOOGLE]["ownsEmail"]


def phase_2_checks_before_deletion(account: Mapping[str, Any]) -> None:
    """Phase 2 adds its checks here (plan, Section 4.4): paid credits, open orders and refunds, and Pro that renews itself.
    None of them exists yet, so there is nothing to check."""
