"""The endpoints for the app. All but the first three need `Authorization: Bearer <session>`.

  GET  /v1/public            {providers, price: {foodScan}, trialCredits}
  POST /v1/links/email       {link, email, language} -> 202, whatever happens. 400 email_invalid, 404 provider_off
  POST /v1/links/complete    {secret, code} -> {session, account, isNew, trialGranted}, and deletionStopped: true when it did that
  GET  /v1/me                {account, wallet: {monthly, other, total, held, nextExpiry: {credits, at} or null}, price, trialCredits}
  GET  /v1/history?before=   {entries: [{at, kind, credits, returned, reason}], next}: 30 lines, one for each job. `next` is the
                             `before` of the page after it, or null
  POST /v1/scan-token        {jobId} -> {token, price, expiresAt}. 402 insufficient_credits {balance}, 403 account_closing
  POST /v1/signout           {everywhere} -> 204
  POST /v1/account/delete    {secret, code} of a new sign-in -> {deleteAfter}. 403 other_account, 409 open_hold
  POST /v1/account/keep      {deletionStopped}. Deleting ends every session, so "Keep my account" in the app has to be a new
                             sign-in: /v1/links/complete stops the deletion and says deletionStopped: true

A code can be refused with 400 code_wrong {left}, 410 link_expired, 410 too_many_tries or 409 use_first_method {provider}.
401 session_invalid means that the app has to forget its session.
"""
from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import datetime
import logging
import re
from typing import Annotated, Any, Literal, NamedTuple

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response
from google.api_core.exceptions import GoogleAPICallError, RetryError
from pydantic import Field

from . import wallet as rules
from .accounts import (CODE, LINK, AccountStore, HoldStillOpen, LinkExpired, SignedOut, TooManyTries, UseFirstMethod, WrongCode)
from .http_tools import ApiError, Body, Name, client_ip, iso, read_body
from .mail import read_address
from .service_auth import TOKEN_LIFETIME, issue_scan_token
from .settings import Settings
from .sign_in import Providers
from .transactions import StoreBusy

LOG = logging.getLogger("billing_api")
Hash = Annotated[str, Field(pattern=f"^{LINK.pattern}$")]
Code = Annotated[str, Field(pattern=f"^{CODE.pattern}$")]
BEARER = re.compile(rf"Bearer ({LINK.pattern})")


class EmailBody(Body):
    link: Hash
    email: str
    language: Literal["en", "th"]


class CodeBody(Body):
    secret: Hash
    code: Code


class ScanTokenBody(Body):
    jobId: Name


class SignOutBody(Body):
    everywhere: bool


class Session(NamedTuple):
    token: str
    account_id: str
    account: dict[str, Any]


@contextmanager
def code_errors() -> Iterator[None]:
    try:
        yield
    except WrongCode as error:
        raise ApiError(400, "code_wrong", left=error.left) from None
    except LinkExpired:
        raise ApiError(410, "link_expired") from None
    except TooManyTries:
        raise ApiError(410, "too_many_tries") from None
    except UseFirstMethod as error:
        raise ApiError(409, "use_first_method", provider=error.provider) from None


