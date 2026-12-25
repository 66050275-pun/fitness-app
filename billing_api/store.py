"""The wallets in Firestore. Every change of a balance is one transaction together with its ledger entry.

  wallets/{accountId}                 the wallet (wallet.py)
  wallets/{accountId}/ledger/{id}     only ever created: {type, delta, credits, parts, jobId, feature, reason, at}
  holds/{jobId}                       {accountId, feature, credits, parts, lots, state, reason, serverRun, heldAt, closedAt}
  stats/{YYYY-MM-DD in Bangkok}       counters, never an account ID

`lots` in a hold is a copy of the lots it used. A lot leaves the wallet when it is used up, and a refund after that has to
know what the lot was.
"""
from __future__ import annotations

from collections import Counter
from collections.abc import Mapping
from datetime import datetime, timedelta, timezone
import logging
import re
from typing import Any, NamedTuple

from google.api_core.exceptions import GoogleAPICallError, RetryError
from google.cloud import firestore
from google.cloud.firestore_v1.base_query import FieldFilter

from . import wallet as rules
from .transactions import StoreBusy, Transactions
from .wallet import ID, InsufficientCredits, Wallet

LOG = logging.getLogger("billing_api")
BANGKOK = timezone(timedelta(hours=7))
# Endings that belong to the entries of a job or of an expiry.
RESERVED_ENTRY = re.compile(r".*-(hold|settle|release|refund|expire(-[0-9]+)?)")
MAX_OPEN_HOLDS = 5
REFUND_WINDOW = timedelta(minutes=20)
SETTLE_REASONS = ("result", "choices", "user_cancel")
RELEASE_REASONS = ("system", "not_started", "stale", "result_lost")
RUN_KINDS = ("choice_run", "choice_retry", "free_run")
# Entries that start a line of the history. The other ones say how a job ended.
LINE_KINDS = {"grant": "grant", "adjust": "adjustment", "expire": "expired"}
HISTORY_LINES = 30
CURSOR = re.compile(r"([0-9]{1,17})_([a-zA-Z0-9-]{1,100})")
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
USAGE_FIELDS = ("calls", "promptTokens", "completionTokens")
NO_USAGE = dict.fromkeys(USAGE_FIELDS, 0)


class HoldClosed(Exception):
    """The job is settled, released or somebody else's."""


class TooManyOpen(Exception):
    pass


class OpenHold(NamedTuple):
    state: str
    credits: int
    balance: int


class ClosedHold(NamedTuple):
    state: str  # 'settled', 'released', or 'unknown' for a job that never held credits
    credits: int


class Refund(NamedTuple):
    state: str
    returned: int


