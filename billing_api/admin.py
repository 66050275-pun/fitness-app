"""The owner's command line. It uses the Google Cloud sign-in of whoever runs it, and needs none of the service's keys.

  python -m billing_api.admin stats --days 14
  python -m billing_api.admin grant <accountId> <credits> --reason "..."
  python -m billing_api.admin check <accountId>

It uses the project that is selected in gcloud, or GOOGLE_CLOUD_PROJECT, and shows its name first.
"""
from __future__ import annotations

import argparse
from collections.abc import Callable, Sequence
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
import os
import sys
from typing import Any
import uuid

from google.api_core.exceptions import GoogleAPICallError, RetryError

from . import wallet as rules
from .store import USAGE_FIELDS, StoreBusy, WalletStore

SETTLED = {"result": "ได้ผลเลย", "choices": "ให้เลือกจาน", "user_cancel": "ผู้ใช้ยกเลิก"}
RELEASED = {"system": "ระบบผิดพลาด", "not_started": "ยังไม่ได้เริ่ม", "stale": "ค้างนานเกินไป", "result_lost": "ผลหาย"}


def main(arguments: Sequence[str], store: WalletStore | None = None, clock: Callable[[], datetime] | None = None,
         ask: Callable[[str], str] = input) -> int:
    options = _read(arguments)
    now = clock() if clock else datetime.now(timezone.utc)
    if store is None:
        from google.cloud import firestore
        store = WalletStore(firestore.Client(database="(default)"))
    # The food library has a database with the same name in its own project.
    emulator = os.environ.get("FIRESTORE_EMULATOR_HOST")
    print(f"โปรเจกต์: {store.client.project}" + (f" (emulator ที่ {emulator} ไม่ใช่ของจริง)" if emulator else ""))
    if options.command == "stats":
        return stats(store, options.days, now, options.ai_cost_thb)
    if options.command == "grant":
        return grant(store, options.account, options.credits, options.reason, now, ask)
    return check(store, options.account, now)


def stats(store: WalletStore, days: int, now: datetime, ai_cost_thb: Decimal | None = None) -> int:
    documents = store.read_stats(days, now)

    def total(group: str, reason: str, field: str = "count") -> int:
        return sum(document.get(group, {}).get(reason, {}).get(field, 0) for document in documents)

    def line(label: str, group: str, reasons: dict[str, str]) -> int:
        counts = {text: total(group, reason) for reason, text in reasons.items()}
        details = ", ".join(f"{text} {count}" for text, count in counts.items() if count)
        print(f"{label}: {sum(counts.values())}" + (f" ({details})" if details else ""))
        return sum(counts.values())

    if ai_cost_thb is not None:
        # Refunds are counted on the day issued. This measures a window, not a cohort.
        net = sum(total("settle", reason) for reason in SETTLED) - total("refund", "result_lost")
        print(f"ค่า AI รวมการลองใหม่ในช่วง {days} วันตามเวลาไทย: {ai_cost_thb:,f} บาท")
        if net <= 0:
            print("คำนวณต้นทุนต่อสแกนไม่ได้ จำนวนสแกนสุทธิหลังคืนเครดิตไม่เป็นบวก")
            return 1
        print(f"สแกนสุทธิหลังคืนเครดิต: {net:,} ครั้ง ต้นทุนเฉลี่ย {ai_cost_thb / net:,.4f} บาทต่อครั้ง")
    if not documents:
        print(f"{days} วันล่าสุด: ยังไม่มีการสแกนที่ใช้เครดิต")
        return 0
    print(f"{days} วันล่าสุด (วันตามเวลาไทย)")
    scans = line("สแกนที่คิดเครดิต", "settle", SETTLED)
    line("คืนเครดิตให้", "release", RELEASED)
    print(f"คืนเครดิตหลังคิดไปแล้ว เพราะผลหาย: {total('refund', 'result_lost')}")
    print(f"วิเคราะห์จานที่เลือก: {total('run', 'choice_run')}, ลองใหม่ฟรี: {total('run', 'choice_retry')}")
    print(f"วิเคราะห์ส่วนที่ขาดฟรี: {total('run', 'free_run')}")
    # Everything we paid for, also what was free for the user: that is the real cost behind a paid scan.
    calls, prompt, completion = (sum(reason.get(field, 0) for document in documents for group in document.values() for reason in group.values())
                                 for field in USAGE_FIELDS)
    print(f"เรียก AI ทั้งหมด: {calls:,} ครั้ง, input {prompt:,} token, output {completion:,} token")
    if scans:
        print(f"เฉลี่ยต่อสแกนที่คิดเครดิต: เรียก AI {calls / scans:.1f} ครั้ง, input {prompt / scans:,.0f} token, output {completion / scans:,.0f} token")
    return 0


