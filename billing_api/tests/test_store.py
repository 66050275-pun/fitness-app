"""The transactions, against the Firestore emulator."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
import itertools
import random
import threading
import time
import uuid

from google.api_core.exceptions import Aborted, AlreadyExists, GoogleAPICallError, RetryError, ServiceUnavailable
from google.auth.credentials import AnonymousCredentials
from google.cloud import firestore
import pytest

from billing_api import wallet as rules
from billing_api.store import HoldClosed, StoreBusy, TooManyOpen, WalletStore
from billing_api.tests.conftest import START
from billing_api.wallet import InsufficientCredits

USED = {"calls": 7, "promptTokens": 5000, "completionTokens": 3500}
NOTHING = {"calls": 0, "promptTokens": 0, "completionTokens": 0}


def entries(store, account):
    return {entry.id: entry.to_dict() for entry in store.client.collection("wallets", account, "ledger").stream()}


def balance(store, account, now=START):
    return rules.balance(store.read_wallet(account) or rules.empty_wallet(), now)


def fund(store, account, credits=9, now=START):
    assert store.grant(account, "topup", credits, "test", f"lot-{uuid.uuid4()}", now)


def hold(store, account, job="job-1", credits=3, now=START, run="run-1"):
    return store.open_hold(account, job, "food_scan", credits, run, now)


def test_the_documents_look_as_planned(store, client, account):
    store.grant(account, "topup", 9, "test", "lot-1", START)
    assert hold(store, account) == ("open", 3, 6)
    parts = [{"bucket": "lot", "lotId": "lot-1", "credits": 3}]
    lot = {"lotId": "lot-1", "kind": "topup", "granted": 9, "remaining": 6, "createdAt": START, "expiresAt": None}
    assert client.document("wallets", account).get().to_dict() == {
        "monthly": None, "lots": [lot], "open": {"job-1": {"credits": 3, "parts": parts, "heldAt": START}}, "oldestOpenAt": START}
    assert entries(store, account) == {
        "lot-1": {"type": "grant", "delta": 9, "credits": 9, "parts": [{**parts[0], "credits": 9}], "jobId": None, "feature": None, "reason": "test", "at": START},
        "job-1-hold": {"type": "hold", "delta": -3, "credits": 3, "parts": parts, "jobId": "job-1", "feature": "food_scan", "reason": "scan", "at": START}}
    saved = client.document("holds/job-1").get().to_dict()
    assert saved.pop("lots") == [{**lot, "remaining": 9}]
    assert saved == {"accountId": account, "feature": "food_scan", "credits": 3, "parts": parts, "state": "open", "reason": None,
                     "serverRun": "run-1", "heldAt": START, "closedAt": None}


def test_settle_twice_charges_once(store, account):
    fund(store, account)
    hold(store, account)
    assert store.settle_hold("job-1", "result", USED, START) == ("settled", 3)
    assert store.settle_hold("job-1", "result", USED, START) == ("settled", 3)
    ledger = entries(store, account)
    assert [entry["type"] for entry in ledger.values()].count("settle") == 1 and ledger["job-1-settle"]["delta"] == 0
    assert balance(store, account) == 6 and store.read_wallet(account)["open"] == {}


def test_release_twice_gives_back_once(store, account):
    fund(store, account)
    hold(store, account)
    for _ in range(2):
        assert store.release_hold("job-1", "system", USED, START) == ("released", 3)
    assert balance(store, account) == 9 and entries(store, account)["job-1-release"]["delta"] == 3


def test_what_was_closed_first_stays(store, account):
    fund(store, account)
    hold(store, account, "a")
    hold(store, account, "b")
    store.release_hold("a", "system", USED, START)
    assert store.settle_hold("a", "result", USED, START).state == "released"
    store.settle_hold("b", "result", USED, START)
    assert store.release_hold("b", "system", USED, START).state == "settled"
    assert balance(store, account) == 6


def test_a_hold_that_arrives_after_its_release_is_refused(store, account):
    fund(store, account)
    assert store.release_hold("job-1", "not_started", NOTHING, START).state == "released"
    with pytest.raises(HoldClosed):
        hold(store, account)
    assert balance(store, account) == 9 and "job-1-hold" not in entries(store, account)


def test_settle_of_an_unknown_job_changes_nothing(store, client):
    assert store.settle_hold("nobody", "result", USED, START) == ("unknown", 0)
    assert not client.document("holds/nobody").get().exists


def test_the_same_hold_twice_takes_once(store, account):
    fund(store, account)
    assert hold(store, account) == ("open", 3, 6)
    assert hold(store, account, credits=5) == ("open", 3, 6), "the first answer, also with another price"
    assert Counter(entry["type"] for entry in entries(store, account).values()) == {"grant": 1, "hold": 1}


def test_a_job_of_another_account_or_a_closed_one_is_refused(store, account):
    other = str(uuid.uuid4())
    fund(store, account)
    fund(store, other)
    hold(store, account)
    with pytest.raises(HoldClosed):
        hold(store, other)
    store.settle_hold("job-1", "result", USED, START)
    with pytest.raises(HoldClosed):
        hold(store, account)
    assert balance(store, account) == 6 and balance(store, other) == 9


def test_not_enough_or_no_wallet(store, client, account):
    with pytest.raises(InsufficientCredits) as error:
        hold(store, account)
    assert error.value.balance == 0 and not client.document("wallets", account).get().exists
    fund(store, account, 2)
    with pytest.raises(InsufficientCredits) as error:
        hold(store, account)
    assert error.value.balance == 2 and not client.document("holds/job-1").get().exists


def test_at_most_five_open_holds(store, account):
    fund(store, account, 100)
    for number in range(5):
        hold(store, account, f"job-{number}")
    with pytest.raises(TooManyOpen):
        hold(store, account, "job-5")
    assert balance(store, account) == 85
    store.settle_hold("job-0", "result", USED, START)
    assert hold(store, account, "job-5").state == "open"


def outcome(store, account, job):
    try:
        return hold(store, account, job).state
    except (InsufficientCredits, TooManyOpen) as error:
        return type(error).__name__


def test_ten_holds_at_once(store, account):
    fund(store, account, 9)
    with ThreadPoolExecutor(10) as pool:
        results = Counter(pool.map(lambda number: outcome(store, account, f"job-{number}"), range(10)))
    assert results["open"] == 3 and results["InsufficientCredits"] + results["TooManyOpen"] == 7
    assert balance(store, account) == 0


def test_two_server_instances_at_once(client, account):
    """Two processes share no lock: only the transactions keep the balance right."""
    stores = [WalletStore(client), WalletStore(client)]
    fund(stores[0], account, 5)
    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(lambda pair: outcome(*pair), [(stores[0], account, "a"), (stores[1], account, "b")])) == ["InsufficientCredits", "open"]
        job = next(iter(stores[0].read_wallet(account)["open"]))
        closed = list(pool.map(lambda call: call(), [lambda: stores[0].settle_hold(job, "result", USED, START), lambda: stores[1].release_hold(job, "system", USED, START)]))
    assert closed[0].state == closed[1].state
    assert balance(stores[0], account) == (2 if closed[0].state == "settled" else 5)
    assert sum(entry["delta"] for entry in entries(stores[0], account).values()) == balance(stores[0], account)


def test_two_instances_that_read_the_same_balance(client, account, monkeypatch):
    """Both have read 5 credits before either writes. Only one may keep its 3."""
    stores = [WalletStore(client), WalletStore(client)]
    fund(stores[0], account, 5)
    both, calls, real = threading.Barrier(2), itertools.count(), rules.take

    def take(*words):
        if next(calls) < 2:  # not when a transaction is tried again
            both.wait(5)
        return real(*words)

    monkeypatch.setattr(rules, "take", take)
    with ThreadPoolExecutor(2) as pool:
        results = pool.map(lambda pair: outcome(*pair), [(stores[0], account, "a"), (stores[1], account, "b")])
        assert sorted(results) == ["InsufficientCredits", "open"]
    assert balance(stores[0], account) == 2


def test_a_conflict_is_tried_again_and_counted_once(store, account, monkeypatch):
    fund(store, account)
    hold(store, account)
    real, attempts = firestore.transactional, itertools.count()

    def transactional(work):
        def run(transaction):
            attempt = next(attempts)
            if attempt >= 2:
                return real(work)(transaction)
            transaction._begin()
            work(transaction)
            transaction._rollback()
            if attempt == 0:
                raise AlreadyExists("somebody was faster")
            raise ValueError("Failed to commit transaction in 5 attempts.") from Aborted("busy")
        return run

    monkeypatch.setattr(firestore, "transactional", transactional)
    assert store.settle_hold("job-1", "result", USED, START) == ("settled", 3)
    assert store.read_stats(1, START)[0]["settle"]["result"]["count"] == 1


@pytest.mark.parametrize("how", ["next hold", "release_stale"])
def test_old_holds_are_released(store, account, clock, how):
    fund(store, account)
    hold(store, account, "old")
    clock.pass_time(seconds=2)
    hold(store, account, "young", now=clock.now)
    now = clock.pass_time(minutes=9, seconds=59)  # "old" is 10 min 1 s old, "young" 9 min 59 s
    if how == "next hold":
        assert hold(store, account, "next", now=now).balance == 3
    else:
        assert store.release_stale(now) == 1 and store.release_stale(now) == 0
        assert balance(store, account) == 6
    before = balance(store, account)
    assert "young" in store.read_wallet(account)["open"]
    assert store.settle_hold("old", "result", USED, now).state == "released"
    assert balance(store, account) == before
    entry = entries(store, account)["old-release"]
    assert entry["reason"] == "stale" and entry["feature"] == "food_scan"


def test_the_owners_limit_for_old_holds(client, account, clock):
    store = WalletStore(client, hold_max_seconds=900)
    fund(store, account)
    hold(store, account)
    now = clock.pass_time(seconds=899)
    hold(store, account, "next", now=now)
    assert store.release_stale(now) == 0 and "job-1" in store.read_wallet(account)["open"]
    assert store.release_stale(clock.pass_time(seconds=2)) == 1


def test_two_old_holds_of_one_wallet_count_as_two(store, account, clock):
    fund(store, account)
    hold(store, account, "a")
    hold(store, account, "b")
    now = clock.pass_time(minutes=11)
    assert store.release_stale(now) == 2
    assert store.read_stats(1, now)[0]["release"]["stale"]["count"] == 2


@pytest.mark.parametrize("trouble", [StoreBusy(), ServiceUnavailable("down"), RetryError("too late", None)])
def test_one_wallet_in_trouble_does_not_stop_the_cleanup(store, clock, monkeypatch, trouble):
    for account in ("a", "b"):
        fund(store, account)
        hold(store, account, f"job-{account}")
    real = store._run

    def run(name, work):
        if name == "a":
            raise trouble
        return real(name, work)

    monkeypatch.setattr(store, "_run", run)
    assert store.release_stale(clock.pass_time(minutes=11)) == 1
    assert store.read_wallet("b")["open"] == {} and "job-a" in store.read_wallet("a")["open"]


@pytest.mark.parametrize("how", ["next hold", "release_stale", "lost"])
def test_the_expired_rest_of_a_lot_does_not_come_back(store, account, clock, how):
    store.grant(account, "ad_reward", 10, "ad", "ad-1", START, START + timedelta(days=1))
    hold(store, account, now=clock.pass_time(days=1, minutes=-5))
    if how == "lost":
        store.settle_hold("job-1", "result", USED, clock.now)
    now = clock.pass_time(minutes=11)
    if how == "next hold":
        assert hold(store, account, "next", 1, now).balance == 2
    else:
        assert store.release_stale(now) == 1 if how == "release_stale" else store.refund_lost("job-1", "run-2", now).returned == 3
        assert balance(store, account, now) == 3
    assert entries(store, account)["ad-1-expire"]["delta"] == -7


def test_repeating_a_hold_that_got_too_old_is_refused(store, account, clock):
    fund(store, account)
    hold(store, account)
    with pytest.raises(HoldClosed):
        hold(store, account, now=clock.pass_time(seconds=601))
    assert balance(store, account) == 9


def test_release_stale_leaves_other_wallets_alone(store, account, clock):
    fund(store, account)
    assert store.release_stale(clock.pass_time(days=1)) == 0


@pytest.mark.parametrize("reason, run, minutes, returned", [
    ("result", "run-2", 20, 3), ("choices", "run-2", 5, 3), ("result", "run-1", 5, 0), ("result", "run-2", 21, 0), ("user_cancel", "run-2", 5, 0)])
def test_a_lost_result(store, account, clock, reason, run, minutes, returned):
    fund(store, account)
    hold(store, account)
    store.settle_hold("job-1", reason, USED, START)
    now = clock.pass_time(minutes=minutes)
    assert store.refund_lost("job-1", run, now) == ("released" if returned else "settled", returned)
    assert store.refund_lost("job-1", run, now)[1] == 0
    assert balance(store, account) == 6 + returned
    assert ("job-1-refund" in entries(store, account)) == bool(returned)


def test_a_lost_result_is_closed_also_when_nothing_can_come_back(store, client, account):
    """Paid from last month's quota, which does not come back in the new month."""
    fund(store, account)

    def month(key):
        client.document("wallets", account).update({"monthly": {"periodKey": key, "granted": 50, "remaining": 50}})

    month("2026-12")
    hold(store, account)
    store.settle_hold("job-1", "result", USED, START)
    month("2027-01")
    assert store.refund_lost("job-1", "run-2", START) == ("released", 0)
    entry = entries(store, account)["job-1-refund"]
    assert (entry["type"], entry["delta"], entry["credits"]) == ("refund", 0, 3)
    assert store.settle_hold("job-1", "result", USED, START).state == "released"
    assert balance(store, account) == 59


