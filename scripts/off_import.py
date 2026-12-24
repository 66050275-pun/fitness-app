"""Copies the Thai products of Open Food Facts into our Firestore, from Open Food Facts' own data files.

    python scripts/off_import.py full     every product of the full export
    python scripts/off_import.py delta    only what changed since the last run

.github/workflows/off-sync.yml runs it every night. The settings come from the environment: GCP_SERVICE_ACCOUNT_JSON,
OFF_USER_AGENT, and as options FOOD_CACHE_DATABASE, OFF_LIBRARY_COLLECTION and OFF_MAX_DOWNLOAD_GB.
The repository and its logs are public, so this prints counts only, never a product, and keeps no file.
See docs/OPEN_FOOD_FACTS.md.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sys
import time
from typing import Any
import zlib

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.food_cache_settings import read_service_account  # noqa: E402
from backend.off_library import BARCODE, SCHEMA_VERSION, build_document, open_client  # noqa: E402
from backend.off_library_settings import (INDEX_COLLECTION, STATE_COLLECTION, OffLibrarySettings,  # noqa: E402
                                          load_off_library_settings)
from backend.off_search import IMAGE_ORIGIN, INDEX_SCHEMA, META, index_row, pack, part_ids  # noqa: E402

DATA = "https://static.openfoodfacts.org/data/"
FULL_EXPORT = "openfoodfacts-products.jsonl.gz"
DELTA_INDEX = "delta/index.txt"
DELTA_NAME = re.compile(r"openfoodfacts_products_([0-9]{10})_([0-9]{10})\.json\.gz")
STATE = "state"
ATTRIBUTION = "Contains data from Open Food Facts, available under the Open Database License (ODbL)"
THAI = b'"en:thailand"'

MAX_SECONDS = 50 * 60
MAX_DOWNLOAD_GB = 15
CHUNK_BYTES = 1 << 20
# Connection trouble in a row, with nothing received in between, before a download is given up.
MAX_TRIES = 6
FIRESTORE_SECONDS = 120
PAGE = 2000
# Firestore takes 500 writes and 10 MB at once.
BATCH = 400
# A file whose products mostly have no nutrition, or that lost many of our products, is not what we think it is.
# It is then refused as a whole, before anything is written.
MIN_NUTRITION_SHARE = 0.3
MIN_KEPT_SHARE = 0.7
ENOUGH_TO_JUDGE = 200
# Making the full export takes OFF some hours. What changed earlier than this before its newest change is surely in it.
EXPORT_SECONDS = 12 * 3600
OLD_EXPORT_DAYS = 3
# What the run needs to know of a saved product. How often and when users found it is left where it is.
SAVED_FIELDS = ("schemaVersion", "barcode", "name", "names", "brand", "imageUrl", "nutritionBasis", "nutrition", "offLastModified",
                "packageSize", "servingSize", "fetchedAt", "removedFromOff")


class Stop(Exception):
    """Ends the run. The text is ours and safe to print."""


class Limits:
    """How much this run may download, and until when it may work."""

    def __init__(self, gigabytes: int = MAX_DOWNLOAD_GB, seconds: float = MAX_SECONDS):
        self.gigabytes, self.left, self._deadline = gigabytes, gigabytes * 10**9, time.monotonic() + seconds

    def check(self) -> None:
        if time.monotonic() > self._deadline:
            raise Stop("the run took too long")

    def expect(self, size: int) -> None:
        if size > self.left:
            raise Stop(f"the download is {size / 10**9:.1f} GB, over the limit of {self.gigabytes} GB. The repository variable "
                       "OFF_MAX_DOWNLOAD_GB can raise it")
        if size > 0.9 * self.left:
            print(f"::warning::The export is {size / 10**9:.1f} GB, close to the limit of {self.gigabytes} GB. When it grows past "
                  "that, full runs stop until the repository variable OFF_MAX_DOWNLOAD_GB is raised.")

    def use(self, size: int) -> None:
        self.check()
        self.left -= size
        if self.left < 0:
            raise Stop(f"more than {self.gigabytes} GB were downloaded")


@dataclass
class Counts:
    read: int = 0
    kept: int = 0
    written: int = 0
    unchanged: int = 0
    removed: int = 0
    failed: int = 0

    def __str__(self) -> str:
        return ", ".join(f"{name} {value}" for name, value in vars(self).items())


# --- Files of Open Food Facts -----------------------------------------------------------------------------------

def _pieces(client: httpx.Client, name: str, limits: Limits) -> Iterator[bytes]:
    """A file as it arrives. A broken connection goes on where it stopped, unless the file was replaced meanwhile."""
    position, total, etag, tries = 0, None, None, 0
    while total is None or position < total:
        try:
            headers = {"Range": f"bytes={position}-", "If-Range": etag or ""} if position else {}
            with client.stream("GET", DATA + name, headers={**headers, "Accept-Encoding": "identity"}) as response:
                if response.status_code == 429 or response.status_code >= 500:
                    raise httpx.TransportError(f"HTTP {response.status_code}")
                if response.status_code != (206 if position else 200):
                    raise Stop(f"Open Food Facts answered HTTP {response.status_code}")
                if total is None:
                    total, etag = int(response.headers.get("Content-Length", -1)), response.headers.get("ETag")
                    if total < 0:
                        raise Stop("Open Food Facts did not say how large the file is")
                    limits.expect(total)
                for piece in response.iter_raw(CHUNK_BYTES):
                    limits.use(len(piece))
                    position, tries = position + len(piece), 0
                    yield piece
        except httpx.TransportError as error:
            tries += 1
            # Without its ETag a replaced file cannot be told from the first one.
            if tries >= MAX_TRIES or (position and not etag):
                raise Stop(f"the download failed ({type(error).__name__})") from None
            limits.check()
            time.sleep(2**tries)
    if position != total:
        raise Stop("the download has the wrong size")


def read_lines(client: httpx.Client, name: str, limits: Limits) -> Iterator[bytes]:
    """The lines of a gzipped file, unpacked on the way. Nothing is kept on disk."""
    unpacker, rest = zlib.decompressobj(31), b""
    try:
        for piece in _pieces(client, name, limits):
            while piece:
                # A gzip file may be several in a row.
                if unpacker.eof:
                    unpacker = zlib.decompressobj(31)
                lines = (rest + unpacker.decompress(piece)).split(b"\n")
                rest, piece = lines.pop(), unpacker.unused_data
                yield from lines
    except zlib.error:
        raise Stop("the file is damaged") from None
    if not unpacker.eof:
        raise Stop("the file is not complete")
    if rest:
        yield rest


def read_delta_names(client: httpx.Client, limits: Limits) -> list[str]:
    """The files with daily changes that are there now, oldest first."""
    names = [line.strip() for line in b"".join(_pieces(client, DELTA_INDEX, limits)).decode("ascii", "replace").splitlines()]
    # The names become addresses, so nothing but the known form is taken.
    return sorted((name for name in names if DELTA_NAME.fullmatch(name)), key=_delta_times)


def _delta_times(name: str) -> tuple[int, int]:
    """When the first and the last change in this file were made."""
    match = DELTA_NAME.fullmatch(name)
    return int(match[1]), int(match[2])


# --- Records of the data files ----------------------------------------------------------------------------------

UNITS = {"energy-kcal": "kcal", "energy-kj": "kJ", "energy": "kJ", "proteins": "g", "carbohydrates": "g", "fat": "g", "fiber": "g",
         "sugars": "g", "sodium": "g"}


def _table(value: Any) -> dict:
    return value if isinstance(value, dict) else {}


def _front_image(raw: dict, barcode: Any) -> str | None:
    """The address the API gives as image_front_small_url. The picture's language is chosen as there: English first."""
    images = _table(raw.get("images"))
    fronts = _table(_table(images.get("selected")).get("front")) or {
        key.removeprefix("front_"): image for key, image in images.items() if key.startswith("front_")}
    for language in ("en", raw.get("lang"), "th", *fronts):
        image = _table(fronts.get(language)) if isinstance(language, str) else {}
        if re.fullmatch(r"[0-9]+", str(image.get("rev"))) and "200" in _table(image.get("sizes")) and isinstance(barcode, str):
            code = barcode.zfill(13)
            return (f"{IMAGE_ORIGIN}/images/products/{code[:3]}/{code[3:6]}/{code[6:9]}/{code[9:]}/"
                    f"front_{language}.{image['rev']}.200.jpg")
    return None


