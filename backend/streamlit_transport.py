"""Session-scoped Streamlit RPC for food analysis, following Subject AI's bridge pattern.

No second network listener, credential fallback in the browser, image files or shared user-data cache.
"""

from __future__ import annotations

import asyncio
import base64
from collections import deque
from collections.abc import Callable
from copy import deepcopy
from dataclasses import dataclass
from datetime import datetime
from functools import partial
import hmac
import math
import re
import threading
import time
import uuid
from zoneinfo import ZoneInfo
from typing import Any

from .food_analysis import validate_food_result
from .food_cache import PROVIDER, FoodLibrary, LibraryDish, PhotoViews, WriteBackDraft, distinct_dishes
from .food_embedding import EMBEDDING_MODEL_ID, centre_is_most_of, clean_vector
from .maxplus import MAX_IMAGE_BYTES, AnalysisError, prepare_server_photo
from .food_scan_pipeline import (MISSING_NUTRIENTS_WARNING, TOTAL_BATCHES, analyze_food_in_batches, complete_food_in_batches,
                                 run_nutrient_batches)
from .nutrients import complete_micronutrients
from .off_library import OffLibrary, read_barcodes
from .off_search import OffSearch, read_query
from .settings import AnalysisSettings

ID = re.compile(r"[a-zA-Z0-9-]{1,80}")
SESSION_ITEM_SECONDS = 1200
# A failed run can be repeated for free, but not in a burst: each one is up to six AI requests.
RUN_SPACING_SECONDS = 5
MAX_COUNTED_DISHES = 512
PHOTO_SLOT_SECONDS = 1
OFF_PRODUCTS_SPACING_SECONDS = 5
OFF_SEARCH_SPACING_SECONDS = 1
# The page waits for the confirmation of its latest requests only.
CONFIRMED_REQUESTS = 64
SIDE_MISMATCH_WARNING = {
    "en": "The side photo seems to show a different dish, so the portion was judged from the first photo only.",
    "th": "รูปด้านข้างดูเหมือนเป็นคนละจาน จึงกะปริมาณจากรูปแรกอย่างเดียว",
}
# The bridge has the same limit: the longest base64 text of a photo that prepare_server_photo accepts.
MAX_PHOTO_TEXT = ((MAX_IMAGE_BYTES + 2) // 3) * 4


async def _within(seconds: float, work: Callable, *args: Any) -> Any:
    """Library work in a thread, or None when it is slow or fails: neither may end a scan."""
    try:
        return await asyncio.wait_for(asyncio.to_thread(work, *args), seconds)
    except Exception:
        return None


async def _take_slot(slots: threading.Semaphore, seconds: float) -> bool:
    """Wait for a free slot without holding up a cancel. Nothing is awaited once it is taken, so none gets lost."""
    deadline = time.monotonic() + seconds
    while not slots.acquire(blocking=False):
        if time.monotonic() >= deadline:
            return False
        await asyncio.sleep(0.05)
    return True


class ScanBudget:
    """Process-wide owner-key request budget. Stores counters only, never session IDs or user data."""

    def __init__(self):
        self.lock = threading.Lock()
        self.day = ""
        self.count = 0
        self.active = 0

    def reserve(self, limit: int, count_scan: bool = True) -> None:
        with self.lock:
            day = datetime.now(ZoneInfo("Asia/Bangkok")).date().isoformat()
            if day != self.day:
                self.day, self.count = day, 0
            if count_scan and self.count >= limit:
                raise AnalysisError("daily_limit_reached")
            if self.active >= 4:
                raise AnalysisError("service_busy")
            if count_scan:
                self.count += 1
            self.active += 1

    def release(self):
        with self.lock:
            self.active = max(0, self.active - 1)


@dataclass
class Job:
    frame: str
    cancelled: bool = False
    loop: Any = None
    task: Any = None

    def cancel(self):
        self.cancelled = True
        if self.loop is not None and self.task is not None and not self.loop.is_closed():
            try:
                self.loop.call_soon_threadsafe(self.task.cancel)
            except RuntimeError:
                pass


@dataclass
class PendingChoice:
    frame: str
    config_version: str
    created_at: float
    # Each has a "meal" and a "reason". A stored library dish is under "dish" as well.
    candidates: list[dict]
    # For saving an AI candidate the user picks. Both hold fingerprints, never the photo.
    draft: WriteBackDraft | None = None
    views: PhotoViews | None = None
    # The candidates' portions were judged from a side photo as well.
    from_both_sides: bool = False
    side_mismatch: bool = False
    last_run: float = -math.inf


@dataclass
class UnfinishedMeal:
    """An AI result that was sent with nutrients missing. It gets one run for those."""
    frame: str
    config_version: str
    created_at: float
    meal: dict
    missing: list[int]
    language: str
    last_run: float = -math.inf


@dataclass
class LibraryToken:
    frame: str
    created_at: float
    dish_id: str


def _public_choices(token: str, question: str, candidates: list[dict]) -> dict:
    return {"kind": "food_choices", "selectionToken": token, "question": question,
            "candidates": [{"id": f"option-{index + 1}", "name": item["meal"]["foodName"],
                            "description": item["meal"]["servingDescription"],
                            "confidence": item["meal"]["overallConfidence"], "reason": item["reason"]}
                           for index, item in enumerate(candidates)]}


class BrowserSession:
    def __init__(self):
        self.lock = threading.RLock()
        self.frame: str | None = None
        self.jobs: dict[str, Job] = {}
        self.seen: set[str] = set()
        self.seen_order: deque[str] = deque()
        self.events: deque[dict] = deque()
        self.sequence = 0
        self.last_nonce: str | None = None
        self.attempts: deque[float] = deque()
        self.last_attempt = 0.0
        self.choices: dict[str, PendingChoice] = {}
        self.unfinished: dict[str, UnfinishedMeal] = {}
        self.lookups: deque[float] = deque()
        self.library_tokens: dict[str, LibraryToken] = {}
        # Dishes this session has counted as a hit, and as a rejection. A new frame does not clear them.
        self.hits_counted: set[str] = set()
        self.rejects_counted: set[str] = set()
        self.last_off_products = -math.inf
        self.last_off_search = -math.inf

    def _prune_expired(self):
        now = time.monotonic()
        for held in (self.choices, self.unfinished, self.library_tokens):
            for token in list(held):
                if now - held[token].created_at > SESSION_ITEM_SECONDS:
                    del held[token]

    def _hold_choice(self, token: str, job: Job, choice: PendingChoice) -> bool:
        with self.lock:
            if job.cancelled or job.frame != self.frame:
                return False
            self._prune_expired()
            if len(self.choices) >= 5:
                del self.choices[min(self.choices, key=lambda held: self.choices[held].created_at)]
            self.choices[token] = choice
            return True

    def _hold_unfinished(self, job: Job, config_version: str, meal: dict, missing: list[int], language: str) -> dict:
        """Keeps the meal for the run that may follow. Returns what the app needs to ask for it."""
        meal = deepcopy(meal)
        # The next run sees the meal as the first one did, without the note that some of it failed.
        meal["warnings"] = [warning for warning in meal["warnings"] if warning != MISSING_NUTRIENTS_WARNING[language]]
        token = str(uuid.uuid4())
        with self.lock:
            self._prune_expired()
            if len(self.unfinished) >= 5:
                del self.unfinished[min(self.unfinished, key=lambda held: self.unfinished[held].created_at)]
            self.unfinished[token] = UnfinishedMeal(job.frame, config_version, time.monotonic(), meal, missing, language)
        return {"token": token, "batches": len(missing)}

    def _admit_lookup(self, now: float) -> bool:
        while self.lookups and now - self.lookups[0] > 3600:
            self.lookups.popleft()
        if len(self.lookups) >= 60 or (self.lookups and now - self.lookups[-1] < 1):
            return False
        self.lookups.append(now)
        return True

    def _count_once(self, counted: set[str], count: Callable[[str], None], dish_id: str) -> None:
        """One session counts a dish once each way, so repeating a scan cannot push a shared dish out or keep it in.
        All views of a dish are that dish."""
        with self.lock:
            # Far more dishes than anyone scans in one visit. Then stop counting: forgetting would allow repeats.
            if dish_id in counted or len(counted) >= MAX_COUNTED_DISHES:
                return
            counted.add(dish_id)
        count(dish_id)

    def _library_meal(self, dish: LibraryDish, frame: str) -> dict:
        """The stored meal in today's result shape. The dish's id stays here, behind an opaque token."""
        token = str(uuid.uuid4())
        with self.lock:
            while len(self.library_tokens) >= 32:
                del self.library_tokens[next(iter(self.library_tokens))]
            self.library_tokens[token] = LibraryToken(frame, time.monotonic(), dish.dish_id)
        return {**dish.meal, "analysisProvider": PROVIDER, "analysisModel": dish.source_model,
                "cacheMatch": {"token": token}}

    def _library_answer(self, request_id: str, job: Job, config_version: str, dishes: list[LibraryDish],
                        library: FoodLibrary) -> tuple[dict | None, Callable[[], None] | None]:
        """A meal, or choices, or None when nothing is close enough. Second: what to record once it is sent."""
        if not dishes or job.cancelled:
            return None, None
        if dishes[0].distance <= library.settings.match_distance:
            return (self._library_meal(dishes[0], job.frame),
                    partial(self._count_once, self.hits_counted, library.count_hit, dishes[0].dish_id))
        candidates = [{"meal": dish.meal, "reason": "", "dish": dish} for dish in distinct_dishes(dishes)]
        if not self._hold_choice(request_id, job, PendingChoice(job.frame, config_version, time.monotonic(), candidates)):
            return None, None
        return {**_public_choices(request_id, "", candidates), "source": "library"}, None

    def _remember(self, request_id: str):
        if request_id in self.seen:
            self.seen_order.remove(request_id)
        self.seen.add(request_id)
        self.seen_order.append(request_id)
        while len(self.seen_order) > 512:
            self.seen.discard(self.seen_order.popleft())

    def _emit(self, request_id: str, frame: str, **payload):
        with self.lock:
            if frame != self.frame:
                return
            self.sequence += 1
            self.events.append({"id": request_id, "seq": self.sequence, **payload})
            # Progress and one terminal event per request; bound unacknowledged storage.
            while len(self.events) > 64:
                self.events.popleft()

    def _remember_off_products(self, request_id: str, frame: str, payload: Any, off_library: OffLibrary) -> None:
        """Barcodes only, so it needs no photo consent and no access code. The answer never waits for the work."""
        barcodes = read_barcodes(payload)
        if barcodes is None:
            self._emit(request_id, frame, kind="error", code="request_invalid")
            return
        now = time.monotonic()
        if now - self.last_off_products < OFF_PRODUCTS_SPACING_SECONDS:
            return
        self.last_off_products = now
        self._emit(request_id, frame, kind="accepted")
        try:
            threading.Thread(target=off_library.remember, args=(barcodes,), name="nutriai-off-products", daemon=True).start()
        except RuntimeError:
            # The host has no thread to spare. The next search sends them again.
            pass

    def _search_products(self, request_id: str, frame: str, payload: Any, off_search: OffSearch) -> None:
        """Answered right here, from memory. The text is neither kept nor logged, so it needs no consent or access code."""
        query = read_query(payload)
        if query is None:
            self._emit(request_id, frame, kind="error", code="request_invalid")
            return
        now = time.monotonic()
        if now - self.last_off_search < OFF_SEARCH_SPACING_SECONDS:
            self._emit(request_id, frame, kind="error", code="session_rate_limit")
            return
        self.last_off_search = now
        try:
            found = off_search.search(query)
        except Exception:
            found = None
        if found is None:
            self._emit(request_id, frame, kind="error", code="service_error")
        else:
            self._emit(request_id, frame, kind="result", result=found)

    def _submit(self, message: dict, settings: AnalysisSettings, budget: ScanBudget, library: FoodLibrary | None,
                off_library: OffLibrary | None, off_search: OffSearch | None):
        request_id = message.get("id")
        if not isinstance(request_id, str) or not ID.fullmatch(request_id):
            return
        with self.lock:
            if request_id in self.seen:
                return
            self._remember(request_id)
            frame = self.frame
            if not frame:
                return
            # These two use no AI, so they stay clear of the scan's job slot, limits and budget. With the library off, or
            # without an index to search, they are unknown input.
            if off_library is not None and message.get("action") == "remember_off_products":
                self._remember_off_products(request_id, frame, message.get("payload"), off_library)
                return
            if off_search is not None and message.get("action") == "search_products":
                self._search_products(request_id, frame, message.get("payload"), off_search)
                return
            if len(self.jobs) >= 1:
                self._emit(request_id, frame, kind="error", code="service_busy")
                return
            self._prune_expired()
            now = time.monotonic()
            while self.attempts and now - self.attempts[0] > 3600:
                self.attempts.popleft()
            # With the library off its two actions are unknown input, handled as they always were.
            from_library = library is not None and message.get("action") in ("lookup_food", "reject_cache_match")
            if from_library and message["action"] == "lookup_food" and not self._admit_lookup(now):
                self._emit(request_id, frame, kind="error", code="session_rate_limit")
                return
            sends_no_photo = message.get("action") in ("confirm_food", "complete_nutrients") or from_library
            if not sends_no_photo and ((self.last_attempt and now - self.last_attempt < 5) or len(self.attempts) >= 10):
                self._emit(request_id, frame, kind="error", code="session_rate_limit")
                return
            if not sends_no_photo:
                self.last_attempt = now
                self.attempts.append(now)
            job = Job(frame)
            self.jobs[request_id] = job

        reserved = False

        def settle():
            """Give back the owner budget slot and this session's job slot. Safe to call twice."""
            nonlocal reserved
            if reserved:
                reserved = False
                budget.release()
            with self.lock:
                if self.jobs.get(request_id) is job:
                    self.jobs.pop(request_id, None)

        def finish(**payload):
            # A library answer is quick, so the next photo can arrive right after it: free the slot first.
            if library is not None:
                settle()
            self._emit(request_id, job.frame, **payload)

        async def execute() -> Callable[[], None] | None:
            """Runs the request. What it returns is library bookkeeping for after the answer."""
            nonlocal reserved
            job.loop, job.task = asyncio.get_running_loop(), asyncio.current_task()
            try:
                if job.cancelled:
                    return
                if settings.error:
                    raise AnalysisError(settings.error)
                action = message.get("action")
                fields = {"analyze": {"photo", "dishHint", "sidePhoto"}, "confirm_food": {"selectionToken", "candidateId"},
                          "complete_nutrients": {"resultToken"}}
                if library is not None:
                    fields["analyze"] |= {"clientVector", "embeddingModel", "skipCache"}
                    fields |= {"lookup_food": {"vector", "embeddingModel"}, "reject_cache_match": {"cacheToken"}}
                if not isinstance(action, str) or action not in fields:
                    raise AnalysisError("request_invalid")
                body = message.get("payload")
                allowed = {"language", "consent", "configVersion", "accessCode"} | fields[action]
                if not isinstance(body, dict) or set(body) - allowed:
                    raise AnalysisError("request_invalid")
                if body.get("consent") is not True or body.get("configVersion") != settings.public_config()["version"]:
                    raise AnalysisError("consent_required")
                if body.get("language") not in ("en", "th"):
                    raise AnalysisError("request_invalid")
                access = body.get("accessCode", "")
                if not isinstance(access, str) or len(access) > 256:
                    raise AnalysisError("access_denied")
                if settings.access_code and not hmac.compare_digest(access.encode(), settings.access_code.encode()):
                    raise AnalysisError("access_denied")
                if job.cancelled:
                    return
                if action == "reject_cache_match":
                    token = body.get("cacheToken")
                    if not isinstance(token, str) or not ID.fullmatch(token):
                        raise AnalysisError("request_invalid")
                    with self.lock:
                        self._prune_expired()
                        held = self.library_tokens.pop(token, None)
                    # An expired or used token changes nothing, and the user can still go on to the AI scan.
                    finish(kind="result", result={"kind": "cache_match_rejected"})
                    if held is None or held.frame != job.frame:
                        return
                    return partial(self._count_once, self.rejects_counted, library.reject, held.dish_id)
                if action == "lookup_food":
                    vector = clean_vector(body.get("vector"))
                    if vector is None or body.get("embeddingModel") != EMBEDDING_MODEL_ID:
                        raise AnalysisError("request_invalid")
                    dishes = await _within(5, library.lookup, vector, body["language"])
                    found, record = self._library_answer(request_id, job, body["configVersion"], dishes or [], library)
                    if job.cancelled:
                        return
                    finish(kind="result", result=found or {"kind": "food_library_miss"})
                    return record
                last_progress = {"completedBatches": 0, "totalBatches": TOTAL_BATCHES}

                def on_progress(progress: dict):
                    last_progress.update(progress)
                    if not job.cancelled:
                        self._emit(request_id, job.frame, kind="progress", progress=progress)

                def start_run(held: PendingChoice | UnfinishedMeal) -> None:
                    """Takes a slot for another AI run of something this session holds. It is no new scan."""
                    nonlocal reserved
                    if time.monotonic() - held.last_run < RUN_SPACING_SECONDS:
                        raise AnalysisError("session_rate_limit")
                    budget.reserve(settings.daily_limit, count_scan=False)
                    reserved = True
                    held.last_run = time.monotonic()

                if action == "complete_nutrients":
                    token = body.get("resultToken")
                    if not isinstance(token, str) or not ID.fullmatch(token):
                        raise AnalysisError("selection_expired")
                    with self.lock:
                        self._prune_expired()
                        unfinished = self.unfinished.get(token)
                    if (unfinished is None or unfinished.frame != job.frame
                            or unfinished.config_version != body["configVersion"]):
                        raise AnalysisError("selection_expired")
                    start_run(unfinished)
                    known = unfinished.meal["micronutrients"]
                    profile, missing = await run_nutrient_batches(settings.api_key, settings.model, unfinished.meal,
                                                                  unfinished.missing, unfinished.language, settings.base_url,
                                                                  on_progress)
                    if len(missing) == len(unfinished.missing):
                        raise AnalysisError("provider_error")
                    found = {row["key"]: row for rows in profile.values() for row in rows}
                    completed = complete_micronutrients({category: [found.get(row["key"], row) for row in rows]
                                                         for category, rows in known.items()})
                    # One step: a stop comes either before the answer, and the run is kept, or after it.
                    with self.lock:
                        if not job.cancelled:
                            finish(kind="result", result={"kind": "nutrients_completed", "micronutrients": completed,
                                                          "missing": len(missing)})
                            self.unfinished.pop(token, None)
                    return
                hint = body.get("dishHint", "")
                if not isinstance(hint, str) or len(hint) > 160:
                    raise AnalysisError("request_invalid")
                # An optional second photo of the same serving. It is only ever shown to the AI.
                from_both_sides, side_mismatch = "sidePhoto" in body, False
                if from_both_sides and (not isinstance(body["sidePhoto"], str) or len(body["sidePhoto"]) > MAX_PHOTO_TEXT):
                    raise AnalysisError("request_invalid")
                selected = None
                draft = views = None
                if action == "confirm_food":
                    token, candidate_id = body.get("selectionToken"), body.get("candidateId")
                    if not isinstance(token, str) or not ID.fullmatch(token) or not isinstance(candidate_id, str):
                        raise AnalysisError("selection_expired")
                    with self.lock:
                        self._prune_expired()
                        choice = self.choices.get(token)
                        if choice is None or choice.frame != job.frame or choice.config_version != body["configVersion"]:
                            raise AnalysisError("selection_expired")
                        match = re.fullmatch(r"option-([1-3])", candidate_id)
                        if not match or int(match[1]) > len(choice.candidates):
                            raise AnalysisError("request_invalid")
                        candidate = choice.candidates[int(match[1]) - 1]
                        selected = candidate["meal"]
                        dish = candidate.get("dish")
                        if dish is not None:
                            del self.choices[token]
                    if dish is not None:
                        finish(kind="result", result=self._library_meal(dish, job.frame))
                        return partial(self._count_once, self.hits_counted, library.count_hit, dish.dish_id)
                    from_both_sides, side_mismatch = choice.from_both_sides, choice.side_mismatch
                    # A result mixed from two languages does not belong in either library.
                    if choice.draft is not None and choice.draft.language == body["language"]:
                        draft, views = choice.draft, choice.views

                photo = None
                # A dish hint tells the AI something the library cannot know, so such a scan never reads or writes it.
                uses_library = library is not None and action == "analyze" and not hint.strip()
                server_vector = client_vector = None
                skipped = body.get("skipCache", False)
                if type(skipped) is not bool:
                    raise AnalysisError("request_invalid")
                if uses_library:
                    # An unusable phone vector is a model problem, so it counts as none instead of ending the scan.
                    if body.get("embeddingModel") == EMBEDDING_MODEL_ID:
                        client_vector = clean_vector(body.get("clientVector"))
                    # The owner budget does not guard this photo work yet, so it has its own limit. When that is full,
                    # the scan goes on to the AI.
                    if client_vector is None and not skipped and await _take_slot(library.photo_slots, PHOTO_SLOT_SECONDS):
                        try:
                            photo = prepare_server_photo(body.get("photo"))
                            on_progress({"percent": 12, "stage": "matching", **last_progress})
                            server_vector, dishes = await _within(
                                6, library.lookup_photo, base64.b64decode(body["photo"]), body["language"]) or (None, [])
                        finally:
                            library.photo_slots.release()
                        found, record = self._library_answer(request_id, job, body["configVersion"], dishes, library)
                        if job.cancelled:
                            return
                        if found:
                            finish(kind="result", result=found)
                            return record
                if action == "confirm_food":
                    start_run(choice)
                else:
                    budget.reserve(settings.daily_limit)
                    reserved = True
                    if photo is None:
                        photo = prepare_server_photo(body.get("photo"))
                side_photo = None
                if "sidePhoto" in body:
                    try:
                        side_photo = prepare_server_photo(body["sidePhoto"])
                    except AnalysisError:
                        raise AnalysisError("request_invalid") from None
                if job.cancelled:
                    return
                # A dish at the edge of a wide photo is not in its fingerprint, so saving it would name the wrong dish.
                savable = uses_library and centre_is_most_of(photo)
                if savable:
                    # Made from the photo as the phone sent it, while the AI works. Only saving waits for them, not the answer.
                    with self.lock:
                        turned_down = frozenset(self.rejects_counted) if skipped else frozenset()
                    draft = WriteBackDraft(body["language"], server_vector, client_vector, skipped, turned_down=turned_down)
                    views = library.make_views(base64.b64decode(body["photo"]), server_vector)

                outcome: dict = {}
                if action == "confirm_food":
                    # The choice stays until its result is out, so this works on a copy: a second try starts from the same meal.
                    result = await complete_food_in_batches(settings.api_key, settings.model, deepcopy(selected),
                                                           body["language"], settings.base_url, on_progress, outcome)
                else:
                    if side_photo is not None:
                        # Shows the owner in the app's log that both photos go out together. Never what is in them.
                        print("Food scan: 1 AI photo request with 2 images", flush=True)
                    result = await analyze_food_in_batches(settings.api_key, settings.model, photo, body["language"],
                                                          settings.base_url, on_progress, hint.strip(), outcome,
                                                          shared=savable, side_photo=side_photo)
                    side_mismatch = outcome["sideMismatch"]
                if result.get("kind") == "food_choices":
                    if self._hold_choice(request_id, job, PendingChoice(job.frame, body["configVersion"], time.monotonic(),
                                                                        result["candidates"], draft, views, from_both_sides,
                                                                        side_mismatch)):
                        finish(kind="result", result=_public_choices(request_id, result["question"], result["candidates"]))
                    return
                validated = validate_food_result(result)
                validated["analysisProvider"] = "Maxplus"
                validated["analysisModel"] = settings.model
                validated["views"] = "top_side" if from_both_sides else "top"
                shown = validated
                if side_mismatch:
                    # Only for this user. The library's copy has no side photo to talk about.
                    warning = SIDE_MISMATCH_WARNING[body["language"]]
                    shown = {**validated, "warnings": [warning, *validated["warnings"][:29]]}
                on_progress({**last_progress, "percent": 100, "stage": "complete"})
                # One step: a stop comes either before the result, and the choice is kept, or after it.
                with self.lock:
                    if job.cancelled:
                        return
                    if outcome["missing"]:
                        shown = {**shown, "missingNutrients": self._hold_unfinished(job, body["configVersion"], validated,
                                                                                     outcome["missing"], body["language"])}
                    finish(kind="result", result=shown)
                    if action == "confirm_food":
                        self.choices.pop(body["selectionToken"], None)
                if library is not None and draft is not None:
                    return partial(library.write_back, validated, draft, settings.model,
                                   picked=action == "confirm_food", complete=outcome.get("allBatches") is True, views=views)
            except asyncio.CancelledError:
                pass
            except AnalysisError as error:
                if not job.cancelled:
                    finish(kind="error", code=error.code, retryAfter=error.retry_after)
            except Exception:
                if not job.cancelled:
                    finish(kind="error", code="service_error")
            finally:
                # Drop the payload reference (photo/access code) as soon as processing ends.
                message.clear()
                settle()

        def run():
            record = asyncio.run(execute())
            # The answer is out and both slots are free, so a slow library delays nobody.
            if record is not None:
                record()

        threading.Thread(target=run, name="nutriai-food-analysis", daemon=True).start()

    def accept(self, message: Any, settings: AnalysisSettings, budget: ScanBudget, library: FoodLibrary | None = None,
               off_library: OffLibrary | None = None, off_search: OffSearch | None = None):
        if not isinstance(message, dict) or message.get("nonce") == self.last_nonce:
            return
        # The settings carry the library's notice. Without it on screen the library stays unused.
        if settings.food_library_model != EMBEDDING_MODEL_ID:
            library = None
        if not settings.off_library:
            off_library = None
        if not settings.off_library or not settings.off_copy_date:
            off_search = None
        nonce, frame = message.get("nonce"), message.get("frame")
        if not isinstance(nonce, str) or not ID.fullmatch(nonce) or not isinstance(frame, str) or not ID.fullmatch(frame):
            return
        self.last_nonce = nonce
        acknowledged = message.get("ack", 0)
        if not isinstance(acknowledged, int) or isinstance(acknowledged, bool) or not 0 <= acknowledged < 2**52:
            acknowledged = 0
        if frame != self.frame and (message.get("type") == "boot" or self.frame is None):
            with self.lock:
                if self.frame is None:
                    # A page that is older than this session, after a lost connection or a restart. It skips every event up to
                    # the last one it has seen, so counting goes on from there.
                    self.sequence = max(self.sequence, acknowledged)
                for job in self.jobs.values():
                    job.cancel()
                self.jobs.clear()
                self.seen.clear()
                self.seen_order.clear()
                self.events.clear()
                self.choices.clear()
                self.unfinished.clear()
                self.library_tokens.clear()
                self.frame = frame
            if message.get("type") == "boot":
                return
        if frame != self.frame:
            return
        with self.lock:
            if acknowledged <= self.sequence:
                while self.events and self.events[0]["seq"] <= acknowledged:
                    self.events.popleft()
            cancels = message.get("cancel", [])
            if isinstance(cancels, list):
                for request_id in cancels[:16]:
                    if isinstance(request_id, str) and ID.fullmatch(request_id):
                        self.choices.pop(request_id, None)
                        self.unfinished.pop(request_id, None)
                        if request_id in self.jobs:
                            self.jobs[request_id].cancel()
                        # Again when it is known already, so that the page gets it confirmed.
                        self._remember(request_id)
        requests = message.get("requests", [])
        if isinstance(requests, list):
            for request in requests[:4]:
                if isinstance(request, dict):
                    # Own a copy: clearing a job cannot mutate Streamlit's widget state or another request.
                    self._submit({**request, "payload": dict(request["payload"]) if isinstance(request.get("payload"), dict) else None}, settings, budget, library, off_library, off_search)

    def snapshot(self):
        with self.lock:
            self._prune_expired()
            return {"frame": self.frame, "events": list(self.events), "accepted": list(self.seen_order)[-CONFIRMED_REQUESTS:]}