@pytest.mark.parametrize("run", ["run-1", "run-2"])
def test_a_lost_hold_that_is_still_open_is_released(store, account, run):
    fund(store, account)
    hold(store, account)
    assert store.refund_lost("job-1", run, START) == ("released", 3)
    assert entries(store, account)["job-1-release"]["reason"] == "result_lost"
    assert store.refund_lost("nobody", "run-2", START) == ("unknown", 0)


def test_a_grant_counts_once(store, account):
    assert store.grant(account, "trial", 15, "trial", "trial", START) and not store.grant(account, "trial", 15, "trial", "trial", START)
    with ThreadPoolExecutor(4) as pool:
        assert sum(pool.map(lambda _: store.grant(account, "adjustment", 5, "sorry", "gift-1", START), range(4))) == 1
    assert balance(store, account) == 20
    ledger = entries(store, account)
    assert ledger["trial"]["type"] == "grant" and ledger["gift-1"]["type"] == "adjust"


def test_a_trial_lot_that_is_used_up_is_not_given_again(store, account):
    store.grant(account, "trial", 3, "trial", "trial", START)
    hold(store, account)
    store.settle_hold("job-1", "result", USED, START)
    assert store.read_wallet(account)["lots"] == []
    assert not store.grant(account, "trial", 3, "trial", "trial", START)


