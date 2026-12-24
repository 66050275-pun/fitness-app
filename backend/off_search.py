"""Search in our own copy of the Thai products of Open Food Facts.

scripts/off_import.py packs the saved products into a few large Firestore documents. Every server process reads those once
and then answers from memory. The packing and the reading are both here, so they cannot drift apart.
What somebody searches for is never stored or logged.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime, timezone
import hashlib
import heapq
import json
import logging
import math
import re
import threading
import time
from typing import Any
import unicodedata

from .off_library import BARCODE, BLANK, ORIGIN, _digits, _safe_image_url, open_client
from .off_library_settings import INDEX_COLLECTION, OffLibrarySettings

META = "meta"
# 2 added packageSize and servingSize.
INDEX_SCHEMA = 2
# One product is one list in this order. A name that only repeats `name` is null.
COLUMNS = ("barcode", "name", "nameTh", "nameEn", "brand", "unit", "kcal", "protein", "carbs", "fat", "fiber", "sugar",
           "sodium", "imagePath", "packageSize", "servingSize")
NUTRIENTS = ("calories", "protein", "carbs", "fat", "fiber", "sugar", "sodium")
IMAGE_ORIGIN = "https://images.openfoodfacts.org"
# A Firestore document holds at most 1 MiB.
PART_BYTES = 890_000
MAX_RESULTS = 15
QUERY_LENGTH = (2, 120)
# From this length on, a text may also match across the spaces of a name: Thai is typed without them.
JOINED_LENGTH = 4
# How often a loaded index is compared with the stored one, and how soon to look again when there is none to use.
CHECK_SECONDS = 6 * 3600
RETRY_SECONDS = 15 * 60
READ_SECONDS = 30
logger = logging.getLogger(__name__)


# --- The packed index -------------------------------------------------------------------------------------------

def _short(value: Any) -> float | int | None:
    if type(value) not in (int, float) or not math.isfinite(value):
        return None
    value = round(value, 2)
    return int(value) if value == int(value) else value


def index_row(document: dict) -> list | None:
    """A saved product as one row, or None when search leaves it out: it is gone, or its calories are not known."""
    nutrition = document.get("nutrition") or {}
    if document.get("removedFromOff") or nutrition.get("calories") is None:
        return None
    name, names = document["name"], document.get("names") or {}
    # The main name can be the Thai one without being marked as Thai.
    thai, english = names.get("th") or names.get("default"), names.get("en")
    return [document["barcode"], name, None if thai == name else thai, None if english == name else english,
            document.get("brand"), document["nutritionBasis"]["unit"], *(_short(nutrition.get(key)) for key in NUTRIENTS),
            (document.get("imageUrl") or "").removeprefix(IMAGE_ORIGIN) or None,
            _short(document.get("packageSize")), _short(document.get("servingSize"))]


def pack(rows: Iterable[list]) -> tuple[str, list[str]]:
    """The version of these rows, which depends on nothing else, and their text cut into parts that fit a document."""
    lines = [json.dumps(row, ensure_ascii=False, separators=(",", ":")) for row in sorted(rows, key=lambda row: row[0])]
    parts: list[list[str]] = [[]]
    size = 0
    for line in lines:
        length = len(line.encode()) + 1
        if parts[-1] and size + length > PART_BYTES:
            parts.append([])
            size = 0
        parts[-1].append(line)
        size += length
    texts = [f"[{','.join(part)}]" for part in parts]
    return hashlib.sha256("\n".join([str(INDEX_SCHEMA), *texts]).encode()).hexdigest()[:16], texts


def part_ids(version: str, count: int) -> list[str]:
    """The version is in the name, so a new index is written next to the old one and never over it."""
    return [f"part-{number:03d}-{version}" for number in range(count)]


# --- Searching --------------------------------------------------------------------------------------------------

THAI_DIGITS = str.maketrans("๐๑๒๓๔๕๖๗๘๙", "0123456789")
# Letters, digits and Thai vowel and tone marks belong to a word. Python's \w leaves out the marks.
BETWEEN_WORDS = re.compile(r"(?:[^\w\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]|_)+")
APOSTROPHES = re.compile("['\u2018\u2019\u02bc`\u00b4]")


def normalize(text: str) -> str:
    """Lower case, one form per letter, no Latin accents, and single spaces between words, as in the app's own search."""
    text = re.sub("[\u0300-\u036f]", "", unicodedata.normalize("NFKD", APOSTROPHES.sub("", text)))
    # The two parts of the vowel am, with a tone mark typed between them or before them.
    text = re.sub("\u0e4d([\u0e48-\u0e4b])", "\\1\u0e4d", text)
    return BETWEEN_WORDS.sub(" ", unicodedata.normalize("NFC", text).lower().translate(THAI_DIGITS)).strip()