def as_from_api(raw: dict) -> dict:
    """A record of the data files in the shape of the API, which is what our one parser reads.

    The files hold the database's own records. None of those has picture addresses, and the newer ones have `nutrition` in place
    of `nutriments`. The API still answers with the older fields. This does the same, as checked against it in December 2026.
    """
    product = {**raw, "image_front_small_url": _front_image(raw, raw.get("code"))}
    if isinstance(raw.get("brands"), str):
        product["brands"] = ", ".join(filter(None, map(str.strip, raw["brands"].split(","))))
    if not raw.get("nutriments") and "nutrition" in raw:
        values = _table(_table(raw["nutrition"]).get("aggregated_set"))
        # Values of the prepared food, such as a soup made from a cube, are not those of the product itself.
        sold = values if values.get("preparation") == "as_sold" and values.get("per") in ("100g", "100ml") else {}
        nutrients = _table(sold.get("nutrients"))
        product["nutrition_data_per"] = sold.get("per", "100g")
        product["nutriments"] = {f"{name}_100g": _table(nutrients.get(name)).get("value") for name, unit in UNITS.items()
                                 if _table(nutrients.get(name)).get("unit") == unit}
    else:
        # The older form often says 100g for a drink. How the package is measured decides, and only then the serving.
        measured = raw.get("product_quantity_unit") or raw.get("serving_quantity_unit") or raw.get("nutrition_data_per")
        product["nutrition_data_per"] = "100ml" if measured in ("ml", "l", "100ml") else "100g"
    return product


