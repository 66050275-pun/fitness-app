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
from backend.food_embedding import EMBEDDING_MODEL_ID, clean_vector, cosine_distance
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
        self.calls: list[str] = []
        self.failure: Exception | None = None
        self.write_gate = threading.Event()
        self.write_gate.set()

    def _call(self, name):
        self.calls.append(name)
        if self.failure:
            raise self.failure

    def put(self, doc_id, distance, language="en", **changes):
        document = build_document(meal(**{"foodName": doc_id.title(), **changes}), vector(distance), language, "earlier-model")
        self.documents[doc_id] = document
        return document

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

    def add(self, document, timeout):
        self.write_gate.wait(5)
        self._call("add")
        self.documents[f"new-{len(self.documents)}"] = document

    def increment(self, doc_id, counter, timeout):
        self._call(f"{counter}+1")
        self.documents[doc_id][counter] += 1

    def counts(self, doc_id, timeout):
        return self.documents[doc_id]["hitCount"], self.documents[doc_id]["rejectCount"]

    def drop_embedding(self, doc_id, timeout):
        self._call("drop")
        del self.documents[doc_id]["embedding"]


class FakeEmbedder:
    def __init__(self, answer=PHOTO_VECTOR):
        self.answer = answer
        self.photos = 0

    def warm(self):
        pass

    def embed(self, photo, timeout):
        assert photo.startswith(b"\xff\xd8")
        self.photos += 1
        return self.answer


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
    {"FOOD_CACHE_DAILY_LOOKUP_LIMIT": "many"},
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
    {"schemaVersion": 2}, {"embeddingModel": "other"}, {"language": "th"}, {"referenceGrams": 0}, {"referenceGrams": "350"},
    {"nutritionPer100g": {"calories": -1, "protein": 1, "carbs": 1, "fat": 1}},
    {"nutritionPer100g": {"calories": None, "protein": 1, "carbs": 1, "fat": 9}}, {"nutritionPer100g": {"calories": 100}},
    {"nutritionPer100g": {"calories": math.nan, "protein": 1, "carbs": 1, "fat": 9}},
    {"cookingFatPer100g": {"estimatedGrams": 50}}, {"cookingFatPer100g": "oil"}, {"foodName": ""}, {"foodName": 7},
    {"micronutrientsPer100g": {"vitamins": [{"key": "gold", "name": "Gold", "amount": 1, "unit": "mg"}]}},
    {"micronutrientsPer100g": [1]}, {"ingredients": "rice"}, {"sourceModel": "https://x"}, {"sourceModel": None},
])
def test_malformed_documents_are_ignored(changes):
    document = {**build_document(meal(), PHOTO_VECTOR, "en", "vision-model"), **changes}
    assert read_document(StoredMatch("a", document, 0.0), "en") is None
    assert read_document(StoredMatch("a", {}, 0.0), "en") is None


def test_stored_values_come_back_exactly():
    # Scaling to 100 g and back drifts in the last digits for many of these, which would show on screen.
    for grams in (130.0, 170.0, 330.0):
        original = meal(servingWeightGrams=grams, calories=481.7, protein=0.7, carbs=None, fat=10.1)
        dish = read_document(StoredMatch("a", build_document(original, PHOTO_VECTOR, "en", "vision-model"), 0.0), "en")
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
    phone.analyze(accessCode="access-secret")
    (document,) = store.documents.values()
    assert set(document) == {
        "schemaVersion", "language", "embeddingModel", "foodName", "servingDescription", "referenceGrams",
        "nutritionPer100g", "micronutrientsPer100g", "cookingFatPer100g", "ingredients", "warnings", "sourceModel",
        "createdAt", "hitCount", "rejectCount", "embedding"}
    text = json.dumps(document, default=str)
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


def test_frozen_settings_never_print_secrets():
    assert "offline-test-key" not in repr(AnalysisSettings("offline-test-key", "m", "b", "code", 1))
    assert "PRIVATE KEY" not in repr(FoodCacheSettings(service_account=ACCOUNT))
