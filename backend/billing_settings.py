"""Owner settings for scans that use credits. Anything missing or invalid switches them off."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from functools import lru_cache
import logging
import re
from typing import Any

from .settings import read_value

logger = logging.getLogger(__name__)
# This version of the app counts down and warns before it charges anybody (docs/PAYMENT_AND_CREDIT_PLAN.md, D5).
# With False every mode counts as off. The owner decides with BILLING_MODE, which is off by default.
CLIENT_READY = True
MODES = ("optional", "required")
# An origin and nothing after it. It becomes a part of the page's security policy, so no other character may be in it.
ORIGIN = re.compile(r"https://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?::[0-9]{1,5})?")
SERVICE_KEY = re.compile(r"[!-~]{32,512}")


@dataclass(frozen=True)
class BillingSettings:
    # "off"; "optional": who is signed in uses credits; "required": every AI scan does.
    mode: str = "off"
    api_url: str = ""
    service_key: str = field(default="", repr=False)


OFF = BillingSettings()


@lru_cache(maxsize=16)
def _warn_once(problem: str) -> None:
    # Settings are read twice a second. Only setting names are ever logged, never their values.
    logger.warning("Credits are off: %s", problem)


def load_billing_settings(secrets: Mapping[str, Any] | None = None) -> BillingSettings:
    mode = read_value(secrets, "BILLING_MODE").lower()
    if mode in ("", "off"):
        return OFF
    api_url, key = read_value(secrets, "BILLING_API_URL"), read_value(secrets, "BILLING_SERVICE_KEY")
    if mode not in MODES:
        _warn_once("check BILLING_MODE")
    elif not ORIGIN.fullmatch(api_url):
        _warn_once("check BILLING_API_URL")
    elif not SERVICE_KEY.fullmatch(key) or key.startswith("replace-with"):
        _warn_once("check BILLING_SERVICE_KEY")
    elif not CLIENT_READY:
        _warn_once("this version of the app cannot use them yet, whatever BILLING_MODE says")
    else:
        return BillingSettings(mode, api_url, key)
    return OFF


def allow_address(page: str, origin: str) -> str | None:
    """The built page, whose security policy now lets it talk to this address too. None when the policy is not as expected."""
    changed, count = re.subn(r"connect-src( [^;\"<>]+);", lambda policy: f"connect-src{policy[1]} {origin};", page)
    return changed if count == 1 and page.count("connect-src") == 1 else None