class WalletStore(Transactions):
    def __init__(self, client: firestore.Client, hold_max_seconds: int = 600, quick_seconds: float = 5):
        super().__init__(client, quick_seconds)
        self.hold_max_seconds = hold_max_seconds

    # ------------------------------------------------------------------ holds

    def open_hold(self, account_id: str, job_id: str, feature: str, credits: int, server_run: str, now: datetime) -> OpenHold:
        """Raises InsufficientCredits, HoldClosed or TooManyOpen. The same job again gets its first answer."""
        hold_ref = self._hold(job_id)

        def work(transaction: firestore.Transaction) -> OpenHold | Exception:
            known = hold_ref.get(transaction=transaction).to_dict()
            if known and (known["state"] != "open" or known["accountId"] != account_id):
                return HoldClosed()
            change = _Change(self, transaction, account_id, now)
            change.write_off()
            change.release_stale()
            result: OpenHold | Exception
            if known:
                still_open = job_id in change.wallet["open"]
                result = OpenHold("open", known["credits"], rules.balance(change.wallet, now)) if still_open else HoldClosed()
            elif len(change.wallet["open"]) >= MAX_OPEN_HOLDS:
                result = TooManyOpen()
            else:
                try:
                    change.hold(job_id, feature, credits, server_run)
                    result = OpenHold("open", credits, rules.balance(change.wallet, now))
                except InsufficientCredits as error:
                    result = error
            # Old holds that were released stay released, also when this one is refused.
            change.save()
            return result

        self._owner(job_id)  # Only to notice soon when Firestore does not answer: a transaction tries for a minute to begin.
        result = self._run(account_id, work)
        if isinstance(result, Exception):
            raise result
        return result

    def settle_hold(self, job_id: str, reason: str, usage: Mapping[str, int], now: datetime) -> ClosedHold:
        _check(reason in SETTLE_REASONS)
        _check_usage(usage)

        def work(transaction: firestore.Transaction) -> ClosedHold:
            hold = self._hold(job_id).get(transaction=transaction).to_dict()
            if hold is None:
                return ClosedHold("unknown", 0)
            if hold["state"] == "open":
                change = _Change(self, transaction, hold["accountId"], now)
                change.settle(job_id, hold, reason, usage)
                change.save()
                return ClosedHold("settled", hold["credits"])
            return ClosedHold(hold["state"], hold["credits"])

        return self._run(self._owner(job_id), work)

    def release_hold(self, job_id: str, reason: str, usage: Mapping[str, int], now: datetime) -> ClosedHold:
        _check(reason in RELEASE_REASONS)
        _check_usage(usage)

        def work(transaction: firestore.Transaction) -> ClosedHold:
            hold = self._hold(job_id).get(transaction=transaction).to_dict()
            if hold is None:
                # The hold itself may still be on its way. It finds this document and is refused.
                transaction.create(self._hold(job_id), _hold_document(state="released", reason=reason, closedAt=now))
                return ClosedHold("released", 0)
            if hold["state"] == "open":
                change = _Change(self, transaction, hold["accountId"], now)
                change.write_off()
                change.release(job_id, hold, reason, usage)
                change.save()
                return ClosedHold("released", hold["credits"])
            return ClosedHold(hold["state"], hold["credits"])

        return self._run(self._owner(job_id), work)

    def refund_lost(self, job_id: str, server_run: str, now: datetime) -> Refund:
        """The AI backend has no result for this job. It was charged for nothing only if that server restarted since."""

        def work(transaction: firestore.Transaction) -> Refund:
            hold = self._hold(job_id).get(transaction=transaction).to_dict()
            if hold is None:
                return Refund("unknown", 0)
            is_lost = (hold["state"] == "settled" and hold["reason"] in ("result", "choices")
                       and now - hold["closedAt"] <= REFUND_WINDOW and hold["serverRun"] != server_run)
            if hold["state"] != "open" and not is_lost:
                return Refund(hold["state"], 0)
            change = _Change(self, transaction, hold["accountId"], now)
            change.write_off()
            returned = change.refund(job_id, hold) if is_lost else change.release(job_id, hold, "result_lost", NO_USAGE)
            change.save()
            return Refund("released", returned)

        return self._run(self._owner(job_id), work)

    def release_stale(self, now: datetime) -> int:
        """Releases the holds that nobody closed, in all wallets. Returns how many. Safe to run twice at once."""
        limit = now - timedelta(seconds=self.hold_max_seconds)
        wallets = self.client.collection("wallets").where(filter=FieldFilter("oldestOpenAt", "<", limit)).select([])
        released = failed = 0
        for account_id in [wallet.id for wallet in wallets.stream()]:
            def work(transaction: firestore.Transaction) -> int:
                change = _Change(self, transaction, account_id, now)
                change.write_off()
                count = change.release_stale()
                change.save()
                return count
            try:
                released += self._run(account_id, work)
            except (GoogleAPICallError, RetryError, StoreBusy):
                failed += 1  # The next run finds it again.
        if failed:
            LOG.warning("Old holds of %d wallets could not be released.", failed)
        return released

    # ----------------------------------------------------------------- grants

    def grant(self, account_id: str, lot_kind: str, credits: int, reason: str, entry_id: str, now: datetime,
              expires_at: datetime | None = None) -> bool:
        """Adds one lot, named after its ledger entry. The same entry again gives nothing and returns False."""
        _check(ID.fullmatch(entry_id) and not RESERVED_ENTRY.fullmatch(entry_id))
        rules.add_lot(rules.empty_wallet(), entry_id, lot_kind, credits, now, expires_at)  # raises when it is not allowed

        def work(transaction: firestore.Transaction) -> bool:
            if self._entry(account_id, entry_id).get(transaction=transaction).exists:
                return False
            change = _Change(self, transaction, account_id, now)
            change.write_off()
            change.grant(entry_id, lot_kind, credits, reason, expires_at)
            change.save()
            return True

        return self._run(account_id, work)

    def write_off_expired(self, account_id: str, now: datetime) -> int:
        """Returns how many credits were lost. Every other change of a wallet that can spend or return credits does this too."""

        def work(transaction: firestore.Transaction) -> int:
            change = _Change(self, transaction, account_id, now)
            lost = change.write_off()
            change.save()
            return lost

        return self._run(account_id, work)

    # ------------------------------------------------------- stats and reading

    def add_usage(self, kind: str, usage: Mapping[str, int], now: datetime) -> None:
        """What a free run cost us. It belongs to no wallet."""
        _check(kind in RUN_KINDS)
        _check_usage(usage)
        self._stats(now).set({"run": {kind: _increments({"count": 1, **usage})}}, merge=True, **self._quick)

    def read_stats(self, days: int, now: datetime) -> list[dict[str, Any]]:
        documents = self.client.get_all([self._stats(now - timedelta(days=back)) for back in range(days)])
        return [document.to_dict() for document in documents if document.exists]

    def read_wallet(self, account_id: str) -> Wallet | None:
        return self._wallet(account_id).get().to_dict()

    def wallet_now(self, account_id: str, now: datetime) -> Wallet:
        """The wallet as the next hold will find it. That one writes off what expired and releases what nobody has closed;
        here this happens only in memory, or somebody whose last credits are in a forgotten hold would never get that far."""
        wallet, _ = rules.expire(self.read_wallet(account_id) or rules.empty_wallet(), now)
        for job_id in rules.stale_jobs(wallet, now, self.hold_max_seconds):
            wallet, _ = rules.give_back(wallet, job_id, _period_of(wallet), now)
        return wallet

    def history(self, account_id: str, before: str | None = None) -> tuple[list[dict[str, Any]], str | None]:
        """The newest lines: {at, kind, credits, returned, reason}, one for each job, and where the next page starts.

        The owner's reasons for an adjustment and the job IDs are left out. Raises ValueError for a `before` that is none.
        """
        ledger = self._wallet(account_id).collection("ledger")
        newest_first = ledger.order_by("at", direction=firestore.Query.DESCENDING).order_by("__name__", direction=firestore.Query.DESCENDING)
        found: list[tuple[str, dict[str, Any]]] = []
        position = _read_cursor(before) if before is not None else None
        while len(found) <= HISTORY_LINES:  # One more than fits tells whether there is another page.
            query = newest_first.limit(3 * HISTORY_LINES)
            entries = list((query.start_after({"at": position[0], "__name__": position[1]}) if position else query).stream(**self._quick))
            found += [(entry.id, entry.to_dict()) for entry in entries if entry.get("type") == "hold" or entry.get("type") in LINE_KINDS]
            if len(entries) < 3 * HISTORY_LINES:
                break
            position = (entries[-1].get("at"), entries[-1].id)
        more, found = len(found) > HISTORY_LINES, found[:HISTORY_LINES]
        jobs = [entry["jobId"] for _, entry in found if entry["type"] == "hold"]
        holds = {hold.id: hold.to_dict() for hold in self.client.get_all(map(self._hold, jobs), **self._quick)} if jobs else {}
        ends = [ledger.document(f"{job_id}-{end}") for job_id in jobs if holds[job_id]["state"] == "released" for end in ("release", "refund")]
        returned = {end.get("jobId"): end.get("delta") for end in self.client.get_all(ends, **self._quick) if end.exists} if ends else {}
        lines = []
        for entry_id, entry in found:
            line = {"at": entry["at"], "kind": LINE_KINDS.get(entry["type"], entry["feature"]), "credits": entry["credits"], "returned": 0, "reason": None}
            if entry["type"] == "hold":
                line |= {"returned": returned.get(entry["jobId"], 0), "reason": holds[entry["jobId"]]["reason"]}
            elif entry_id == "trial":
                line["kind"] = "trial"
            lines.append(line)
        last_id, last = found[-1] if found else ("", {})
        return lines, f"{(last['at'] - EPOCH) // timedelta(microseconds=1)}_{last_id}" if more else None

    def ledger_sum(self, account_id: str) -> int:
        return sum(entry.get("delta") for entry in self._wallet(account_id).collection("ledger").select(["delta"]).stream())

    # ------------------------------------------------- for changes together with an account

    def change(self, transaction: firestore.Transaction, account_id: str, now: datetime) -> _Change:
        """A wallet inside somebody else's transaction. It reads first and writes in save()."""
        return _Change(self, transaction, account_id, now)

    def document(self, account_id: str) -> firestore.DocumentReference:
        return self._wallet(account_id)

    # --------------------------------------------------------------- documents

    def _wallet(self, account_id: str) -> firestore.DocumentReference:
        _check(ID.fullmatch(account_id))
        return self.client.collection("wallets").document(account_id)

    def _entry(self, account_id: str, entry_id: str) -> firestore.DocumentReference:
        return self._wallet(account_id).collection("ledger").document(entry_id)

    def _hold(self, job_id: str) -> firestore.DocumentReference:
        _check(ID.fullmatch(job_id))
        return self.client.collection("holds").document(job_id)

    def _stats(self, now: datetime) -> firestore.DocumentReference:
        return self.client.collection("stats").document(now.astimezone(BANGKOK).date().isoformat())

    def _owner(self, job_id: str) -> str:
        """Whose wallet a job changes, only to choose the lock. The owner of a hold never changes."""
        hold = self._hold(job_id).get(["accountId"], **self._quick).to_dict() or {}
        return hold.get("accountId") or job_id


