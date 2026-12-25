"""The rules alone: no network and no clock."""
from datetime import datetime, timedelta, timezone

import pytest

from billing_api import wallet as rules

DAY_1 = datetime(2026, 12, 1, 5, 0, tzinfo=timezone.utc)


def day(number: float) -> datetime:
    return DAY_1 + timedelta(days=number - 1)


def lot(lot_id, remaining, created=1, expires=None, kind="topup", granted=None):
    return {"lotId": lot_id, "kind": kind, "granted": granted or max(remaining, 1), "remaining": remaining,
            "createdAt": day(created), "expiresAt": None if expires is None else day(expires)}


def make(*lots, monthly=None, period="2026-12"):
    wallet = rules.empty_wallet()
    wallet["lots"] = list(lots)
    if monthly is not None:
        wallet["monthly"] = {"periodKey": period, "granted": 50, "remaining": monthly}
    return wallet


def left(wallet):
    return {item["lotId"]: item["remaining"] for item in wallet["lots"]}


def test_monthly_first_then_the_lots():
    wallet = make(lot("trial", 5, kind="trial"), lot("topup", 10, created=2), monthly=2)
    after, parts = rules.take(wallet, 3, "job", day(3))
    assert parts == [{"bucket": "monthly", "periodKey": "2026-12", "credits": 2}, {"bucket": "lot", "lotId": "trial", "credits": 1}]
    assert after["monthly"]["remaining"] == 0 and left(after) == {"trial": 4, "topup": 10}
    assert after["open"]["job"] == {"credits": 3, "parts": parts, "heldAt": day(3)} and after["oldestOpenAt"] == day(3)
    assert wallet == make(lot("trial", 5, kind="trial"), lot("topup", 10, created=2), monthly=2), "the wallet given is not changed"


def test_lots_that_expire_soonest_go_first_whatever_their_place():
    wallet = make(lot("topup", 3), lot("A", 3, created=10, expires=40, kind="ad_reward"), lot("B", 3, created=11, expires=35, kind="ad_reward"))
    _, parts = rules.take(wallet, 9, "job", day(12))
    assert [part["lotId"] for part in parts] == ["B", "A", "topup"]


def test_without_an_expiry_or_with_the_same_one_the_older_lot_goes_first():
    assert [item["lotId"] for item in rules.spending_order([lot("new", 1, created=5), lot("old", 1, created=2)])] == ["old", "new"]
    assert [item["lotId"] for item in rules.spending_order([lot("new", 1, created=5, expires=9), lot("old", 1, created=2, expires=9)])] == ["old", "new"]


def test_a_lot_at_its_expiry_is_expired():
    wallet = make(lot("ad", 3, expires=30, kind="ad_reward"), lot("topup", 1))
    assert rules.balance(wallet, day(30) - timedelta(microseconds=1)) == 4
    assert rules.balance(wallet, day(30)) == 1
    with pytest.raises(rules.InsufficientCredits) as error:
        rules.take(wallet, 2, "job", day(30))
    assert error.value.balance == 1


def test_expire_twice_gives_one_loss():
    wallet = make(lot("ad", 3, expires=30, kind="ad_reward"), lot("spent", 0, expires=30, kind="ad_reward"), lot("topup", 4, expires=30), lot("keep", 2))
    once, lost = rules.expire(wallet, day(30))
    assert lost == [("ad", 3), ("topup", 4)]
    assert left(once) == {"topup": 0, "keep": 2}, "topup lots stay, also when they are empty"
    assert rules.expire(once, day(31)) == (once, [])


def test_not_enough_changes_nothing():
    wallet = make(lot("a", 1), monthly=3)
    before = make(lot("a", 1), monthly=3)
    with pytest.raises(rules.InsufficientCredits) as error:
        rules.take(wallet, 5, "job", day(2))
    assert error.value.balance == 4 and wallet == before


@pytest.mark.parametrize("credits", [0, -1])
def test_only_a_positive_number_can_be_taken(credits):
    with pytest.raises(ValueError):
        rules.take(make(lot("a", 5)), credits, "job", day(2))


def test_give_back_after_a_month_change():
    held, _ = rules.take(make(lot("a", 5), monthly=2), 3, "job", day(2))
    held["monthly"] = {"periodKey": "2027-01", "granted": 50, "remaining": 50}
    after, returned = rules.give_back(held, "job", "2027-01", day(32))
    assert returned == 1 and after["monthly"]["remaining"] == 50 and left(after) == {"a": 5}
    assert after["open"] == {} and after["oldestOpenAt"] is None


