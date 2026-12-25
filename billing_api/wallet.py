"""The rules of the wallet. Pure: no network and no clock, `now` is passed in, and the wallet given is never changed.

A wallet is the Firestore document wallets/{accountId}:
  monthly       null, or {periodKey, granted, remaining}
  lots          [{lotId, kind, granted, remaining, createdAt, expiresAt or null}]
  open          {jobId: {credits, parts, heldAt}}
  oldestOpenAt  heldAt of the oldest open hold, or null
`parts` says where held credits came from: [{bucket: 'monthly', periodKey, credits} | {bucket: 'lot', lotId, credits}].
"""
from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime, timedelta
import re
from typing import Any

Wallet = dict[str, Any]
Lot = dict[str, Any]
Part = dict[str, Any]

# Accounts, jobs, lots and ledger entries. All of them become names of documents.
ID = re.compile(r"[a-zA-Z0-9-]{1,80}")
LOT_KINDS = ("trial", "topup", "adjustment", "ad_reward")
# Credits that come back to a lot at its end stay usable for this long.
RETURN_GRACE = timedelta(hours=24)


class InsufficientCredits(Exception):
    def __init__(self, balance: int):
        super().__init__("Not enough credits.")
        self.balance = balance


def empty_wallet() -> Wallet:
    return {"monthly": None, "lots": [], "open": {}, "oldestOpenAt": None}


def is_expired(lot: Lot, now: datetime) -> bool:
    return lot["expiresAt"] is not None and lot["expiresAt"] <= now


def balance(wallet: Wallet, now: datetime) -> int:
    """What can be spent now. Expired lots are left out, also before expire() has run."""
    return _monthly_left(wallet) + sum(lot["remaining"] for lot in wallet["lots"] if not is_expired(lot, now))


def in_buckets(wallet: Wallet) -> int:
    """All credits in the document, with those that expired but are not written off yet. The ledger adds up to this."""
    return _monthly_left(wallet) + sum(lot["remaining"] for lot in wallet["lots"])


def spending_order(lots: Iterable[Lot]) -> list[Lot]:
    """The lot that expires soonest, then lots without an expiry; the older one when two are equal. The owner may change this."""
    return sorted(lots, key=lambda lot: (lot["expiresAt"] is None, lot["expiresAt"] or lot["createdAt"], lot["createdAt"], lot["lotId"]))


def take(wallet: Wallet, credits: int, job_id: str, now: datetime) -> tuple[Wallet, list[Part]]:
    if credits < 1 or job_id in wallet["open"]:
        raise ValueError("Credits must be positive, and a job can hold only once.")
    available = balance(wallet, now)
    if available < credits:
        raise InsufficientCredits(available)
    wallet = _copy(wallet)
    parts: list[Part] = []
    missing = credits
    monthly = wallet["monthly"]
    if monthly and monthly["remaining"]:
        used = min(missing, monthly["remaining"])
        monthly["remaining"] -= used
        missing -= used
        parts.append({"bucket": "monthly", "periodKey": monthly["periodKey"], "credits": used})
    for lot in spending_order(lot for lot in wallet["lots"] if lot["remaining"] and not is_expired(lot, now)):
        if not missing:
            break
        used = min(missing, lot["remaining"])
        lot["remaining"] -= used
        missing -= used
        parts.append({"bucket": "lot", "lotId": lot["lotId"], "credits": used})
    wallet["open"][job_id] = {"credits": credits, "parts": parts, "heldAt": now}
    return _tidy(wallet), parts


def settle(wallet: Wallet, job_id: str) -> Wallet:
    """The held credits are gone."""
    wallet = _copy(wallet)
    del wallet["open"][job_id]
    return _tidy(wallet)


def give_back(wallet: Wallet, job_id: str, current_period_key: str | None, now: datetime) -> tuple[Wallet, int]:
    """Closes a hold and returns its credits. The number is what really came back."""
    wallet = _copy(wallet)
    parts = wallet["open"].pop(job_id)["parts"]
    return return_parts(wallet, parts, current_period_key, now)


