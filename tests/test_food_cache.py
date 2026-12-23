"""Shared food library: settings, stored documents and the scan flow, with a fake store and no network."""

import base64
import io
import json
import math
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest
from PIL import Image

from backend import food_cache, settings as app_settings, streamlit_transport
from backend.food_cache import (FoodLibrary, StoredMatch, WriteBackDraft, build_document, open_food_library,
                                read_document)
from backend.food_cache_settings import FoodCacheSettings, load_food_cache_settings
from backend.food_embedding import EMBEDDING_MODEL_ID, VIEWS, clean_vector, cosine_distance
from backend.maxplus import AnalysisError
from backend.nutrients import NUTRIENT_CATALOG
from backend.settings import AnalysisSettings, load_settings, with_food_library
from backend.streamlit_transport import BrowserSession, ScanBudget

ROOT = Path(__file__).resolve().parents[1]
SECRETS = {"MAXPLUS_API_KEY": "offline-test-key", "MAXPLUS_MODEL": "vision-model"}
OFF = load_settings(SECRETS)
ON = with_food_library(OFF, EMBEDDING_MODEL_ID)
ACCOUNT = {"type": "service_account", "project_id": "demo-nutriai", "client_email": "library@demo-nutriai.example",
           "private_key": "-----BEGIN PRIVATE KEY-----\nc2VjcmV0LWJ5dGVz\n-----END PRIVATE KEY-----\n"}
CACHE_SECRETS = {"FOOD_CACHE_ENABLED": True, "gcp_service_account": ACCOUNT}
SETTINGS = FoodCacheSettings(enabled=True)


def vector(distance: float) -> list[float]:
    """A unit vector at this cosine distance from vector(0)."""
    return [1 - distance, math.sqrt(1 - (1 - distance) ** 2)] + [0.0] * 382


PHOTO_VECTOR = vector(0)


def axis(number: int) -> list[float]:
    """A unit vector at distance 1 from every other axis, and from vector(...) for numbers above 1."""
    return [float(place == number) for place in range(384)]


TURNED = {**{view: axis(10 + place) for place, view in enumerate(VIEWS[1:5])},
          "zoom": [0.93, 0.0, math.sqrt(1 - 0.93 ** 2)] + [0.0] * 381}  # A closer photo is never far from the original.


def photo(size=(64, 48)) -> str:
    output = io.BytesIO()
    Image.new("RGB", size, (180, 90, 40)).save(output, "JPEG")
    return base64.b64encode(output.getvalue()).decode()


def meal(**changes) -> dict:
    rows = {category: [{**item, "amount": None, "confidence": None, "source": "ai_estimate", "note": None}
                       for item in items] for category, items in NUTRIENT_CATALOG.items()}
    rows["vitamins"][0].update(amount=1.75, confidence=0.4, note="From vegetables")
    rows["minerals"][0].update(amount=0.0, confidence=0.5)
    return {"foodName": "Pork basil rice", "servingDescription": "1 plate", "servingWeightGrams": 350.0,
            "calories": 612.0, "protein": 30.0, "carbs": None, "fat": 28.0, "ingredients": ["Rice", "Pork"],
            "overallConfidence": 0.8, "warnings": ["Oil is approximate."],
            "cookingFat": {"estimatedGrams": 10.0, "rangeMinGrams": 6.0, "rangeMaxGrams": None, "confidence": 0.5,
                           "sources": ["Cooking oil"], "assumptions": []}, "micronutrients": rows, **changes}


class FakeStore:
    def __init__(self):
        self.documents: dict[str, dict] = {}
        self.ids = 0
        self.calls: list[str] = []
        self.failure: Exception | None = None
        self.write_gate = threading.Event()
        self.write_gate.set()

    def _call(self, name):
        self.calls.append(name)
        if self.failure:
            raise self.failure

    def put(self, doc_id, distance, language="en", **changes):
        document = build_document(meal(**{"foodName": doc_id.title(), **changes}), vector(distance), language, "earlier-model", doc_id)
        self.documents[doc_id] = document
        return document

    def put_view(self, dish_id, view, fingerprint):
        self.documents[f"{dish_id}-{view}"] = {**self.documents[dish_id], "view": view, "embedding": fingerprint}

    def warm(self):
        pass

    def nearest(self, query, language, limit, within, timeout):
        self._call("nearest")
        assert 0 < timeout <= 5
        found = [StoredMatch(doc_id, {k: v for k, v in document.items() if k != "embedding"},
                             cosine_distance(query, document["embedding"]))
                 for doc_id, document in self.documents.items()
                 if document["language"] == language and "embedding" in document]
        return sorted((m for m in found if m.distance <= within), key=lambda m: m.distance)[:limit]

    def new_id(self):
        self.ids += 1
        return f"new{self.ids}"

    def add(self, documents, timeout):
        self.write_gate.wait(5)
        self._call("add")
        assert 0 < timeout <= 5 and not documents.keys() & self.documents.keys()
        self.documents.update(documents)

    def increment(self, dish_id, counter, timeout):
        self._call(f"{counter}+1")
        if dish_id not in self.documents:
            return False
        self.documents[dish_id][counter] += 1
        return True

    def counts(self, dish_id, timeout):
        return self.documents[dish_id]["hitCount"], self.documents[dish_id]["rejectCount"]

    def drop_embeddings(self, dish_id, timeout):
        self._call("drop")
        for doc_id, document in self.documents.items():
            if document.get("dishId", doc_id) == dish_id:
                document.pop("embedding", None)


class FakeEmbedder:
    def __init__(self, answer=PHOTO_VECTOR, extra=None):
        self.answer = answer
        self.extra = extra or {}
        self.photos = 0
        self.asked: list[tuple[str, ...]] = []
        self.made: list[str] = []
        self.held_at = VIEWS[0]
        self.gate = threading.Event()
        self.gate.set()

    def warm(self):
        pass

    def embed(self, photo, timeout):
        assert photo.startswith(b"\xff\xd8")
        self.photos += 1
        return self.answer

    def each_view(self, photo, timeout, views):
        assert photo.startswith(b"\xff\xd8") and 0 < timeout <= 60
        self.asked.append(views)
        known = {"original": self.answer, **self.extra}
        for view in views:
            if view == self.held_at:
                self.gate.wait(5)
            if known.get(view) is not None:
                self.made.append(view)
                yield view, known[view]


class Provider:
    """Stands in for Maxplus at the HTTP boundary, so the real prompts and validation still run."""

    def __init__(self):
        self.recognition = {k: v for k, v in meal().items() if k != "micronutrients"}
        self.failed_batches: set[int] = set()
        self.requests: list[dict] = []

    async def __call__(self, method, url, key, payload=None):
        self.requests.append(payload)
        if isinstance(payload["messages"][1]["content"], list):
            answer = self.recognition
        else:
            batch = sum(isinstance(item["messages"][1]["content"], str) for item in self.requests)
            answer = {"nutrients": "broken"} if batch in self.failed_batches else {"nutrients": []}
        return {"choices": [{"message": {"content": json.dumps(answer)}}]}


@pytest.fixture
def provider(monkeypatch):
    fake = Provider()
    monkeypatch.setattr("backend.maxplus._request_json", fake)
    return fake