@dataclass
class Found:
    """What the files say about the products that matter to us, each as it is in the newest file."""
    # None: it is no Thai product with a name any more.
    products: dict[str, dict | None] = field(default_factory=dict)
    modified: dict[str, int | None] = field(default_factory=dict)
    sources: dict[str, str] = field(default_factory=dict)
    judged: int = 0
    with_nutrition: int = 0

    def add(self, raw: Any, source: str, now: datetime) -> None:
        if not isinstance(raw, dict) or not isinstance(raw.get("code"), str) or not BARCODE.fullmatch(raw["code"]):
            return
        product = as_from_api(raw)
        self.judged += 1
        self.with_nutrition += bool(product.get("nutriments"))
        barcode, modified = raw["code"], raw.get("last_modified_t")
        self.products[barcode], self.sources[barcode] = build_document(barcode, product, now), source
        self.modified[barcode] = modified if type(modified) is int else None

    def check(self) -> None:
        if self.judged >= ENOUGH_TO_JUDGE and self.with_nutrition < MIN_NUTRITION_SHARE * self.judged:
            raise Stop("most products have no nutrition. Open Food Facts may have changed its data format")


# --- Firestore --------------------------------------------------------------------------------------------------

def read_all(collection: Any, fields: tuple[str, ...] = ()) -> Iterator[tuple[str, dict]]:
    """Every document of a collection with its ID, one page after the other. With `fields`, only those."""
    last = None
    while True:
        query = (collection.select(fields) if fields else collection).order_by("__name__").limit(PAGE)
        page = list((query.start_after(last) if last else query).stream(timeout=FIRESTORE_SECONDS))
        yield from ((snapshot.id, snapshot.to_dict()) for snapshot in page)
        if len(page) < PAGE:
            return
        last = page[-1]


class Products:
    """The saved products, held here as they are after this run."""

    def __init__(self, client: Any, collection: str, now: datetime, counts: Counts):
        self._client, self._collection, self._now, self._counts = client, client.collection(collection), now, counts
        self.saved: dict[str, dict] = {}
        self._changes: list[tuple[str, dict]] = []

    def load(self) -> None:
        self.saved = dict(read_all(self._collection, SAVED_FIELDS))

    def put(self, document: dict, source: str) -> None:
        from google.cloud.firestore import DELETE_FIELD

        barcode, known = document["barcode"], self.saved.get(document["barcode"])
        if known is not None and self._is_current(known, document):
            self._counts.unchanged += 1
            return
        # When a search last fetched or saw it is not ours to change. A product that no search has seen yet counts as fetched now.
        fields = {name: value for name, value in document.items() if name not in ("fetchedAt", "lastSeenAt")}
        fields |= {"importedAt": self._now, "importSource": source}
        if not (known or {}).get("fetchedAt"):
            fields["fetchedAt"] = self._now
        gone = [name for name in ("brand", "imageUrl", "removedFromOff") if name not in document]
        self._changes.append((barcode, {**dict.fromkeys(gone, DELETE_FIELD), **fields}))
        self.saved[barcode] = {name: value for name, value in {**(known or {}), **fields}.items() if name not in gone}
        self._counts.written += 1

    @staticmethod
    def _is_current(known: dict, document: dict) -> bool:
        ours, theirs = known.get("offLastModified"), document["offLastModified"]
        if ours is None or theirs is None or known.get("schemaVersion") != SCHEMA_VERSION:
            return False
        # A search can have fetched a newer state than the file has.
        return theirs < ours or (theirs == ours and not known.get("removedFromOff"))

    def remove(self, barcode: str, source: str, modified: int | None = None) -> None:
        """Mark it as gone. The rest of the document stays."""
        known = self.saved.get(barcode)
        if known is None or known.get("removedFromOff"):
            return
        if modified is not None and modified < (known.get("offLastModified") or 0):
            return
        fields = {"removedFromOff": True, "importedAt": self._now, "importSource": source,
                  **({"offLastModified": modified} if modified else {})}
        self._changes.append((barcode, fields))
        self.saved[barcode] = {**known, **fields}
        self._counts.removed += 1

    def write(self) -> None:
        """All or an error: what is not saved must not get into the search index either.

        Plain batches in place of Firestore's BulkWriter. That one loses the error when a whole request is refused, for
        example over the daily quota, and then waits for ever.
        """
        for start in range(0, len(self._changes), BATCH):
            batch = self._client.batch()
            for barcode, fields in self._changes[start:start + BATCH]:
                batch.set(self._collection.document(barcode), fields, merge=True)
            try:
                batch.commit(timeout=FIRESTORE_SECONDS)
            except Exception as error:
                self._counts.failed = len(self._changes) - start
                raise Stop(f"{self._counts.failed} of {len(self._changes)} changes could not be saved ({type(error).__name__}). "
                           "Run the workflow again with the same mode") from None
        self._changes = []


