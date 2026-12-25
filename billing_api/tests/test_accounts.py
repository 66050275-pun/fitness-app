"""Accounts, sign-ins and sessions, against the Firestore emulator."""
import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
import hashlib
import json
import secrets

from google.api_core.exceptions import GoogleAPICallError, RetryError, ServiceUnavailable
import pytest

from billing_api import accounts as rules
from billing_api import wallet
from billing_api.accounts import (EMAIL, GOOGLE, AccountStore, HoldStillOpen, Identity, LinkExpired, SignedOut, TooManyTries, UseFirstMethod,
                                  WrongCode, google_owns, link_of)
from billing_api.store import WalletStore
from billing_api.tests.conftest import START, TOKEN_KEY
from billing_api.transactions import StoreBusy

NO_USAGE = {"calls": 0, "promptTokens": 0, "completionTokens": 0}


def new_secret() -> str:
    return base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")


def by_google(email="ann@gmail.com", subject="google-1", owns=True) -> Identity:
    return Identity(GOOGLE, subject, email, owns)


def by_email(email="ann@gmail.com") -> Identity:
    return Identity(EMAIL, email, email, False)


@pytest.fixture(autouse=True)
def addresses(secrets_seen):
    secrets_seen += ["ann@gmail.com", "ann@work.example", "bob@gmail.com"]


@pytest.fixture
def sign_in(accounts, clock):
    def run(identity, store=accounts):
        secret = new_secret()
        code = store.start_link(link_of(secret), identity, clock())
        return store.finish_link(secret, code, clock())
    return run


def everything(client) -> dict:
    """Every document of the database with its path, also those below a document that is gone."""
    found = {}

    def walk(collections):
        for collection in collections:
            for reference in collection.list_documents():
                snapshot = reference.get()
                if snapshot.exists:
                    found[reference.path] = snapshot.to_dict()
                walk(reference.collections())
    walk(client.collections())
    return found


def documents(client, collection) -> list:
    return [document.to_dict() for document in client.collection(collection).stream()]


# ------------------------------------------------------------------------------- the link

def test_the_link_is_the_hash_of_the_secrets_bytes():
    raw = bytes(range(32))
    secret = base64.urlsafe_b64encode(raw).decode().rstrip("=")
    assert link_of(secret) == base64.urlsafe_b64encode(hashlib.sha256(raw).digest()).decode().rstrip("=")
    for wrong in ("", "a" * 42, "a" * 44, "a" * 42 + "=", "ä" * 43, "a" * 42 + "/", "a" * 43 + "\n"):
        assert link_of(wrong) is None, wrong


def test_a_code_has_six_digits(monkeypatch):
    monkeypatch.setattr(rules.secrets, "randbelow", lambda limit: 7 if limit == 1_000_000 else None)
    assert rules.new_code() == "000007"


def test_a_finished_sign_in_makes_an_account_and_a_session(accounts, sign_in, client, clock):
    done = sign_in(by_google())
    assert done.is_new and not done.deletion_stopped and len(done.session) == 43
    assert documents(client, "accounts") == [{"email": "ann@gmail.com", "createdAt": START, "trialGrantedAt": None, "deleteAfter": None,
                                              "identities": [{"provider": "google", "subjectHash": by_google().hash, "ownsEmail": True}]}]
    assert everything(client)[f"identities/{hashlib.sha256(b'google:google-1').hexdigest()}"] == {"accountId": done.account_id}
    assert accounts.signed_in(done.session, clock())[0] == done.account_id
    # Only the hash of the session is stored, and nothing of the link is left.
    stored = json.dumps(everything(client), default=str) + "".join(everything(client))
    assert done.session not in stored and hashlib.sha256(done.session.encode()).hexdigest() in stored and documents(client, "links") == []


def test_five_wrong_codes_end_a_link_also_for_the_right_one(accounts, clock, client):
    secret = new_secret()
    code = accounts.start_link(link_of(secret), by_google(), clock())
    wrong = f"{(int(code) + 1) % 10 ** 6:06d}"
    for left in (4, 3, 2, 1, 0):
        with pytest.raises(WrongCode) as error:
            accounts.finish_link(secret, wrong, clock())
        assert error.value.left == left
    for tried in (code, wrong):
        with pytest.raises(TooManyTries):
            accounts.finish_link(secret, tried, clock())
    assert documents(client, "accounts") == [] and documents(client, "sessions") == []


