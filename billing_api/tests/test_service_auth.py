from datetime import timedelta

import jwt
import pytest

from billing_api import service_auth
from billing_api.service_auth import TokenInvalid, is_service_key, read_scan_token
from billing_api.tests.conftest import OLD_SERVICE_KEY, SERVICE_KEY, START, TOKEN_KEY

CLAIMS = {"sub": "account", "jid": "job-1", "feature": "food_scan", "price": 3, "aud": "scan", "exp": int(START.timestamp()) + 300}


def test_both_service_keys_count():
    keys = (SERVICE_KEY, OLD_SERVICE_KEY)
    assert is_service_key(SERVICE_KEY, keys) and is_service_key(OLD_SERVICE_KEY, keys)
    for wrong in (None, "", SERVICE_KEY[:-1], SERVICE_KEY + ",", f"{SERVICE_KEY},{OLD_SERVICE_KEY}", "ก" * 40):
        assert not is_service_key(wrong, keys)


def test_a_token_is_read_until_5_minutes_have_passed():
    token = service_auth.issue_scan_token(TOKEN_KEY, "account", "job-1", 3, START)
    assert jwt.decode(token, options={"verify_signature": False}) == CLAIMS
    assert read_scan_token(TOKEN_KEY, token, "job-1", START + timedelta(seconds=299)) == ("account", "job-1", "food_scan", 3)
    with pytest.raises(TokenInvalid):
        read_scan_token(TOKEN_KEY, token, "job-1", START + timedelta(seconds=300))


@pytest.mark.parametrize("change", [
    {"jid": "job-2"}, {"aud": "app"}, {"aud": None}, {"feature": "menu"}, {"price": 0}, {"price": "3"}, {"price": True}, {"price": 2.5},
    {"exp": "soon"}, {"exp": None}, {"sub": None}, {"sub": 7}, {"sub": "a/b"}, {"sub": ""}])
def test_a_token_with_wrong_claims_is_refused(change):
    claims = {name: value for name, value in {**CLAIMS, **change}.items() if value is not None}
    with pytest.raises(TokenInvalid):
        read_scan_token(TOKEN_KEY, jwt.encode(claims, TOKEN_KEY, algorithm="HS256"), "job-1", START)


def test_a_token_signed_differently_is_refused():
    for token in (jwt.encode(CLAIMS, "x" * 40, algorithm="HS256"), jwt.encode(CLAIMS, None, algorithm="none"),
                  jwt.encode(CLAIMS, TOKEN_KEY * 2, algorithm="HS512"), "", "a.b.c"):
        with pytest.raises(TokenInvalid):
            read_scan_token(TOKEN_KEY, token, "job-1", START)