class Phone:
    """One browser session driven through the same accept/snapshot calls as Streamlit."""

    def __init__(self, library, settings=ON, budget=None):
        self.library, self.settings, self.budget = library, settings, budget or ScanBudget()
        self.session = BrowserSession()
        self.count = 0
        self.slots_at_answer = []
        emit = self.session._emit

        def watch(request_id, frame, **payload):
            if payload["kind"] != "progress":
                self.slots_at_answer.append((len(self.session.jobs), self.budget.active))
            emit(request_id, frame, **payload)

        self.session._emit = watch
        self.boot("frame-secret-1")

    def boot(self, frame):
        self.frame = frame
        self.count += 1
        self.session.accept({"type": "boot", "frame": frame, "nonce": f"n{self.count}"}, self.settings, self.budget, self.library)

    def start(self, action, paced=True, **fields):
        if paced:  # The spacing limits have their own test.
            self.session.last_attempt = 0.0
            self.session.lookups.clear()
        self.count += 1
        request_id = f"request-secret-{self.count}"
        payload = {"language": "en", "consent": True, "configVersion": self.settings.public_config()["version"], **fields}
        self.session.accept({"frame": self.frame, "nonce": f"n{self.count}", "ack": 0, "requests": [
            {"id": request_id, "action": action, "payload": payload}]}, self.settings, self.budget, self.library)
        return request_id

    def answer(self, request_id):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            for event in self.session.snapshot()["events"]:
                if event["id"] == request_id and event["kind"] != "progress":
                    return event
            time.sleep(0.002)
        raise AssertionError("No answer")

    def send(self, action, **fields):
        event = self.answer(self.start(action, **fields))
        settle_threads()
        return event.get("result") or event["code"]

    def analyze(self, **fields):
        return self.send("analyze", **{"photo": photo(), **fields})

    def lookup(self, distance=0.0, **fields):
        return self.send("lookup_food", **{"vector": vector(distance), "embeddingModel": EMBEDDING_MODEL_ID, **fields})


def settle_threads():
    for thread in threading.enumerate():
        if thread.name == "nutriai-food-analysis":
            thread.join(6)
            assert not thread.is_alive()


@pytest.fixture
def store():
    return FakeStore()


@pytest.fixture
def phone(store, provider):
    return Phone(FoodLibrary(SETTINGS, store, FakeEmbedder()))


# --- Library off -----------------------------------------------------------------------------------------------

def test_off_public_config_and_version_equal_the_committed_app():
    config = OFF.public_config()
    assert list(config) == ["ready", "provider", "model", "analysisProtocol", "accessCodeRequired", "error", "notice", "version"]
    assert config["version"] == "e45c3e5bf1c88781cf65848b"
    custom = {**SECRETS, "MAXPLUS_PHOTO_NOTICE_EN": "Our own notice.", "MAXPLUS_PHOTO_NOTICE_TH": "ข้อความของเราเอง"}
    assert load_settings(custom).public_config()["version"] == "48a8f203a9c7bd8a35ad01cb"
    assert load_settings({}).public_config()["version"] == "34483dfcdf30255964bd4b97"


def test_off_scan_sends_the_same_requests_and_library_input_is_unknown(provider, store):
    phone = Phone(None, OFF)
    result = phone.analyze(dishHint="basil")
    assert result["analysisProvider"] == "Maxplus" and "cacheMatch" not in result
    assert len(provider.requests) == 7 and phone.budget.count == 1
    for action, fields in (("lookup_food", {"vector": PHOTO_VECTOR, "embeddingModel": EMBEDDING_MODEL_ID}),
                           ("reject_cache_match", {"cacheToken": "abc"}),
                           ("analyze", {"photo": photo(), "skipCache": True}),
                           ("analyze", {"photo": photo(), "clientVector": PHOTO_VECTOR}),
                           ("analyze", {"photo": photo(), "embeddingModel": EMBEDDING_MODEL_ID})):
        assert phone.send(action, **fields) == "request_invalid"
    # Today's order: a scan is counted before its photo is opened.
    assert phone.send("analyze", photo="AAAA") == "photo_invalid"
    assert phone.budget.count == 2 and len(provider.requests) == 7
    # A library whose notice is not on screen stays unused.
    phone.library = FoodLibrary(SETTINGS, store, FakeEmbedder())
    assert phone.lookup() == "request_invalid" and phone.analyze()["analysisProvider"] == "Maxplus"
    assert store.calls == []


def test_off_loads_none_of_the_library_packages():
    code = ("import sys, backend.streamlit_transport, backend.food_cache as c, backend.food_cache_settings as s;"
            "assert c.open_food_library(s.load_food_cache_settings({})) is None;"
            "assert not {'numpy', 'onnxruntime', 'grpc', 'google.cloud.firestore'} & set(sys.modules)")
    subprocess.run([sys.executable, "-c", code], cwd=ROOT, check=True, timeout=60)


@pytest.mark.parametrize("changes", [
    {"FOOD_CACHE_ENABLED": False}, {"FOOD_CACHE_ENABLED": "maybe"}, {"gcp_service_account": None},
    {"gcp_service_account": "not json"}, {"gcp_service_account": {**ACCOUNT, "type": "authorized_user"}},
    {"gcp_service_account": {**ACCOUNT, "private_key": "replace-me"}}, {"gcp_service_account": {**ACCOUNT, "project_id": ""}},
    {"FOOD_CACHE_MATCH_DISTANCE": "close"}, {"FOOD_CACHE_MATCH_DISTANCE": math.nan}, {"FOOD_CACHE_CHOICE_DISTANCE": -0.1},
    {"FOOD_CACHE_MATCH_DISTANCE": 0.2}, {"FOOD_CACHE_DEDUPE_DISTANCE": 0.3}, {"FOOD_CACHE_CHOICE_DISTANCE": 1.5},
    {"FOOD_CACHE_COLLECTION": "a/b"}, {"FOOD_CACHE_DATABASE": "Bad Name"}, {"FOOD_CACHE_DAILY_LOOKUP_LIMIT": 0},
    {"FOOD_CACHE_DAILY_LOOKUP_LIMIT": "many"}, {"FOOD_CACHE_EXTRA_VIEWS": 6}, {"FOOD_CACHE_EXTRA_VIEWS": "all"},
])
def test_invalid_settings_switch_the_library_off(changes, caplog):
    assert load_food_cache_settings({**CACHE_SECRETS, **changes}).enabled is False
    assert "c2VjcmV0" not in caplog.text


def test_missing_secrets_file_and_environment_settings(monkeypatch):
    class NoFile(dict):
        def __contains__(self, name):
            raise FileNotFoundError

    assert load_food_cache_settings(NoFile()).enabled is False
    assert load_food_cache_settings(None).enabled is False
    monkeypatch.setenv("FOOD_CACHE_ENABLED", "true")
    monkeypatch.setenv("GCP_SERVICE_ACCOUNT", json.dumps(ACCOUNT))
    settings = load_food_cache_settings(NoFile())
    assert (settings.enabled, settings.match_distance, settings.choice_distance, settings.dedupe_distance,
            settings.daily_lookup_limit) == (True, 0.08, 0.18, 0.05, 2000)
    assert "c2VjcmV0" not in repr(settings)


def test_private_key_line_breaks_work_in_both_toml_forms(caplog):
    serialization = pytest.importorskip("cryptography.hazmat.primitives.serialization")
    from cryptography.hazmat.primitives.asymmetric import rsa

    pem = rsa.generate_private_key(public_exponent=65537, key_size=2048).private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
    pytest.importorskip("google.oauth2.service_account")
    for key in (pem, pem.replace("\n", "\\n"), pem.replace("\n", "\r\n")):
        settings = load_food_cache_settings({**CACHE_SECRETS, "gcp_service_account": {**ACCOUNT, "private_key": key}})
        assert settings.service_account["private_key"] == pem
        food_cache.FirestoreStore(settings)
    # The right shape but not a key: off, and silent about the contents.
    assert open_food_library(load_food_cache_settings(CACHE_SECRETS)) is None
    assert "c2VjcmV0" not in caplog.text


def test_missing_packages_switch_the_library_off(monkeypatch):
    monkeypatch.setattr(food_cache, "find_spec", lambda name: None)
    assert open_food_library(FoodCacheSettings(enabled=True, service_account=ACCOUNT)) is None


# --- Library on: public config ---------------------------------------------------------------------------------