def test_wrong_codes_at_the_same_time_all_count(accounts, clock):
    secret = new_secret()
    code = accounts.start_link(link_of(secret), by_google(), clock())
    wrong = f"{(int(code) + 1) % 10 ** 6:06d}"

    def attempt(_):
        try:
            accounts.finish_link(secret, wrong, clock())
        except (WrongCode, TooManyTries) as error:
            return type(error)
    with ThreadPoolExecutor(8) as pool:
        assert sorted(kind.__name__ for kind in pool.map(attempt, range(8))) == ["TooManyTries"] * 3 + ["WrongCode"] * 5


def test_a_link_works_for_ten_minutes(accounts, clock):
    early, late = new_secret(), new_secret()
    codes = [accounts.start_link(link_of(secret), by_google(), clock()) for secret in (early, late)]
    clock.pass_time(minutes=9, seconds=59)
    accounts.finish_link(early, codes[0], clock())
    clock.pass_time(seconds=1)
    with pytest.raises(LinkExpired):
        accounts.finish_link(late, codes[1], clock())


def test_a_link_works_once(accounts, clock, client):
    secret = new_secret()
    code = accounts.start_link(link_of(secret), by_google(), clock())

    def finish(_):
        try:
            return accounts.finish_link(secret, code, clock()).account_id
        except LinkExpired:
            return None
    with ThreadPoolExecutor(4) as pool:
        done = list(pool.map(finish, range(4)))
    assert len([account for account in done if account]) == 1 and len(documents(client, "sessions")) == 1


def test_five_tries_also_with_two_servers(accounts, clock, client):
    """Two instances share nothing but the database, so the count has to be in there."""
    secret = new_secret()
    code = accounts.start_link(link_of(secret), by_google(), clock())
    wrong = f"{(int(code) + 1) % 10 ** 6:06d}"
    stores = (accounts, AccountStore(WalletStore(client), TOKEN_KEY))

    def attempt(number):
        try:
            stores[number % 2].finish_link(secret, wrong, clock())
        except (WrongCode, TooManyTries) as error:
            return type(error).__name__
    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(attempt, range(8))) == ["TooManyTries"] * 3 + ["WrongCode"] * 5


def test_a_link_that_is_over_makes_nobody_wait(accounts, clock, monkeypatch):
    """Anybody can send made-up secrets. They must not get to the locks and transactions that the others need."""
    late, tried = new_secret(), new_secret()
    code = accounts.start_link(link_of(late), by_google(), clock())
    clock.pass_time(minutes=10)
    good = accounts.start_link(link_of(tried), by_google(), clock())
    for _ in range(5):
        with pytest.raises(WrongCode):
            accounts.finish_link(tried, f"{(int(good) + 1) % 10 ** 6:06d}", clock())
    monkeypatch.setattr(accounts, "_run", None)
    for secret, tried_code, error in ((new_secret(), code, LinkExpired), (late, code, LinkExpired), (tried, good, TooManyTries)):
        for finish in (accounts.finish_link, accounts.owner_by_link):
            with pytest.raises(error):
                finish(secret, tried_code, clock())


def test_a_link_that_told_whose_account_it_is_works_only_once(accounts, sign_in, clock):
    account_id = sign_in(by_google()).account_id
    secret = new_secret()
    code = accounts.start_link(link_of(secret), by_google(), clock())
    assert accounts.owner_by_link(secret, code, clock()) == account_id
    for finish in (accounts.owner_by_link, accounts.finish_link):
        with pytest.raises(LinkExpired):
            finish(secret, code, clock())


def test_the_link_alone_finishes_nothing(accounts, clock):
    secret = new_secret()
    link = link_of(secret)
    code = accounts.start_link(link, by_google(), clock())
    for guess in (link, link_of(link), new_secret(), ""):
        with pytest.raises(LinkExpired):
            accounts.finish_link(guess, code, clock())
    # None of these used up a try.
    assert accounts.finish_link(secret, code, clock()).is_new


def test_a_new_start_replaces_the_old_code(accounts, clock):
    secret = new_secret()
    first = accounts.start_link(link_of(secret), by_google(), clock())
    second = accounts.start_link(link_of(secret), by_google(), clock())
    if first != second:
        with pytest.raises(WrongCode):
            accounts.finish_link(secret, first, clock())
    accounts.finish_link(secret, second, clock())


def test_the_stored_code_is_an_hmac(accounts, client, clock):
    secret = new_secret()
    code = accounts.start_link(link_of(secret), by_google(), clock())
    (stored,) = documents(client, "links")
    assert set(stored) == {"provider", "subject", "email", "ownsEmail", "codeHash", "attempts", "expiresAt"}
    assert code not in json.dumps(stored, default=str).replace(stored["codeHash"], "")
    assert stored["codeHash"] not in [hashlib.sha256(text.encode()).hexdigest() for text in (code, f"code:{link_of(secret)}:{code}")]
    assert accounts._code_hash("a" * 43, code) != accounts._code_hash("b" * 43, code)


