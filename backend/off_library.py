"""Our own copy of products found on Open Food Facts, in a Firestore collection of its own.

The browser only names barcodes. The product itself always comes from Open Food Facts, never from the browser.
Open Food Facts data is ODbL 1.0, so it is never mixed with our AI results in the food library, in either direction.
Documents describe a product only, with where it came from. Nothing about who searched, or for what, is stored or logged.
"""

from __future__ import annotations

from collections import deque
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from importlib.util import find_spec
import json
import logging
import math
import re
import threading
import time
from typing import Any
from urllib.parse import unquote
from zoneinfo import ZoneInfo

import httpx

from .off_library_settings import OffLibrarySettings
from .shared import OnePerProcess

# 2 added packageSize and servingSize.
SCHEMA_VERSION = 2
ORIGIN = "https://world.openfoodfacts.org"
PRODUCT_API = f"{ORIGIN}/api/v2/product/"
PRODUCT_FIELDS = ("code,product_name,product_name_th,product_name_en,brands,nutriments,nutrition_data_per,"
                  "product_quantity_unit,serving_quantity_unit,countries_tags,image_front_small_url,image_small_url,"
                  "last_modified_t,quantity,product_quantity,serving_size,serving_quantity")
IMAGE_HOSTS = ("images.openfoodfacts.org", "static.openfoodfacts.org")
MAX_BARCODES = 15
# GTIN formats only, as in the app.
BARCODE = re.compile(r"[0-9]{8}|[0-9]{12,14}")
FRESH = timedelta(days=30)
# Open Food Facts allows 15 product reads a minute per IP address and bans an address that goes over (December 2026).
# The room below that is for a restart, which forgets the count.
FETCHES_PER_MINUTE = 12
FETCHES_PER_DAY = 3000
FETCH_SECONDS = 6
PAUSE_SECONDS = 60
MAX_RESPONSE_BYTES = 1_000_000
READ_SECONDS = 4
WRITE_SECONDS = 5
# Calls that may work at once.
WORKING_CALLS = 2
# How long a barcode is left alone: it is no usable Thai product, or something went wrong on the way.
UNUSABLE_SECONDS = 24 * 3600
FAILED_SECONDS = 300
# 24 hours can touch two Bangkok days, so nothing is forgotten early.
REMEMBERED_BARCODES = 2 * FETCHES_PER_DAY
logger = logging.getLogger(__name__)
# httpx can write each address it opens to the log, and ours holds the barcode.
logging.getLogger("httpx").addFilter(lambda record: PRODUCT_API not in record.getMessage())


@lru_cache(maxsize=64)
def _warn_once(action: str, reason: str) -> None:
    # The kind of trouble only. An error's text could hold the address, and so the barcode.
    logger.warning("Open Food Facts library: %s failed (%s)", action, reason)


# --- The product parser of src/services/thaiFoodService.ts. tests/fixtures/off-products.json keeps the two the same. ---

# What JavaScript's trim() and \s treat as blank. Python's own list is a different one.
BLANK = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"


def _plain_text(value: Any, maximum_length: int = 200) -> str:
    if not isinstance(value, str):
        return ""
    # JavaScript counts and cuts in UTF-16 units, which can leave half of an emoji.
    units = re.sub(r"[\x00-\x1f\x7f]", " ", value).strip(BLANK).encode("utf-16-le", "surrogatepass")
    return units[:maximum_length * 2].decode("utf-16-le", "surrogatepass")


def _js_number(text: str) -> float:
    """JavaScript's Number(). Python's float() also takes "1_000" and "nan", and does not know "0x10"."""
    text = text.strip(BLANK)
    if re.fullmatch(r"[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?", text):
        return float(text)
    if match := re.fullmatch(r"0(?:[xX]([0-9a-fA-F]+)|[oO]([0-7]+)|[bB]([01]+))", text):
        return float(min(int(match[match.lastindex], (16, 8, 2)[match.lastindex - 1]), 2**53))
    return math.nan


def _nutrient(value: Any, maximum: float) -> float | None:
    if isinstance(value, str):
        value = _js_number(value)
    # type() leaves out booleans. NaN fails the comparison.
    return float(value) if type(value) in (int, float) and 0 <= value <= maximum else None


def _js_round(value: float) -> int:
    whole = math.floor(value)
    return whole + (value - whole >= 0.5)


