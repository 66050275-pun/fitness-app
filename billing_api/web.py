"""The pages: what the service is, what it keeps, signing in with Google, and deleting the account without the app.

Two short-lived cookies, both signed. __Host-signin holds what a sign-in with Google has to match when it comes back.
__Host-delete holds how far somebody is on /account/delete: waiting for a code from a mail, or signed in for that page only.
"""
from __future__ import annotations

import base64
from collections.abc import Callable
from datetime import datetime, timedelta
import hmac
import secrets
from typing import Any
from urllib.parse import parse_qs

from fastapi import APIRouter, Depends, Request
from fastapi.responses import HTMLResponse, RedirectResponse, Response
import jwt

from . import pages
from . import wallet as rules
from .accounts import (CODE, LINK, AccountStore, HoldStillOpen, LinkExpired, SignedOut, TooManyTries, UseFirstMethod, WrongCode, link_of)
from .google import GoogleRefusedUs, GoogleUnavailable, SignInRefused
from .http_tools import ApiError, client_ip, read_bytes
from .mail import read_address
from .pages import card, language_of, page, text
from .settings import Settings
from .sign_in import Providers
from .texts import PRIVACY_TABLE

SIGN_IN, DELETE = "__Host-signin", "__Host-delete"
LIFETIME = timedelta(minutes=10)
DELETE_PAGE = "/account/delete"
MAX_GOOGLE_CODE = 2000


async def read_form(request: Request) -> dict[str, str]:
    """The first value of every field."""
    try:
        fields = parse_qs((await read_bytes(request)).decode("utf-8"), max_num_fields=10)
    except (ApiError, ValueError):
        return {}
    return {name: values[0] for name, values in fields.items()}