def write_index(client: Any, rows: list[list], now: datetime) -> tuple[int, int]:
    """New parts first, then the document that points to them, then the old parts go. A reader never sees half an index."""
    version, texts = pack(rows)
    collection, names = client.collection(INDEX_COLLECTION), part_ids(version, len(texts))
    present = {reference.id for reference in collection.list_documents(timeout=FIRESTORE_SECONDS)}
    for number, (name, text) in enumerate(zip(names, texts)):
        # The version comes from the content, so a part that is there already is the same.
        if name not in present:
            collection.document(name).set({"version": version, "part": number, "rows": text}, timeout=FIRESTORE_SECONDS)
    collection.document(META).set({
        "schemaVersion": INDEX_SCHEMA, "version": version, "builtAt": now, "rows": len(rows), "parts": len(texts),
        "licence": "ODbL-1.0", "source": "Open Food Facts", "attribution": ATTRIBUTION}, timeout=FIRESTORE_SECONDS)
    for name in sorted(present - {META, *names}):
        collection.document(name).delete(timeout=FIRESTORE_SECONDS)
    return len(rows), len(texts)


# --- The two kinds of run ---------------------------------------------------------------------------------------

def read_full(web: httpx.Client, limits: Limits, counts: Counts, now: datetime) -> Found:
    """Every Thai product of the full export."""
    found, source = Found(), f"full {FULL_EXPORT}"
    for line in read_lines(web, FULL_EXPORT, limits):
        counts.read += 1
        # Nearly all of the five million lines end here, unparsed.
        if THAI in line:
            found.add(json.loads(line), source, now)
    found.check()
    if not any(found.products.values()):
        raise Stop("the export has no Thai product")
    return found


def read_deltas(web: httpx.Client, names: list[str], limits: Limits, counts: Counts, now: datetime, after: int) -> Found:
    """The changes in these files that were made after this time."""
    found = Found()
    for name in names:
        for line in read_lines(web, f"delta/{name}", limits):
            counts.read += 1
            # Every record is parsed: one that is no longer Thai does not say so.
            raw = json.loads(line)
            modified = raw.get("last_modified_t") if isinstance(raw, dict) else None
            # The last full export has every older change. Where it has not, the product was deleted since, which no daily file
            # reports, and reading it here would bring it back.
            if type(modified) is int and modified > after:
                found.add(raw, f"delta {name}", now)
    found.check()
    return found


def mark_missing(found: Found, products: Products, settled: int) -> None:
    """What we have and the full export has not is gone, unless it changed after the export was begun."""
    ours = [barcode for barcode, document in products.saved.items() if not document.get("removedFromOff")]
    kept = sum(found.products.get(barcode) is not None for barcode in ours)
    if len(ours) >= ENOUGH_TO_JUDGE and kept < MIN_KEPT_SHARE * len(ours):
        raise Stop("the export has far fewer Thai products than we have. It may not be complete")
    for barcode in ours:
        if barcode not in found.products and (products.saved[barcode].get("offLastModified") or 0) <= settled:
            found.products[barcode], found.sources[barcode] = None, f"full {FULL_EXPORT}"


