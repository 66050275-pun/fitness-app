"""Shared library of dish nutrition, found by photo fingerprint in Google Cloud Firestore.

Every public method answers or gives up quietly: a library problem never fails a scan.
Documents describe a dish only. No photo, dish hint, user, session, frame or address is stored.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from functools import lru_cache
from importlib.util import find_spec
import logging
import math
import re
import threading
import time
from typing import Any
from zoneinfo import ZoneInfo

from .food_analysis import validate_food_result
from .food_cache_settings import FoodCacheSettings
from .food_embedding import EMBEDDING_MODEL_ID, FoodEmbedder, cosine_distance
from .maxplus import AnalysisError, normalize_model

SCHEMA_VERSION = 1
PROVIDER = "NutriAI food library"
MACROS = ("calories", "protein", "carbs", "fat")
COOKING_GRAMS = ("estimatedGrams", "rangeMinGrams", "rangeMaxGrams")
LOOKUP_SECONDS = 4
WRITE_SECONDS = 5
# Scanning one photo: up to 3 s for its fingerprint, then the lookup, within 5.5 s together.
PHOTO_LOOKUP_SECONDS = 5.5
FINGERPRINT_SECONDS = 3
MIN_CONFIDENCE = 0.65
MAX_VECTOR_DRIFT = 0.02
# Photos the server may search at once. An open photo takes tens of MB, and the hosts are small.
PHOTO_SLOTS = 2
logger = logging.getLogger(__name__)


@lru_cache(maxsize=64)
def _warn_once(action: str, reason: str) -> None:
    # The error's type is enough to spot a missing index or role. Its text could hold request data.
    logger.warning("Food library: %s failed (%s)", action, reason)


@dataclass(frozen=True)
class StoredMatch:
    doc_id: str
    document: dict
    distance: float


@dataclass(frozen=True)
class LibraryDish:
    doc_id: str
    meal: dict
    source_model: str
    distance: float


@dataclass(frozen=True)
class WriteBackDraft:
    """What outlives the photo until an AI result can be saved: its fingerprints, never the photo."""

    language: str
    vector: list[float] | None
    client_vector: list[float] | None
    skipped_library: bool


def _scale(value: Any, factor: float) -> float | None:
    if value is None:
        return None
    if type(value) not in (int, float):
        raise ValueError("Not a number")
    return value * factor


def _scale_nutrition(source: dict, factor: float) -> tuple[dict, dict | None, dict | None]:
    """Macros, cooking fat and nutrient rows by one factor. Unknown stays unknown."""
    cooking = source["cookingFat"]
    if cooking is not None:
        cooking = {**cooking, **{name: _scale(cooking.get(name), factor) for name in COOKING_GRAMS}}
    rows = source["micronutrients"]
    if rows is not None:
        rows = {category: [{**row, "amount": _scale(row.get("amount"), factor)} for row in items]
                for category, items in rows.items()}
    return {name: _scale(source[name], factor) for name in MACROS}, cooking, rows


def build_document(meal: dict, vector: list[float], language: str, source_model: str) -> dict:
    grams = meal["servingWeightGrams"]
    nutrition, cooking, rows = _scale_nutrition(meal, 100 / grams)
    return {
        "schemaVersion": SCHEMA_VERSION, "language": language, "embeddingModel": EMBEDDING_MODEL_ID,
        "foodName": meal["foodName"], "servingDescription": meal["servingDescription"], "referenceGrams": grams,
        "nutritionPer100g": nutrition, "micronutrientsPer100g": rows, "cookingFatPer100g": cooking,
        "ingredients": meal["ingredients"], "warnings": meal["warnings"], "sourceModel": source_model,
        "createdAt": datetime.now(timezone.utc), "hitCount": 0, "rejectCount": 0, "embedding": vector,
    }


def _tidy(value: Any) -> Any:
    # 612 kcal scaled to 100 g and back must read 612, not 612.0000000000001.
    if isinstance(value, float):
        return float(f"{value:.7g}")
    if isinstance(value, dict):
        return {name: _tidy(item) for name, item in value.items()}
    return [_tidy(item) for item in value] if isinstance(value, list) else value


def read_document(match: StoredMatch, language: str) -> LibraryDish | None:
    """Stored values pass the same checks as an AI answer. A document that fails them is ignored."""
    document = match.document
    try:
        if (document["schemaVersion"] != SCHEMA_VERSION or document["language"] != language
                or document["embeddingModel"] != EMBEDDING_MODEL_ID or not math.isfinite(match.distance)):
            return None
        grams, source_model = document["referenceGrams"], normalize_model(document["sourceModel"])
        if type(grams) not in (int, float) or not 0 < grams <= 10_000:
            return None
        stored = {**{name: document["nutritionPer100g"][name] for name in MACROS},
                  "cookingFat": document["cookingFatPer100g"], "micronutrients": document["micronutrientsPer100g"]}
        nutrition, cooking, rows = _scale_nutrition(stored, grams / 100)
        meal = validate_food_result({
            "foodName": document["foodName"], "servingDescription": document["servingDescription"],
            "servingWeightGrams": grams, **_tidy(nutrition), "cookingFat": _tidy(cooking), "micronutrients": _tidy(rows),
            "ingredients": document["ingredients"], "warnings": document["warnings"], "overallConfidence": None,
        })
        return LibraryDish(match.doc_id, meal, source_model, match.distance) if meal["calories"] is not None else None
    except (AnalysisError, KeyError, TypeError, ValueError, AttributeError, OverflowError):
        return None


class FirestoreStore:
    """The only code that talks to Firestore: synchronous calls, each with a real deadline and no retry."""

    def __init__(self, settings: FoodCacheSettings):
        from google.oauth2.service_account import Credentials

        self._settings = settings
        # Parsing the key here lets a damaged one switch the library off before anything is promised to a phone.
        self._credentials = Credentials.from_service_account_info(settings.service_account)
        self._lock = threading.Lock()
        self._client: Any = None

    def _collection(self) -> Any:
        with self._lock:
            if self._client is None:
                from google.cloud import firestore

                self._client = firestore.Client(project=self._settings.service_account["project_id"],
                                                credentials=self._credentials, database=self._settings.database)
            return self._client.collection(self._settings.collection)

    def warm(self) -> None:
        self._collection()

    def nearest(self, vector: list[float], language: str, limit: int, within: float, timeout: float) -> list[StoredMatch]:
        from google.cloud.firestore_v1.base_query import FieldFilter
        from google.cloud.firestore_v1.base_vector_query import DistanceMeasure
        from google.cloud.firestore_v1.vector import Vector

        query = (self._collection().where(filter=FieldFilter("language", "==", language))
                 .where(filter=FieldFilter("embeddingModel", "==", EMBEDDING_MODEL_ID))
                 .find_nearest(vector_field="embedding", query_vector=Vector(vector),
                               distance_measure=DistanceMeasure.COSINE, limit=limit,
                               distance_result_field="distance", distance_threshold=within))
        found = []
        for snapshot in query.get(retry=None, timeout=timeout):
            document = snapshot.to_dict() or {}
            document.pop("embedding", None)
            found.append(StoredMatch(snapshot.id, document, float(document.pop("distance"))))
        return found

    def add(self, document: dict, timeout: float) -> None:
        from google.cloud.firestore_v1.vector import Vector

        self._collection().document().create({**document, "embedding": Vector(document["embedding"])},
                                             retry=None, timeout=timeout)

    def increment(self, doc_id: str, counter: str, timeout: float) -> None:
        from google.cloud.firestore import Increment

        self._collection().document(doc_id).update({counter: Increment(1)}, retry=None, timeout=timeout)

    def counts(self, doc_id: str, timeout: float) -> tuple[int, int]:
        snapshot = self._collection().document(doc_id).get(["hitCount", "rejectCount"], retry=None, timeout=timeout)
        return int(snapshot.get("hitCount")), int(snapshot.get("rejectCount"))

    def drop_embedding(self, doc_id: str, timeout: float) -> None:
        from google.cloud.firestore import DELETE_FIELD

        self._collection().document(doc_id).update({"embedding": DELETE_FIELD}, retry=None, timeout=timeout)


class FoodLibrary:
    """One per process, shared by every session. All methods block, so scans call them off the event loop."""

    def __init__(self, settings: FoodCacheSettings, store: Any, embedder: Any):
        self.settings = settings
        self._store = store
        self._embedder = embedder
        self._lock = threading.Lock()
        self._day = ""
        self._lookups = 0
        self.photo_slots = threading.BoundedSemaphore(PHOTO_SLOTS)

    def warm(self) -> None:
        """Load the model and the Firestore client in the background, before the first photo needs them."""
        self._embedder.warm()
        threading.Thread(target=self._quietly, args=("connecting", self._store.warm, None),
                         name="nutriai-food-library", daemon=True).start()

    def _quietly(self, action: str, work: Callable[[], Any], otherwise: Any) -> Any:
        try:
            return work()
        except Exception as error:
            _warn_once(action, type(error).__name__)
            return otherwise

    def _within_daily_limit(self) -> bool:
        with self._lock:
            day = datetime.now(ZoneInfo("Asia/Bangkok")).date().isoformat()
            if day != self._day:
                self._day, self._lookups = day, 0
            if self._lookups >= self.settings.daily_lookup_limit:
                return False
            self._lookups += 1
            return True

    def fingerprint(self, photo: bytes, timeout: float = FINGERPRINT_SECONDS) -> list[float] | None:
        return self._quietly("making a fingerprint", lambda: self._embedder.embed(photo, timeout), None)

    def lookup(self, vector: list[float], language: str, timeout: float = LOOKUP_SECONDS) -> list[LibraryDish]:
        """Usable dishes within the choice distance, nearest first. Empty means a miss, whatever the reason."""
        def find() -> list[LibraryDish]:
            matches = self._store.nearest(vector, language, 3, self.settings.choice_distance, timeout)
            dishes = [dish for match in matches if (dish := read_document(match, language)) is not None
                      and dish.distance <= self.settings.choice_distance]
            return sorted(dishes, key=lambda dish: dish.distance)

        return self._quietly("lookup", find, []) if self._within_daily_limit() else []

    def lookup_photo(self, photo: bytes, language: str) -> tuple[list[float] | None, list[LibraryDish]]:
        """For a phone that sent no fingerprint. The vector is returned so a later write-back can reuse it."""
        deadline = time.monotonic() + PHOTO_LOOKUP_SECONDS
        vector = self.fingerprint(photo)
        remaining = min(LOOKUP_SECONDS, deadline - time.monotonic())
        return vector, self.lookup(vector, language, remaining) if vector is not None and remaining > 0 else []

    def count_hit(self, doc_id: str) -> None:
        self._quietly("counting a hit", lambda: self._store.increment(doc_id, "hitCount", LOOKUP_SECONDS), None)

    def reject(self, doc_id: str) -> None:
        """Enough rejections take a dish out of the index. The document itself stays for the owner to review."""
        def work() -> None:
            deadline = time.monotonic() + WRITE_SECONDS
            self._store.increment(doc_id, "rejectCount", WRITE_SECONDS)
            hits, rejects = self._store.counts(doc_id, max(0.1, deadline - time.monotonic()))
            if rejects >= 3 and rejects * 3 >= hits:
                self._store.drop_embedding(doc_id, max(0.1, deadline - time.monotonic()))

        self._quietly("counting a rejection", work, None)

    def write_back(self, meal: dict, draft: WriteBackDraft, source_model: str, *, picked: bool, complete: bool) -> None:
        """Save a trustworthy AI result for later scans. The caller has already ruled out dish hints."""
        confidence, grams = meal["overallConfidence"], meal["servingWeightGrams"]
        if (not complete or draft.vector is None or meal["calories"] is None or not grams
                or not (picked or (confidence is not None and confidence >= MIN_CONFIDENCE))):
            return
        # A phone whose fingerprint disagrees with the photo is broken or forged. Keep it out of the shared library.
        if draft.client_vector is not None and cosine_distance(draft.client_vector, draft.vector) > MAX_VECTOR_DRIFT:
            return

        def work() -> None:
            deadline = time.monotonic() + WRITE_SECONDS
            nearest = self._store.nearest(draft.vector, draft.language, 1, self.settings.dedupe_distance, WRITE_SECONDS)
            remaining = max(0.1, deadline - time.monotonic())
            if not any(read_document(match, draft.language) for match in nearest):
                document = build_document(meal, draft.vector, draft.language, source_model)
                # Never add an entry that a later lookup would have to ignore.
                if read_document(StoredMatch("", document, 0.0), draft.language) is not None:
                    self._store.add(document, remaining)
            elif not draft.skipped_library:
                # After "Not this dish" the nearest entry is probably the one just turned down: no hit for it.
                self._store.increment(nearest[0].doc_id, "hitCount", remaining)

        self._quietly("saving a dish", work, None)


def distinct_dishes(dishes: list[LibraryDish]) -> list[LibraryDish]:
    """Choices are nearest first, so the first entry of each name is the one to keep."""
    by_name: dict[str, LibraryDish] = {}
    for dish in dishes:
        by_name.setdefault(re.sub(r"\s+", " ", dish.meal["foodName"]).strip().casefold(), dish)
    return list(by_name.values())


def open_food_library(settings: FoodCacheSettings) -> FoodLibrary | None:
    """None when the library is off, its packages are missing, or the service-account key cannot be read."""
    if not settings.enabled:
        return None
    try:
        if any(find_spec(name) is None for name in ("google.cloud.firestore", "onnxruntime", "numpy")):
            raise ModuleNotFoundError
        library = FoodLibrary(settings, FirestoreStore(settings), FoodEmbedder())
        library.warm()
        return library
    except Exception as error:
        _warn_once("starting", type(error).__name__)
        return None