def test_on_config_announces_the_library_and_changes_the_version():
    config = ON.public_config()
    assert config["foodLibrary"] == {"enabled": True, "embeddingModel": EMBEDDING_MODEL_ID}
    assert config["version"] != OFF.public_config()["version"]
    assert "Hugging Face" in config["notice"]["en"] and "คลังอาหาร" in config["notice"]["th"]
    assert (ON.api_key, ON.model, ON.daily_limit) == (OFF.api_key, OFF.model, OFF.daily_limit)


def test_the_notice_says_other_users_can_see_the_description():
    assert "other users can see them" in ON.notice_en and "ผู้ใช้คนอื่นจะเห็นได้" in ON.notice_th
    # The AI writes the description, so nobody can promise that it never mentions anything seen in the photo.
    assert "anything about you" not in ON.notice_en and "ข้อมูลใดๆ ของคุณ" not in ON.notice_th


def test_owner_notice_follows_the_library_notice(caplog):
    own = {"MAXPLUS_PHOTO_NOTICE_EN": "Our own notice.", "MAXPLUS_PHOTO_NOTICE_TH": "ข้อความของเราเอง"}
    notice = with_food_library(load_settings({**SECRETS, **own}), EMBEDDING_MODEL_ID).public_config()["notice"]
    assert notice["en"] == ON.notice_en + " Our own notice." and notice["th"] == ON.notice_th + " ข้อความของเราเอง"
    # The app refuses notices over 5,000 characters, so the library stays off instead of breaking every scan.
    long = load_settings({**SECRETS, "MAXPLUS_PHOTO_NOTICE_EN": "x" * 4900, "MAXPLUS_PHOTO_NOTICE_TH": "ย" * 4900})
    app_settings._warn_long_notice.cache_clear()
    broken = load_settings({})
    assert with_food_library(broken, EMBEDDING_MODEL_ID) is broken and caplog.text == ""
    for _ in range(3):
        assert with_food_library(long, EMBEDDING_MODEL_ID) is long
    (line,) = caplog.messages
    assert line.startswith("Food library is off: check") and "xxx" not in line and "ยยย" not in line


# --- Lookup from a phone fingerprint ---------------------------------------------------------------------------

def test_match_returns_the_stored_meal_without_ai_or_budget(phone, store, provider):
    store.put("basil-doc-id", 0.03)
    store.put("thai-doc-id", 0.0, language="th")
    result = phone.lookup()
    expected = meal(foodName="Basil-Doc-Id", overallConfidence=None)
    token = result.pop("cacheMatch")["token"]
    assert result == {**expected, "analysisProvider": "NutriAI food library", "analysisModel": "earlier-model"}
    assert provider.requests == [] and (phone.budget.count, phone.budget.active) == (0, 0)
    assert list(phone.session.attempts) == [] and phone.session.last_attempt == 0
    assert store.documents["basil-doc-id"]["hitCount"] == 1 and store.documents["thai-doc-id"]["hitCount"] == 0
    assert "basil-doc-id" not in json.dumps(phone.session.snapshot()) and token != "basil-doc-id"


def test_near_matches_are_choices_and_confirming_one_needs_no_ai(phone, store, provider):
    store.put("far", 0.17, foodName="Pad  thai")
    store.put("near", 0.10, foodName="pad thai")
    store.put("other", 0.12, foodName="Pad see ew")
    store.put("outside", 0.25)
    result = phone.lookup()
    assert result.pop("selectionToken").startswith("request-")
    assert result == {"kind": "food_choices", "source": "library", "question": "", "candidates": [
        {"id": "option-1", "name": "pad thai", "description": "1 plate", "confidence": None, "reason": ""},
        {"id": "option-2", "name": "Pad see ew", "description": "1 plate", "confidence": None, "reason": ""}]}
    token = next(iter(phone.session.choices))
    chosen = phone.send("confirm_food", selectionToken=token, candidateId="option-2")
    assert chosen["foodName"] == "Pad see ew" and chosen["analysisProvider"] == "NutriAI food library"
    assert chosen["cacheMatch"]["token"]
    assert provider.requests == [] and (phone.budget.count, phone.budget.active) == (0, 0)
    assert {name: d["hitCount"] for name, d in store.documents.items()} == {"far": 0, "near": 0, "other": 1, "outside": 0}
    assert phone.send("confirm_food", selectionToken=token, candidateId="option-2") == "selection_expired"


@pytest.mark.parametrize("fields", [
    {"vector": PHOTO_VECTOR[:-1]}, {"vector": PHOTO_VECTOR + [0.0]}, {"vector": [math.nan] + PHOTO_VECTOR[1:]},
    {"vector": [math.inf] + PHOTO_VECTOR[1:]}, {"vector": [1.03] + [0.0] * 383}, {"vector": [0.0] * 384},
    {"vector": [True] + [0.0] * 383}, {"vector": ["1"] + [0.0] * 383}, {"vector": "x" * 384}, {"vector": None},
    {"vector": [10 ** 400] + [0.0] * 383}, {"embeddingModel": "dinov2-small-q8@main-cls-v1"}, {"embeddingModel": None},
    {"photo": "AAAA"},
])
def test_lookup_rejects_bad_vectors_and_models(phone, store, fields):
    assert phone.lookup(**fields) == "request_invalid"
    assert store.calls == []


def test_vector_length_tolerance():
    assert clean_vector([1.015] + [0.0] * 383) == [1.0] + [0.0] * 383


def test_lookup_keeps_the_consent_config_and_access_checks(store, provider):
    settings = with_food_library(load_settings({**SECRETS, "MAXPLUS_ACCESS_CODE": "0123456789abcdef"}), EMBEDDING_MODEL_ID)
    phone = Phone(FoodLibrary(SETTINGS, store, FakeEmbedder()), settings)
    assert phone.lookup() == "access_denied"
    assert phone.lookup(accessCode="0123456789abcdef", consent=False) == "consent_required"
    assert phone.lookup(accessCode="0123456789abcdef", configVersion="old") == "consent_required"
    assert phone.lookup(accessCode="0123456789abcdef", language="de") == "request_invalid"
    assert phone.lookup(accessCode="0123456789abcdef") == {"kind": "food_library_miss"}
    assert phone.send("reject_cache_match", cacheToken="abc") == "access_denied"


def test_lookup_limits_per_session_and_per_day(phone, store):
    fields = {"vector": PHOTO_VECTOR, "embeddingModel": EMBEDDING_MODEL_ID}
    assert phone.answer(phone.start("lookup_food", **fields))["result"]["kind"] == "food_library_miss"
    settle_threads()
    assert phone.answer(phone.start("lookup_food", paced=False, **fields))["code"] == "session_rate_limit"
    # A lookup does not hold up the photo that follows it.
    assert phone.answer(phone.start("analyze", paced=False, photo=photo(), skipCache=True))["kind"] == "result"
    settle_threads()
    phone.session.lookups.extend([time.monotonic() - 60] * (60 - len(phone.session.lookups)))
    assert phone.answer(phone.start("lookup_food", paced=False, **fields))["code"] == "session_rate_limit"

    store.documents.clear()
    store.put("dish", 0)
    store.calls.clear()
    limited = Phone(FoodLibrary(FoodCacheSettings(enabled=True, daily_lookup_limit=1), store, FakeEmbedder()))
    assert limited.lookup()["foodName"] == "Dish"
    assert limited.lookup() == {"kind": "food_library_miss"}
    assert store.calls.count("nearest") == 1