@pytest.mark.parametrize("kind, credits, entry_id, expires", [
    ("ad_reward", 3, "ad-1", None), ("ad_reward", 3, "ad-1", START), ("gift", 3, "x", None), ("topup", 0, "x", None),
    ("topup", 3, "job-1-hold", None), ("topup", 3, "a/b", None)])
def test_a_wrong_grant_is_refused(store, client, account, kind, credits, entry_id, expires):
    with pytest.raises(ValueError):
        store.grant(account, kind, credits, "test", entry_id, START, expires)
    assert not client.document("wallets", account).get().exists


def test_an_expired_lot_is_written_off_once(store, account, clock):
    store.grant(account, "ad_reward", 5, "ad", "ad-1", START, START + timedelta(days=30))
    fund(store, account, 4)
    now = clock.pass_time(days=30)
    for job in ("a", "b"):
        with pytest.raises(InsufficientCredits) as error:
            hold(store, account, job, credits=5, now=now)
        assert error.value.balance == 4
    entry = entries(store, account)["ad-1-expire"]
    assert (entry["type"], entry["delta"], entry["credits"], entry["parts"]) == ("expire", -5, 5, [{"bucket": "lot", "lotId": "ad-1", "credits": 5}])
    assert [lot["kind"] for lot in store.read_wallet(account)["lots"]] == ["topup"]


