"""Shared library of dish nutrition, found by photo fingerprint in Google Cloud Firestore.

Every public method answers or gives up quietly: a library problem never fails a scan.
Documents describe a dish only. No photo, dish hint, user, session, frame or address is stored.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, replace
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
from .food_embedding import EMBEDDING_MODEL_ID, VIEWS, FoodEmbedder, cosine_distance
from .maxplus import AnalysisError, normalize_model
from .shared import OnePerProcess

SCHEMA_VERSION = 2
PROVIDER = "NutriAI food library"
MACROS = ("calories", "protein", "carbs", "fat")
COOKING_GRAMS = ("estimatedGrams", "rangeMinGrams", "rangeMaxGrams")
LOOKUP_SECONDS = 4
WRITE_SECONDS = 5
# A new dish's views are made while the AI works. Once the answer is out, saving waits this long for the rest.
VIEW_SECONDS = 10
MAKING_SECONDS = 60
# For comparing the extra views with the dishes already saved. The save itself has its own WRITE_SECONDS.
CHECK_SECONDS = 3
# The middle of a photo looks much like all of it, unless it leaves out something important, such as a second dish.
MAX_ZOOM_DISTANCE = 0.10
# A dish can fill six places with its views, so a search asks for more than the three dishes it needs.
SEARCH_LIMIT = 10
OFFERED_DISHES = 3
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
    # The dish the matched document belongs to. Its views share it, and its original holds the counters.
    dish_id: str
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
    extra_vectors: tuple[tuple[str, list[float]], ...] = ()

    # Dishes this session said are wrong, when it asked the AI again because of that.
    turned_down: frozenset[str] = frozenset()

    def with_views(self, made: dict[str, list[float]]) -> WriteBackDraft:
        extra = tuple((view, vector) for view, vector in made.items() if view != VIEWS[0])
        return replace(self, vector=self.vector or made.get(VIEWS[0]), extra_vectors=extra)


class PhotoViews:
    """The fingerprints of one photo, made on a thread of their own while the AI works. Holds numbers, never the photo."""

    def __init__(self, embedder: Any, photo: bytes, wanted: tuple[str, ...]):
        self._made: list[tuple[str, list[float]]] = []
        self._done = threading.Event()
        self._enough = threading.Event()
        if not wanted:
            self._done.set()
            return
        try:
            threading.Thread(target=self._make, args=(embedder, photo, wanted), name="nutriai-food-views", daemon=True).start()
        except RuntimeError:
            # The host has no thread to spare. The scan goes on, and only its dish is not saved.
            self._done.set()

    def _make(self, embedder: Any, photo: bytes, wanted: tuple[str, ...]) -> None:
        try:
            for made in embedder.each_view(photo, MAKING_SECONDS, wanted):
                self._made.append(made)
                if self._enough.is_set():
                    break
        except Exception as error:
            _warn_once("making a fingerprint", type(error).__name__)
        finally:
            self._done.set()

    def take(self, seconds: float) -> dict[str, list[float]]:
        """What is ready within this time. After that no more are made."""
        self._done.wait(seconds)
        self._enough.set()
        return dict(tuple(self._made))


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


def build_document(meal: dict, vector: list[float], language: str, source_model: str, dish_id: str) -> dict:
    """The original view. The others are copies of it with their own view name and fingerprint."""
    grams = meal["servingWeightGrams"]
    nutrition, cooking, rows = _scale_nutrition(meal, 100 / grams)
    return {
        "schemaVersion": SCHEMA_VERSION, "dishId": dish_id, "view": VIEWS[0], "language": language, "embeddingModel": EMBEDDING_MODEL_ID,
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
        version = document["schemaVersion"]
        # Version 1 had one document per dish, so its own id is the dish.
        dish_id = match.doc_id if version == 1 else document["dishId"]
        if (version not in (1, SCHEMA_VERSION) or not isinstance(dish_id, str) or "/" in dish_id
                or document["language"] != language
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
        return LibraryDish(dish_id, meal, source_model, match.distance) if meal["calories"] is not None else None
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

    def new_id(self) -> str:
        return self._collection().document().id

    def add(self, documents: dict[str, dict], timeout: float) -> None:
        """All views of a dish or none of them."""
        from google.cloud.firestore_v1.vector import Vector

        collection = self._collection()
        batch = self._client.batch()
        for doc_id, document in documents.items():
            batch.create(collection.document(doc_id), {**document, "embedding": Vector(document["embedding"])})
        batch.commit(retry=None, timeout=timeout)

    def increment(self, dish_id: str, counter: str, timeout: float) -> bool:
        """False when the dish's original document is gone."""
        from google.api_core.exceptions import NotFound
        from google.cloud.firestore import Increment

        try:
            self._collection().document(dish_id).update({counter: Increment(1)}, retry=None, timeout=timeout)
        except NotFound:
            return False
        return True

    def counts(self, dish_id: str, timeout: float) -> tuple[int, int]:
        snapshot = self._collection().document(dish_id).get(["hitCount", "rejectCount"], retry=None, timeout=timeout)
        return int(snapshot.get("hitCount")), int(snapshot.get("rejectCount"))

    def drop_embeddings(self, dish_id: str, timeout: float) -> None:
        """Take every view of a dish out of the index."""
        from google.cloud.firestore import DELETE_FIELD
        from google.cloud.firestore_v1.base_query import FieldFilter

        deadline = time.monotonic() + timeout
        collection = self._collection()
        views = collection.where(filter=FieldFilter("dishId", "==", dish_id)).select(["dishId"])
        # A version 1 document has no dishId and is the whole dish.
        found = [snapshot.reference for snapshot in views.get(retry=None, timeout=timeout)] or [collection.document(dish_id)]
        batch = self._client.batch()
        for reference in found:
            batch.update(reference, {"embedding": DELETE_FIELD})
        batch.commit(retry=None, timeout=max(0.1, deadline - time.monotonic()))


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
        """Up to three usable dishes within the choice distance, nearest first. Empty means a miss, whatever the reason."""
        def find() -> list[LibraryDish]:
            matches = self._store.nearest(vector, language, SEARCH_LIMIT, self.settings.choice_distance, timeout)
            dishes = [dish for match in matches if (dish := read_document(match, language)) is not None
                      and dish.distance <= self.settings.choice_distance]
            # Several views of one dish are one dish, as near as its nearest view.
            nearest: dict[str, LibraryDish] = {}
            for dish in sorted(dishes, key=lambda dish: dish.distance):
                nearest.setdefault(dish.dish_id, dish)
            return list(nearest.values())[:OFFERED_DISHES]

        return self._quietly("lookup", find, []) if self._within_daily_limit() else []

    def lookup_photo(self, photo: bytes, language: str) -> tuple[list[float] | None, list[LibraryDish]]:
        """For a phone that sent no fingerprint. The vector is returned so a later write-back can reuse it."""
        deadline = time.monotonic() + PHOTO_LOOKUP_SECONDS
        vector = self.fingerprint(photo)
        remaining = min(LOOKUP_SECONDS, deadline - time.monotonic())
        return vector, self.lookup(vector, language, remaining) if vector is not None and remaining > 0 else []

    def make_views(self, photo: bytes, vector: list[float] | None) -> PhotoViews:
        """Start making the fingerprints to save with this photo's dish.

        `vector` is the original's fingerprint when a lookup has made it already. The photo is let go when they are done.
        """
        wanted = (VIEWS[:1] if vector is None else ()) + VIEWS[1:1 + self.settings.extra_views]
        return PhotoViews(self._embedder, photo, wanted)

    def count_hit(self, dish_id: str) -> None:
        self._quietly("counting a hit", lambda: self._store.increment(dish_id, "hitCount", LOOKUP_SECONDS), None)

    def reject(self, dish_id: str) -> None:
        """Enough rejections take a dish out of the index, all its views at once. The documents stay for the owner to review."""
        def work() -> None:
            deadline = time.monotonic() + WRITE_SECONDS
            # Without its original (deleted by hand) a dish has no counters, and no other way out of the index.
            if self._store.increment(dish_id, "rejectCount", WRITE_SECONDS):
                hits, rejects = self._store.counts(dish_id, max(0.1, deadline - time.monotonic()))
                if rejects < 3 or rejects * 3 < hits:
                    return
            self._store.drop_embeddings(dish_id, max(0.1, deadline - time.monotonic()))

        self._quietly("counting a rejection", work, None)

    def write_back(self, meal: dict, draft: WriteBackDraft, source_model: str, *, picked: bool, complete: bool,
                   views: PhotoViews | None = None) -> None:
        """Save a trustworthy AI result for later scans. The caller has already ruled out dish hints."""
        confidence, grams = meal["overallConfidence"], meal["servingWeightGrams"]
        if (not complete or meal["calories"] is None or not grams
                or not (picked or (confidence is not None and confidence >= MIN_CONFIDENCE))):
            return
        if views is not None:
            draft = draft.with_views(views.take(VIEW_SECONDS))
        if draft.vector is None:
            return
        # A phone whose fingerprint disagrees with the photo is broken or forged. Keep it out of the shared library.
        if draft.client_vector is not None and cosine_distance(draft.client_vector, draft.vector) > MAX_VECTOR_DRIFT:
            return

        def work() -> None:
            deadline = time.monotonic() + WRITE_SECONDS
            near = self._store.nearest(draft.vector, draft.language, 1, self.settings.dedupe_distance, WRITE_SECONDS)
            known = next((dish for match in near if (dish := read_document(match, draft.language)) is not None), None)
            if known is None:
                dish_id = self._store.new_id()
                document = build_document(meal, draft.vector, draft.language, source_model, dish_id)
                # Never add an entry that a later lookup would have to ignore.
                if read_document(StoredMatch(dish_id, document, 0.0), draft.language) is not None:
                    documents = {dish_id: document}
                    for view, vector in self._views_to_save(draft):
                        documents[f"{dish_id}-{view}"] = {**document, "view": view, "embedding": vector}
                    self._store.add(documents, WRITE_SECONDS)
            elif not draft.skipped_library:
                # After "Not this dish" the nearest entry is probably the one just turned down: no hit for it.
                self._store.increment(known.dish_id, "hitCount", max(0.1, deadline - time.monotonic()))

        self._quietly("saving a dish", work, None)

    def _views_to_save(self, draft: WriteBackDraft) -> list[tuple[str, list[float]]]:
        """The extra views worth an entry of their own. One that cannot be checked in time is left out."""
        deadline = time.monotonic() + CHECK_SECONDS
        kept: list[tuple[str, list[float]]] = []
        for view, vector in draft.extra_vectors:
            # A round plate seen from above looks the same when it is turned.
            if any(cosine_distance(vector, other) <= self.settings.dedupe_distance
                   for other in (draft.vector, *(saved for _, saved in kept))):
                continue
            # The AI named the dish from the whole photo. A middle that looks different may be another dish.
            if view == "zoom" and cosine_distance(vector, draft.vector) > MAX_ZOOM_DISTANCE:
                continue
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            if self._quietly("checking a view", lambda: self._is_free(vector, draft, remaining), False):
                kept.append((view, vector))
        return kept

    def _is_free(self, vector: list[float], draft: WriteBackDraft, timeout: float) -> bool:
        """Turned around, a dish may look like another saved one. A view there would take that dish's matches.

        A dish the user has just turned down has no such claim: it is probably the wrong name for this very food.
        """
        near = self._store.nearest(vector, draft.language, SEARCH_LIMIT if draft.turned_down else 1,
                                   self.settings.match_distance, timeout)
        return not any((dish := read_document(match, draft.language)) is not None and dish.dish_id not in draft.turned_down
                       for match in near)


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


# Its limits hold for everybody together. It holds no user data.
shared_food_library = OnePerProcess(open_food_library)
