import pytest

from billing_api.settings import SettingsError, load_settings

KEYS = {"BILLING_SERVICE_KEY": "s" * 32, "BILLING_TOKEN_KEY": "t" * 32}


def test_defaults():
    settings = load_settings(KEYS)
    assert (settings.price_food_scan, settings.trial_credits, settings.hold_max_seconds) == (3, 0, 600)
    assert settings.service_keys == ("s" * 32,)


def test_the_owners_values_are_used():
    settings = load_settings({**KEYS, "PRICE_FOOD_SCAN": "5", "TRIAL_CREDITS": "15", "HOLD_MAX_SECONDS": "900"})
    assert (settings.price_food_scan, settings.trial_credits, settings.hold_max_seconds) == (5, 15, 900)


@pytest.mark.parametrize("name, low, high", [("PRICE_FOOD_SCAN", 1, 100), ("TRIAL_CREDITS", 0, 1000), ("HOLD_MAX_SECONDS", 540, 3600)])
def test_limits(name, low, high):
    for value in (low, high):
        assert getattr(load_settings({**KEYS, name: str(value)}), name.lower()) == value
    for value in (low - 1, high + 1):
        with pytest.raises(SettingsError):
            load_settings({**KEYS, name: str(value)})


def test_the_token_key_is_none_of_the_service_keys():
    with pytest.raises(SettingsError, match="BILLING_TOKEN_KEY"):
        load_settings({**KEYS, "BILLING_SERVICE_KEY": "s" * 32 + "," + "t" * 32})


def test_two_service_keys_are_accepted():
    settings = load_settings({**KEYS, "BILLING_SERVICE_KEY": "a" * 32 + ", " + "b" * 40})
    assert settings.service_keys == ("a" * 32, "b" * 40)


@pytest.mark.parametrize("name, value", [
    ("PRICE_FOOD_SCAN", "0"), ("PRICE_FOOD_SCAN", "101"), ("PRICE_FOOD_SCAN", "3.5"), ("PRICE_FOOD_SCAN", ""),
    ("PRICE_FOOD_SCAN", "٣"), ("TRIAL_CREDITS", "-1"), ("TRIAL_CREDITS", "1001"), ("HOLD_MAX_SECONDS", "10"),
    ("BILLING_SERVICE_KEY", None), ("BILLING_SERVICE_KEY", "short-secret"), ("BILLING_SERVICE_KEY", "a" * 32 + ","),
    ("BILLING_SERVICE_KEY", ",".join(["a" * 32, "b" * 32, "c" * 32])), ("BILLING_SERVICE_KEY", "a" * 20 + " " + "b" * 20),
    ("BILLING_TOKEN_KEY", None), ("BILLING_TOKEN_KEY", "x" * 31), ("BILLING_TOKEN_KEY", "s" * 32),
])
def test_a_bad_value_is_named_but_never_shown(name, value):
    env = {**KEYS, name: value}
    if value is None:
        del env[name]
    with pytest.raises(SettingsError) as error:
        load_settings(env)
    assert name in str(error.value)
    if value and len(value) > 4:
        assert value not in str(error.value)


def test_keys_are_not_in_the_repr():
    shown = repr(load_settings(KEYS))
    assert "ssss" not in shown and "tttt" not in shown


# ------------------------------------------------------------- sign-in, mail and the addresses

SIGN_IN = {**KEYS, "PUBLIC_URL": "https://billing.example", "GOOGLE_CLIENT_ID": "client-1", "GOOGLE_CLIENT_SECRET": "google-secret-value",
           "MAIL_USER": "codes@example.com", "MAIL_PASSWORD": "mail-secret-value"}


def test_nothing_is_on_without_its_settings():
    settings = load_settings(KEYS)
    assert (settings.google_on, settings.mail_on, settings.app_origins, settings.dev, settings.maintenance_account) == (False, False, (), False, "")


def test_a_provider_is_on_when_both_of_its_settings_are_there():
    settings = load_settings(SIGN_IN)
    assert settings.google_on and settings.mail_on and settings.mail_host == "smtp.gmail.com"
    assert load_settings({**SIGN_IN, "MAIL_HOST": "smtp.example.com"}).mail_host == "smtp.example.com"
    for name in ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"):
        assert not load_settings({**SIGN_IN, name: ""}).google_on
    for name in ("MAIL_USER", "MAIL_PASSWORD"):
        assert not load_settings({**SIGN_IN, name: ""}).mail_on


def test_the_public_address_is_needed_for_google_and_for_maintenance():
    without = {name: value for name, value in SIGN_IN.items() if name != "PUBLIC_URL"}
    for env in (without, {**KEYS, "MAINTENANCE_ACCOUNT": "cron@example.iam.gserviceaccount.com"}):
        with pytest.raises(SettingsError, match="PUBLIC_URL"):
            load_settings(env)


@pytest.mark.parametrize("value", ["http://billing.example", "https://billing.example/", "https://billing.example/path", "billing.example",
                                   "https://billing.example?x=1", "https://user@billing.example", "http://localhost:8080"])
def test_the_public_address_is_an_https_origin(value):
    with pytest.raises(SettingsError, match="PUBLIC_URL"):
        load_settings({**KEYS, "PUBLIC_URL": value})


def test_app_origins():
    settings = load_settings({**KEYS, "APP_ORIGINS": "https://a.streamlit.app, https://b.example:8443"})
    assert settings.app_origins == ("https://a.streamlit.app", "https://b.example:8443")
    assert load_settings({**KEYS, "APP_ORIGINS": ""}).app_origins == ()
    for wrong in ("https://a.streamlit.app/", "http://a.streamlit.app", "*", "https://*.streamlit.app", "https://a.streamlit.app,", "null", "http://localhost:8501",
                  "https://a.streamlit.app https://b.example"):
        with pytest.raises(SettingsError, match="APP_ORIGINS"):
            load_settings({**KEYS, "APP_ORIGINS": wrong})


def test_which_origin_may_ask():
    settings = load_settings({**KEYS, "APP_ORIGINS": "https://a.streamlit.app"})
    assert settings.is_app_origin("https://a.streamlit.app")
    for other in ("https://A.streamlit.app", "https://a.streamlit.app.evil.example", "https://b.streamlit.app", "null", "", "http://localhost:8501"):
        assert not settings.is_app_origin(other), other


def test_localhost_only_while_developing():
    settings = load_settings({**KEYS, "DEV": "1", "PUBLIC_URL": "http://localhost:8080"})
    assert settings.dev and settings.is_app_origin("http://localhost:8501") and settings.is_app_origin("http://localhost")
    for other in ("http://localhost:8501.evil.example", "http://localhost.evil.example", "https://localhost.evil", "http://127.0.0.1:8501"):
        assert not settings.is_app_origin(other), other
    for value in ("0", ""):
        assert not load_settings({**KEYS, "DEV": value}).dev
    with pytest.raises(SettingsError, match="DEV"):
        load_settings({**KEYS, "DEV": "yes"})


def test_sign_in_secrets_and_addresses_stay_out_of_the_repr():
    text = repr(load_settings({**SIGN_IN, "MAINTENANCE_ACCOUNT": "cron@example.iam.gserviceaccount.com"}))
    for secret in ("google-secret-value", "mail-secret-value", "codes@example.com"):
        assert secret not in text