def test_credits_that_came_back_late_can_expire_a_second_time(store, account, clock):
    """The entry {lotId}-expire exists already then, and entries are never changed."""
    store.grant(account, "ad_reward", 10, "ad", "ad-1", START, START + timedelta(days=30))
    now = clock.pass_time(days=30, minutes=-5)
    hold(store, account, now=now)
    now = clock.pass_time(minutes=9)
    assert store.release_hold("job-1", "system", USED, now) == ("released", 3)
    assert balance(store, account, now) == 3, "only what was held comes back, not the 7 that expired"
    assert balance(store, account, now + timedelta(hours=23)) == 3
    assert store.write_off_expired(account, clock.pass_time(hours=24)) == 3
    ledger = entries(store, account)
    assert ledger["ad-1-expire"]["delta"] == -7 and ledger["ad-1-expire-2"]["delta"] == -3
    assert sum(entry["delta"] for entry in ledger.values()) == 0 and store.read_wallet(account)["lots"] == []


def test_a_refund_to_a_lot_that_left_the_wallet(store, account, clock):
    store.grant(account, "ad_reward", 3, "ad", "ad-1", START, START + timedelta(days=30))
    hold(store, account)
    store.settle_hold("job-1", "result", USED, START)
    assert store.read_wallet(account)["lots"] == []
    assert store.refund_lost("job-1", "run-2", clock.pass_time(minutes=5)) == ("released", 3)
    lot, = store.read_wallet(account)["lots"]
    assert (lot["kind"], lot["remaining"], lot["expiresAt"]) == ("ad_reward", 3, START + timedelta(days=30))