# ---------------------------------------------------------------------- who is the same person

def test_the_same_person_comes_back(sign_in, client):
    first, second = sign_in(by_google()), sign_in(by_google())
    assert (second.is_new, second.account_id) == (False, first.account_id) and first.session != second.session
    # Google's own number counts, not the address, which can change.
    assert sign_in(by_google(email="ann@work.example")).account_id == first.account_id
    assert len(documents(client, "accounts")) == 1


def test_a_colleague_with_the_same_address_stays_outside(sign_in, client):
    """Also when the account has both ways already."""
    sign_in(by_google("ann@work.example", "google-1"))
    sign_in(by_email("ann@work.example"))
    with pytest.raises(UseFirstMethod) as error:
        sign_in(by_google("ann@work.example", "google-2"))
    assert error.value.provider == "google" and len(documents(client, "identities")) == 2


@pytest.mark.parametrize("email, verified, hd, owned", [
    ("ann@gmail.com", True, None, True), ("ann@gmail.com", None, None, True), ("ann@work.example", True, "work.example", True),
    ("ann@work.example", True, None, False), ("ann@work.example", False, "work.example", False), ("ann@work.example", "true", "work.example", False),
    ("ann@work.example", True, "", False), ("ann@gmail.com.evil.example", True, None, False), ("ann@notgmail.com", True, None, False)])
def test_when_google_owns_an_address(email, verified, hd, owned):
    assert google_owns(email, verified, hd) is owned


@pytest.mark.parametrize("email", ["ann@gmail.com", "ann@work.example"])
@pytest.mark.parametrize("order", ["google first", "email first"])
def test_google_and_email_join_when_google_owns_the_address(sign_in, client, email, order):
    ways = [by_google(email=email, owns=True), by_email(email)]
    if order == "email first":
        ways.reverse()
    first, second, again = sign_in(ways[0]), sign_in(ways[1]), sign_in(ways[1])
    assert first.is_new and not second.is_new and {first.account_id} == {second.account_id, again.account_id}
    (account,) = documents(client, "accounts")
    assert [identity["provider"] for identity in account["identities"]] == [way.provider for way in ways]
    assert len(documents(client, "identities")) == 2


@pytest.mark.parametrize("first, second", [
    (by_google("ann@work.example", owns=False), by_email("ann@work.example")),
    (by_email("ann@work.example"), by_google("ann@work.example", owns=False)),
    # Somebody else got the address of a colleague who left. The old account is not theirs.
    (by_google("ann@work.example", "google-1", owns=True), by_google("ann@work.example", "google-2", owns=True)),
    (by_email("ann@gmail.com"), Identity("apple", "apple-1", "ann@gmail.com", True)),
    (Identity("apple", "apple-1", "ann@gmail.com", True), by_google())])
def test_everything_else_is_sent_to_the_first_way(sign_in, accounts, client, first, second, clock):
    sign_in(first)
    before = {path: document for path, document in everything(client).items() if not path.startswith("links/")}
    secret = new_secret()
    code = accounts.start_link(link_of(secret), second, clock())
    for finish in (accounts.finish_link, accounts.owner_by_link):
        with pytest.raises(UseFirstMethod) as error:
            finish(secret, code, clock())
        assert error.value.provider == first.provider
    assert {path: document for path, document in everything(client).items() if not path.startswith("links/")} == before


def test_two_ways_at_the_same_time_make_one_account(accounts, client, clock):
    """Two server instances that share nothing but the database."""
    for round_ in range(3):
        email = f"ann{round_}@gmail.com"
        other = AccountStore(WalletStore(client), TOKEN_KEY)
        starts = []
        for store, identity in ((accounts, by_google(email, f"google-{round_}")), (other, by_email(email))):
            secret = new_secret()
            starts.append((store, secret, store.start_link(link_of(secret), identity, clock())))
        with ThreadPoolExecutor(2) as pool:
            done = list(pool.map(lambda start: start[0].finish_link(start[1], start[2], clock()), starts))
        assert done[0].account_id == done[1].account_id and sorted(one.is_new for one in done) == [False, True]


# ------------------------------------------------------------------------------ sessions