def _nutrition(nutriments: dict) -> dict:
    calories = _nutrient(nutriments.get("energy-kcal_100g"), 1000)
    if calories is None:
        # energy_100g is always in kJ, whatever the label says.
        kilojoules = _nutrient(nutriments.get("energy-kj_100g"), 4184)
        if kilojoules is None:
            kilojoules = _nutrient(nutriments.get("energy_100g"), 4184)
        if kilojoules is not None:
            calories = _js_round(kilojoules / 4.184 * 10) / 10
    sodium_grams = _nutrient(nutriments.get("sodium_100g"), 100)
    return {
        "calories": calories,
        "protein": _nutrient(nutriments.get("proteins_100g"), 100),
        "carbs": _nutrient(nutriments.get("carbohydrates_100g"), 100),
        "fat": _nutrient(nutriments.get("fat_100g"), 100),
        "fiber": _nutrient(nutriments.get("fiber_100g"), 100),
        "sugar": _nutrient(nutriments.get("sugars_100g"), 100),
        "sodium": None if sodium_grams is None else _js_round(sodium_grams * 1000 * 100) / 100,
    }


def _basis_unit(product: dict) -> str:
    declared = re.sub(f"[{BLANK}]", "", _plain_text(product.get("nutrition_data_per")).lower())
    if declared in ("100g", "100ml"):
        return declared[3:]
    quantity = _plain_text(product.get("product_quantity_unit")).lower()
    if quantity in ("g", "kg"):
        return "g"
    if quantity in ("ml", "l"):
        return "ml"
    return "ml" if _plain_text(product.get("serving_quantity_unit")).lower() in ("ml", "l") else "g"


WRITTEN_UNITS = {"g": ("g", 1), "gram": ("g", 1), "grams": ("g", 1), "กรัม": ("g", 1), "kg": ("g", 1000), "กก": ("g", 1000),
                 "ml": ("ml", 1), "มล": ("ml", 1), "l": ("ml", 1000), "ลิตร": ("ml", 1000)}
WRITTEN = f"({'|'.join(sorted(WRITTEN_UNITS, key=len, reverse=True))})(?![a-zก-๙])"
AMOUNT = r"([0-9]+(?:[.,][0-9]+)?)"
# "4 x 90 g" and "90 g x 4": what somebody opens is one of them.
MULTIPACK = (re.compile(rf"(?:^|[^0-9.,])[0-9]+ ?[x×*] ?{AMOUNT} ?{WRITTEN}"), re.compile(rf"{AMOUNT} ?{WRITTEN} ?[x×*] ?[0-9]"))
# "1 bottle (350 ml)" is the whole package and "0.5 bag (30 g)" half of it. A cup is a measure, so it is not one of these.
PACKAGE_SERVING = re.compile(r"(?:^|[ ,(])([0-9]+(?:\.[0-9]+)?)(?:/([0-9]+))? ?(?:bottle|can|bag|box|pack|package|packet|carton|container|sachet|"
                             r"pouch|tray|bowl|piece|bar|bun|roll|ขวด|กระป๋อง|ถุง|กล่อง|ซอง|ห่อ|ถ้วย|แพ็ค|แพ็ก|ชิ้น)(?![a-z])")
WRITTEN_SIZE = re.compile(rf"{AMOUNT} ?{WRITTEN}")


def _size(value: Any) -> float | None:
    # Records with one gram or less mostly mean something else: "1,000 ml" is read as 1 ml.
    amount = _nutrient(value, 100_000)
    return amount if amount is not None and amount > 1 else None


def _size_unit(declared: Any, amount: float | None, text: str) -> str:
    """The unit of a stored amount. Some records have none and only say "25 g" in words."""
    unit = _plain_text(declared).lower()
    if unit or amount is None:
        return unit
    sizes = ((float(written.replace(",", ".")), *WRITTEN_UNITS[name]) for written, name in WRITTEN_SIZE.findall(text))
    return next((base for number, base, factor in sizes if number * factor == amount), "")


def _sizes(product: dict, unit: str) -> dict:
    """One serving, and what one package holds, in the unit of the nutrition. None when unknown or measured in the other unit."""
    text, serving_text = (_plain_text(product.get(field)).lower() for field in ("quantity", "serving_size"))
    serving, amount = _size(product.get("serving_quantity")), _size(product.get("product_quantity"))
    if _size_unit(product.get("serving_quantity_unit"), serving, serving_text) != unit:
        serving = None
    measured = _size_unit(product.get("product_quantity_unit"), amount, text)
    if multipack := MULTIPACK[0].search(text) or MULTIPACK[1].search(text):
        measured, factor = WRITTEN_UNITS[multipack[2]]
        amount = float(multipack[1].replace(",", ".")) * factor or None
    if amount is not None:
        # 245 ml on the package and a serving of 245 g: whoever entered it meant the same can.
        package = amount if measured == unit or amount == serving else None
    else:
        written = PACKAGE_SERVING.search(serving_text)
        share = float(written[1]) / (int(written[2] or 1) or math.inf) if written else 0
        package = None if not serving or not 0.05 <= share <= 1 else serving if share == 1 else _js_round(serving / share)
    return {"packageSize": package, "servingSize": serving}