def test_stats_count_every_change_once_and_name_nobody(store, client, account):
    fund(store, account, 30)
    for job, close in {"a": "result", "b": "choices", "c": "user_cancel"}.items():
        hold(store, account, job)
        store.settle_hold(job, close, USED, START)
        store.settle_hold(job, close, USED, START)
    hold(store, account, "d")
    store.release_hold("d", "system", {**NOTHING, "calls": 1}, START)
    store.release_hold("unknown", "not_started", NOTHING, START)
    store.refund_lost("a", "run-2", START)
    store.add_usage("choice_retry", USED, START)
    store.add_usage("free_run", USED, START)
    store.add_usage("free_run", USED, START)
    documents = list(client.collection("stats").stream())
    assert [document.id for document in documents] == ["2026-12-25"]
    one = {"count": 1, **USED}
    assert documents[0].to_dict() == {
        "settle": {"result": one, "choices": one, "user_cancel": one}, "release": {"system": {"count": 1, **NOTHING, "calls": 1}},
        "refund": {"result_lost": {"count": 1, **NOTHING}},
        "run": {"choice_retry": one, "free_run": {"count": 2, "calls": 14, "promptTokens": 10000, "completionTokens": 7000}}}


def test_the_day_of_the_stats_is_bangkoks(store, client):
    store.add_usage("choice_run", USED, START.replace(hour=16, minute=59))
    store.add_usage("choice_run", USED, START.replace(hour=17, minute=0))
    assert sorted(document.id for document in client.collection("stats").stream()) == ["2026-12-25", "2026-12-26"]


@pytest.mark.parametrize("usage", [{}, {**USED, "email": 1}, {**USED, "calls": -1}, {**USED, "calls": 1.5}, {**USED, "calls": True}])
def test_wrong_usage_is_refused(store, usage):
    with pytest.raises(ValueError):
        store.add_usage("free_run", usage, START)


