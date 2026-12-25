"""The Billing API over HTTP. For now only for the AI backend, which proves itself with X-Service-Key.

No request or answer is ever logged. Trouble is logged as the kind of error and where it happened, without its message.
"""
from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timezone
import logging
import os
import traceback
from typing import Annotated, Any, Literal, TypeVar

from fastapi import APIRouter, Depends, FastAPI, Header, Request
from fastapi.responses import JSONResponse, Response
from google.api_core.exceptions import GoogleAPICallError, RetryError
from google.cloud import firestore
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from . import __version__
from .service_auth import TokenInvalid, is_service_key, read_scan_token
from .settings import Settings, SettingsError, load_settings
from .store import HoldClosed, StoreBusy, TooManyOpen, WalletStore
from .wallet import ID, InsufficientCredits

LOG = logging.getLogger("billing_api")
MAX_BODY_BYTES = 4096


class ApiError(Exception):
    def __init__(self, status: int, code: str, **more: Any):
        super().__init__(code)
        self.status = status
        self.body = {"code": code, **more}


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


Count = Annotated[int, Field(ge=0, le=1_000_000_000)]
Name = Annotated[str, Field(pattern=f"^{ID.pattern}$")]


class Usage(Body):
    calls: Count
    promptTokens: Count
    completionTokens: Count


class HoldBody(Body):
    token: str
    serverRun: Name


class SettleBody(Body):
    reason: Literal["result", "choices", "user_cancel"]
    usage: Usage


class ReleaseBody(Body):
    # 'stale' and 'result_lost' are for the service itself to decide.
    reason: Literal["system", "not_started"]
    usage: Usage


class LostBody(Body):
    serverRun: Name


class UsageBody(Body):
    kind: Literal["choice_run", "choice_retry", "free_run"]
    usage: Usage


AnyBody = TypeVar("AnyBody", bound=Body)


def read_body(model: type[AnyBody]) -> Callable[[Request], Any]:
    """Reads at most 4 KB. FastAPI's own reading has no limit, and its errors repeat what was sent."""

    async def read(request: Request) -> AnyBody:
        data = bytearray()
        async for piece in request.stream():
            data += piece
            if len(data) > MAX_BODY_BYTES:
                raise ApiError(400, "request_invalid")
        try:
            return model.model_validate_json(bytes(data))
        except ValidationError:
            raise ApiError(400, "request_invalid") from None

    return read


def read_job_id(job_id: str) -> str:
    if not ID.fullmatch(job_id):
        raise ApiError(400, "request_invalid")
    return job_id


JobId = Annotated[str, Depends(read_job_id)]


def create_app(settings: Settings, store: WalletStore, clock: Callable[[], datetime]) -> FastAPI:
    app = FastAPI(title="NutriAI Billing API", version=__version__, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(QuietErrors)
    app.add_exception_handler(ApiError, lambda _, error: JSONResponse(error.body, error.status))

    def require_service_key(x_service_key: Annotated[str | None, Header()] = None) -> None:
        if not is_service_key(x_service_key, settings.service_keys):
            raise ApiError(401, "service_key_invalid")

    # A dependency of the router runs before those of an endpoint: nothing is read from somebody without the key.
    backend = APIRouter(prefix="/v1", dependencies=[Depends(require_service_key)])

    # Not /healthz: Cloud Run keeps some paths that end in z for itself.
    @app.get("/health")
    async def health() -> dict[str, Any]:
        return {"ok": True, "version": __version__}

    @backend.put("/holds/{job_id}")
    def hold(job_id: JobId, body: Annotated[HoldBody, Depends(read_body(HoldBody))]) -> dict[str, Any]:
        now = clock()
        try:
            token = read_scan_token(settings.token_key, body.token, job_id, now)
            return store.open_hold(token.account_id, job_id, token.feature, token.price, body.serverRun, now)._asdict()
        except TokenInvalid:
            raise ApiError(401, "token_invalid") from None
        except InsufficientCredits as error:
            raise ApiError(402, "insufficient_credits", balance=error.balance) from None
        except HoldClosed:
            raise ApiError(409, "hold_closed") from None
        except TooManyOpen:
            raise ApiError(429, "too_many_open") from None

    @backend.post("/holds/{job_id}/settle")
    def settle(job_id: JobId, body: Annotated[SettleBody, Depends(read_body(SettleBody))]) -> dict[str, Any]:
        return store.settle_hold(job_id, body.reason, body.usage.model_dump(), clock())._asdict()

    @backend.post("/holds/{job_id}/release")
    def release(job_id: JobId, body: Annotated[ReleaseBody, Depends(read_body(ReleaseBody))]) -> dict[str, Any]:
        return store.release_hold(job_id, body.reason, body.usage.model_dump(), clock())._asdict()

    @backend.post("/holds/{job_id}/lost")
    def lost(job_id: JobId, body: Annotated[LostBody, Depends(read_body(LostBody))]) -> dict[str, Any]:
        return store.refund_lost(job_id, body.serverRun, clock())._asdict()

    @backend.post("/usage", status_code=204)
    def usage(body: Annotated[UsageBody, Depends(read_body(UsageBody))]) -> Response:
        store.add_usage(body.kind, body.usage.model_dump(), clock())
        return Response(status_code=204)

    app.include_router(backend)
    return app


class QuietErrors:
    """Answers unexpected trouble. Without it the web server logs the error's message, which can hold what was sent or an ID."""

    def __init__(self, app: Any):
        self.app = app

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        started = False

        async def watched_send(message: Any) -> None:
            nonlocal started
            started = True
            await send(message)

        try:
            await self.app(scope, receive, watched_send)
        except Exception as error:
            if scope["type"] != "http":
                raise
            is_firestore = isinstance(error, (GoogleAPICallError, RetryError, StoreBusy))
            if is_firestore:
                LOG.warning("Firestore did not answer as expected: %s", type(error).__name__)
            else:
                LOG.error("%s at\n%s", type(error).__name__, "".join(traceback.format_tb(error.__traceback__)))
            if not started:
                body = {"code": "unavailable" if is_firestore else "server_error"}
                await JSONResponse(body, 503 if is_firestore else 500)(scope, receive, send)


def from_environment() -> FastAPI:
    """For the web server: uvicorn --factory billing_api.app:from_environment"""
    try:
        settings = load_settings(os.environ)
    except SettingsError as error:
        raise SystemExit(str(error)) from None
    store = WalletStore(firestore.Client(database="(default)"), settings.hold_max_seconds)
    return create_app(settings, store, lambda: datetime.now(timezone.utc))