def read_query(payload: Any) -> str | None:
    """The search text of a request that holds nothing else. None when it is not such a request."""
    if not isinstance(payload, dict) or set(payload) != {"query"}:
        return None
    query = payload["query"]
    if not isinstance(query, str):
        return None

    def length(text: str) -> int:
        # As the page counts: an emoji is two.
        return len(text.encode("utf-16-le", "surrogatepass")) // 2

    shortest, longest = QUERY_LENGTH
    return query if length(query) <= longest and length(query.strip(BLANK)) >= shortest else None


def _is_row(row: Any) -> bool:
    return (isinstance(row, list) and len(row) == len(COLUMNS) and isinstance(row[0], str) and bool(BARCODE.fullmatch(row[0]))
            and isinstance(row[1], str) and bool(row[1]) and row[5] in ("g", "ml") and type(row[6]) in (int, float))


def _food(row: list, retrieved_at: str) -> dict:
    """The product in the form of the app's FoodDefinition. foodFromCopy in src/services/thaiFoodService.ts checks it and adds the
    portions, by the same rule as for a product that comes straight from Open Food Facts."""
    barcode, name, thai, english, brand, unit = row[:6]
    aliases = [alias for alias in (thai, english) if alias]
    path = row[13]
    image = _safe_image_url(path if not path or path.startswith("https:") else IMAGE_ORIGIN + path, barcode)
    return {
        "id": f"off_{barcode}", "name": name,
        **({"searchAliases": aliases} if aliases else {}), **({"brand": brand} if brand else {}),
        **({"previewImageUrl": image} if image else {}),
        "barcode": barcode, "category": "Packaged Foods", "source": "database", "calorieSource": "database",
        "dataProvenance": {"provider": "open_food_facts", "url": f"{ORIGIN}/product/{barcode}", "license": "ODbL-1.0",
                           "retrievedAt": retrieved_at},
        "nutritionBasis": {"amount": 100, "unit": unit},
        "nutrition": {**dict(zip(NUTRIENTS, row[6:13])), "calorieSource": "database"},
        "packageSize": row[14], "servingSize": row[15],
        "icon": "water_drop" if unit == "ml" else "nutrition", "createdAt": retrieved_at, "updatedAt": retrieved_at,
    }


class SearchIndex:
    """All rows of one version, ready to search. Never changed once made."""

    def __init__(self, version: str, built_at: str, rows: list[list]):
        self.version, self.built_at = version, built_at
        self._products = []
        for row in rows:
            names = [normalize(name) for name in row[1:4] if name]
            # Every word in it stands between spaces, and nothing can match across two fields.
            searched = " " + " | ".join([*names, normalize(row[4] or "")]) + " "
            self._products.append((row, names, searched, searched.replace(" ", "")))

    def __len__(self) -> int:
        return len(self._products)

    def redated(self, built_at: str) -> SearchIndex:
        copy = object.__new__(SearchIndex)
        copy.version, copy.built_at, copy._products = self.version, built_at, self._products
        return copy

    def search(self, query: str) -> list[dict]:
        """The exact barcode first, then names that start with the text, then whole words, beginnings of words, any place."""
        text = normalize(query)
        words = text.split()
        if not words:
            return []
        joined = "".join(words)
        barcode = _digits(joined) if BARCODE.fullmatch(joined) else None

        def matches():
            for position, (row, names, searched, unspaced) in enumerate(self._products):
                if barcode is not None and _digits(row[0]) == barcode:
                    rank = 0
                elif not all(word in searched for word in words):
                    if len(joined) < JOINED_LENGTH or joined not in unspaced:
                        continue
                    rank = 6
                elif any(name.startswith(text) for name in names):
                    rank = 1
                # The text as it is, before the same words in another order: "S&P" is two very common beginnings.
                elif f" {text} " in searched:
                    rank = 2
                elif f" {text}" in searched:
                    rank = 3
                else:
                    rank = 4 if all(f" {word}" in searched for word in words) else 5
                yield rank, len(row[1]), position

        return [_food(self._products[position][0], self.built_at)
                for _, _, position in heapq.nsmallest(MAX_RESULTS, matches())]