class _Change:
    """One wallet inside one transaction. Everything is read before save() writes, as Firestore wants it."""

    def __init__(self, store: WalletStore, transaction: firestore.Transaction, account_id: str, now: datetime):
        self.store = store
        self.transaction = transaction
        self.account_id = account_id
        self.now = now
        self.saved = store._wallet(account_id).get(transaction=transaction).to_dict() or rules.empty_wallet()
        self.wallet = self.saved
        self.entries: dict[str, dict[str, Any]] = {}
        self.new_holds: dict[str, dict[str, Any]] = {}
        self.closed_holds: dict[str, dict[str, Any]] = {}
        self.counts: dict[str, dict[str, Counter[str]]] = {}

    def write_off(self) -> int:
        self.wallet, lost = rules.expire(self.wallet, self.now)
        for lot_id, credits in lost:
            self._add(self._expire_entry_id(lot_id), "expire", -credits, credits, [_lot_part(lot_id, credits)], "expired")
        return sum(credits for _, credits in lost)

    def release_stale(self) -> int:
        jobs = rules.stale_jobs(self.wallet, self.now, self.store.hold_max_seconds)
        for job_id in jobs:
            hold = self.store._hold(job_id).get(transaction=self.transaction).to_dict()
            self.release(job_id, hold, "stale", NO_USAGE)
        return len(jobs)

    def hold(self, job_id: str, feature: str, credits: int, server_run: str) -> None:
        before = {lot["lotId"]: lot for lot in self.wallet["lots"]}
        self.wallet, parts = rules.take(self.wallet, credits, job_id, self.now)
        used = [before[part["lotId"]] for part in parts if part["bucket"] == "lot"]
        self.new_holds[job_id] = _hold_document(accountId=self.account_id, feature=feature, credits=credits, parts=parts, lots=used,
                                                state="open", serverRun=server_run, heldAt=self.now)
        self._add(f"{job_id}-hold", "hold", -credits, credits, parts, "scan", job_id, feature)

    def settle(self, job_id: str, hold: Mapping[str, Any], reason: str, usage: Mapping[str, int]) -> None:
        self.wallet = rules.settle(self.wallet, job_id)
        self._close(job_id, hold, "settle", "settled", 0, reason, usage)

    def release(self, job_id: str, hold: Mapping[str, Any], reason: str, usage: Mapping[str, int]) -> int:
        self.wallet, returned = rules.give_back(self.wallet, job_id, _period_of(self.wallet), self.now)
        self._close(job_id, hold, "release", "released", returned, reason, usage)
        return returned

    def refund(self, job_id: str, hold: Mapping[str, Any]) -> int:
        self.wallet, returned = rules.return_parts(self.wallet, hold["parts"], _period_of(self.wallet), self.now, hold["lots"])
        self._close(job_id, hold, "refund", "released", returned, "result_lost", NO_USAGE)
        return returned

    def grant(self, entry_id: str, kind: str, credits: int, reason: str, expires_at: datetime | None) -> None:
        self.wallet = rules.add_lot(self.wallet, entry_id, kind, credits, self.now, expires_at)
        self._add(entry_id, "adjust" if kind == "adjustment" else "grant", credits, credits, [_lot_part(entry_id, credits)], reason)

    def save(self) -> None:
        # A hold can be closed without a change of the wallet: when all of it came from a quota that is over.
        if self.wallet == self.saved and not self.entries:
            return
        self.transaction.set(self.store._wallet(self.account_id), self.wallet)
        for entry_id, entry in self.entries.items():
            self.transaction.create(self.store._entry(self.account_id, entry_id), entry)
        for job_id, document in self.new_holds.items():
            self.transaction.create(self.store._hold(job_id), document)
        for job_id, fields in self.closed_holds.items():
            self.transaction.update(self.store._hold(job_id), fields)
        if self.counts:
            counts = {type_: {reason: _increments(count) for reason, count in reasons.items()} for type_, reasons in self.counts.items()}
            self.transaction.set(self.store._stats(self.now), counts, merge=True)

    def _close(self, job_id: str, hold: Mapping[str, Any], type_: str, state: str, delta: int, reason: str, usage: Mapping[str, int]) -> None:
        self._add(f"{job_id}-{type_}", type_, delta, hold["credits"], hold["parts"], reason, job_id, hold["feature"])
        self.closed_holds[job_id] = {"state": state, "reason": reason, "closedAt": self.now}
        self.counts.setdefault(type_, {}).setdefault(reason, Counter()).update({"count": 1, **usage})

    def _add(self, entry_id: str, type_: str, delta: int, credits: int, parts: list[rules.Part], reason: str,
             job_id: str | None = None, feature: str | None = None) -> None:
        self.entries[entry_id] = {"type": type_, "delta": delta, "credits": credits, "parts": parts, "jobId": job_id,
                                  "feature": feature, "reason": reason, "at": self.now}

    def _expire_entry_id(self, lot_id: str) -> str:
        """A lot can expire again after late credits came back to it. Entries are never changed, so it gets a new one."""
        number, entry_id = 1, f"{lot_id}-expire"
        while self.store._entry(self.account_id, entry_id).get(transaction=self.transaction).exists:
            number += 1
            entry_id = f"{lot_id}-expire-{number}"
        return entry_id