def test_a_session_lives_ninety_days_after_its_last_use(accounts, sign_in, clock, client):
    session = sign_in(by_google()).session
    clock.pass_time(hours=23)
    accounts.signed_in(session, clock())
    assert documents(client, "sessions")[0]["lastUsedAt"] == START  # at most one write a day
    clock.pass_time(hours=1)
    accounts.signed_in(session, clock())
    assert documents(client, "sessions")[0] | {"accountId": None} == {"accountId": None, "createdAt": START, "lastUsedAt": clock(),
                                                                     "expiresAt": clock() + timedelta(days=90)}
    clock.pass_time(days=89, hours=23)
    accounts.signed_in(session, clock())
    clock.pass_time(days=90)
    with pytest.raises(SignedOut):
        accounts.signed_in(session, clock())


def test_signing_out_here_and_everywhere(accounts, sign_in, clock):
    here, there, other = sign_in(by_google()), sign_in(by_google()), sign_in(by_google("bob@gmail.com", "google-2"))
    accounts.sign_out(here.session)
    with pytest.raises(SignedOut):
        accounts.signed_in(here.session, clock())
    accounts.signed_in(there.session, clock())
    accounts.sign_out_everywhere(here.account_id)
    with pytest.raises(SignedOut):
        accounts.signed_in(there.session, clock())
    accounts.signed_in(other.session, clock())


def test_an_account_that_went_takes_its_sessions_along(accounts, sign_in, clock, client):
    done = sign_in(by_google())
    client.document(f"accounts/{done.account_id}").delete()
    with pytest.raises(SignedOut):
        accounts.signed_in(done.session, clock())
    with pytest.raises(SignedOut):
        accounts.request_deletion("no-such-account", clock())


def test_a_session_that_ends_while_it_is_renewed_stays_ended(accounts, sign_in, clock, client, monkeypatch):
    done = sign_in(by_google())
    clock.pass_time(days=1)
    real = accounts._account

    def account(account_id):  # Signed out in another tab, in this very moment
        accounts.sign_out(done.session)
        return real(account_id)
    monkeypatch.setattr(accounts, "_account", account)
    with pytest.raises(SignedOut):
        accounts.signed_in(done.session, clock())
    assert documents(client, "sessions") == []


@pytest.mark.parametrize("token", ["", "a", "a" * 43, "../accounts", "ä" * 43])
def test_a_made_up_session(accounts, clock, token):
    with pytest.raises(SignedOut):
        accounts.signed_in(token, clock())


# ------------------------------------------------------------------------- trial credits

def test_two_requests_at_once_give_the_trial_once(accounts, sign_in, client, clock):
    account_id = sign_in(by_google()).account_id
    other = AccountStore(WalletStore(client), TOKEN_KEY)
    with ThreadPoolExecutor(8) as pool:
        given = list(pool.map(lambda number: (accounts, other)[number % 2].grant_trial(account_id, 15, clock()), range(8)))
    assert sorted(given) == [False] * 7 + [True]
    held = accounts.wallets.read_wallet(account_id)
    assert wallet.balance(held, clock()) == 15 == accounts.wallets.ledger_sum(account_id)
    assert [(lot["lotId"], lot["kind"], lot["expiresAt"]) for lot in held["lots"]] == [("trial", "trial", None)]
    assert everything(client)[f"wallets/{account_id}/ledger/trial"]["type"] == "grant"
    assert documents(client, "accounts")[0]["trialGrantedAt"] == START


def test_no_trial_when_there_is_none_and_later_when_there_is(accounts, sign_in, client, clock):
    account_id = sign_in(by_google()).account_id
    assert not accounts.grant_trial(account_id, 0, clock())
    assert documents(client, "accounts")[0]["trialGrantedAt"] is None and documents(client, "wallets") == []
    assert accounts.grant_trial(account_id, 15, clock())
    assert not accounts.grant_trial(account_id, 30, clock())
    assert wallet.balance(accounts.wallets.read_wallet(account_id), clock()) == 15


def test_no_trial_for_an_account_that_is_gone_or_going(accounts, sign_in, clock, client):
    account_id = sign_in(by_google()).account_id
    accounts.request_deletion(account_id, clock())
    assert not accounts.grant_trial(account_id, 15, clock()) and not accounts.grant_trial("no-such-account", 15, clock())
    assert documents(client, "wallets") == []


# ------------------------------------------------------------------------------ deletion