def _digits(value: str) -> str:
    return value.replace("/", "").lstrip("0") or "0"


def _safe_image_url(value: Any, barcode: str) -> str | None:
    """safeOpenFoodFactsImageUrl of the app, with what its URL parser accepts and tidies up.

    One known difference: that parser also cleans full-width or invisible letters out of a host. Here they are refused, so
    such a product is saved without its picture.
    """
    if not isinstance(value, str) or len(value) > 500 or not value.isascii():
        return None
    # The parser drops line breaks and tabs, takes \ for / and needs no exact number of slashes.
    text = re.sub(r"[\t\n\r]", "", value.strip("".join(map(chr, range(33)))))
    parts = re.fullmatch(r"(?i:https):[/\\]*(?::?@)?([^/\\?#@:]+)(?::([0-9]*))?([/\\][^?#]*)(\??#?)", text)
    if not parts:
        return None
    host, port, path, empty_end = unquote(parts[1]).lower(), parts[2], parts[3].replace("\\", "/"), parts[4]
    if host not in IMAGE_HOSTS or (port and int(port) != 443):
        return None
    folders: list[str] = []
    for part in path.split("/")[1:-1]:
        dots = re.sub("%2e", ".", part, flags=re.I)
        if dots == "..":
            del folders[-1:]
        elif dots != ".":
            folders.append(part)
    path = "/" + "/".join([*folders, path.split("/")[-1]])
    match = re.fullmatch(r"/images/products/((?:\d{3}/){3}\d{3,5}|\d{8,14})/"
                         r"(?:front(?:_[a-z]{2})?\.\d+\.(?:100|200|400)|\d+\.(?:100|200|400))\.(?:jpg|jpeg|png|webp)",
                         path, re.I | re.A)
    return f"https://{host}{path}{empty_end}" if match and _digits(match[1]) == _digits(barcode) else None


def parse_product(product: Any) -> dict | None:
    """A Thai product with a name, per 100 g or ml. Unknown stays None. Anything else is None as a whole."""
    if not isinstance(product, dict):
        return None
    barcode, countries = _plain_text(product.get("code")), product.get("countries_tags")
    name = next(filter(None, (_plain_text(product.get(f"product_name{suffix}")) for suffix in ("_en", "", "_th"))), None)
    if not BARCODE.fullmatch(barcode) or not isinstance(countries, list) or "en:thailand" not in countries or not name:
        return None
    nutriments, unit = product.get("nutriments"), _basis_unit(product)
    return {
        "barcode": barcode, "name": name, "brand": _plain_text(product.get("brands"), 160) or None,
        "unit": unit, **_sizes(product, unit), "nutrition": _nutrition(nutriments if isinstance(nutriments, dict) else {}),
        "imageUrl": (_safe_image_url(product.get("image_front_small_url"), barcode)
                     or _safe_image_url(product.get("image_small_url"), barcode)),
    }


# --- Documents -------------------------------------------------------------------------------------------------

def read_barcodes(payload: Any) -> list[str] | None:
    """The barcodes of a request that holds nothing else, each once. None when it is not such a request."""
    if not isinstance(payload, dict) or set(payload) != {"barcodes"}:
        return None
    barcodes = payload["barcodes"]
    if (not isinstance(barcodes, list) or not 1 <= len(barcodes) <= MAX_BARCODES
            or not all(isinstance(barcode, str) and BARCODE.fullmatch(barcode) for barcode in barcodes)):
        return None
    return list(dict.fromkeys(barcodes))


def _whole_text(value: str) -> str | None:
    # Firestore refuses text that ends in half an emoji.
    return value.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "ignore") or None


