import os

from google.api_core.exceptions import ServiceUnavailable
import pytest

from billing_api import admin
from billing_api.tests.conftest import EMAIL, START

USED = {"calls": 7, "promptTokens": 5000, "completionTokens": 3500}


@pytest.fixture
def run(store, clock, capfd):
    def command(*words, answer="y"):
        status = admin.main(list(words), store=store, clock=clock, ask=lambda _: answer)
        return status, capfd.readouterr().out
    return command


def scan(store, account, job, close, usage=USED):
    store.open_hold(account, job, "food_scan", 3, "run-1", START)
    if close in ("result", "choices", "user_cancel"):
        store.settle_hold(job, close, usage, START)
    else:
        store.release_hold(job, close, usage, START)


def test_stats(run, store, clock, account):
    store.grant(account, "topup", 30, "test", "lot-1", START)
    scan(store, account, "a", "result")
    scan(store, account, "b", "choices", {"calls": 1, "promptTokens": 2000, "completionTokens": 500})
    scan(store, account, "c", "user_cancel", {"calls": 1, "promptTokens": 0, "completionTokens": 0})
    scan(store, account, "d", "system", {"calls": 1, "promptTokens": 0, "completionTokens": 0})
    store.add_usage("choice_run", {"calls": 6, "promptTokens": 3000, "completionTokens": 3000}, START)
    store.add_usage("free_run", {"calls": 2, "promptTokens": 1000, "completionTokens": 1000}, START)
    store.add_usage("choice_retry", {"calls": 0, "promptTokens": 0, "completionTokens": 0}, START)
    store.add_usage("choice_retry", {"calls": 0, "promptTokens": 0, "completionTokens": 0}, START)
    store.refund_lost("a", "run-2", START)
    clock.pass_time(days=13)
    status, text = run("stats", "--days", "14")
    assert status == 0
    for line in ("สแกนที่คิดเครดิต: 3 (ได้ผลเลย 1, ให้เลือกจาน 1, ผู้ใช้ยกเลิก 1)", "คืนเครดิตให้: 1 (ระบบผิดพลาด 1)",
                 "คืนเครดิตหลังคิดไปแล้ว เพราะผลหาย: 1", "วิเคราะห์จานที่เลือก: 1, ลองใหม่ฟรี: 2", "วิเคราะห์ส่วนที่ขาดฟรี: 1", "เรียก AI ทั้งหมด: 18 ครั้ง",
                 "เฉลี่ยต่อสแกนที่คิดเครดิต: เรียก AI 6.0 ครั้ง, input 3,667 token, output 2,667 token"):
        assert line in text, text
    assert account not in text
    assert "ยังไม่มีการสแกน" in run("stats", "--days", "2")[1]
    clock.pass_time(days=1)
    status, text = run("stats", "--days", "14")
    assert status == 0 and text.endswith("14 วันล่าสุด: ยังไม่มีการสแกนที่ใช้เครดิต\n")


def test_stats_with_free_runs_only(run, store):
    store.add_usage("free_run", USED, START)
    status, text = run("stats")
    assert status == 0 and "เรียก AI ทั้งหมด: 7 ครั้ง" in text and "เฉลี่ย" not in text


def test_grant_asks_first(run, store, account):
    for no in ("n", ""):  # Enter alone is a no
        status, text = run("grant", account, "5", "--reason", "sorry", answer=no)
        assert status == 1 and "ไม่ได้ให้เครดิต" in text and store.read_wallet(account) is None
    status, text = run("grant", account, "5", "--reason", "sorry", answer="Y")
    assert status == 0 and "ยังไม่มีกระเป๋า" in text and "ยอดใหม่: 5" in text
    lot, = store.read_wallet(account)["lots"]
    assert (lot["kind"], lot["remaining"], lot["expiresAt"]) == ("adjustment", 5, None)
    status, text = run("grant", account, "5", "--reason", "sorry")
    assert status == 0 and "ยอดใหม่: 10" in text and store.ledger_sum(account) == 10
    assert [entry.get("reason") for entry in store.client.collection("wallets", account, "ledger").stream()] == ["sorry", "sorry"]


