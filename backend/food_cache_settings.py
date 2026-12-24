"""Owner settings for the shared food library. Anything missing or invalid switches the library off."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from functools import lru_cache
import json
import logging
import math
import os
import re
from typing import Any

from .settings import read_value

logger = logging.getLogger(__name__)
YES, NO = ("true", "1", "yes", "on"), ("false", "0", "no", "off")
PEM_START, PEM_END = "-----BEGIN PRIVATE KEY-----", "-----END PRIVATE KEY-----"


@dataclass(frozen=True)
class FoodCacheSettings:
    enabled: bool = False
    collection: str = "food_cache_v1"
    database: str = "(default)"
    match_distance: float = 0.08
    choice_distance: float = 0.18
    dedupe_distance: float = 0.05
    daily_lookup_limit: int = 2000
    extra_views: int = 5
    service_account: dict[str, str] = field(default_factory=dict, repr=False)


OFF = FoodCacheSettings()


@lru_cache(maxsize=32)
def _warn_once(problem: str) -> None:
    # Settings are read twice a second. Only setting names are ever logged, never their values.
    logger.warning("Food library is off: check %s", problem)


def read_database(secrets: Mapping[str, Any] | None) -> str | None:
    """The Firestore database of every library, or None when its name is not a valid one."""
    database = read_value(secrets, "FOOD_CACHE_DATABASE", OFF.database)
    return database if database == "(default)" or re.fullmatch(r"[a-z][a-z0-9-]{2,61}[a-z0-9]", database) else None


def read_service_account(secrets: Mapping[str, Any] | None) -> dict[str, str] | None:
    raw: Any = None
    try:
        if secrets is not None and "gcp_service_account" in secrets:
            raw = secrets["gcp_service_account"]
    except (KeyError, FileNotFoundError):
        pass
    if raw is None:
        # Without a secrets file, the same JSON key can be one environment variable.
        raw = os.environ.get("GCP_SERVICE_ACCOUNT", "")
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            return None
    if not isinstance(raw, Mapping):
        return None
    account = {str(name): value.strip() for name, value in raw.items() if isinstance(value, str)}
    # TOML keeps \n as two characters inside single quotes; the key itself needs real line breaks.
    key = account.get("private_key", "").replace("\\n", "\n").replace("\r", "").strip()
    if (account.get("type") != "service_account"
            or not re.fullmatch(r"[a-z][a-z0-9:.-]{4,100}", account.get("project_id", ""))
            or "@" not in account.get("client_email", "")
            or not key.startswith(PEM_START) or not key.endswith(PEM_END)):
        return None
    return {**account, "private_key": key + "\n",
            "token_uri": account.get("token_uri") or "https://oauth2.googleapis.com/token"}


def load_food_cache_settings(secrets: Mapping[str, Any] | None = None) -> FoodCacheSettings:
    enabled = read_value(secrets, "FOOD_CACHE_ENABLED").lower()
    if enabled in ("", *NO):
        return OFF
    if enabled not in YES:
        _warn_once("FOOD_CACHE_ENABLED")
        return OFF

    def distance(name: str, default: float) -> float:
        try:
            number = float(read_value(secrets, name, str(default)))
        except ValueError:
            return math.nan
        return number if 0 <= number <= 1 else math.nan

    collection = read_value(secrets, "FOOD_CACHE_COLLECTION", OFF.collection)
    database = read_database(secrets)
    match = distance("FOOD_CACHE_MATCH_DISTANCE", OFF.match_distance)
    choice = distance("FOOD_CACHE_CHOICE_DISTANCE", OFF.choice_distance)
    dedupe = distance("FOOD_CACHE_DEDUPE_DISTANCE", OFF.dedupe_distance)
    limit = read_value(secrets, "FOOD_CACHE_DAILY_LOOKUP_LIMIT", str(OFF.daily_lookup_limit))
    # A NaN fails every comparison, so an unreadable number lands here too.
    if not (match <= choice and dedupe <= choice):
        _warn_once("the FOOD_CACHE_*_DISTANCE values (0 to 1, with CHOICE the largest)")
        return OFF
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,99}", collection):
        _warn_once("FOOD_CACHE_COLLECTION")
        return OFF
    if database is None:
        _warn_once("FOOD_CACHE_DATABASE")
        return OFF
    if not re.fullmatch(r"[0-9]{1,7}", limit) or int(limit) < 1:
        _warn_once("FOOD_CACHE_DAILY_LOOKUP_LIMIT")
        return OFF
    views = read_value(secrets, "FOOD_CACHE_EXTRA_VIEWS", str(OFF.extra_views))
    if not re.fullmatch(r"[0-5]", views):
        _warn_once("FOOD_CACHE_EXTRA_VIEWS (0 to 5)")
        return OFF
    account = read_service_account(secrets)
    if account is None:
        _warn_once("the [gcp_service_account] table")
        return OFF
    return FoodCacheSettings(True, collection, database, match, choice, dedupe, int(limit), int(views), account)