def build_document(barcode: str, product: Any, now: datetime) -> dict | None:
    """What is saved for this barcode, or None when the product is not usable. The store keeps the count of searches."""
    parsed = parse_product(product)
    if parsed is None or _digits(parsed["barcode"]) != _digits(barcode):
        return None
    name, brand = _whole_text(parsed["name"]), _whole_text(parsed["brand"] or "")
    if name is None:
        return None
    modified = product.get("last_modified_t")
    return {
        "schemaVersion": SCHEMA_VERSION, "barcode": barcode, "name": name,
        "names": {language: _whole_text(_plain_text(product.get(field))) for language, field in
                  (("default", "product_name"), ("th", "product_name_th"), ("en", "product_name_en"))},
        **({"brand": brand} if brand else {}), **({"imageUrl": parsed["imageUrl"]} if parsed["imageUrl"] else {}),
        "nutritionBasis": {"amount": 100, "unit": parsed["unit"]}, "nutrition": parsed["nutrition"],
        "packageSize": parsed["packageSize"], "servingSize": parsed["servingSize"],
        "source": "open_food_facts", "licence": "ODbL-1.0", "imageLicence": "CC-BY-SA-3.0",
        "productUrl": f"{ORIGIN}/product/{barcode}",
        "offLastModified": modified if type(modified) is int and 0 < modified < 2**40 else None,
        "fetchedAt": now, "lastSeenAt": now,
    }


class Unavailable(Exception):
    """Open Food Facts gave no usable answer, which says nothing about the product."""

    def __init__(self, reason: str, busy: bool = False):
        super().__init__(reason)
        self.reason, self.busy = reason, busy


def fetch_product(barcode: str, user_agent: str) -> Any:
    """The product as Open Food Facts has it, or None when it says there is none. Raises Unavailable otherwise."""
    deadline, content = time.monotonic() + FETCH_SECONDS, bytearray()
    try:
        # A new client each time, so no cookie is ever sent back.
        with httpx.stream("GET", f"{PRODUCT_API}{barcode}.json?fields={PRODUCT_FIELDS}", follow_redirects=False,
                          headers={"User-Agent": user_agent, "Accept": "application/json"}, timeout=FETCH_SECONDS) as response:
            status = response.status_code
            # 429 is our own limit, and 503 is how they say that everybody together asks too much.
            if status not in (200, 404):
                raise Unavailable(f"HTTP {status}", busy=status in (429, 503))
            for chunk in response.iter_bytes():
                content += chunk
                if len(content) > MAX_RESPONSE_BYTES:
                    raise Unavailable("answer too large")
                if time.monotonic() > deadline:
                    raise Unavailable("timeout")
        answer = json.loads(content)
    except (httpx.HTTPError, ValueError, RecursionError) as error:
        raise Unavailable(type(error).__name__) from None
    # Their own "not found" is a 404 or a 200, and says status 0 both times. A 404 page from anything between us does not.
    if isinstance(answer, dict) and answer.get("status") == 0:
        return None
    if status != 200 or not isinstance(answer, dict) or not isinstance(answer.get("product"), dict):
        raise Unavailable("unexpected answer")
    return answer["product"]


def open_client(settings: OffLibrarySettings, credentials: Any = None) -> Any:
    from google.cloud import firestore
    from google.oauth2.service_account import Credentials

    return firestore.Client(project=settings.service_account["project_id"], database=settings.database,
                            credentials=credentials or Credentials.from_service_account_info(settings.service_account))


class ProductStore:
    """The only code here that talks to Firestore: synchronous calls, each with a real deadline and no retry."""

    def __init__(self, settings: OffLibrarySettings):
        from google.oauth2.service_account import Credentials

        self._settings = settings
        # Parsing the key here lets a damaged one switch the library off before it is announced to the app.
        self._credentials = Credentials.from_service_account_info(settings.service_account)
        self._lock = threading.Lock()
        self._client: Any = None

    def _collection(self) -> Any:
        with self._lock:
            if self._client is None:
                self._client = open_client(self._settings, self._credentials)
            return self._client.collection(self._settings.collection)

    def fetched_at(self, barcodes: list[str], timeout: float) -> dict[str, Any]:
        """When each saved product was fetched. A product that is not saved is left out."""
        collection = self._collection()
        found = self._client.get_all([collection.document(barcode) for barcode in barcodes], ["fetchedAt"],
                                     retry=None, timeout=timeout)
        return {snapshot.id: (snapshot.to_dict() or {}).get("fetchedAt") for snapshot in found if snapshot.exists}

    def count_seen(self, barcodes: list[str], now: datetime, timeout: float) -> None:
        from google.cloud.firestore import Increment

        collection = self._collection()
        batch = self._client.batch()
        for barcode in barcodes:
            batch.update(collection.document(barcode), {"seenCount": Increment(1), "lastSeenAt": now})
        batch.commit(retry=None, timeout=timeout)

    def save(self, barcode: str, document: dict, timeout: float) -> None:
        """Replace everything but the count, which goes up. What the product no longer has is removed."""
        from google.cloud.firestore import DELETE_FIELD, Increment

        gone = {name: DELETE_FIELD for name in ("brand", "imageUrl", "removedFromOff") if name not in document}
        self._collection().document(barcode).set({**gone, **document, "seenCount": Increment(1)}, merge=True,
                                                 retry=None, timeout=timeout)

    def mark_removed(self, barcode: str, now: datetime, timeout: float) -> None:
        self._collection().document(barcode).update({"removedFromOff": True, "fetchedAt": now}, retry=None, timeout=timeout)


