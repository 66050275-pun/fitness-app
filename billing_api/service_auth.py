"""Who may call the service: the AI backend's key, and the short-lived token that lets one scan of one account be charged."""
from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime, timedelta
import hmac
from typing import NamedTuple

import jwt

from .wallet import ID

TOKEN_LIFETIME = timedelta(minutes=5)
FOOD_SCAN = "food_scan"
AUDIENCE = "scan"


class TokenInvalid(Exception):
    pass


class ScanToken(NamedTuple):
    account_id: str
    job_id: str
    feature: str
    price: int


def is_service_key(given: str | None, keys: Iterable[str]) -> bool:
    """Compares with every key in constant time, so that the time taken tells nothing."""
    matches = [hmac.compare_digest((given or "").encode(), key.encode()) for key in keys]
    return any(matches)


def issue_scan_token(token_key: str, account_id: str, job_id: str, price: int, now: datetime) -> str:
    claims = {"sub": account_id, "jid": job_id, "feature": FOOD_SCAN, "price": price, "aud": AUDIENCE, "exp": now + TOKEN_LIFETIME}
    return jwt.encode(claims, token_key, algorithm="HS256")


def read_scan_token(token_key: str, token: str, job_id: str, now: datetime) -> ScanToken:
    """The price in the token is the one the user saw, so it counts also when the setting has changed since."""
    try:
        # The time is checked below against `now`: the library would ask the computer's clock.
        claims = jwt.decode(token, token_key, algorithms=["HS256"], audience=AUDIENCE,
                            options={"require": ["sub", "jid", "feature", "price", "aud", "exp"], "verify_exp": False})
    except jwt.PyJWTError:
        raise TokenInvalid from None
    price, expires = claims["price"], claims["exp"]
    if (not ID.fullmatch(claims["sub"]) or claims["jid"] != job_id or claims["feature"] != FOOD_SCAN or type(price) is not int
            or price < 1 or type(expires) is not int or expires <= now.timestamp()):
        raise TokenInvalid
    return ScanToken(claims["sub"], job_id, FOOD_SCAN, price)