def web_routes(settings: Settings, accounts: AccountStore, providers: Providers, clock: Callable[[], datetime]) -> APIRouter:
    router = APIRouter()

    # --------------------------------------------------------------- the cookies

    def seal(kind: str, **claims: Any) -> str:
        return jwt.encode({**claims, "aud": kind, "exp": clock() + LIFETIME}, settings.token_key, algorithm="HS256")

    def unseal(kind: str, request: Request, cookie: str) -> dict[str, Any] | None:
        """What we put in, unless it is somebody else's, of another kind or too old."""
        try:
            claims = jwt.decode(request.cookies.get(cookie, ""), settings.token_key, algorithms=["HS256"], audience=kind,
                                options={"require": ["aud", "exp"], "verify_exp": False})
        except jwt.PyJWTError:
            return None
        return claims if claims["exp"] > clock().timestamp() else None

    def set_cookie(response: Response, cookie: str, value: str) -> Response:
        response.set_cookie(cookie, value, max_age=int(LIFETIME.total_seconds()), path="/", secure=True, httponly=True, samesite="lax")
        return response

    def drop_cookie(response: Response, cookie: str) -> Response:
        response.delete_cookie(cookie, path="/", secure=True, httponly=True, samesite="lax")
        return response

    def go(address: str, status: int = 303) -> Response:
        return RedirectResponse(address, status, {"Cache-Control": "no-store"})

    # ------------------------------------------------------------ what it is, what it keeps

    @router.get("/")
    async def home(request: Request) -> Response:
        language = language_of(request)
        return page(language, "home", card(*(text(name, language) for name in ("home_what", "home_optional", "home_not_here"))), path="/")

    @router.get("/privacy")
    async def privacy(request: Request) -> Response:
        language = language_of(request)
        rest = ("privacy_not_yet", "privacy_dates", "privacy_when", "privacy_short", "privacy_logs", "privacy_delete")
        return page(language, "privacy", card(text("privacy_intro", language), pages.table(PRIVACY_TABLE[language])),
                    card(*(text(name, language) for name in rest)), path="/privacy")

    # -------------------------------------------------------------- signing in with Google

    def to_google(language: str, link: str | None) -> Response:
        """`link` belongs to the app that waits for a code. Without one the person comes back to the page for deleting."""
        if not providers.google:
            return page(language, "off_title", card(text("off", language)), status=404)
        state, nonce, verifier = (secrets.token_urlsafe(32) for _ in range(3))
        answer = go(providers.google.address(state, nonce, verifier, language), 302)
        return set_cookie(answer, SIGN_IN, seal("signin", state=state, nonce=nonce, verifier=verifier, language=language, link=link))

    @router.get("/signin/google")
    def google_for_the_app(request: Request, link: str = "") -> Response:
        language = language_of(request)
        if providers.google and not LINK.fullmatch(link):
            return failed(language)
        return to_google(language, link)

    @router.get("/signin/google/callback")
    def google_comes_back(request: Request, state: str = "", code: str = "") -> Response:
        return drop_cookie(finish_google(request, state, code), SIGN_IN)

    def finish_google(request: Request, state: str, code: str) -> Response:
        started = unseal("signin", request, SIGN_IN)
        language = started["language"] if started else language_of(request)
        if not providers.google:
            return page(language, "off_title", card(text("off", language)), status=404)
        if started is None or not hmac.compare_digest(state.encode(), started["state"].encode()) or not 0 < len(code) <= MAX_GOOGLE_CODE:
            return failed(language)
        try:
            identity = providers.google.identity(code, started["verifier"], started["nonce"])
        except SignInRefused:
            return failed(language)
        except GoogleUnavailable as error:
            reason = "google_refused_us" if isinstance(error, GoogleRefusedUs) else "google_down"
            return page(language, "failed_title", card(text(reason, language)), status=503)
        if started["link"] is None:
            return for_deleting(language, lambda: accounts.owner(identity))
        shown = accounts.start_link(started["link"], identity, clock())
        return page(language, "code_title", card(f'<p class="code">{shown}</p>', text("code_warning", language, "bad"), text("code_how", language)))

    def failed(language: str) -> HTMLResponse:
        return page(language, "failed_title", card(text("failed", language)), status=400)

    # --------------------------------------------------------------- deleting the account

    def for_deleting(language: str, find_owner: Callable[[], str | None]) -> Response:
        """Somebody has signed in on the page. It never makes an account and never joins two ways to sign in."""
        try:
            owner = find_owner()
        except UseFirstMethod as error:
            name = "first_google" if error.provider == "google" else "first_email"
            return start_page(language, error=name, status=409)
        if owner is None:
            return page(language, "no_account_title", card(text("no_account", language), pages.button(DELETE_PAGE, "again", language)), status=404)
        return set_cookie(go(f"{DELETE_PAGE}?lang={language}"), DELETE, seal("delete-account", sub=owner))

    def start_page(language: str, error: str = "", status: int = 200) -> HTMLResponse:
        parts = [text(error, language, "bad")] if error else []
        parts.append(text("delete_sign_in" if providers.names else "delete_no_way", language))
        if providers.google:
            parts.append(pages.button(f"{DELETE_PAGE}/google", "with_google", language))
        if providers.mailer:
            parts.append(pages.form(f"{DELETE_PAGE}/email", language, "email_button", pages.field(
                "email", "email_label", language, 'type="email" inputmode="email" autocomplete="email" maxlength="254"')))
        return page(language, "delete", card(text("delete_what", language)), card(*parts), path=DELETE_PAGE, status=status)

    def code_page(language: str, status: int = 200, left: int | None = None) -> HTMLResponse:
        parts = [text("code_wrong", language, "bad", left=left)] if left is not None else []
        return page(language, "delete", card(*parts, text("code_sent", language), pages.form(f"{DELETE_PAGE}/code", language, "code_button", pages.field(
            "code", "code_label", language, 'inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6"'))), path=DELETE_PAGE, status=status)

    def account_page(language: str, account_id: str, account: dict[str, Any], error: str = "", status: int = 200) -> HTMLResponse:
        who = text("account_is", language, email=account["email"])
        if account["deleteAfter"] is not None:
            closing = text("closing", language, date=pages.date(account["deleteAfter"], language))
            return page(language, "delete", card(who, closing, text("closing_page", language), pages.form(f"{DELETE_PAGE}/keep", language, "keep_button")),
                        path=DELETE_PAGE)
        now = clock()
        credits = rules.balance(accounts.wallets.wallet_now(account_id, now), now)
        return page(language, "delete", card(
            text(error, language, "bad") if error else "", who, text("lost", language, credits=credits), text("stays", language), text("seven_days", language),
            pages.form(f"{DELETE_PAGE}/confirm", language, "delete_button", kind="bad")), path=DELETE_PAGE, status=status)

    def own_form(request: Request) -> None:
        """A form of another website must not start anything here."""
        own = settings.public_url or f"https://{request.headers.get('host', '')}"
        if request.headers.get("origin") != own:
            raise ApiError(403, "not_allowed")

    @router.get(DELETE_PAGE)
    def delete_page(request: Request) -> Response:
        language = language_of(request)
        if signed_in := unseal("delete-account", request, DELETE):
            if account := accounts.read_account(signed_in["sub"]):
                return account_page(language, signed_in["sub"], account)
        elif providers.mailer and unseal("delete-code", request, DELETE):
            return code_page(language)
        return start_page(language)

    @router.get(f"{DELETE_PAGE}/google")
    def delete_with_google(request: Request) -> Response:
        return to_google(language_of(request), None)

    @router.post(f"{DELETE_PAGE}/email", dependencies=[Depends(own_form)])
    def delete_with_email(request: Request, fields: dict[str, str] = Depends(read_form)) -> Response:
        language = language_of(request)
        if not providers.mailer:
            return page(language, "off_title", card(text("off", language)), status=404)
        address = read_address(fields.get("email", ""))
        if address is None:
            return start_page(language, "email_wrong", 400)
        # Here this page is what the app is otherwise: it keeps the secret, in its cookie.
        secret = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
        link = link_of(secret)
        assert link
        providers.mail_code(address, link, language, client_ip(request), clock(), "delete_mail")
        return set_cookie(code_page(language), DELETE, seal("delete-code", secret=secret))

    @router.post(f"{DELETE_PAGE}/code", dependencies=[Depends(own_form)])
    def delete_code(request: Request, fields: dict[str, str] = Depends(read_form)) -> Response:
        language = language_of(request)
        waiting = unseal("delete-code", request, DELETE)
        if waiting is None:
            return go(f"{DELETE_PAGE}?lang={language}")
        code = fields.get("code", "").strip()
        if not CODE.fullmatch(code):
            return code_page(language, 400)
        try:
            return for_deleting(language, lambda: accounts.owner_by_link(waiting["secret"], code, clock()))
        except WrongCode as error:
            return code_page(language, 400, error.left)
        except (LinkExpired, TooManyTries):
            return drop_cookie(start_page(language, "code_over", 410), DELETE)

    @router.post(f"{DELETE_PAGE}/confirm", dependencies=[Depends(own_form)])
    def confirm(request: Request) -> Response:
        language, signed_in = language_of(request), unseal("delete-account", request, DELETE)
        if signed_in:
            try:
                closing = text("closing", language, date=pages.date(accounts.request_deletion(signed_in["sub"], clock()), language))
                # That ends the sign-in on this page too: the next person at this computer finds nothing here.
                return drop_cookie(page(language, "delete", card(closing, text("closing_app", language)), path=DELETE_PAGE), DELETE)
            except HoldStillOpen:
                if account := accounts.read_account(signed_in["sub"]):
                    return account_page(language, signed_in["sub"], account, "open_hold", 409)
            except SignedOut:
                pass  # The account is gone since. The page starts from the beginning.
        return go(f"{DELETE_PAGE}?lang={language}")

    @router.post(f"{DELETE_PAGE}/keep", dependencies=[Depends(own_form)])
    def keep(request: Request) -> Response:
        if signed_in := unseal("delete-account", request, DELETE):
            accounts.keep(signed_in["sub"])
        return go(f"{DELETE_PAGE}?lang={language_of(request)}")

    return router