def app_routes(settings: Settings, accounts: AccountStore, providers: Providers, clock: Callable[[], datetime]) -> APIRouter:
    router = APIRouter(prefix="/v1")
    store = accounts.wallets
    price = {"foodScan": settings.price_food_scan}

    def read_session(request: Request) -> Session:
        given = BEARER.fullmatch(request.headers.get("authorization", ""))
        try:
            if not given:
                raise SignedOut
            return Session(given[1], *accounts.signed_in(given[1], clock()))
        except SignedOut:
            raise ApiError(401, "session_invalid") from None

    def give_trial(account_id: str, account: dict[str, Any]) -> bool:
        if account["trialGrantedAt"] is not None or account["deleteAfter"] is not None:
            return False
        try:
            return accounts.grant_trial(account_id, settings.trial_credits, clock())
        except (GoogleAPICallError, RetryError, StoreBusy) as error:
            LOG.warning("Trial credits have to wait: %s", type(error).__name__)
            return False  # The next look at the account gives them.

    @router.get("/public")
    async def public() -> dict[str, Any]:
        return {"providers": providers.names, "price": price, "trialCredits": settings.trial_credits}

    @router.post("/links/email", status_code=202)
    def email(request: Request, body: Annotated[EmailBody, Depends(read_body(EmailBody, from_a_browser=True))]) -> dict[str, Any]:
        if not providers.mailer:
            raise ApiError(404, "provider_off")
        address = read_address(body.email)
        if address is None:
            raise ApiError(400, "email_invalid")
        providers.mail_code(address, body.link, body.language, client_ip(request), clock())
        return {}

    @router.post("/links/complete")
    def complete(body: Annotated[CodeBody, Depends(read_body(CodeBody, from_a_browser=True))]) -> dict[str, Any]:
        with code_errors():
            done = accounts.finish_link(body.secret, body.code, clock())
        return {"session": done.session, "account": account_view(done.account), "isNew": done.is_new,
                "trialGranted": give_trial(done.account_id, done.account), **({"deletionStopped": True} if done.deletion_stopped else {})}

    @router.get("/me")
    def me(session: Session = Depends(read_session)) -> dict[str, Any]:
        give_trial(session.account_id, session.account)
        now = clock()
        return {"account": account_view(session.account), "wallet": wallet_view(store.wallet_now(session.account_id, now), now), "price": price,
                "trialCredits": settings.trial_credits}

    @router.get("/history")
    def history(session: Session = Depends(read_session), before: str | None = None) -> dict[str, Any]:
        try:
            entries, following = store.history(session.account_id, before)
        except ValueError:
            raise ApiError(400, "request_invalid") from None
        return {"entries": [{**entry, "at": iso(entry["at"])} for entry in entries], "next": following}

    @router.post("/scan-token")
    def scan_token(session: Session = Depends(read_session), *, body: Annotated[ScanTokenBody, Depends(read_body(ScanTokenBody, from_a_browser=True))]) -> dict[str, Any]:
        if session.account["deleteAfter"] is not None:
            raise ApiError(403, "account_closing")
        now = clock()
        balance = rules.balance(store.wallet_now(session.account_id, now), now)
        if balance < settings.price_food_scan:
            raise ApiError(402, "insufficient_credits", balance=balance)
        token = issue_scan_token(settings.token_key, session.account_id, body.jobId, settings.price_food_scan, now)
        return {"token": token, "price": settings.price_food_scan, "expiresAt": iso(now + TOKEN_LIFETIME)}

    @router.post("/signout", status_code=204)
    def sign_out(session: Session = Depends(read_session), *, body: Annotated[SignOutBody, Depends(read_body(SignOutBody, from_a_browser=True))]) -> Response:
        if body.everywhere:
            accounts.sign_out_everywhere(session.account_id)
        else:
            accounts.sign_out(session.token)
        return Response(status_code=204)

    @router.post("/account/delete")
    def delete(session: Session = Depends(read_session), *, body: Annotated[CodeBody, Depends(read_body(CodeBody, from_a_browser=True))]) -> dict[str, Any]:
        with code_errors():
            owner = accounts.owner_by_link(body.secret, body.code, clock())
        if owner != session.account_id:
            raise ApiError(403, "other_account")
        try:
            return {"deleteAfter": iso(accounts.request_deletion(session.account_id, clock()))}
        except HoldStillOpen:
            raise ApiError(409, "open_hold") from None
        except SignedOut:
            raise ApiError(401, "session_invalid") from None

    @router.post("/account/keep")
    def keep(session: Session = Depends(read_session)) -> dict[str, Any]:
        return {"deletionStopped": session.account["deleteAfter"] is not None and accounts.keep(session.account_id)}

    return router


def account_view(account: dict[str, Any]) -> dict[str, Any]:
    return {"email": account["email"], "providers": [identity["provider"] for identity in account["identities"]],
            "createdAt": iso(account["createdAt"]), "deleteAfter": iso(account["deleteAfter"])}


def wallet_view(wallet: rules.Wallet, now: datetime) -> dict[str, Any]:
    monthly = wallet["monthly"]["remaining"] if wallet["monthly"] else 0
    total = rules.balance(wallet, now)
    ends = [(lot["expiresAt"], lot["remaining"]) for lot in wallet["lots"]
            if lot["remaining"] and lot["expiresAt"] is not None and not rules.is_expired(lot, now)]
    soonest = min((end for end, _ in ends), default=None)
    return {"monthly": monthly, "other": total - monthly, "total": total, "held": sum(hold["credits"] for hold in wallet["open"].values()),
            "nextExpiry": {"credits": sum(credits for end, credits in ends if end == soonest), "at": iso(soonest)} if soonest else None}
