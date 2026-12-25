"""The switch for credits: which settings count, what the app is told, and which address its page may talk to. No network."""

from pathlib import Path

import pytest

from test_food_cache import OFF, ON, SECRETS

from backend import billing_settings
from backend.billing_settings import OFF as NO_BILLING
from backend.billing_settings import BillingSettings, allow_address, load_billing_settings
from backend.food_embedding import EMBEDDING_MODEL_ID
from backend.settings import MAX_NOTICE_LENGTH, load_settings, with_billing, with_food_library, with_off_library

ROOT = Path(__file__).resolve().parents[1]
URL, KEY = "https://billing.example", "service-key-secret-" + "k" * 20
BILLING_SECRETS = {"BILLING_MODE": "optional", "BILLING_API_URL": URL, "BILLING_SERVICE_KEY": KEY}
BILLING = BillingSettings("optional", URL, KEY)
POLICY = "default-src 'none'; connect-src 'self' https://world.openfoodfacts.org/cgi/search.pl; object-src 'none'"
PAGE = f'<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="{POLICY}"></head><body></body></html>'


@pytest.fixture(autouse=True)
def warnings_start_anew():
    billing_settings._warn_once.cache_clear()
    yield
    billing_settings._warn_once.cache_clear()


@pytest.fixture
def client_ready(monkeypatch):
    monkeypatch.setattr(billing_settings, "CLIENT_READY", True)


# --- Which settings count --------------------------------------------------------------------------------------

def test_off_is_the_default_and_says_nothing(client_ready, caplog):
    for secrets in (None, {}, {"BILLING_MODE": ""}, {"BILLING_MODE": "off"}, {"BILLING_MODE": " OFF "}, {**BILLING_SECRETS, "BILLING_MODE": "off"}):
        assert load_billing_settings(secrets) == NO_BILLING
    assert (NO_BILLING.mode, NO_BILLING.api_url, NO_BILLING.service_key) == ("off", "", "") and caplog.text == ""


@pytest.mark.parametrize("mode", ["optional", "required"])
def test_both_modes(client_ready, mode, caplog):
    assert load_billing_settings({**BILLING_SECRETS, "BILLING_MODE": f" {mode.title()} "}) == BillingSettings(mode, URL, KEY)
    assert load_billing_settings({**BILLING_SECRETS, "BILLING_API_URL": "https://nutriai-billing-1.us-central1.run.app:8443"}).mode == "optional"
    assert caplog.text == ""


@pytest.mark.parametrize("name, value", [
    ("BILLING_MODE", "on"), ("BILLING_MODE", True), ("BILLING_API_URL", ""), ("BILLING_API_URL", "http://billing.example"),
    ("BILLING_API_URL", "https://billing.example/"), ("BILLING_API_URL", "https://billing.example/v1"), ("BILLING_API_URL", "https://billing.example?x=1"),
    ("BILLING_API_URL", "https://user@billing.example"), ("BILLING_API_URL", "https://*.example"), ("BILLING_API_URL", "https://a.example; script-src *"),
    ("BILLING_API_URL", "https://a.example https://b.example"), ("BILLING_API_URL", "https://localhost"), ("BILLING_API_URL", "billing.example"),
    ("BILLING_API_URL", "https://billing.example:123456"), ("BILLING_API_URL", 'https://a.example"'), ("BILLING_API_URL", "https://a.example\nx"),
    ("BILLING_SERVICE_KEY", ""), ("BILLING_SERVICE_KEY", "k" * 31), ("BILLING_SERVICE_KEY", "k" * 20 + " " + "k" * 20), ("BILLING_SERVICE_KEY", "ก" * 40),
    ("BILLING_SERVICE_KEY", "k" * 40 + "\nX-Other: 1"), ("BILLING_SERVICE_KEY", "k" * 600), ("BILLING_SERVICE_KEY", "replace-with-the-key-from-setup.sh-streamlit")])
def test_anything_wrong_is_off_and_names_the_setting_once(client_ready, caplog, name, value):
    for _ in range(3):  # Settings are read twice a second.
        assert load_billing_settings({**BILLING_SECRETS, name: value}) == NO_BILLING
    (line,) = caplog.messages
    assert name in line and KEY not in line and "kkkk" not in line and str(value or "nothing") not in line.replace(name, "")


def test_a_missing_setting_and_the_environment(client_ready, monkeypatch, caplog):
    class NoFile(dict):
        def __contains__(self, name):
            raise FileNotFoundError

    assert load_billing_settings(NoFile()) == NO_BILLING and caplog.text == ""
    for name, value in BILLING_SECRETS.items():
        monkeypatch.setenv(name, value)
    assert load_billing_settings(NoFile()) == BILLING