def test_give_back_in_the_same_month():
    held, _ = rules.take(make(lot("a", 5), monthly=2), 3, "job", day(2))
    after, returned = rules.give_back(held, "job", "2026-12", day(2))
    assert returned == 3 and after["monthly"]["remaining"] == 2 and left(after) == {"a": 5}


def test_credits_held_on_the_last_day_come_back_for_24_hours():
    expiry = day(30)
    held, _ = rules.take(make(lot("ad", 3, expires=30, kind="ad_reward")), 3, "job", expiry - timedelta(minutes=5))
    held, lost = rules.expire(held, expiry)
    assert lost == [] and left(held) == {"ad": 0}, "a lot that an open hold needs stays"
    late = expiry + timedelta(minutes=5)
    after, returned = rules.give_back(held, "job", None, late)
    assert returned == 3 and after["lots"][0]["expiresAt"] == late + timedelta(hours=24)
    assert rules.balance(after, late + timedelta(hours=23)) == 3 and rules.balance(after, late + timedelta(hours=24)) == 0
    settled = rules.settle(held, "job")
    assert settled["lots"] == [] and rules.balance(settled, late) == 0


def test_only_the_returned_credits_get_the_24_hours():
    expiry = day(30)
    held, _ = rules.take(make(lot("ad", 10, expires=30, kind="ad_reward")), 3, "job", expiry - timedelta(minutes=5))
    late = expiry + timedelta(minutes=5)
    with pytest.raises(ValueError):
        rules.give_back(held, "job", None, late)  # would bring 7 expired credits back to life
    held, lost = rules.expire(held, late)
    after, returned = rules.give_back(held, "job", None, late)
    assert lost == [("ad", 7)] and returned == 3 and rules.balance(after, late) == 3


def test_a_lot_that_ends_within_24_hours_gets_them_too():
    held, _ = rules.take(make(lot("ad", 3, expires=30, kind="ad_reward")), 3, "job", day(29.5))
    now = day(30) - timedelta(minutes=5)
    after, _ = rules.give_back(held, "job", None, now)
    assert after["lots"][0]["expiresAt"] == now + timedelta(hours=24)


def test_an_expiry_further_away_is_kept():
    held, _ = rules.take(make(lot("ad", 3, expires=30, kind="ad_reward")), 3, "job", day(2))
    after, _ = rules.give_back(held, "job", None, day(3))
    assert after["lots"][0]["expiresAt"] == day(30)


def test_a_lot_that_is_gone_is_made_again_for_a_refund():
    original = lot("ad", 3, expires=30, kind="ad_reward")
    held, parts = rules.take(make(original), 3, "job", day(2))
    settled = rules.settle(held, "job")
    assert settled["lots"] == []
    after, returned = rules.return_parts(settled, parts, None, day(2), known_lots=[original])
    assert returned == 3 and after["lots"] == [original]


def test_stale_jobs():
    wallet = make(lot("a", 9))
    wallet, _ = rules.take(wallet, 3, "old", DAY_1)
    wallet, _ = rules.take(wallet, 3, "new", DAY_1 + timedelta(seconds=2))
    now = DAY_1 + timedelta(seconds=601)
    assert rules.stale_jobs(wallet, now, 600) == ["old"]
    assert rules.stale_jobs(wallet, DAY_1 + timedelta(seconds=600), 600) == []
    assert rules.settle(wallet, "old")["oldestOpenAt"] == DAY_1 + timedelta(seconds=2)


def test_many_small_rewards_do_not_make_the_wallet_grow():
    wallet = rules.empty_wallet()
    for number in range(200):
        now = day(1 + number)
        wallet, _ = rules.expire(wallet, now)
        wallet = rules.add_lot(wallet, f"ad-{number}", "ad_reward", 3, now, now + timedelta(days=30))
        if number % 2:
            wallet, _ = rules.take(wallet, 3, f"job-{number}", now)
            wallet = rules.settle(wallet, f"job-{number}")
        assert len(wallet["lots"]) <= 31
    wallet, _ = rules.expire(wallet, day(300))
    assert wallet == rules.empty_wallet()
