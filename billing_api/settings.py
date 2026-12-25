"""The service's settings: environment only, checked once at start. An error names the setting and never its value."""
from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
import re

ORIGIN = re.compile(r"https://[a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]{1,5})?")
LOCALHOST = re.compile(r"http://localhost(:[0-9]{1,5})?")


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
    # This service's own address. Google sends people back to it, and the cleanup job names it.
    public_url: str = ""
    app_origins: tuple[str, ...] = ()
    dev: bool = False
    google_client_id: str = ""
    google_client_secret: str = field(default="", repr=False)
    mail_user: str = field(default="", repr=False)
    mail_password: str = field(default="", repr=False)
    mail_host: str = "smtp.gmail.com"
    maintenance_account: str = ""

    @property
    def google_on(self) -> bool:
        return bool(self.google_client_id and self.google_client_secret)

    @property
    def mail_on(self) -> bool:
        return bool(self.mail_user and self.mail_password)

    def is_app_origin(self, origin: str) -> bool:
        return origin in self.app_origins or (self.dev and LOCALHOST.fullmatch(origin) is not None)


def load_settings(env: Mapping[str, str]) -> Settings:
    service_keys = tuple(key.strip() for key in env.get("BILLING_SERVICE_KEY", "").split(","))
    if len(service_keys) > 2 or not all(map(_is_key, service_keys)):
        raise SettingsError("BILLING_SERVICE_KEY", "one key of at least 32 characters without spaces, or two separated by a comma")
    token_key = env.get("BILLING_TOKEN_KEY", "")
    # With the same key, the AI backend could sign scan tokens for any account.
    if not _is_key(token_key) or token_key in service_keys:
        raise SettingsError("BILLING_TOKEN_KEY", "at least 32 characters without spaces, and not the service key")
    dev = env.get("DEV", "")
    if dev not in ("", "0", "1"):
        raise SettingsError("DEV", "1, or nothing")
    app_origins = tuple(origin.strip() for origin in env.get("APP_ORIGINS", "").split(",")) if env.get("APP_ORIGINS") else ()
    if not all(map(ORIGIN.fullmatch, app_origins)):
        raise SettingsError("APP_ORIGINS", "addresses like https://name.streamlit.app, separated by commas, without a slash at the end")
    public_url, maintenance_account = env.get("PUBLIC_URL", ""), env.get("MAINTENANCE_ACCOUNT", "")
    needs_address = bool(maintenance_account or (env.get("GOOGLE_CLIENT_ID") and env.get("GOOGLE_CLIENT_SECRET")))
    if (public_url or needs_address) and not (ORIGIN.fullmatch(public_url) or (dev == "1" and LOCALHOST.fullmatch(public_url))):
        raise SettingsError("PUBLIC_URL", "this service's own https address, without a slash at the end")
    return Settings(
        service_keys=service_keys,
        token_key=token_key,
        price_food_scan=_whole_number(env, "PRICE_FOOD_SCAN", Settings.price_food_scan, 1, 100),
        trial_credits=_whole_number(env, "TRIAL_CREDITS", Settings.trial_credits, 0, 1000),
        # The AI backend repeats a settle for 8 minutes. A shorter limit would give back credits of a scan that was shown.
        hold_max_seconds=_whole_number(env, "HOLD_MAX_SECONDS", Settings.hold_max_seconds, 540, 3600),
        public_url=public_url,
        app_origins=app_origins,
        dev=dev == "1",
        google_client_id=env.get("GOOGLE_CLIENT_ID", ""),
        google_client_secret=env.get("GOOGLE_CLIENT_SECRET", ""),
        mail_user=env.get("MAIL_USER", ""),
        mail_password=env.get("MAIL_PASSWORD", ""),
        mail_host=env.get("MAIL_HOST") or Settings.mail_host,
        maintenance_account=maintenance_account,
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