@pytest.mark.parametrize("changes", [
    {"schemaVersion": 3}, {"schemaVersion": None}, {"dishId": None}, {"dishId": 7}, {"dishId": "a/b"}, {"embeddingModel": "other"}, {"language": "th"}, {"referenceGrams": 0}, {"referenceGrams": "350"},
    {"nutritionPer100g": {"calories": -1, "protein": 1, "carbs": 1, "fat": 1}},
    {"nutritionPer100g": {"calories": None, "protein": 1, "carbs": 1, "fat": 9}}, {"nutritionPer100g": {"calories": 100}},
    {"nutritionPer100g": {"calories": math.nan, "protein": 1, "carbs": 1, "fat": 9}},
    {"cookingFatPer100g": {"estimatedGrams": 50}}, {"cookingFatPer100g": "oil"}, {"foodName": ""}, {"foodName": 7},
    {"micronutrientsPer100g": {"vitamins": [{"key": "gold", "name": "Gold", "amount": 1, "unit": "mg"}]}},
    {"micronutrientsPer100g": [1]}, {"ingredients": "rice"}, {"sourceModel": "https://x"}, {"sourceModel": None},
])
def test_malformed_documents_are_ignored(changes):
    document = {**build_document(meal(), PHOTO_VECTOR, "en", "vision-model", "a"), **changes}
    assert read_document(StoredMatch("a", document, 0.0), "en") is None
    assert read_document(StoredMatch("a", {}, 0.0), "en") is None


def test_stored_values_come_back_exactly():
    # Scaling to 100 g and back drifts in the last digits for many of these, which would show on screen.
    for grams in (130.0, 170.0, 330.0):
        original = meal(servingWeightGrams=grams, calories=481.7, protein=0.7, carbs=None, fat=10.1)
        dish = read_document(StoredMatch("a", build_document(original, PHOTO_VECTOR, "en", "vision-model", "a"), 0.0), "en")
        assert dish.meal == {**original, "overallConfidence": None}


# --- Miss, then AI, then saving --------------------------------------------------------------------------------

def test_miss_runs_ai_and_saves_the_server_vector(phone, store, provider):
    sent = vector(0.01)
    assert phone.lookup(0.01) == {"kind": "food_library_miss"}
    result = phone.analyze(clientVector=sent, embeddingModel=EMBEDDING_MODEL_ID, accessCode="access-secret", dishHint="  ")
    assert result["analysisProvider"] == "Maxplus" and "cacheMatch" not in result
    assert len(provider.requests) == 7 and phone.budget.count == 1
    (document,) = store.documents.values()
    assert document["embedding"] == PHOTO_VECTOR and document["sourceModel"] == "vision-model"
    assert document["nutritionPer100g"]["calories"] == pytest.approx(612 / 3.5)
    assert document["nutritionPer100g"]["carbs"] is None
    assert document["cookingFatPer100g"]["estimatedGrams"] == pytest.approx(10 / 3.5)
    # The next scan of the dish is free.
    assert phone.lookup(0.01)["calories"] == 612 and len(provider.requests) == 7


def test_stored_documents_hold_nothing_about_the_user(phone, store):
    phone.library._embedder.extra = TURNED
    phone.analyze(accessCode="access-secret")
    assert len(store.documents) == 6
    assert all(set(document) == {
        "schemaVersion", "dishId", "view", "language", "embeddingModel", "foodName", "servingDescription", "referenceGrams",
        "nutritionPer100g", "micronutrientsPer100g", "cookingFatPer100g", "ingredients", "warnings", "sourceModel",
        "createdAt", "hitCount", "rejectCount", "embedding"} for document in store.documents.values())
    text = json.dumps(store.documents, default=str)
    assert "secret" not in text and photo()[:40] not in text and "overallConfidence" not in text


@pytest.mark.parametrize("case", ["hint", "partial", "grams", "zero grams", "calories", "forged vector", "no server vector"])
def test_untrustworthy_results_are_not_saved(phone, store, provider, case):
    fields = {}
    if case == "hint":
        fields = {"dishHint": "my secret recipe"}
    elif case == "partial":
        provider.failed_batches = {4}
    elif case == "grams":
        provider.recognition["servingWeightGrams"] = None
    elif case == "zero grams":
        provider.recognition["servingWeightGrams"] = 0
    elif case == "calories":
        provider.recognition["calories"] = None
    elif case == "forged vector":
        fields = {"clientVector": vector(0.03), "embeddingModel": EMBEDDING_MODEL_ID}
    else:
        phone.library._embedder.answer = None
    result = phone.analyze(**fields)
    assert result["foodName"] == "Pork basil rice" and len(provider.requests) == 7
    assert store.documents == {}


@pytest.mark.parametrize(("size", "saved"), [((60, 40), True), ((40, 60), True), ((62, 40), False), ((40, 62), False),
                                             ((320, 40), False)])
def test_a_photo_much_wider_than_its_fingerprint_is_not_saved(phone, store, provider, size, saved):
    # The AI may name a dish at the edge, which the fingerprint of the centre square knows nothing about.
    assert phone.analyze(photo=photo(size))["analysisProvider"] == "Maxplus"
    assert phone.analyze(photo=photo(size), clientVector=PHOTO_VECTOR, embeddingModel=EMBEDDING_MODEL_ID,
                         skipCache=True)["analysisProvider"] == "Maxplus"
    assert len(store.documents) == saved
    store.documents.clear()
    provider.recognition["overallConfidence"] = 0.3
    choices = phone.analyze(photo=photo(size))
    phone.send("confirm_food", selectionToken=choices["selectionToken"], candidateId="option-1")
    assert len(store.documents) == saved
    # Looking up is harmless for any shape.
    store.put("known", 0.01)
    assert phone.analyze(photo=photo(size))["analysisProvider"] == "NutriAI food library"


def test_the_ai_is_asked_to_leave_out_names_only_when_the_answer_may_be_shared(phone, provider):
    phone.analyze()
    phone.analyze(dishHint="basil")
    Phone(None, OFF).analyze()
    shared, hinted, off = (request["messages"][0]["content"] for request in provider.requests
                           if isinstance(request["messages"][1]["content"], list))
    assert hinted == off and shared.startswith(off) and "Never repeat names of people" in shared[len(off):]


def test_uncertain_dish_is_saved_only_after_the_user_picks_it(phone, store, provider):
    provider.recognition["overallConfidence"] = 0.3
    choices = phone.analyze()
    assert choices["kind"] == "food_choices" and "source" not in choices
    assert choices["candidates"][0]["confidence"] == 0.3 and store.documents == {}
    assert b"\xff\xd8" not in repr(phone.session.choices).encode() and photo()[:40] not in repr(phone.session.choices)
    result = phone.send("confirm_food", selectionToken=choices["selectionToken"], candidateId="option-1")
    assert result["analysisProvider"] == "Maxplus"
    (document,) = store.documents.values()
    assert document["embedding"] == PHOTO_VECTOR
    # With a dish hint, picking a candidate still saves nothing.
    store.documents.clear()
    choices = phone.analyze(dishHint="basil")
    phone.send("confirm_food", selectionToken=choices["selectionToken"], candidateId="option-1")
    assert store.documents == {}


def test_low_confidence_alone_is_refused(store):
    library = FoodLibrary(SETTINGS, store, FakeEmbedder())
    draft = WriteBackDraft("en", PHOTO_VECTOR, None, False)
    for confidence in (None, 0.64):
        library.write_back(meal(overallConfidence=confidence), draft, "vision-model", picked=False, complete=True)
    assert store.calls == []


def test_a_known_dish_counts_a_hit_instead_of_a_second_entry(store):
    library = FoodLibrary(SETTINGS, store, FakeEmbedder())
    store.put("known", 0.04)
    library.write_back(meal(), WriteBackDraft("en", PHOTO_VECTOR, None, False), "vision-model", picked=False, complete=True)
    assert store.documents["known"]["hitCount"] == 1 and len(store.documents) == 1
    library.write_back(meal(), WriteBackDraft("th", PHOTO_VECTOR, None, False), "vision-model", picked=False, complete=True)
    assert len(store.documents) == 2


def test_a_dish_outside_the_dedupe_distance_is_a_new_entry(store):
    library = FoodLibrary(SETTINGS, store, FakeEmbedder())
    store.put("similar", 0.06)  # Close enough to be offered as a choice, but another dish.
    library.write_back(meal(), WriteBackDraft("en", PHOTO_VECTOR, None, False), "vision-model", picked=False, complete=True)
    assert store.documents["similar"]["hitCount"] == 0 and len(store.documents) == 2