def _read_cursor(text: str) -> tuple[datetime, str]:
    parts = CURSOR.fullmatch(text)
    if not parts:
        raise ValueError("Not a page of the history.")
    return EPOCH + timedelta(microseconds=int(parts[1])), parts[2]


def _period_of(wallet: Wallet) -> str | None:
    """The quota's own month. The reset that starts a new one comes with Pro."""
    return wallet["monthly"]["periodKey"] if wallet["monthly"] else None


def _check(allowed: object) -> None:
    if not allowed:
        raise ValueError("Not an allowed value.")


def _check_usage(usage: Mapping[str, int]) -> None:
    _check(set(usage) == set(USAGE_FIELDS) and all(type(value) is int and value >= 0 for value in usage.values()))


def _increments(count: Mapping[str, int]) -> dict[str, firestore.Increment]:
    return {name: firestore.Increment(value) for name, value in count.items()}


def _lot_part(lot_id: str, credits: int) -> rules.Part:
    return {"bucket": "lot", "lotId": lot_id, "credits": credits}


def _hold_document(**fields: Any) -> dict[str, Any]:
    return {"accountId": None, "feature": None, "credits": 0, "parts": [], "lots": [], "state": None, "reason": None,
            "serverRun": None, "heldAt": None, "closedAt": None, **fields}
