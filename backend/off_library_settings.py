"""Owner settings for the Open Food Facts product library. Anything missing or invalid switches it off."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from functools import lru_cache
import logging
import re
from typing import Any

from .food_cache_settings import NO, YES, FoodCacheSettings, load_food_cache_settings, read_database, read_service_account
from .settings import read_value

logger = logging.getLogger(__name__)
# "AppName/Version (contact)", as Open Food Facts asks. Printable ASCII only, with no brackets inside the contact.
USER_AGENT = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}/[A-Za-z0-9][A-Za-z0-9._-]{0,31} \([!-'*-~][ -'*-~]{1,198}[!-'*-~]\)")


@dataclass(frozen=True)
class OffLibrarySettings:
    enabled: bool = False
    collection: str = "off_products_v1"
    database: str = "(default)"
    # Holds the owner's contact address, so it is never printed.
    user_agent: str = field(default="", repr=False)
    service_account: dict[str, str] = field(default_factory=dict, repr=False)


OFF = OffLibrarySettings()


@lru_cache(maxsize=16)
def _warn_once(problem: str) -> None:
    # Settings are read twice a second. Only setting names are ever logged, never their values.
    logger.warning("Open Food Facts library is off: check %s", problem)


def load_off_library_settings(secrets: Mapping[str, Any] | None = None) -> OffLibrarySettings:
    enabled = read_value(secrets, "OFF_LIBRARY_ENABLED").lower()
    if enabled in NO:
        return OFF
    if enabled not in ("", *YES):
        _warn_once("OFF_LIBRARY_ENABLED")
        return OFF
    # Not set: on together with the food library.
    if not enabled and not load_food_cache_settings(secrets).enabled:
        return OFF
    user_agent = read_value(secrets, "OFF_USER_AGENT")
    if not USER_AGENT.fullmatch(user_agent) or "replace-with" in user_agent:
        _warn_once("OFF_USER_AGENT")
        return OFF
    collection = read_value(secrets, "OFF_LIBRARY_COLLECTION", OFF.collection)
    ours = FoodCacheSettings.collection
    # Open Food Facts data must never end up among our own AI results: it has another licence.
    if (not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,99}", collection)
            or collection in (ours, read_value(secrets, "FOOD_CACHE_COLLECTION", ours))):
        _warn_once("OFF_LIBRARY_COLLECTION")
        return OFF
    database = read_database(secrets)
    if database is None:
        _warn_once("FOOD_CACHE_DATABASE")
        return OFF
    account = read_service_account(secrets)
    if account is None:
        _warn_once("the [gcp_service_account] table")
        return OFF
    return OffLibrarySettings(True, collection, database, user_agent, account)