# --- Loading ----------------------------------------------------------------------------------------------------

class IndexStore:
    """Reads the packed index from Firestore: synchronous calls with a real deadline."""

    def __init__(self, settings: OffLibrarySettings):
        self._settings = settings
        self._client: Any = None

    def _read(self, ids: list[str]) -> dict[str, dict]:
        if self._client is None:
            self._client = open_client(self._settings)
        collection = self._client.collection(INDEX_COLLECTION)
        found = self._client.get_all([collection.document(name) for name in ids], timeout=READ_SECONDS)
        return {snapshot.id: snapshot.to_dict() for snapshot in found if snapshot.exists}

    def meta(self) -> dict | None:
        return self._read([META]).get(META)

    def parts(self, ids: list[str]) -> dict[str, dict]:
        return self._read(ids)


def _built_at(meta: dict) -> str:
    return meta["builtAt"].astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class OffSearch:
    """One per process, shared by every session. It holds public product data only."""

    def __init__(self, store: Any):
        self._store = store
        self._lock = threading.Lock()
        self._index: SearchIndex | None = None
        self._next_check = -math.inf
        self._loading = False

    @property
    def built_at(self) -> str | None:
        """The date of our copy, or None while there is none to search. Never waits: any reading happens on a thread."""
        self._check_when_due()
        index = self._index
        return index.built_at if index else None

    def search(self, query: str) -> dict | None:
        index = self._index
        return {"kind": "off_products", "builtAt": index.built_at, "products": index.search(query)} if index else None

    def _check_when_due(self) -> None:
        with self._lock:
            if self._loading or time.monotonic() < self._next_check:
                return
            self._loading = True
        try:
            threading.Thread(target=self.check, name="nutriai-off-search", daemon=True).start()
        except RuntimeError:
            # The host has no thread to spare.
            with self._lock:
                self._loading, self._next_check = False, time.monotonic() + RETRY_SECONDS

    def check(self) -> None:
        """Load the stored index if it is another one. Trouble keeps the one in use; a deleted index is no longer used."""
        index, wait = self._index, RETRY_SECONDS
        try:
            index = self._load(index)
            if index is not None:
                wait = CHECK_SECONDS
        except Exception as error:
            logger.warning("Open Food Facts search: loading the index failed (%s)", type(error).__name__)
        with self._lock:
            self._index, self._loading, self._next_check = index, False, time.monotonic() + wait

    def _load(self, current: SearchIndex | None) -> SearchIndex | None:
        # A second look, because an import may have replaced the parts between the two reads.
        for _ in range(2):
            meta = self._store.meta()
            if meta is None or meta.get("schemaVersion") != INDEX_SCHEMA or not meta.get("rows"):
                return None
            if current is not None and current.version == meta["version"]:
                return current.redated(_built_at(meta))
            ids = part_ids(meta["version"], meta["parts"])
            parts = self._store.parts(ids)
            if all(name in parts for name in ids):
                rows = [row for name in ids for row in json.loads(parts[name]["rows"])]
                if len(rows) != meta["rows"]:
                    raise ValueError("incomplete index")
                return SearchIndex(meta["version"], _built_at(meta), [row for row in rows if _is_row(row)])
        raise LookupError("missing parts")


def open_off_search(settings: OffLibrarySettings) -> OffSearch:
    """For settings whose library is on. Until the import has run once there is simply nothing to search."""
    return OffSearch(IndexStore(settings))