# --- Several views of one dish ---------------------------------------------------------------------------------

def save(store, extra, settings=SETTINGS, **draft):
    library = FoodLibrary(settings, store, FakeEmbedder())
    fields = {"language": "en", "vector": PHOTO_VECTOR, "client_vector": None, "skipped_library": False, **draft}
    library.write_back(meal(), WriteBackDraft(**fields, extra_vectors=tuple(extra.items())), "vision-model",
                       picked=False, complete=True)
    return library


def test_a_new_dish_is_saved_with_all_its_views_at_once(phone, store, provider):
    phone.library._embedder.extra = TURNED
    assert phone.analyze()["analysisProvider"] == "Maxplus"
    assert store.calls.count("add") == 1 and len(provider.requests) == 7
    assert {name: document["view"] for name, document in store.documents.items()} == {
        "new1": "original", **{f"new1-{view}": view for view in VIEWS[1:]}}
    assert {document["dishId"] for document in store.documents.values()} == {"new1"}
    assert {document["view"]: document["embedding"] for document in store.documents.values()} == {"original": PHOTO_VECTOR, **TURNED}
    shared = [{k: v for k, v in document.items() if k not in ("view", "embedding")} for document in store.documents.values()]
    assert all(document == shared[0] for document in shared)
    # The turned dish is now free, and the hit counts on the dish, not on the view.
    found = phone.send("lookup_food", vector=TURNED["rot90"], embeddingModel=EMBEDDING_MODEL_ID)
    assert found["analysisProvider"] == "NutriAI food library" and found["calories"] == 612 and len(provider.requests) == 7
    assert store.documents["new1"]["hitCount"] == 1 and store.documents["new1-rot90"]["hitCount"] == 0
    # The same session finding it from another side is still one hit.
    phone.send("lookup_food", vector=TURNED["flip"], embeddingModel=EMBEDDING_MODEL_ID)
    assert store.documents["new1"]["hitCount"] == 1


def test_views_that_look_alike_are_stored_once(store):
    nearly = [0.99, 0.0, math.sqrt(1 - 0.99 ** 2)] + [0.0] * 381  # 0.01 from the original.
    beside = [0.0] * 11 + [0.98, math.sqrt(1 - 0.98 ** 2)] + [0.0] * 371  # 0.02 from rot90.
    save(store, {"flip": nearly, "rot90": axis(11), "rot180": beside, "zoom": TURNED["zoom"]})
    assert [document["view"] for document in store.documents.values()] == ["original", "rot90", "zoom"]


def test_a_view_that_lands_on_another_dish_is_left_out(store):
    store.put("other", 0)
    store.documents["other"]["embedding"] = axis(11)
    store.put("thai", 0, language="th")
    store.documents["thai"]["embedding"] = axis(12)
    save(store, {"flip": axis(10), "rot90": axis(11), "rot180": axis(12)})
    assert [name for name in store.documents if name.startswith("new")] == ["new1", "new1-flip", "new1-rot180"]
    # The other dish keeps its own matches.
    found = FoodLibrary(SETTINGS, store, FakeEmbedder()).lookup(axis(11), "en")
    assert [dish.dish_id for dish in found] == ["other"]


@pytest.mark.parametrize(("distance", "kept"), [(0.079, False), (0.081, True)])
def test_only_a_match_with_another_dish_keeps_a_view_out(store, distance, kept):
    store.put("other", 0)
    store.documents["other"]["embedding"] = [0.0] * 10 + [1 - distance, math.sqrt(1 - (1 - distance) ** 2)] + [0.0] * 372
    save(store, {"flip": axis(10)})
    assert ("new1-flip" in store.documents) is kept


def test_a_known_dish_gets_no_new_views(store):
    store.put("known", 0.5)
    store.put_view("known", "rot90", PHOTO_VECTOR)
    save(store, TURNED)
    assert set(store.documents) == {"known", "known-rot90"} and store.documents["known"]["hitCount"] == 1
    assert store.documents["known-rot90"]["hitCount"] == 0
    save(store, TURNED, skipped_library=True)
    assert set(store.documents) == {"known", "known-rot90"} and store.documents["known"]["hitCount"] == 1


@pytest.mark.parametrize("trouble", ["one check fails", "checks are slow"])
def test_the_original_is_saved_whatever_happens_to_its_views(store, monkeypatch, trouble):
    nearest, asked = store.nearest, []

    def checked(query, language, limit, within, timeout):
        asked.append(timeout)
        if len(asked) == 3 and trouble == "one check fails":
            raise TimeoutError
        if len(asked) == 2 and trouble == "checks are slow":
            time.sleep(1.1)
        return nearest(query, language, limit, within, timeout)

    if trouble == "checks are slow":
        monkeypatch.setattr(food_cache, "CHECK_SECONDS", 1)
    monkeypatch.setattr(store, "nearest", checked)
    save(store, TURNED)
    expected = ["original", "flip", "rot180", "rot270", "zoom"] if trouble == "one check fails" else ["original", "flip"]
    assert [document["view"] for document in store.documents.values()] == expected
    assert all(timeout <= food_cache.CHECK_SECONDS for timeout in asked[1:])


def test_the_answer_does_not_wait_for_the_views(phone, store, provider):
    embedder = phone.library._embedder
    embedder.extra = TURNED
    embedder.gate.clear()
    request_id = phone.start("analyze", photo=photo(), clientVector=PHOTO_VECTOR, embeddingModel=EMBEDDING_MODEL_ID, skipCache=True)
    assert phone.answer(request_id)["result"]["analysisProvider"] == "Maxplus"
    assert store.documents == {} and phone.slots_at_answer == [(0, 0)]
    # The next photo is not held up either.
    assert phone.answer(phone.start("lookup_food", vector=axis(50), embeddingModel=EMBEDDING_MODEL_ID))["result"]["kind"] == "food_library_miss"
    embedder.gate.set()
    settle_threads()
    assert len(store.documents) == 6


@pytest.mark.parametrize("sent", [{}, {"clientVector": PHOTO_VECTOR, "embeddingModel": EMBEDDING_MODEL_ID, "skipCache": True}])
def test_views_that_are_late_are_missing(phone, store, provider, monkeypatch, sent):
    embedder = phone.library._embedder
    embedder.extra = {"flip": axis(10)}
    phone.analyze(**sent)
    assert [document["view"] for document in store.documents.values()] == ["original", "flip"]
    # Whatever is ready when saving stops waiting is saved, and the rest is not made any more.
    store.documents.clear()
    monkeypatch.setattr(food_cache, "VIEW_SECONDS", 0.05)
    embedder.extra, embedder.held_at = TURNED, "rot180"
    embedder.gate.clear()
    embedder.made.clear()
    phone.analyze(**sent)
    assert [document["view"] for document in store.documents.values()] == ["original", "flip", "rot90"]
    embedder.gate.set()
    for thread in threading.enumerate():
        if thread.name == "nutriai-food-views":
            thread.join(5)
    assert embedder.made[-1] == "rot180"


def test_a_scan_goes_on_when_the_views_cannot_be_made(phone, store, provider, monkeypatch, caplog):
    start = threading.Thread.start

    def no_thread(thread):
        if thread.name == "nutriai-food-views":
            raise RuntimeError("can't start new thread")
        start(thread)

    monkeypatch.setattr(threading.Thread, "start", no_thread)
    assert phone.analyze()["analysisProvider"] == "Maxplus"
    assert [document["view"] for document in store.documents.values()] == ["original"]
    monkeypatch.undo()
    store.documents.clear()
    monkeypatch.setattr("backend.maxplus._request_json", provider)
    monkeypatch.setattr(FakeEmbedder, "each_view", lambda *args: 1 / 0)
    assert phone.analyze()["analysisProvider"] == "Maxplus"
    assert "making a fingerprint failed (ZeroDivisionError)" in caplog.text and "division by" not in caplog.text