def test_many_random_operations_add_up(store, client, clock):
    """The ledger adds up to the credits left, for every wallet, whatever happened."""
    chance = random.Random(20261225)
    accounts = [str(uuid.UUID(int=chance.getrandbits(128))) for _ in range(5)]
    jobs: list[tuple[str, str]] = []
    done = Counter()
    for number in range(200):
        now = clock.pass_time(**chance.choice([{"seconds": 5}, {"minutes": 4}, {"minutes": 11}, {"hours": 20}, {"days": 3}]))
        account = chance.choice(accounts)
        action = chance.choice(["grant", "hold", "hold", "hold", "settle", "settle", "release", "lost", "stale"])
        if action == "grant":
            kind = chance.choice(["trial", "topup", "adjustment", "ad_reward", "ad_reward"])
            expires = now + timedelta(days=chance.randint(1, 9)) if kind == "ad_reward" else None
            store.grant(account, kind, chance.randint(1, 12), "test", f"lot-{number}", now, expires)
        elif action == "hold":
            try:
                hold(store, account, f"job-{number}", chance.randint(1, 6), now, chance.choice(["run-1", "run-2"]))
                jobs.append((account, f"job-{number}"))
            except (InsufficientCredits, TooManyOpen) as error:
                action = type(error).__name__
        elif action == "stale":
            store.release_stale(now)
        else:
            _, job = chance.choice(jobs[-4:]) if jobs else (account, "none")
            if action == "settle":
                store.settle_hold(job, chance.choice(["result", "choices", "user_cancel"]), USED, now)
            elif action == "release":
                store.release_hold(job, "system", USED, now)
            else:
                action += str(store.refund_lost(job, "run-1", now)[1] > 0)
        done[action] += 1
        assert balance(store, account, now) >= 0
    assert min(done[action] for action in ("grant", "hold", "settle", "release", "lostTrue", "stale", "InsufficientCredits")) > 0, done
    for account in accounts:
        store.write_off_expired(account, clock.now)
        wallet = store.read_wallet(account)
        ledger = entries(store, account)
        assert sum(entry["delta"] for entry in ledger.values()) == rules.in_buckets(wallet) == rules.balance(wallet, clock.now)
        assert store.ledger_sum(account) == rules.in_buckets(wallet)
        assert all(client.document("holds", job).get().get("state") == "open" for job in wallet["open"])


def test_trouble_at_the_start_of_a_transaction_keeps_its_name(store, account, monkeypatch):
    """The library tries to roll back what never began, and raises a ValueError about that instead."""
    def begin(*_, **__):
        raise ServiceUnavailable("down")

    monkeypatch.setattr(firestore.Transaction, "_begin", begin)
    with pytest.raises(ServiceUnavailable):
        hold(store, account)


def test_without_a_database_the_repeated_calls_fail_soon(monkeypatch):
    monkeypatch.setenv("FIRESTORE_EMULATOR_HOST", "127.0.0.1:9")
    lonely = WalletStore(firestore.Client(project="demo-nobody", credentials=AnonymousCredentials()), quick_seconds=0.5)
    started = time.monotonic()
    for call in (lambda: hold(lonely, "account"), lambda: lonely.settle_hold("job-1", "result", USED, START), lambda: lonely.release_hold("job-1", "system", USED, START),
                 lambda: lonely.refund_lost("job-1", "run-1", START), lambda: lonely.add_usage("free_run", USED, START)):
        with pytest.raises((GoogleAPICallError, RetryError)):
            call()
    assert time.monotonic() - started < 10


def test_a_wallet_that_is_stuck_does_not_keep_others_waiting_for_ever(client, account):
    store = WalletStore(client, quick_seconds=0.2)
    fund(store, account)
    lock = store._locks[hash(account) % len(store._locks)]
    with lock, pytest.raises(StoreBusy):
        hold(store, account)
    assert hold(store, account).state == "open"
