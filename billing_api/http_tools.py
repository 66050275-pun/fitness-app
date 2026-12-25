"""What the endpoints for the AI backend, for the app and the pages have in common."""
from __future__ import annotations

import asyncio
from collections.abc import Callable, Iterable
from datetime import datetime, timezone
import ipaddress
from typing import Annotated, Any, TypeVar

from fastapi import Request
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.datastructures import Headers, MutableHeaders

from .wallet import ID

MAX_BODY_BYTES = 4096
MAX_BODY_SECONDS = 5


class ApiError(Exception):
    def __init__(self, status: int, code: str, **more: Any):
        super().__init__(code)
        self.status = status
        self.body = {"code": code, **more}


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


Name = Annotated[str, Field(pattern=f"^{ID.pattern}$")]
AnyBody = TypeVar("AnyBody", bound=Body)


async def read_bytes(request: Request) -> bytes:
    """At most 4 KB, and not from somebody who sends them one by one. FastAPI's own reading has no limits."""
    data = bytearray()
    try:
        async with asyncio.timeout(MAX_BODY_SECONDS):
            async for piece in request.stream():
                data += piece
                if len(data) > MAX_BODY_BYTES:
                    raise ApiError(400, "request_invalid")
    except TimeoutError:
        raise ApiError(400, "request_invalid") from None
    return bytes(data)


def read_body(model: type[AnyBody], from_a_browser: bool = False) -> Callable[[Request], Any]:
    """FastAPI's own errors repeat what was sent; these do not."""

    async def read(request: Request) -> AnyBody:
        data = await read_bytes(request)
        # Any website can make its visitors send a form here. JSON is different: their browser asks us first (AppCors).
        if from_a_browser and request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
            raise ApiError(400, "request_invalid")
        try:
            return model.model_validate_json(data)
        except ValidationError:
            raise ApiError(400, "request_invalid") from None

    return read


def client_ip(request: Request) -> str:
    """Whoever asks can write anything into this header, also more than one of them, but Cloud Run adds the real address at its end."""
    last = ",".join(request.headers.getlist("x-forwarded-for")).rpartition(",")[2].strip() or (request.client.host if request.client else "")
    try:
        address = ipaddress.ip_address(last)
    except ValueError:
        return "unknown"
    # One home has a whole IPv6 network, so that is what counts as one.
    return str(ipaddress.ip_network((address, 64), strict=False)) if address.version == 6 else str(address)


def iso(moment: datetime | None) -> str | None:
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") if moment else None


class AppCors:
    """Lets the app's own address read the answers of the app's endpoints, and nobody else. There are no cookies in them."""

    def __init__(self, app: Any, is_app: Callable[[str], bool], paths: Iterable[str]):
        self.app = app
        self.is_app = is_app
        self.paths = frozenset(paths)

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] != "http" or scope["path"] not in self.paths:
            await self.app(scope, receive, send)
            return
        asked = Headers(scope=scope)
        origin = asked.get("origin", "")
        allowed = {"Access-Control-Allow-Origin": origin} if self.is_app(origin) else {}
        always = {"Vary": "Origin", "Cache-Control": "no-store"}
        if scope["method"] == "OPTIONS" and "access-control-request-method" in asked:
            if allowed:
                allowed |= {"Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "authorization, content-type",
                            "Access-Control-Max-Age": "600"}
            await Response(status_code=204, headers={**always, **allowed})(scope, receive, send)
            return

        async def send_with_headers(message: Any) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message).update({**always, **allowed})
            await send(message)

        await self.app(scope, receive, send_with_headers)