@pytest.mark.parametrize(("distance", "kept"), [(0.07, True), (0.099, True), (0.101, False), (0.35, False)])
def test_a_zoom_that_looks_different_is_left_out(store, distance, kept):
    # Two dishes in one photo: the AI may name the outer one, and the zoom shows only the middle one.
    save(store, {"flip": axis(10), "zoom": vector(distance)})
    assert ("new1-zoom" in store.documents) is kept and "new1-flip" in store.documents


def test_a_dish_just_turned_down_does_not_block_the_right_one(phone, store, provider):
    store.put("wrong", 0.5)
    store.put_view("wrong", "flip", TURNED["flip"])
    store.put_view("wrong", "rot90", TURNED["rot90"])
    store.put_view("wrong", "rot270", TURNED["rot270"])
    store.put("third", 0.5)
    store.put_view("third", "flip", TURNED["rot180"])
    behind = [0.0] * 384  # 0.02 from rot270, where the wrong dish is nearer still.
    behind[13], behind[14] = 0.98, math.sqrt(1 - 0.98 ** 2)
    store.put_view("third", "rot90", behind)
    embedder = phone.library._embedder
    embedder.extra, embedder.answer = TURNED, vector(0)
    token = phone.send("lookup_food", vector=TURNED["flip"], embeddingModel=EMBEDDING_MODEL_ID)["cacheMatch"]["token"]
    phone.send("reject_cache_match", cacheToken=token)
    phone.analyze(skipCache=True)
    saved = [document["view"] for name, document in store.documents.items() if name.startswith("new")]
    assert saved == ["original", "flip", "rot90", "zoom"]  # The rest belongs to the third dish, which was not turned down.
    # An ordinary scan of the same session still respects every dish.
    for name in [name for name in store.documents if name.startswith("new")]:
        del store.documents[name]
    phone.analyze()
    assert [document["view"] for name, document in store.documents.items() if name.startswith("new")] == ["original", "zoom"]


def test_no_extra_views_saves_one_document_as_before(store, provider):
    for sent, asked in (({"clientVector": PHOTO_VECTOR, "embeddingModel": EMBEDDING_MODEL_ID, "skipCache": True}, [("original",)]), ({}, [])):
        embedder = FakeEmbedder(extra=TURNED)
        phone = Phone(FoodLibrary(FoodCacheSettings(enabled=True, extra_views=0), store, embedder))
        phone.analyze(**sent)
        assert embedder.asked == asked and [document["view"] for document in store.documents.values()] == ["original"]
        store.documents.clear()


def test_the_setting_chooses_how_many_views_are_made(store, provider):
    for extra, wanted in ((1, ("flip",)), (3, ("flip", "rot90", "rot180")), (5, VIEWS[1:])):
        embedder = FakeEmbedder()
        Phone(FoodLibrary(FoodCacheSettings(enabled=True, extra_views=extra), store, embedder)).analyze(photo=photo())
        assert embedder.asked == [wanted]
        store.documents.clear()
    assert load_food_cache_settings(CACHE_SECRETS).extra_views == 5
    for value in (0, "0", 5, 2.0):
        settings = load_food_cache_settings({**CACHE_SECRETS, "FOOD_CACHE_EXTRA_VIEWS": value})
        assert settings.enabled is (value != 2.0) and (value == 2.0 or settings.extra_views == int(value))


def test_an_uncertain_dish_keeps_its_views_for_the_pick(phone, store, provider):
    phone.library._embedder.extra = TURNED
    provider.recognition["overallConfidence"] = 0.3
    choices = phone.analyze()
    assert store.documents == {}
    held = phone.session.choices[choices["selectionToken"]]
    assert held.views._done.wait(5)
    assert b"\xff\xd8" not in repr((held, vars(held.views))).encode() and photo()[:40] not in repr((held, vars(held.views)))
    phone.send("confirm_food", selectionToken=choices["selectionToken"], candidateId="option-1")
    assert len(store.documents) == 6


def test_choices_are_dishes_not_views(phone, store, provider):
    store.put("burger", 0.10)
    store.put_view("burger", "flip", vector(0.11))
    store.put_view("burger", "rot90", vector(0.12))
    store.put("noodles", 0.15)
    result = phone.lookup()
    assert [candidate["name"] for candidate in result["candidates"]] == ["Burger", "Noodles"]


def test_ten_near_views_still_leave_room_for_other_dishes(store):
    place = 0
    for name, views in (("a", 5), ("b", 2), ("c", 0), ("d", 0)):
        for view in VIEWS[:1 + views]:
            place += 1
            if view == "original":
                store.put(name, 0.09 + place / 1000)
            else:
                store.put_view(name, view, vector(0.09 + place / 1000))
    found = FoodLibrary(SETTINGS, store, FakeEmbedder()).lookup(PHOTO_VECTOR, "en")
    # The third dish is only the tenth document.
    assert [(dish.dish_id, round(dish.distance, 3)) for dish in found] == [("a", 0.091), ("b", 0.097), ("c", 0.1)]


def test_enough_rejections_drop_every_view(phone, store):
    store.put("wrong", 0.5).update(rejectCount=2)
    store.put_view("wrong", "flip", axis(10))
    store.put_view("wrong", "rot90", axis(11))
    store.put("right", 0.5)
    token = phone.send("lookup_food", vector=axis(11), embeddingModel=EMBEDDING_MODEL_ID)["cacheMatch"]["token"]
    phone.send("reject_cache_match", cacheToken=token)
    assert store.documents["wrong"]["rejectCount"] == 3
    assert [name for name, document in store.documents.items() if "embedding" in document] == ["right"]


def test_views_left_without_their_original_still_work(phone, store):
    # The owner deleted only the original in the console.
    store.put("orphan", 0.5)
    store.put_view("orphan", "flip", PHOTO_VECTOR)
    store.put_view("orphan", "rot90", axis(11))
    del store.documents["orphan"]
    result = phone.lookup()
    assert result["foodName"] == "Orphan" and result["analysisProvider"] == "NutriAI food library"
    phone.send("reject_cache_match", cacheToken=result["cacheMatch"]["token"])
    assert phone.lookup() == {"kind": "food_library_miss"}


def test_entries_from_before_the_views_still_match_and_count(phone, store):
    old = store.put("old", 0.01)
    for name in ("dishId", "view"):
        del old[name]
    old.update(schemaVersion=1, rejectCount=2)
    result = phone.lookup()
    assert result["foodName"] == "Old" and old["hitCount"] == 1
    phone.send("reject_cache_match", cacheToken=result["cacheMatch"]["token"])
    assert old["rejectCount"] == 3 and "embedding" not in old
    old.update(embedding=vector(0.04), rejectCount=0)
    save(store, TURNED)
    assert set(store.documents) == {"old"} and old["hitCount"] == 2


# --- A phone that sends only the photo -------------------------------------------------------------------------

def test_photo_only_scan_looks_up_before_touching_the_budget(phone, store, provider):
    store.put("known", 0.02)
    request_id = phone.start("analyze", photo=photo())
    assert phone.answer(request_id)["result"]["analysisProvider"] == "NutriAI food library"
    settle_threads()
    assert provider.requests == [] and phone.budget.count == 0
    progress = [event["progress"] for event in phone.session.snapshot()["events"] if event["kind"] == "progress"]
    assert progress == [{"percent": 12, "stage": "matching", "completedBatches": 0, "totalBatches": 6}]
    store.documents.clear()
    store.put("similar", 0.1)
    assert phone.analyze()["source"] == "library" and phone.budget.count == 0


def test_photo_only_miss_reuses_its_vector_for_saving(phone, store, provider):
    assert phone.analyze()["analysisProvider"] == "Maxplus"
    assert phone.library._embedder.photos == 1 and len(store.documents) == 1 and phone.budget.count == 1