def test_deletion_waits_seven_days_and_signs_everybody_out(accounts, sign_in, clock, client):
    first, second = sign_in(by_google()), sign_in(by_google())
    assert accounts.request_deletion(first.account_id, clock()) == START + timedelta(days=7)
    for session in (first.session, second.session):
        with pytest.raises(SignedOut):
            accounts.signed_in(session, clock())
    clock.pass_time(days=1)
    # Asking again does not start the 7 days anew.
    assert accounts.request_deletion(first.account_id, clock()) == START + timedelta(days=7)
    clock.pass_time(days=5, hours=23, minutes=59)
    assert accounts.erase_due(clock()) == 0 and len(documents(client, "accounts")) == 1


def test_signing_in_on_day_six_stops_it(accounts, sign_in, clock):
    account_id = sign_in(by_google()).account_id
    accounts.request_deletion(account_id, clock())
    clock.pass_time(days=6)
    back = sign_in(by_google())
    assert (back.account_id, back.deletion_stopped, back.is_new, back.account["deleteAfter"]) == (account_id, True, False, None)
    clock.pass_time(days=30)
    assert accounts.erase_due(clock()) == 0
    assert not sign_in(by_google()).deletion_stopped


def test_a_stopped_deletion_keeps_the_address(accounts, sign_in, clock, client):
    """The address decides who may join, so a sign-in does not change it, also when Google knows a new one."""
    account_id = sign_in(by_google()).account_id
    accounts.request_deletion(account_id, clock())
    back = sign_in(by_google(email="ann@work.example"))
    assert (back.account_id, back.deletion_stopped) == (account_id, True)
    assert back.account["email"] == documents(client, "accounts")[0]["email"] == "ann@gmail.com"


def test_joining_a_second_way_stops_it_too(accounts, sign_in, clock):
    account_id = sign_in(by_google()).account_id
    accounts.request_deletion(account_id, clock())
    assert sign_in(by_email())[1::3] == (account_id, True)


def test_keep(accounts, sign_in, clock):
    account_id = sign_in(by_google()).account_id
    assert not accounts.keep(account_id) and not accounts.keep("no-such-account")
    accounts.request_deletion(account_id, clock())
    assert accounts.keep(account_id) and not accounts.keep(account_id)
    clock.pass_time(days=8)
    assert accounts.erase_due(clock()) == 0


def test_after_seven_days_nothing_leads_to_the_person_any_more(accounts, store, sign_in, clock, client):
    gone, stays = sign_in(by_google()), sign_in(by_google("bob@gmail.com", "google-2"))
    sign_in(by_email())
    accounts.grant_trial(gone.account_id, 15, clock())
    accounts.grant_trial(stays.account_id, 15, clock())
    store.open_hold(gone.account_id, "job-1", "food_scan", 3, "run-1", clock())
    store.settle_hold("job-1", "result", NO_USAGE, clock())
    accounts.may_mail("ann@gmail.com", "203.0.113.9", clock())
    accounts.request_deletion(gone.account_id, clock())
    clock.pass_time(days=7)
    # A sign-in that was started and not finished
    accounts.start_link(link_of(new_secret()), by_email(), clock())
    assert "ann@gmail.com" in str(everything(client))

    assert accounts.erase_due(clock()) == 1 and accounts.erase_due(clock()) == 0
    left = everything(client)
    text = json.dumps(left, default=str) + "".join(left)
    assert "ann" not in text and "google-1" not in text and by_google().hash not in text and by_email().hash not in text
    assert f"accounts/{gone.account_id}" not in left and f"wallets/{gone.account_id}" not in left
    # The ledger is still there, under a number that belongs to nobody.
    assert {path.rsplit("/", 1)[1] for path in left if path.startswith(f"wallets/{gone.account_id}/ledger/")} == {"trial", "job-1-hold", "job-1-settle"}
    # Bob has everything he had.
    assert {f"accounts/{stays.account_id}", f"wallets/{stays.account_id}", f"identities/{by_google('', 'google-2').hash}"} <= set(left)
    assert len(documents(client, "sessions")) == 1
    # The same person can start again, as somebody new.
    again = sign_in(by_google())
    assert again.is_new and again.account_id != gone.account_id


def test_a_deletion_that_was_asked_for_again_waits_again(accounts, sign_in, clock, monkeypatch):
    """The cleanup has found the account. Before it erases it, the person comes back and then asks for the deletion again."""
    account_id = sign_in(by_google()).account_id
    accounts.request_deletion(account_id, clock())
    clock.pass_time(days=7)
    real = accounts._run

    def run(name, work):
        monkeypatch.setattr(accounts, "_run", real)
        accounts.keep(account_id)
        accounts.request_deletion(account_id, clock())
        return real(name, work)
    monkeypatch.setattr(accounts, "_run", run)
    assert accounts.erase_due(clock()) == 0 and accounts.read_account(account_id)["deleteAfter"] == clock() + timedelta(days=7)