def grant(store: WalletStore, account_id: str, credits: int, reason: str, now: datetime, ask: Callable[[str], str]) -> int:
    wallet = store.read_wallet(account_id)
    if wallet is None:
        print("บัญชีนี้ยังไม่มีกระเป๋าในโปรเจกต์นี้ ตรวจชื่อโปรเจกต์กับเลขบัญชีก่อนตอบ y")
    print(f"บัญชี: {account_id}\nยอดตอนนี้: {rules.balance(wallet or rules.empty_wallet(), now)}\nให้เพิ่ม: {credits}\nเหตุผล: {reason}")
    if ask("ให้เครดิตเลยไหม (y/N) ").strip().lower() != "y":
        print("ไม่ได้ให้เครดิต")
        return 1
    entry_id = f"adjust-{uuid.uuid4()}"
    for _ in range(3):
        try:
            # With the same entry a second try gives nothing when the first one worked and only its answer got lost.
            store.grant(account_id, "adjustment", credits, reason, entry_id, now)
            break
        except (GoogleAPICallError, RetryError, StoreBusy):
            continue
    else:
        print("ติดต่อฐานข้อมูลไม่สำเร็จ เครดิตอาจให้ไปแล้ว ใช้คำสั่ง check ดูยอดก่อนลองใหม่")
        return 1
    print("ให้แล้ว")
    print(f"ยอดใหม่: {rules.balance(store.read_wallet(account_id), now)}")
    return 0


def check(store: WalletStore, account_id: str, now: datetime) -> int:
    wallet = store.read_wallet(account_id)
    if wallet is None:
        print("ไม่พบกระเป๋าของบัญชีนี้")
        return 1
    usable, in_wallet, in_ledger = rules.balance(wallet, now), rules.in_buckets(wallet), store.ledger_sum(account_id)
    print(f"ยอดที่ใช้ได้: {usable}")
    print(f"กันไว้: {sum(hold['credits'] for hold in wallet['open'].values())}")
    if in_wallet != usable:
        print(f"หมดอายุแล้ว รอตัดออก: {in_wallet - usable}")
    print(f"ในกระเป๋า: {in_wallet}\nประวัติรวม: {in_ledger}")
    print("ตรงกัน" if in_wallet == in_ledger else "ไม่ตรงกัน ถ้ามีคนกำลังสแกนอยู่ ลองตรวจอีกครั้ง")
    return 0 if in_wallet == in_ledger else 1


def _read(arguments: Sequence[str]) -> Any:
    parser = argparse.ArgumentParser(prog="python -m billing_api.admin", description="กระเป๋าเครดิตของ NutriAI สำหรับเจ้าของ")
    commands = parser.add_subparsers(dest="command", required=True)
    command = commands.add_parser("stats", help="จำนวนสแกน การยกเลิก การคืนเครดิต และค่า AI ต่อสแกน")
    command.add_argument("--days", type=_number(1, 366), default=14)
    command.add_argument("--ai-cost-thb", type=_expense, help="ค่า AI ของสแกนกลุ่มนี้ตามบิล รวมการลองใหม่และงานที่คืนเครดิต ในช่วงวันเดียวกัน")
    command = commands.add_parser("grant", help="ให้เครดิตหนึ่งบัญชี")
    command.add_argument("account", type=_account)
    command.add_argument("credits", type=_number(1, 10_000))
    command.add_argument("--reason", type=_reason, required=True)
    command = commands.add_parser("check", help="เทียบประวัติกับยอดในกระเป๋า")
    command.add_argument("account", type=_account)
    return parser.parse_args(arguments)


def _expense(text: str) -> Decimal:
    try:
        amount = Decimal(text)
        if amount.is_finite() and 0 <= amount < 10**12 and amount.as_tuple().exponent >= -8:
            return amount
    except InvalidOperation:
        pass
    raise argparse.ArgumentTypeError("ค่า AI ต้องเป็นจำนวนเงินบาทตั้งแต่ศูนย์ถึงไม่เกิน 12 หลัก ทศนิยมไม่เกิน 8 ตำแหน่ง")


def _number(low: int, high: int) -> Callable[[str], int]:
    def number(text: str) -> int:
        if not text.isdecimal() or not low <= int(text) <= high:
            raise argparse.ArgumentTypeError(f"ต้องเป็นเลข {low} ถึง {high}")
        return int(text)
    return number


def _account(text: str) -> str:
    if not rules.ID.fullmatch(text):
        raise argparse.ArgumentTypeError("ไม่ใช่เลขบัญชี")
    return text


def _reason(text: str) -> str:
    # The ledger outlives the account, so nothing in it may lead to a person.
    if not text.strip() or len(text) > 200 or "@" in text:
        raise argparse.ArgumentTypeError("ต้องมี 1 ถึง 200 ตัวอักษร และห้ามใส่อีเมลหรือชื่อคน")
    return text.strip()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