class OffLibrary:
    """One per process, shared by every session. It holds counters and barcodes, nothing about users."""

    def __init__(self, settings: OffLibrarySettings, store: Any):
        self._settings = settings
        self._store = store
        self._calls = threading.BoundedSemaphore(WORKING_CALLS)
        self._lock = threading.Lock()
        self._day = ""
        self._fetched_today = 0
        self._fetches: deque[float] = deque()
        self._paused_until = -math.inf
        # Barcodes not to ask for, and until when: being fetched right now, failed, or not usable.
        self._left_alone: dict[str, float] = {}

    def remember(self, barcodes: list[str]) -> None:
        """Save these products, or count that they were found again. Blocks, so it needs a thread of its own. Never fails."""
        if not self._calls.acquire(blocking=False):
            return
        try:
            now = datetime.now(timezone.utc)
            saved = self._store.fetched_at(barcodes, READ_SECONDS)
            fresh = [barcode for barcode in barcodes
                     if isinstance(saved.get(barcode), datetime) and now - saved[barcode] < FRESH]
            if fresh:
                self._store.count_seen(fresh, now, WRITE_SECONDS)
            for barcode in barcodes:
                # Over a limit the rest waits for a later search.
                if barcode not in fresh and self._may_fetch(barcode):
                    self._renew(barcode, barcode in saved)
        except Exception as error:
            _warn_once("saving products", type(error).__name__)
        finally:
            self._calls.release()

    def _may_fetch(self, barcode: str) -> bool:
        """Claims the barcode and a place under the limits."""
        with self._lock:
            now, day = time.monotonic(), datetime.now(ZoneInfo("Asia/Bangkok")).date().isoformat()
            if day != self._day:
                self._day, self._fetched_today = day, 0
            while self._fetches and now - self._fetches[0] >= 60:
                self._fetches.popleft()
            if (now < self._left_alone.get(barcode, -math.inf) or now < self._paused_until
                    or len(self._fetches) >= FETCHES_PER_MINUTE or self._fetched_today >= FETCHES_PER_DAY):
                return False
            self._fetches.append(now)
            self._fetched_today += 1
            # Longer than fetching and saving can take, so no other call fetches it meanwhile. It stays after any trouble.
            self._leave_alone(barcode, now + FAILED_SECONDS)
            return True

    def _leave_alone(self, barcode: str, until: float) -> None:
        self._left_alone.pop(barcode, None)
        self._left_alone[barcode] = until
        while len(self._left_alone) > REMEMBERED_BARCODES:
            del self._left_alone[next(iter(self._left_alone))]

    def _renew(self, barcode: str, is_saved: bool) -> None:
        try:
            product = fetch_product(barcode, self._settings.user_agent)
        except Unavailable as problem:
            _warn_once("fetching a product", problem.reason)
            if problem.busy:
                with self._lock:
                    self._paused_until = time.monotonic() + PAUSE_SECONDS
            return
        now = datetime.now(timezone.utc)
        document = build_document(barcode, product, now)
        if document is not None:
            self._store.save(barcode, document, WRITE_SECONDS)
        elif product is None and is_saved:
            self._store.mark_removed(barcode, now, WRITE_SECONDS)
        else:
            with self._lock:
                self._leave_alone(barcode, time.monotonic() + UNUSABLE_SECONDS)


def open_off_library(settings: OffLibrarySettings) -> OffLibrary | None:
    """None when the library is off, its package is missing, or the service-account key cannot be read."""
    if not settings.enabled:
        return None
    try:
        if find_spec("google.cloud.firestore") is None:
            raise ModuleNotFoundError
        return OffLibrary(settings, ProductStore(settings))
    except Exception as error:
        _warn_once("starting", type(error).__name__)
        return None


# Its limits hold for everybody together. It holds no user data.
shared_off_library = OnePerProcess(open_off_library)