def return_parts(wallet: Wallet, parts: Iterable[Part], current_period_key: str | None, now: datetime,
                 known_lots: Iterable[Lot] = ()) -> tuple[Wallet, int]:
    """Puts every part back where it came from. A lot that has left the wallet since is made again from `known_lots`.

    Run expire() first: a lot that gets more time must not bring other expired credits back with it.
    """
    wallet = _copy(wallet)
    lots = {lot["lotId"]: lot for lot in wallet["lots"]}
    known = {lot["lotId"]: lot for lot in known_lots}
    returned = 0
    for part in parts:
        if part["bucket"] == "monthly":
            monthly = wallet["monthly"]
            # Last month's quota does not roll over, so it does not come back in a new month either.
            if monthly and monthly["periodKey"] == part["periodKey"] == current_period_key:
                monthly["remaining"] += part["credits"]
                returned += part["credits"]
            continue
        lot = lots.get(part["lotId"])
        if lot is None:
            lot = lots[part["lotId"]] = {**known[part["lotId"]], "remaining": 0}
            wallet["lots"].append(lot)
        if lot["remaining"] and is_expired(lot, now):
            raise ValueError("Write off expired lots before credits are given back.")
        lot["remaining"] += part["credits"]
        returned += part["credits"]
        if lot["expiresAt"] is not None:
            lot["expiresAt"] = max(lot["expiresAt"], now + RETURN_GRACE)
    return _tidy(wallet), returned


def stale_jobs(wallet: Wallet, now: datetime, max_seconds: int) -> list[str]:
    limit = now - timedelta(seconds=max_seconds)
    return [job_id for job_id, hold in wallet["open"].items() if hold["heldAt"] < limit]


def expire(wallet: Wallet, now: datetime) -> tuple[Wallet, list[tuple[str, int]]]:
    """Writes off what is left in expired lots. Credits in an open hold are not touched."""
    wallet = _copy(wallet)
    lost = []
    for lot in wallet["lots"]:
        if lot["remaining"] and is_expired(lot, now):
            lost.append((lot["lotId"], lot["remaining"]))
            lot["remaining"] = 0
    return _tidy(wallet), lost


def add_lot(wallet: Wallet, lot_id: str, kind: str, credits: int, now: datetime, expires_at: datetime | None = None) -> Wallet:
    if kind not in LOT_KINDS or credits < 1 or (expires_at is not None and expires_at <= now):
        raise ValueError("Not a lot that can be given.")
    if kind == "ad_reward" and expires_at is None:
        raise ValueError("Credits from an ad always expire.")
    wallet = _copy(wallet)
    wallet["lots"].append({"lotId": lot_id, "kind": kind, "granted": credits, "remaining": credits, "createdAt": now, "expiresAt": expires_at})
    return wallet


def _monthly_left(wallet: Wallet) -> int:
    return wallet["monthly"]["remaining"] if wallet["monthly"] else 0


def _copy(wallet: Wallet) -> Wallet:
    """New containers for everything that the rules change in place."""
    return {**wallet, "monthly": dict(wallet["monthly"]) if wallet["monthly"] else None,
            "lots": [dict(lot) for lot in wallet["lots"]], "open": dict(wallet["open"])}


def _tidy(wallet: Wallet) -> Wallet:
    """Drops lots that are used up, so that many small rewards do not make the document grow. The ledger has the history."""
    needed = {part["lotId"] for hold in wallet["open"].values() for part in hold["parts"] if part["bucket"] == "lot"}
    wallet["lots"] = [lot for lot in wallet["lots"] if lot["remaining"] or lot["kind"] == "topup" or lot["lotId"] in needed]
    wallet["oldestOpenAt"] = min((hold["heldAt"] for hold in wallet["open"].values()), default=None)
    return wallet