def test_photo_searches_are_limited_before_the_budget_is_asked(store, provider, monkeypatch):
    lock, active, peak, opened = threading.Lock(), 0, 0, 0
    prepare = streamlit_transport.prepare_server_photo

    def slow_prepare(encoded):
        nonlocal active, peak, opened
        with lock:
            active, opened = active + 1, opened + 1
            peak = max(peak, active)
        time.sleep(0.1)
        with lock:
            active -= 1
        return prepare(encoded)

    def used_up(limit, count_scan=True):
        raise AnalysisError("daily_limit_reached")

    monkeypatch.setattr(streamlit_transport, "prepare_server_photo", slow_prepare)
    library, budget = FoodLibrary(SETTINGS, store, FakeEmbedder()), ScanBudget()
    monkeypatch.setattr(budget, "reserve", used_up)
    phones = [Phone(library, budget=budget) for _ in range(12)]
    sent = [(phone, phone.start("analyze", photo=photo())) for phone in phones]
    assert {phone.answer(request_id)["code"] for phone, request_id in sent} == {"daily_limit_reached"}
    settle_threads()
    assert 1 <= peak <= 2
    # A photo that cannot be opened gives its place back too.
    for phone in phones[:5]:
        assert phone.send("analyze", photo="AAAA") == "photo_invalid"
    assert all(library.photo_slots.acquire(blocking=False) for _ in range(2))
    # Now every place is taken. A cancelled scan stops waiting for one, so the next request is not refused.
    monkeypatch.setattr(streamlit_transport, "PHOTO_SLOT_SECONDS", 4)
    waiting, acquire = threading.Event(), library.photo_slots.acquire
    monkeypatch.setattr(library.photo_slots, "acquire", lambda **options: waiting.set() or acquire(**options))
    phone = phones[6]
    request_id = phone.start("analyze", photo=photo())
    assert waiting.wait(5)
    began = time.monotonic()
    phone.session.accept({"frame": phone.frame, "nonce": "cancel-1", "cancel": [request_id]}, ON, budget, library)
    settle_threads()
    assert time.monotonic() - began < 2 and phone.session.jobs == {}
    # Any other scan does what it does without the library, starting with the budget.
    monkeypatch.setattr(streamlit_transport, "PHOTO_SLOT_SECONDS", 0)
    opened = 0
    assert phones[5].analyze() == "daily_limit_reached" and opened == 0
    store.put("known", 0)
    assert Phone(library).analyze()["analysisProvider"] == "Maxplus"


def test_unusable_phone_vector_falls_back_to_the_server_one(phone, store, provider):
    store.put("known", 0)
    for fields in ({"clientVector": [0.0] * 384, "embeddingModel": EMBEDDING_MODEL_ID},
                   {"clientVector": PHOTO_VECTOR, "embeddingModel": "other"}, {"clientVector": "x"}):
        assert phone.analyze(**fields)["analysisProvider"] == "NutriAI food library"
    assert phone.send("analyze", photo=photo(), skipCache="yes") == "request_invalid"
    assert phone.send("analyze", photo="AAAA") == "photo_invalid"


def test_a_dish_hint_skips_the_library(phone, store, provider):
    store.put("known", 0)
    assert phone.analyze(dishHint="basil")["analysisProvider"] == "Maxplus"
    assert store.calls == [] and phone.library._embedder.photos == 0


# --- Trouble stays invisible -----------------------------------------------------------------------------------

@pytest.mark.parametrize("failure", [TimeoutError(), RuntimeError("index missing"), ValueError("bad")])
def test_store_trouble_is_a_miss(phone, store, provider, failure, caplog):
    store.put("known", 0)
    store.failure = failure
    assert phone.lookup() == {"kind": "food_library_miss"}
    assert phone.analyze()["analysisProvider"] == "Maxplus"
    assert "index missing" not in caplog.text


def test_a_slow_library_is_a_miss(phone, store, provider, monkeypatch):
    within = streamlit_transport._within
    monkeypatch.setattr(streamlit_transport, "_within", lambda seconds, work, *args: within(0.05, work, *args))
    monkeypatch.setattr(store, "nearest", lambda *args: time.sleep(0.3) or [])
    assert phone.lookup() == {"kind": "food_library_miss"}
    assert phone.analyze()["analysisProvider"] == "Maxplus"


def test_next_request_right_after_an_answer_is_never_busy(phone, store, provider):
    store.put("known", 0.02)
    store.write_gate.clear()  # Saving hangs for the whole test.
    fields = {"vector": PHOTO_VECTOR, "embeddingModel": EMBEDDING_MODEL_ID}
    steps = [("lookup_food", fields), ("analyze", {"photo": photo()}), ("analyze", {"photo": photo(), "skipCache": True}),
             ("lookup_food", {**fields, "vector": None}), ("reject_cache_match", {"cacheToken": "gone"}),
             ("analyze", {"photo": photo(), "language": "th"}), ("lookup_food", fields)]
    emit, following = phone.session._emit, {}

    def answer_then_next(request_id, frame, **payload):
        emit(request_id, frame, **payload)
        if payload["kind"] != "progress" and steps:
            action, extra = steps.pop(0)
            place = 7 - len(steps)
            # The request can be answered, and the next one sent, before start() returns here.
            following[place] = phone.start(action, **extra)

    phone.session._emit = answer_then_next
    first = phone.start("lookup_food", **fields)
    deadline = time.monotonic() + 5
    while len(following) < 7 and time.monotonic() < deadline:
        time.sleep(0.005)
    answers = [phone.answer(request_id) for request_id in [first, *(following[place] for place in range(1, 8))]]
    assert [event.get("code") for event in answers] == [None, None, None, None, "request_invalid", None, None, None]
    assert set(phone.slots_at_answer) == {(0, 0)}
    store.write_gate.set()
    settle_threads()


@pytest.mark.parametrize("action", ["analyze", "lookup_food"])
@pytest.mark.parametrize("interrupts", [True, False])
@pytest.mark.parametrize("distance", [0, 0.1])
def test_cancelled_scan_records_nothing(phone, store, provider, monkeypatch, action, interrupts, distance):
    store.put("known", distance)
    if not interrupts:
        # A cancel can arrive just before the scan starts to wait, and then the lookup still gives its answer.
        monkeypatch.setattr(streamlit_transport.Job, "cancel", lambda job: setattr(job, "cancelled", True))
    looking, release = threading.Event(), threading.Event()
    nearest = store.nearest
    monkeypatch.setattr(store, "nearest", lambda *args: looking.set() or release.wait(5) and nearest(*args))
    fields = {"photo": photo()} if action == "analyze" else {"vector": PHOTO_VECTOR, "embeddingModel": EMBEDDING_MODEL_ID}
    request_id = phone.start(action, **fields)
    assert looking.wait(5)
    phone.session.accept({"frame": phone.frame, "nonce": "cancel-1", "cancel": [request_id]}, ON, phone.budget, phone.library)
    release.set()
    settle_threads()
    assert store.documents["known"]["hitCount"] == 0 and provider.requests == []
    assert (phone.budget.count, phone.budget.active, phone.session.jobs) == (0, 0, {})
    assert (phone.session.library_tokens, phone.session.choices) == ({}, {})
    assert all(event["kind"] == "progress" for event in phone.session.snapshot()["events"])


# --- "Not this dish" -------------------------------------------------------------------------------------------

def test_rejecting_a_match_then_scanning_again(phone, store, provider):
    store.put("wrong", 0.01)
    token = phone.lookup()["cacheMatch"]["token"]
    assert store.documents["wrong"]["hitCount"] == 1
    assert phone.send("reject_cache_match", cacheToken=token) == {"kind": "cache_match_rejected"}
    assert store.documents["wrong"]["rejectCount"] == 1
    # A second use, like an unknown token, changes nothing and shows no error.
    assert phone.send("reject_cache_match", cacheToken=token) == {"kind": "cache_match_rejected"}
    assert phone.send("reject_cache_match", cacheToken="unknown") == {"kind": "cache_match_rejected"}
    assert store.documents["wrong"]["rejectCount"] == 1
    assert phone.send("reject_cache_match", cacheToken="no/slash") == "request_invalid"
    # The new AI scan neither credits the entry just turned down nor adds a copy next to it.
    assert phone.analyze(skipCache=True)["analysisProvider"] == "Maxplus"
    assert store.documents["wrong"]["hitCount"] == 1 and len(store.documents) == 1
    # Another dish, far from everything stored, is saved as usual.
    phone.library._embedder.answer = vector(0.5)
    phone.analyze(skipCache=True)
    assert len(store.documents) == 2 and store.documents["wrong"]["hitCount"] == 1