def test_erasing_takes_everything_that_came_since(accounts, sign_in, clock, client):
    """A session and an unfinished sign-in, whichever way they came."""
    done = sign_in(by_google())
    client.document(f"accounts/{done.account_id}").update({"deleteAfter": clock()})
    accounts.start_link(link_of(new_secret()), by_google(), clock())
    assert accounts.erase_due(clock()) == 1 and everything(client) == {}


@pytest.mark.parametrize("erase", [False, True])
def test_credits_that_end_while_a_hold_is_forgotten(accounts, store, sign_in, clock, erase):
    """Both have to be written down before the account goes: what expired, and what came back."""
    account_id = sign_in(by_google()).account_id
    store.grant(account_id, "ad_reward", 5, "ad", "ad-1", clock(), START + timedelta(days=30))
    if erase:
        accounts.request_deletion(account_id, clock())
    clock.pass_time(days=29, hours=23, minutes=55)
    store.open_hold(account_id, "job-1", "food_scan", 3, "run-1", clock())
    clock.pass_time(minutes=11)
    if erase:
        assert accounts.erase_due(clock()) == 1
    else:
        accounts.request_deletion(account_id, clock())
    entries = {entry.id: entry.get("delta") for entry in store.document(account_id).collection("ledger").stream()}
    assert entries == {"ad-1": 5, "job-1-hold": -3, "ad-1-expire": -2, "job-1-release": 3}


def test_an_open_hold_blocks_deletion(accounts, store, sign_in, clock):
    account_id = sign_in(by_google()).account_id
    accounts.grant_trial(account_id, 15, clock())
    store.open_hold(account_id, "job-1", "food_scan", 3, "run-1", clock())
    with pytest.raises(HoldStillOpen):
        accounts.request_deletion(account_id, clock())
    assert not accounts.keep(account_id), "nothing was started"
    # A hold that nobody closed does not block it for ever.
    clock.pass_time(minutes=11)
    accounts.request_deletion(account_id, clock())
    assert wallet.balance(store.read_wallet(account_id), clock()) == 15


def test_an_open_hold_also_blocks_the_erasing(accounts, store, sign_in, clock, client):
    account_id = sign_in(by_google()).account_id
    accounts.grant_trial(account_id, 15, clock())
    accounts.request_deletion(account_id, clock())
    clock.pass_time(days=7)
    store.open_hold(account_id, "job-1", "food_scan", 3, "run-1", clock())
    assert accounts.erase_due(clock()) == 0 and len(documents(client, "accounts")) == 1
    clock.pass_time(minutes=11)
    assert accounts.erase_due(clock()) == 1
    assert store.settle_hold("job-1", "result", NO_USAGE, clock()).state == "released"
    assert documents(client, "wallets") == []


def test_two_cleanups_at_once(accounts, sign_in, clock, client):
    for number in range(3):
        accounts.request_deletion(sign_in(by_google(f"ann{number}@gmail.com", f"google-{number}")).account_id, clock())
    clock.pass_time(days=7)
    other = AccountStore(WalletStore(client), TOKEN_KEY)
    with ThreadPoolExecutor(2) as pool:
        assert sum(pool.map(lambda store: store.erase_due(clock()), (accounts, other))) == 3
    assert everything(client) == {}


def test_a_sign_in_against_the_cleanup(accounts, sign_in, clock, client):
    """At the end of the 7 days either the account is saved with all it had, or it is gone and the person starts anew."""
    other = AccountStore(WalletStore(client), TOKEN_KEY)

    def come_back(who):
        try:
            return sign_in(who)
        except LinkExpired:  # The cleanup took the unfinished sign-in along, with the address in it.
            return sign_in(who)
    for number in range(4):
        who = by_google(f"ann{number}@gmail.com", f"google-{number}")
        old = sign_in(who).account_id
        accounts.grant_trial(old, 15, clock())
        accounts.request_deletion(old, clock())
        clock.pass_time(days=7)
        with ThreadPoolExecutor(2) as pool:
            erased, back = pool.submit(other.erase_due, clock()), pool.submit(come_back, who)
            erased, back = erased.result(), back.result()
        assert (erased, back.is_new, back.deletion_stopped) in ((0, False, True), (1, True, False))
        assert accounts.signed_in(back.session, clock())[0] == back.account_id
        assert (accounts.wallets.read_wallet(back.account_id) is None) == back.is_new