def test_the_app_is_not_ready_so_every_mode_counts_as_off(caplog):
    """The app has no countdown and no warning yet, and nobody may be charged without them (plan, D5)."""
    assert billing_settings.CLIENT_READY is False
    for mode in ("optional", "required"):
        for _ in range(2):
            assert load_billing_settings({**BILLING_SECRETS, "BILLING_MODE": mode}) == NO_BILLING
    (line,) = caplog.messages
    assert "BILLING_MODE" in line and KEY not in line


def test_the_key_is_not_in_the_repr():
    assert KEY not in repr(BILLING) and KEY not in str(BILLING)


# --- What the app is told --------------------------------------------------------------------------------------

@pytest.mark.parametrize("settings", [OFF, ON], ids=["library off", "library on"])
def test_off_changes_nothing(settings):
    assert with_billing(settings, NO_BILLING) is settings and "billing" not in settings.public_config()


@pytest.mark.parametrize("settings", [OFF, ON], ids=["library off", "library on"])
def test_on_tells_the_mode_and_the_address_and_asks_for_consent_again(settings):
    config, before = with_billing(settings, BILLING).public_config(), settings.public_config()
    assert config["billing"] == {"mode": "optional", "apiUrl": URL, "protocol": "credits-v1"}
    assert config["version"] != before["version"] and KEY not in str(config)
    assert config["notice"]["en"] == before["notice"]["en"] + (
        " When a scan uses credits, NutriAI's billing service gets a random job number, the time and the number of credits. "
        "It never gets the photo or the dish.")
    assert config["notice"]["th"] == before["notice"]["th"] + (
        " เมื่อการสแกนใช้เครดิต ระบบเครดิตของ NutriAI จะได้รับเลขงานแบบสุ่ม เวลา และจำนวนเครดิต ไม่ได้รับรูปหรือชื่ออาหาร")
    assert {name: value for name, value in config.items() if name not in ("billing", "notice", "version")} == {
        name: value for name, value in before.items() if name not in ("notice", "version")}
    required = with_billing(settings, BillingSettings("required", URL, KEY)).public_config()
    assert required["billing"]["mode"] == "required" and required["version"] != config["version"]


def test_the_owners_own_notice_stays():
    own = load_settings({**SECRETS, "MAXPLUS_PHOTO_NOTICE_EN": "Our own notice.", "MAXPLUS_PHOTO_NOTICE_TH": "ข้อความของเราเอง"})
    notice = with_billing(with_food_library(own, EMBEDDING_MODEL_ID), BILLING).public_config()["notice"]
    assert "shared library" in notice["en"] and " Our own notice. When a scan uses credits" in notice["en"] and " ข้อความของเราเอง เมื่อการสแกน" in notice["th"]


def test_it_works_next_to_the_product_library():
    config = with_off_library(with_billing(ON, BILLING), "2026-12-01T00:00:00Z").public_config()
    assert config["billing"]["mode"] == "optional" and config["offLibrary"]["enabled"]
    assert config["version"] == with_billing(ON, BILLING).public_config()["version"]


def test_without_its_notice_there_are_no_credits(caplog):
    long = load_settings({**SECRETS, "MAXPLUS_PHOTO_NOTICE_EN": "x" * (MAX_NOTICE_LENGTH - 20), "MAXPLUS_PHOTO_NOTICE_TH": "ย"})
    for _ in range(3):
        assert with_billing(long, BILLING) is long
    (line,) = caplog.messages
    assert "MAXPLUS_PHOTO_NOTICE_EN" in line and "xxx" not in line
    # Nothing can be scanned with AI, so there is nothing to pay for.
    broken = load_settings({})
    assert with_billing(broken, BILLING) is broken


# --- Where the page may go ------------------------------------------------------------------------------------

def test_the_address_is_added_to_the_policy_and_nothing_else_changes():
    changed = allow_address(PAGE, URL)
    assert changed == PAGE.replace("/cgi/search.pl;", f"/cgi/search.pl {URL};") and changed.count(URL) == 1


@pytest.mark.parametrize("page", ["", PAGE.replace("connect-src", "img-src"), PAGE + "<!-- connect-src 'self' -->",
                                  PAGE.replace("connect-src 'self' https://world.openfoodfacts.org/cgi/search.pl", "connect-src")])
def test_a_page_with_another_policy_gets_no_credits(page):
    assert allow_address(page, URL) is None


def test_the_built_page_of_this_app():
    built = ROOT / "dist/index.html"
    if not built.is_file():
        pytest.skip("The web files are not built")
    page = built.read_text(encoding="utf-8")
    changed = allow_address(page, URL)
    assert changed is not None and changed.replace(f" {URL}", "") == page and f" {URL}; object-src 'none'" in changed


def test_the_policy_of_the_app_names_no_billing_address():
    """The address is a setting of the server, so it is never in what is built."""
    assert "billing" not in (ROOT / "vite.config.ts").read_text(encoding="utf-8").lower()