def test_one_session_counts_a_dish_once_each_way(phone, store, monkeypatch):
    dish = store.put("dish", 0.02)
    for number in range(2, 6):
        token = phone.lookup()["cacheMatch"]["token"]
        assert phone.send("reject_cache_match", cacheToken=token) == {"kind": "cache_match_rejected"}
        phone.boot(f"frame-secret-{number}")
    assert phone.analyze()["analysisProvider"] == "NutriAI food library"
    assert (dish["hitCount"], dish["rejectCount"]) == (1, 1) and "embedding" in dish
    # Another person counts too.
    other = Phone(phone.library)
    other.send("reject_cache_match", cacheToken=other.lookup()["cacheMatch"]["token"])
    assert (dish["hitCount"], dish["rejectCount"]) == (2, 2)

    store.documents.clear()
    offered = store.put("offered", 0.1)
    for _ in range(3):
        phone.send("confirm_food", selectionToken=phone.lookup()["selectionToken"], candidateId="option-1")
    assert offered["hitCount"] == 1
    # The memory for this is bounded. A full one counts nothing more.
    monkeypatch.setattr(streamlit_transport, "MAX_COUNTED_DISHES", 2)
    store.documents.clear()
    late = store.put("late", 0)
    phone.lookup()
    assert late["hitCount"] == 0 and len(phone.session.hits_counted) == 2


def test_tokens_expire_belong_to_one_frame_and_stay_bounded(phone, store):
    store.put("dish", 0)
    token = phone.lookup()["cacheMatch"]["token"]
    other = Phone(phone.library)
    assert other.send("reject_cache_match", cacheToken=token) == {"kind": "cache_match_rejected"}
    phone.session.library_tokens[token].created_at -= 1201
    phone.send("reject_cache_match", cacheToken=token)
    token = phone.lookup()["cacheMatch"]["token"]
    phone.session.library_tokens[token].frame = "frame-before"
    phone.send("reject_cache_match", cacheToken=token)
    token = phone.lookup()["cacheMatch"]["token"]
    phone.boot("frame-secret-2")
    phone.send("reject_cache_match", cacheToken=token)
    assert store.documents["dish"]["rejectCount"] == 0
    for _ in range(40):
        phone.lookup()
    assert len(phone.session.library_tokens) == 32


@pytest.mark.parametrize(("hits", "rejects", "dropped"), [(0, 2, True), (9, 2, True), (10, 2, False), (0, 1, False), (30, 9, True)])
def test_enough_rejections_take_a_dish_out_of_the_index(store, hits, rejects, dropped):
    store.put("dish", 0).update(hitCount=hits, rejectCount=rejects)
    library = FoodLibrary(SETTINGS, store, FakeEmbedder())
    library.reject("dish")
    document = store.documents["dish"]
    assert document["rejectCount"] == rejects + 1 and ("embedding" not in document) is dropped
    assert library.lookup(PHOTO_VECTOR, "en") == [] if dropped else library.lookup(PHOTO_VECTOR, "en")


# --- What Firestore is asked -----------------------------------------------------------------------------------

class Client:
    """Records the calls FirestoreStore makes on a Firestore client."""

    def __init__(self, found=(), missing=()):
        self.found, self.missing, self.log = found, missing, []

    def collection(self, name):
        return self

    def document(self, doc_id="auto-id"):
        return Document(self, doc_id)

    def where(self, *, filter):
        self.log.append(("where", filter.field_path, filter.op_string, filter.value))
        return self

    def select(self, fields):
        return self

    def find_nearest(self, **options):
        self.log.append(("nearest", options["limit"], options["distance_threshold"], options["distance_measure"].name))
        return self

    def get(self, *, retry, timeout):
        assert retry is None and 0 < timeout <= 5
        return [Snapshot(self, doc_id, document) for doc_id, document in self.found]

    def batch(self):
        return Batch(self)


class Document:
    def __init__(self, client, doc_id):
        self.client, self.id = client, doc_id

    def update(self, changes, *, retry, timeout):
        from google.api_core.exceptions import NotFound

        assert retry is None and 0 < timeout <= 5
        if self.id in self.client.missing:
            raise NotFound("gone")
        self.client.log.append(("update", self.id, list(changes)))


class Snapshot:
    def __init__(self, client, doc_id, document):
        self.id, self.reference, self._document = doc_id, Document(client, doc_id), document

    def to_dict(self):
        return dict(self._document)


class Batch:
    def __init__(self, client):
        self.client, self.writes = client, []

    def create(self, reference, document):
        self.writes.append(("create", reference.id, document))

    def update(self, reference, changes):
        self.writes.append(("update", reference.id, list(changes)))

    def commit(self, *, retry, timeout):
        assert retry is None and 0 < timeout <= 5
        self.client.log.append(("commit", self.writes))


def firestore(client):
    pytest.importorskip("google.cloud.firestore")
    store = object.__new__(food_cache.FirestoreStore)
    store._settings, store._lock, store._client = SETTINGS, threading.Lock(), client
    return store


def test_firestore_saves_all_views_in_one_commit():
    client = Client()
    document = build_document(meal(), PHOTO_VECTOR, "en", "vision-model", "dish")
    firestore(client).add({"dish": document, "dish-flip": {**document, "view": "flip", "embedding": axis(10)}}, 5)
    ((kind, writes),) = client.log
    assert kind == "commit" and [write[:2] for write in writes] == [("create", "dish"), ("create", "dish-flip")]
    assert [list(write[2]["embedding"].to_map_value()["value"]) for write in writes] == [PHOTO_VECTOR, axis(10)]
    assert writes[1][2]["dishId"] == "dish" and firestore(client).new_id() == "auto-id"


def test_firestore_searches_the_right_dishes():
    client = Client(found=[("dish-flip", {"dishId": "dish", "embedding": "x", "distance": 0.02})])
    found = firestore(client).nearest(PHOTO_VECTOR, "th", 10, 0.18, 4)
    assert found == [StoredMatch("dish-flip", {"dishId": "dish"}, 0.02)]
    assert client.log == [("where", "language", "==", "th"), ("where", "embeddingModel", "==", EMBEDDING_MODEL_ID),
                          ("nearest", 10, 0.18, "COSINE")]


def test_firestore_takes_every_view_out_of_the_index():
    client = Client(found=[("dish", {}), ("dish-flip", {}), ("dish-rot90", {})])
    firestore(client).drop_embeddings("dish", 5)
    assert client.log == [("where", "dishId", "==", "dish"),
                          ("commit", [("update", name, ["embedding"]) for name in ("dish", "dish-flip", "dish-rot90")])]
    # A version 1 document is not found by dishId. It is the whole dish.
    client = Client()
    firestore(client).drop_embeddings("old", 5)
    assert client.log[-1] == ("commit", [("update", "old", ["embedding"])])


def test_firestore_counts_on_the_original_and_notices_when_it_is_gone():
    client = Client(missing=("gone",))
    store = firestore(client)
    assert store.increment("dish", "hitCount", 4) is True and store.increment("gone", "rejectCount", 4) is False
    assert client.log == [("update", "dish", ["hitCount"])]


def test_frozen_settings_never_print_secrets():
    assert "offline-test-key" not in repr(AnalysisSettings("offline-test-key", "m", "b", "code", 1))
    assert "PRIVATE KEY" not in repr(FoodCacheSettings(service_account=ACCOUNT))