@pytest.mark.parametrize("kinds", [[ServiceUnavailable("x"), RetryError("x", None)], [StoreBusy(), StoreBusy()]])
def test_one_account_in_trouble_does_not_stop_the_others(accounts, sign_in, clock, monkeypatch, client, caplog, kinds):
    ids = [sign_in(by_google(f"ann{number}@gmail.com", f"google-{number}")).account_id for number in range(3)]
    for account_id in ids:
        accounts.request_deletion(account_id, clock())
    clock.pass_time(days=7)
    real, trouble = accounts._run, iter(kinds)

    def run(name, work):
        if name != ids[2]:
            raise next(trouble)
        return real(name, work)
    monkeypatch.setattr(accounts, "_run", run)
    assert accounts.erase_due(clock()) == 1 and "2 accounts could not be erased yet." in caplog.text


# --------------------------------------------------------------------- mails and leftovers

def test_mails_to_one_address(accounts, clock):
    for minute in range(3):
        assert accounts.may_mail("ann@gmail.com", f"203.0.113.{minute}", clock())
        clock.pass_time(minutes=1)
    assert not accounts.may_mail("ann@gmail.com", "203.0.113.9", clock())
    assert accounts.may_mail("bob@gmail.com", "203.0.113.9", clock())
    clock.pass_time(minutes=57)
    assert accounts.may_mail("ann@gmail.com", "203.0.113.9", clock()) and not accounts.may_mail("ann@gmail.com", "203.0.113.9", clock())


def test_mails_from_one_ip(accounts, clock):
    assert [accounts.may_mail(f"ann{number}@gmail.com", "203.0.113.9", clock()) for number in range(11)] == [True] * 10 + [False]
    assert accounts.may_mail("ann11@gmail.com", "203.0.113.10", clock())
    clock.pass_time(hours=1)
    assert accounts.may_mail("ann12@gmail.com", "203.0.113.9", clock())


def test_mails_in_all(accounts, clock, monkeypatch):
    assert rules.MAILS_IN_ALL == (200, timedelta(days=1))
    monkeypatch.setattr(rules, "MAILS_IN_ALL", (4, timedelta(days=1)))
    sent = [accounts.may_mail(f"ann{number}@gmail.com", f"203.0.113.{number}", clock()) for number in range(5)]
    assert sent == [True] * 4 + [False]
    clock.pass_time(hours=23, minutes=59)
    assert not accounts.may_mail("bob@gmail.com", "203.0.113.99", clock())
    clock.pass_time(minutes=1)
    assert accounts.may_mail("bob@gmail.com", "203.0.113.99", clock())


@pytest.mark.parametrize("address, same", [
    ("ann.b+1@gmail.com", ["annb@gmail.com", "a.n.n.b+2@googlemail.com"]), ("ann+1@work.example", ["ann@work.example", "ann+2@work.example"])])
def test_one_mailbox_with_many_addresses(accounts, clock, address, same, secrets_seen):
    secrets_seen += [address, *same]
    for number, other in enumerate((address, *same)):
        assert accounts.may_mail(other, f"203.0.113.{number}", clock())
    assert not accounts.may_mail(address, "203.0.113.9", clock()) and not accounts.may_mail(same[0], "203.0.113.9", clock())


def test_addresses_of_different_mailboxes(accounts, clock):
    """Dots count everywhere but at Gmail."""
    for _ in range(3):
        accounts.may_mail("ann.b@work.example", "203.0.113.1", clock())
    for other in ("annb@work.example", "ann.b@gmail.com", "ann.b@other.example", *(f"+{name}@work.example" for name in "vwxyz")):
        assert accounts.may_mail(other, "203.0.113.2", clock()), other


@pytest.mark.parametrize("refused", [("ann@gmail.com", "203.0.113.2"), ("bob@gmail.com", "203.0.113.1")])
def test_a_refused_mail_makes_nobody_wait(accounts, clock, monkeypatch, refused):
    """All mails that are sent wait for each other. Refused ones can come in any number and must not stand in that line."""
    monkeypatch.setattr(rules, "MAILS_PER_IP", (3, timedelta(hours=1)))
    for _ in range(3):
        assert accounts.may_mail("ann@gmail.com", "203.0.113.1", clock())
    monkeypatch.setattr(accounts, "_run", None)
    assert not accounts.may_mail(*refused, clock())


