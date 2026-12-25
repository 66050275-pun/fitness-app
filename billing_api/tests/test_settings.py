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