@pytest.mark.parametrize("words", [
    ("grant", "not/an/id", "5", "--reason", "x"), ("grant", "a", "0", "--reason", "x"), ("grant", "a", "ten", "--reason", "x"), ("grant", "a", "5"),
    ("grant", "a", "5", "--reason", " "), ("grant", "a", "5", "--reason", f"for {EMAIL}"), ("stats", "--days", "0"), ("check", "a/b"), ()])
def test_wrong_commands_do_nothing(store, client, clock, capfd, words):
    with pytest.raises(SystemExit):
        admin.main(list(words), store=store, clock=clock, ask=lambda _: "y")
    capfd.readouterr()  # argparse repeats what the owner typed, on the owner's own screen
    assert list(client.collections()) == []


def test_check(run, store, client, account):
    status, text = run("check", account)
    assert status == 1 and "ไม่พบกระเป๋าของบัญชีนี้" in text
    store.grant(account, "topup", 9, "test", "lot-1", START)
    store.open_hold(account, "job-1", "food_scan", 3, "run-1", START)
    status, text = run("check", account)
    assert status == 0 and "ยอดที่ใช้ได้: 6" in text and "กันไว้: 3" in text and "ตรงกัน" in text
    wallet = store.read_wallet(account)
    wallet["lots"][0]["remaining"] = 8
    client.document("wallets", account).set(wallet)
    status, text = run("check", account)
    assert status == 1 and "ไม่ตรงกัน" in text and "ประวัติรวม: 6" in text and "ในกระเป๋า: 8" in text


def test_check_knows_credits_that_expired_but_are_not_written_off(run, store, clock, account):
    from datetime import timedelta
    store.grant(account, "ad_reward", 3, "ad", "ad-1", START, START + timedelta(days=1))
    clock.pass_time(days=2)
    status, text = run("check", account)
    assert status == 0 and "ยอดที่ใช้ได้: 0" in text and "หมดอายุแล้ว รอตัดออก: 3" in text


@pytest.mark.parametrize("words", [("stats",), ("check", "a"), ("grant", "a", "5", "--reason", "x")])
def test_every_command_says_first_which_project_it_uses(run, client, words):
    """The food library has a database with the same name in another project."""
    first, *_ = run(*words, answer="n")[1].splitlines()
    assert client.project in first and "emulator" in first and os.environ["FIRESTORE_EMULATOR_HOST"] in first


def test_a_grant_whose_answer_got_lost_is_not_given_twice(run, store, account, monkeypatch):
    real, answers = store.grant, iter([True, False])

    def grant(*words):
        given = real(*words)
        if next(answers):
            raise ServiceUnavailable("the answer got lost")
        return given

    monkeypatch.setattr(store, "grant", grant)
    status, text = run("grant", account, "5", "--reason", "sorry")
    assert status == 0 and "ยอดใหม่: 5" in text and store.ledger_sum(account) == 5


def test_a_grant_that_may_have_worked_says_so(run, store, account, monkeypatch):
    def grant(*_):
        raise ServiceUnavailable("down")

    monkeypatch.setattr(store, "grant", grant)
    status, text = run("grant", account, "5", "--reason", "sorry")
    assert status == 1 and "อาจให้ไปแล้ว" in text and "ให้แล้ว" not in text


def test_cost_uses_provider_bill_and_net_settlements(run, store, account):
    store.grant(account, "topup", 30, "test", "lot-1", START)
    for job, outcome in (("a", "result"), ("b", "choices"), ("c", "user_cancel"), ("d", "system")):
        scan(store, account, job, outcome)
    store.add_usage("free_run", USED, START)
    store.add_usage("choice_retry", USED, START)
    store.refund_lost("a", "run-2", START)
    status, text = run("stats", "--ai-cost-thb", "7.25")
    assert status == 0 and "สุทธิหลังคืนเครดิต: 2 ครั้ง ต้นทุนเฉลี่ย 3.6250 บาทต่อครั้ง" in text
    assert account not in text


def test_no_cost_per_scan_without_net_scans(run, store):
    store.add_usage("free_run", USED, START)
    assert run("stats", "--ai-cost-thb", "1.50")[0] == 1


@pytest.mark.parametrize("amount", ["-1", "NaN", "Infinity", "oops", "1e100"])
def test_invalid_bill(run, amount):
    with pytest.raises(SystemExit):
        run("stats", "--ai-cost-thb", amount)