def test_a_refused_mail_does_not_use_up_the_other_limits(accounts, clock, monkeypatch):
    monkeypatch.setattr(rules, "MAILS_IN_ALL", (5, timedelta(days=1)))
    for _ in range(3):
        accounts.may_mail("ann@gmail.com", "203.0.113.9", clock())
    for _ in range(20):
        assert not accounts.may_mail("ann@gmail.com", "203.0.113.9", clock())
    assert accounts.may_mail("bob@gmail.com", "203.0.113.9", clock())


def test_many_mails_at_once_keep_the_limit(accounts, clock):
    with ThreadPoolExecutor(8) as pool:
        assert sum(pool.map(lambda _: accounts.may_mail("ann@gmail.com", "203.0.113.9", clock()), range(8))) == 3


def test_many_mails_at_once_with_two_servers(accounts, clock, client):
    stores = (accounts, AccountStore(WalletStore(client), TOKEN_KEY))
    with ThreadPoolExecutor(2) as pool:
        assert sum(pool.map(lambda number: stores[number % 2].may_mail("ann@gmail.com", "203.0.113.9", clock()), range(6))) == 3


def test_a_counter_stays_as_long_as_its_last_mail_counts(accounts, clock):
    for hours in (23, 2):
        accounts.may_mail("ann@gmail.com", "203.0.113.9", clock())
        clock.pass_time(hours=hours)
    assert accounts.delete_expired(clock()) == 0


def test_counters_do_not_show_who_it_was(accounts, clock, client):
    accounts.may_mail("ann@gmail.com", "203.0.113.9", clock())
    text = str(everything(client))
    assert len(documents(client, "counters")) == 3 and "ann" not in text and "203.0" not in text
    for known in ("ann@gmail.com", "mail-to:ann@gmail.com", "203.0.113.9"):
        assert hashlib.sha256(known.encode()).hexdigest() not in text


def test_leftovers_are_deleted_when_their_time_is_over(accounts, sign_in, clock, client):
    session = sign_in(by_google()).session
    accounts.start_link(link_of(new_secret()), by_email(), clock())
    accounts.may_mail("ann@gmail.com", "203.0.113.9", clock())
    clock.pass_time(minutes=9)
    assert accounts.delete_expired(clock()) == 0
    clock.pass_time(minutes=1)
    assert accounts.delete_expired(clock()) == 1 and documents(client, "links") == []
    clock.pass_time(days=1)
    assert accounts.delete_expired(clock()) == 3 and documents(client, "counters") == []
    accounts.signed_in(session, clock())
    clock.pass_time(days=90)
    assert accounts.delete_expired(clock()) == 1 and documents(client, "sessions") == []


def test_many_leftovers(accounts, clock, client):
    for _ in range(20):
        accounts.start_link(link_of(new_secret()), by_email(), clock())
    clock.pass_time(minutes=10)
    assert accounts.delete_expired(clock()) == 20 and documents(client, "links") == []


def test_a_link_that_was_started_anew_is_not_a_leftover(accounts, clock, client, monkeypatch):
    secret = new_secret()
    accounts.start_link(link_of(secret), by_google(), clock())
    clock.pass_time(minutes=10)
    real = client.write_option

    def write_option(**options):  # Between the search and the delete the user presses the button again.
        monkeypatch.setattr(client, "write_option", real)
        write_option.code = accounts.start_link(link_of(secret), by_google(), clock())
        return real(**options)
    monkeypatch.setattr(client, "write_option", write_option)
    assert accounts.delete_expired(clock()) == 0
    assert accounts.finish_link(secret, write_option.code, clock()).is_new


def test_without_a_database_the_calls_fail_soon(monkeypatch, clock):
    from google.auth.credentials import AnonymousCredentials
    from google.cloud import firestore
    monkeypatch.setenv("FIRESTORE_EMULATOR_HOST", "127.0.0.1:9")
    lonely = AccountStore(WalletStore(firestore.Client(project="demo-lonely", credentials=AnonymousCredentials())), TOKEN_KEY, quick_seconds=0.2)
    started = datetime.now()
    for call in (lambda: lonely.finish_link(new_secret(), "123456", START), lambda: lonely.start_link("a" * 43, by_google(), START),
                 lambda: lonely.may_mail("ann@gmail.com", "203.0.113.9", START), lambda: lonely.signed_in("a" * 43, START),
                 lambda: lonely.owner(by_google()), lambda: lonely.sign_out("a" * 43), lambda: lonely.keep("account-1"),
                 lambda: lonely.request_deletion("account-1", START)):
        with pytest.raises((GoogleAPICallError, RetryError)):
            call()
    assert datetime.now() - started < timedelta(seconds=10)
