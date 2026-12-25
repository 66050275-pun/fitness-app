"""The service's settings: environment only, checked once at start. An error names the setting and never its value."""
from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
import re


class SettingsError(ValueError):
    def __init__(self, name: str, need: str):
        super().__init__(f"{name} is missing or invalid: {need}.")


@dataclass(frozen=True)
class Settings:
    # The keys stay out of the repr, so that a log or a traceback cannot show them.
    service_keys: tuple[str, ...] = field(repr=False)
    token_key: str = field(repr=False)
    price_food_scan: int = 3
    trial_credits: int = 0
    hold_max_seconds: int = 600


def load_settings(env: Mapping[str, str]) -> Settings:
    service_keys = tuple(key.strip() for key in env.get("BILLING_SERVICE_KEY", "").split(","))
    if len(service_keys) > 2 or not all(map(_is_key, service_keys)):
        raise SettingsError("BILLING_SERVICE_KEY", "one key of at least 32 characters without spaces, or two separated by a comma")
    token_key = env.get("BILLING_TOKEN_KEY", "")
    # With the same key, the AI backend could sign scan tokens for any account.
    if not _is_key(token_key) or token_key in service_keys:
        raise SettingsError("BILLING_TOKEN_KEY", "at least 32 characters without spaces, and not the service key")
    return Settings(
        service_keys=service_keys,
        token_key=token_key,
        price_food_scan=_whole_number(env, "PRICE_FOOD_SCAN", Settings.price_food_scan, 1, 100),
        trial_credits=_whole_number(env, "TRIAL_CREDITS", Settings.trial_credits, 0, 1000),
        # The AI backend repeats a settle for 8 minutes. A shorter limit would give back credits of a scan that was shown.
        hold_max_seconds=_whole_number(env, "HOLD_MAX_SECONDS", Settings.hold_max_seconds, 540, 3600),
    )


def _is_key(text: str) -> bool:
    return re.fullmatch(r"[!-~]{32,}", text) is not None


def _whole_number(env: Mapping[str, str], name: str, default: int, low: int, high: int) -> int:
    text = env.get(name)
    if text is None:
        return default
    if not re.fullmatch(r"[0-9]{1,6}", text) or not low <= int(text) <= high:
        raise SettingsError(name, f"a whole number from {low} to {high}")
    return int(text)