def run(mode: str, client: Any, web: httpx.Client, settings: OffLibrarySettings, limits: Limits, now: datetime) -> Counts:
    counts = Counts()
    position = client.collection(STATE_COLLECTION).document(STATE)
    state = position.get(timeout=FIRESTORE_SECONDS).to_dict() or {}
    names = read_delta_names(web, limits)
    last, settled = state.get("lastDeltaFile"), state.get("settledUntil") or 0
    # Documents of an older form are all written again, from the full export. The daily files after it have to be read again too.
    if last not in names or state.get("schemaVersion") != SCHEMA_VERSION:
        last = None
    if mode == "delta" and last is None:
        print("The last synced file is not among the daily files any more, the documents have a new form, or there was no run yet. "
              "Running full instead.")
        mode = "full"

    # The products are loaded after the files were read, so that a search which saves one meanwhile is not undone.
    products = Products(client, settings.collection, now, counts)
    if mode == "full":
        found = read_full(web, limits, counts, now)
        newest = max((modified for modified in found.modified.values() if modified), default=0)
        settled = newest - EXPORT_SECONDS
        age = (now.timestamp() - newest) / 86400
        if age > OLD_EXPORT_DAYS:
            print(f"::warning::The full export of Open Food Facts is {age:.0f} days old.")
        products.load()
        mark_missing(found, products, settled)
        # The daily files go on where the export surely ends, or later when they were synced further than that before.
        covered = [name for name in names if _delta_times(name)[1] <= settled]
        last = max(filter(None, (last, *covered[-1:])), key=_delta_times, default=names[0] if names else None)
    else:
        pending = names[names.index(last) + 1:]
        print(f"Daily files to read: {len(pending)}")
        found = read_deltas(web, pending, limits, counts, now, settled)
        products.load()
        last = names[-1]
    print(f"Saved before this run: {len(products.saved)}")

    for barcode, document in found.products.items():
        if document is not None:
            counts.kept += 1
            products.put(document, found.sources[barcode])
        else:
            products.remove(barcode, found.sources[barcode], found.modified.get(barcode))
    limits.check()
    products.write()
    limits.check()
    rows = [row for row in map(index_row, products.saved.values()) if row]
    if not rows:
        raise Stop("there is no product to search")
    print("Search index: {} products in {} parts".format(*write_index(client, rows, now)))
    # Last, so a run that broke off is done again. Doing it twice changes nothing.
    position.set({"schemaVersion": SCHEMA_VERSION, "lastDeltaFile": last, "settledUntil": settled, "lastMode": mode, "finishedAt": datetime.now(timezone.utc)},
                 timeout=FIRESTORE_SECONDS)
    return counts


def read_settings() -> tuple[OffLibrarySettings, int] | None:
    """What the environment says, or None when it is not set up at all."""
    key, agent = os.environ.get("GCP_SERVICE_ACCOUNT_JSON", "").strip(), os.environ.get("OFF_USER_AGENT", "").strip()
    if not key and not agent:
        return None
    if not key or read_service_account({"gcp_service_account": key}) is None:
        raise Stop("GCP_SERVICE_ACCOUNT_JSON must be the JSON key of the service account")
    settings = load_off_library_settings({"OFF_LIBRARY_ENABLED": "true", "gcp_service_account": key})
    if not settings.enabled:
        raise Stop("a setting is missing or not valid: OFF_USER_AGENT, FOOD_CACHE_DATABASE or OFF_LIBRARY_COLLECTION")
    size = os.environ.get("OFF_MAX_DOWNLOAD_GB", "").strip() or str(MAX_DOWNLOAD_GB)
    if not re.fullmatch(r"[1-9][0-9]?", size):
        raise Stop("OFF_MAX_DOWNLOAD_GB must be a whole number from 1 to 99")
    return settings, int(size)


def main(arguments: list[str]) -> int:
    if arguments not in (["full"], ["delta"]):
        print("Usage: python scripts/off_import.py full|delta", file=sys.stderr)
        return 2
    try:
        found = read_settings()
        if found is None:
            text = "the secrets GCP_SERVICE_ACCOUNT_JSON and OFF_USER_AGENT are not set. See docs/OPEN_FOOD_FACTS.md"
            if os.environ.get("GITHUB_EVENT_NAME") == "schedule":
                # Not an error every night for an owner who does not use this.
                print(f"::notice::Nothing was synced: {text}.")
                return 0
            raise Stop(text)
        settings, gigabytes = found
        with httpx.Client(headers={"User-Agent": settings.user_agent}, follow_redirects=True, timeout=60) as web:
            counts = run(arguments[0], open_client(settings), web, settings, Limits(gigabytes), datetime.now(timezone.utc))
    except Stop as stop:
        print(f"::error::Open Food Facts sync stopped: {stop}.")
        return 1
    except Exception as error:
        # The kind only. An error's text can hold a product, an address or the project's name.
        print(f"::error::Open Food Facts sync failed ({type(error).__name__}).")
        return 1
    print(f"Done: {counts}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
