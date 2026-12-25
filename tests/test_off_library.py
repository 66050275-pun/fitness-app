"""Open Food Facts library: the shared parser fixtures, what is saved, its limits, and the bridge. No network, no Firestore."""

import asyncio
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import json
import logging
from pathlib import Path
import shutil
import subprocess
import threading
import time
from types import SimpleNamespace

import httpx
import pytest

from test_food_cache import (ACCOUNT, CACHE_SECRETS, OFF, ON, SECRETS, SETTINGS, FakeEmbedder, FakeStore, Phone, Provider, photo,
                             settle_threads)

from backend import off_library, off_library_settings
from backend.food_cache import FoodLibrary
from backend.off_library import OffLibrary, ProductStore, build_document, open_off_library, parse_product, read_barcodes
from backend.off_library_settings import OffLibrarySettings, load_off_library_settings
from backend.settings import AnalysisSettings, load_settings, with_off_library
from backend.streamlit_transport import BrowserSession, ScanBudget

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = json.loads((ROOT / "tests/fixtures/off-products.json").read_text(encoding="utf-8"))
AGENT = "ExampleApp/1.0 (contact@example.com)"
OFF_SECRETS = {**CACHE_SECRETS, "OFF_USER_AGENT": AGENT}
OFF_SETTINGS = OffLibrarySettings(True, user_agent=AGENT, service_account=ACCOUNT)
CODE, OTHER = "8850123456789", "8850123456796"
IMAGE = "https://images.openfoodfacts.org/images/products/885/012/345/6789/front_th.12.200.jpg"
COLLECTION = "off_products_v1"


def product(code=CODE, **changes) -> dict:
    fields = {"code": code, "product_name": "มาม่า", "product_name_en": "Mama", "brands": "Mama", "countries_tags": ["en:thailand"],
              "nutriments": {"energy-kcal_100g": 473, "sodium_100g": 2.5}, "image_front_small_url": IMAGE,
              "last_modified_t": 1700000000,
              "quantity": "55 g", "product_quantity": 55, "product_quantity_unit": "g", **changes}
    return {name: value for name, value in fields.items() if value is not None}


def codes(count: int) -> list[str]:
    return [str(8850000000000 + number) for number in range(count)]


class OpenFoodFacts:
    """Stands in for the web at the HTTP boundary. A product is a dict, and anything else in `products` is a whole answer."""

    def __init__(self):
        self.products: dict = {CODE: product()}
        self.requests: list[httpx.Request] = []
        self.gate = threading.Event()
        self.gate.set()

    @property
    def asked(self) -> list[str]:
        return [request.url.path.split("/")[-1].removesuffix(".json") for request in self.requests]

    def _answer(self, request):
        self.requests.append(request)
        self.gate.wait(5)
        code = self.asked[-1]
        found = self.products.get(code, httpx.Response(404, json={"code": code, "status": 0, "status_verbose": "product not found"}))
        if isinstance(found, Exception):
            raise found
        if isinstance(found, dict):
            return httpx.Response(200, json={"code": code, "status": 1, "product": found}, headers={"Set-Cookie": "session=1"})
        return found

    @contextmanager
    def stream(self, method, url, *, follow_redirects, timeout, headers):
        assert follow_redirects is False and timeout == 6
        with httpx.Client(transport=httpx.MockTransport(self._answer), timeout=timeout) as client:
            with client.stream(method, url, headers=headers) as response:
                yield response


class Firestore:
    """A Firestore client that keeps its collections in memory and applies deletes and increments as the real one does."""

    def __init__(self):
        self.collections: dict[str, dict[str, dict]] = {}
        self.calls: list[str] = []
        self.failure: Exception | None = None
        self.failing = ("read", "write")

    def _call(self, name, retry, timeout):
        self.calls.append(name)
        assert retry is None and 0 < timeout <= 5
        if self.failure and name in self.failing:
            raise self.failure

    def _apply(self, reference, changes):
        from google.cloud.firestore import DELETE_FIELD, Increment

        document = self.collections.setdefault(reference.name, {}).setdefault(reference.id, {})
        for field, value in changes.items():
            if value is DELETE_FIELD:
                document.pop(field, None)
            else:
                document[field] = document.get(field, 0) + value.value if isinstance(value, Increment) else value

    def collection(self, name):
        return SimpleNamespace(document=lambda doc_id: Reference(self, name, doc_id))

    def get_all(self, references, field_paths, *, retry, timeout):
        self._call("read", retry, timeout)
        for reference in references:
            document = self.collections.get(reference.name, {}).get(reference.id)
            yield SimpleNamespace(id=reference.id, exists=document is not None,
                                  to_dict=lambda document=document: document and {f: document[f] for f in field_paths if f in document})

    def batch(self):
        writes = []

        def commit(*, retry, timeout):
            self._call("write", retry, timeout)
            for reference, changes in writes:
                assert reference.id in self.collections[reference.name]
                self._apply(reference, changes)

        return SimpleNamespace(update=lambda reference, changes: writes.append((reference, changes)), commit=commit)


class Reference:
    def __init__(self, client, name, doc_id):
        self.client, self.name, self.id = client, name, doc_id

    def set(self, document, *, merge, retry, timeout):
        assert merge is True
        self.client._call("write", retry, timeout)
        self.client._apply(self, document)

    def update(self, changes, *, retry, timeout):
        assert self.id in self.client.collections[self.name]
        self.client._call("write", retry, timeout)
        self.client._apply(self, changes)


@pytest.fixture
def web(monkeypatch):
    fake = OpenFoodFacts()
    monkeypatch.setattr(off_library.httpx, "stream", fake.stream)
    return fake


@pytest.fixture
def firestore():
    pytest.importorskip("google.cloud.firestore")
    return Firestore()


@pytest.fixture
def library(web, firestore):
    store = object.__new__(ProductStore)
    store._settings, store._lock, store._client = OFF_SETTINGS, threading.Lock(), firestore
    off_library._warn_once.cache_clear()
    return OffLibrary(OFF_SETTINGS, store)


@pytest.fixture
def clock(monkeypatch):
    """Moves the library's own clock, which only its limits and pauses use."""
    ahead = SimpleNamespace(seconds=0.0)
    monkeypatch.setattr(off_library, "time", SimpleNamespace(monotonic=lambda: time.monotonic() + ahead.seconds))
    return ahead


def age(firestore, days, code=CODE) -> datetime:
    then = datetime.now(timezone.utc) - timedelta(days=days)
    firestore.collections[COLLECTION][code]["fetchedAt"] = then
    return then


# --- The parser -------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("fixture", FIXTURES, ids=lambda fixture: fixture["name"])
def test_the_parser_agrees_with_the_app(fixture):
    assert parse_product(fixture["product"]) == fixture["expected"]


def test_the_fixtures_are_many_and_distinct():
    names = [fixture["name"] for fixture in FIXTURES]
    assert len(names) == len(set(names)) >= 20 and sum(fixture["expected"] is None for fixture in FIXTURES) >= 8


def test_numbers_that_python_reads_differently():
    for text in ("1_000", "nan", "infinity", "-inf", "0x", "+0x1", "1e", ".", "٣", "1 2"):
        assert parse_product(product(nutriments={"fat_100g": text}))["nutrition"]["fat"] is None
    assert parse_product(product(nutriments={"fat_100g": 10 ** 400}))["nutrition"]["fat"] is None
    assert parse_product(product(nutriments={"fat_100g": "0O17"}))["nutrition"]["fat"] == 15


def test_names_are_kept_per_language_and_storable():
    now = datetime.now(timezone.utc)
    names = build_document(CODE, product(product_name_th=" มาม่า\n", product_name_en=""), now)["names"]
    assert names == {"default": "มาม่า", "th": "มาม่า", "en": None}
    # Cutting can leave half an emoji, which Firestore cannot store.
    cut = build_document(CODE, product(product_name="ก" * 199 + "🥗", product_name_en=None), now)
    assert cut["name"] == cut["names"]["default"] == "ก" * 199
    assert build_document(CODE, product(product_name="\ud83e", product_name_en=None), now) is None


@pytest.mark.parametrize("modified,kept", [(1700000000, 1700000000), ("1700000000", None), (True, None), (-5, None), (None, None),
                                           (2 ** 70, None)])
def test_the_date_of_the_last_change_is_a_number_or_unknown(modified, kept):
    assert build_document(CODE, product(last_modified_t=modified), datetime.now(timezone.utc))["offLastModified"] == kept


# --- What is saved ----------------------------------------------------------------------------------------------

def test_a_product_is_saved_with_where_it_came_from(library, web, firestore):
    before = datetime.now(timezone.utc)
    library.remember([CODE])
    assert list(firestore.collections) == [COLLECTION] and list(firestore.collections[COLLECTION]) == [CODE]
    document = dict(firestore.collections[COLLECTION][CODE])
    fetched = document.pop("fetchedAt")
    assert before <= fetched <= datetime.now(timezone.utc) and document.pop("lastSeenAt") == fetched
    assert document == {
        "schemaVersion": 2, "barcode": CODE, "name": "Mama", "names": {"default": "มาม่า", "th": None, "en": "Mama"},
        "brand": "Mama", "nutritionBasis": {"amount": 100, "unit": "g"}, "packageSize": 55, "servingSize": None,
        "nutrition": {"calories": 473, "protein": None, "carbs": None, "fat": None, "fiber": None, "sugar": None, "sodium": 2500},
        "imageUrl": IMAGE, "source": "open_food_facts", "licence": "ODbL-1.0", "imageLicence": "CC-BY-SA-3.0",
        "productUrl": f"https://world.openfoodfacts.org/product/{CODE}", "offLastModified": 1700000000, "seenCount": 1,
    }


def test_the_request_is_the_one_open_food_facts_asks_for(library, web):
    web.products[OTHER] = product(OTHER)
    library.remember([CODE, OTHER])
    assert [str(request.url) for request in web.requests] == [
        f"https://world.openfoodfacts.org/api/v2/product/{code}.json?fields=code,product_name,product_name_th,product_name_en,brands,"
        "nutriments,nutrition_data_per,product_quantity_unit,serving_quantity_unit,countries_tags,image_front_small_url,"
        "image_small_url,last_modified_t,quantity,product_quantity,serving_size,serving_quantity" for code in (CODE, OTHER)]
    # The first answer set a cookie.
    assert all(request.headers["user-agent"] == AGENT and "cookie" not in request.headers for request in web.requests)


def test_a_fresh_product_is_only_counted(library, web, firestore):
    library.remember([CODE])
    then = age(firestore, 29)
    web.products[CODE] = product(product_name_en="Changed")
    library.remember([CODE])
    document = firestore.collections[COLLECTION][CODE]
    assert len(web.requests) == 1 and (document["seenCount"], document["fetchedAt"], document["name"]) == (2, then, "Mama")
    assert document["lastSeenAt"] > then


def test_one_read_and_one_write_for_all_fresh_products(library, web, firestore):
    web.products = {code: product(code) for code in codes(8)}
    library.remember(codes(8))
    firestore.calls.clear()
    library.remember(codes(8))
    assert firestore.calls == ["read", "write"]
    assert {document["seenCount"] for document in firestore.collections[COLLECTION].values()} == {2}


def test_a_stale_product_is_replaced_but_keeps_its_count(library, web, firestore, clock):
    library.remember([CODE])
    library.remember([CODE])
    then = age(firestore, 31)
    clock.seconds = 400
    web.products[CODE] = product(brands=None, image_front_small_url=None, nutriments={"proteins_100g": 9})
    library.remember([CODE])
    document = firestore.collections[COLLECTION][CODE]
    assert len(web.requests) == 2 and document["seenCount"] == 3 and document["fetchedAt"] > then
    assert "brand" not in document and "imageUrl" not in document
    assert (document["nutrition"]["calories"], document["nutrition"]["protein"]) == (None, 9)


def test_a_document_without_a_usable_date_counts_as_stale(library, web, firestore):
    firestore.collections[COLLECTION] = {CODE: {"seenCount": 4, "fetchedAt": "yesterday"}}
    library.remember([CODE])
    assert firestore.collections[COLLECTION][CODE]["seenCount"] == 5 and len(web.requests) == 1


@pytest.mark.parametrize("answer", [
    httpx.Response(404, json={"code": CODE, "status": 0, "status_verbose": "product not found"}),
    httpx.Response(200, json={"code": CODE, "status": 0, "status_verbose": "product not found"}),
])
def test_a_removed_product_is_marked_and_can_come_back(library, web, firestore, clock, answer):
    library.remember([CODE])
    then = age(firestore, 31)
    before = dict(firestore.collections[COLLECTION][CODE])
    web.products[CODE] = answer
    clock.seconds = 400
    library.remember([CODE, OTHER])
    document = firestore.collections[COLLECTION][CODE]
    assert document["fetchedAt"] > then and document == {**before, "removedFromOff": True, "fetchedAt": document["fetchedAt"]}
    # Nothing is written for a barcode that was never saved, and the removed one is not asked for again.
    assert list(firestore.collections[COLLECTION]) == [CODE]
    clock.seconds = 800
    library.remember([CODE, OTHER])
    assert web.asked == [CODE, CODE, OTHER] and document["seenCount"] == 2
    age(firestore, 31)
    web.products[CODE] = product()
    library.remember([CODE])
    assert "removedFromOff" not in document and document["seenCount"] == 3


@pytest.mark.parametrize("found", [None, product(countries_tags=["en:france"]), product(product_name="", product_name_en=None),
                                   product(code=OTHER), product(code=None)])
def test_an_unusable_product_is_not_asked_for_again_that_day(library, web, firestore, clock, found):
    web.products = {CODE: found} if found else {}
    for clock.seconds in (0, 400, 23 * 3600):
        library.remember([CODE])
    assert web.asked == [CODE] and firestore.collections == {} and "write" not in firestore.calls
    clock.seconds = 25 * 3600
    library.remember([CODE])
    assert web.asked == [CODE, CODE]


def test_a_saved_product_that_became_unusable_stays_as_it_was(library, web, firestore, clock):
    library.remember([CODE])
    age(firestore, 31)
    before = dict(firestore.collections[COLLECTION][CODE])
    web.products[CODE] = product(countries_tags=["en:france"])
    for clock.seconds in (400, 800):
        library.remember([CODE])
    # Open Food Facts still has it, so it is not marked as removed.
    assert firestore.collections[COLLECTION][CODE] == before and len(web.requests) == 2


def test_the_code_may_differ_in_leading_zeros_only(library, web, firestore):
    web.products = {f"0{CODE}": product()}
    library.remember([f"0{CODE}"])
    (document,) = firestore.collections[COLLECTION].values()
    assert document["barcode"] == f"0{CODE}" == next(iter(firestore.collections[COLLECTION])) and document["imageUrl"] == IMAGE


# --- Trouble and limits -----------------------------------------------------------------------------------------

@pytest.mark.parametrize("answer,busy", [
    (httpx.Response(429, json={"status": 0}), True), (httpx.Response(503, text="busy"), True),
    (httpx.Response(500, json={"status": 0}), False), (httpx.Response(403), False),
    (httpx.Response(302, headers={"location": f"https://example.com/{CODE}"}), False),
    (httpx.Response(200, content=b'{"status": 1, "product": {"code": "' + b"8" * 1_000_000 + b'"}}'), False),
    (httpx.Response(200, text="<html>"), False), (httpx.Response(200, content=b"[" * 100_000), False),
    (httpx.Response(200, json=[]), False), (httpx.Response(200, json={"status": 1}), False),
    # A 404 that is not Open Food Facts speaking.
    (httpx.Response(404, text="<html>Not found"), False), (httpx.Response(404, json={"product": product()}), False),
    (httpx.ConnectError(f"no route to {CODE}"), False), (httpx.ReadTimeout("slow"), False),
])
def test_trouble_is_not_not_found(library, web, firestore, clock, caplog, answer, busy):
    web.products[OTHER] = product(OTHER)
    library.remember([CODE])
    age(firestore, 31)
    before = dict(firestore.collections[COLLECTION][CODE])
    clock.seconds = 400
    web.products[CODE] = answer
    library.remember([CODE, OTHER])
    assert firestore.collections[COLLECTION][CODE] == before
    # After "too many requests" nothing is asked for a minute. Other trouble leaves only this barcode alone, for minutes.
    assert web.asked == [CODE, CODE] + ([] if busy else [OTHER])
    clock.seconds += 59
    library.remember([CODE, OTHER])
    assert web.asked == [CODE, CODE] + ([] if busy else [OTHER])
    clock.seconds += 2
    library.remember([OTHER])
    assert web.asked == [CODE, CODE, OTHER]
    web.products[CODE] = product()
    clock.seconds += 300
    library.remember([CODE])
    assert web.asked[-1] == CODE and len(web.requests) == 4 and caplog.text.count("fetching a product failed") == 1
    assert CODE not in caplog.text


def test_a_slow_answer_is_given_up(library, web, clock, firestore):
    def drip():
        for _ in range(3):
            clock.seconds += 4
            yield b" "

    web.products[CODE] = httpx.Response(200, content=drip())
    library.remember([CODE])
    assert firestore.collections == {} and clock.seconds == 8


def test_fetches_per_minute_and_per_day(library, web, firestore, clock, monkeypatch):
    # Open Food Facts allows 15 a minute, and bans an address that asks for more.
    limit = off_library.FETCHES_PER_MINUTE
    assert limit < 15 and off_library.FETCHES_PER_DAY == 3000
    many = codes(15)
    web.products = {code: product(code) for code in many}
    library.remember(many)
    assert web.asked == many[:limit] == list(firestore.collections[COLLECTION])
    clock.seconds = 59
    library.remember(many)
    assert len(web.requests) == limit
    # What was over the limit is saved by a later search.
    clock.seconds = 61
    library.remember(many)
    assert web.asked == many and firestore.collections[COLLECTION][many[0]]["seenCount"] == 3

    monkeypatch.setattr(off_library, "FETCHES_PER_DAY", 17)
    more = {str(8850000000100 + number): None for number in range(5)}
    clock.seconds = 200
    library.remember(list(more))
    assert len(web.requests) == 17
    library._day = "2026-01-01"
    library.remember(list(more))
    assert len(web.requests) == 20 and len(set(web.asked)) == 20


def test_two_calls_work_at_once_and_never_on_the_same_product(library, web, firestore):
    many = codes(3)
    web.products = {code: product(code) for code in many}
    web.gate.clear()
    calls = [threading.Thread(target=library.remember, args=(wanted,)) for wanted in (many[:2], [many[0], many[2]])]
    for call in calls:
        call.start()
        time.sleep(0.05)
    # A third is dropped at once.
    library.remember([OTHER])
    web.gate.set()
    for call in calls:
        call.join(5)
    assert sorted(web.asked) == many and firestore.calls.count("read") == 2
    library.remember([OTHER])
    assert web.asked[-1] == OTHER


@pytest.mark.parametrize("failing,fetches", [("read", 0), ("write", 1)])
def test_firestore_trouble_stays_quiet_and_does_not_repeat_fetches(library, web, firestore, clock, caplog, failing, fetches):
    firestore.failure, firestore.failing = PermissionError(f"secret {CODE}"), (failing,)
    web.products[OTHER] = product(OTHER)
    library.remember([CODE, OTHER])
    library.remember([CODE])
    assert len(web.requests) == fetches
    assert caplog.messages == ["Open Food Facts library: saving products failed (PermissionError)"]
    firestore.failure, clock.seconds = None, 400
    library.remember([CODE])
    assert firestore.collections[COLLECTION][CODE]["seenCount"] == 1


def test_the_barcodes_left_alone_stay_few(library, web, monkeypatch):
    monkeypatch.setattr(off_library, "REMEMBERED_BARCODES", 3)
    library.remember(codes(5))
    assert list(library._left_alone) == codes(5)[2:]


def test_nothing_about_a_search_is_logged(library, web, caplog):
    caplog.set_level(logging.DEBUG)
    caplog.set_level(logging.DEBUG, logger="httpx")
    web.products[OTHER] = httpx.ConnectError(f"{AGENT} {OTHER}")
    library.remember([CODE, OTHER])
    assert len(web.requests) == 2 and "ConnectError" in caplog.text
    assert CODE not in caplog.text and OTHER not in caplog.text and "contact@" not in caplog.text
    # Other addresses are still logged as before.
    logging.getLogger("httpx").info("HTTP Request: GET https://example.com")
    assert "https://example.com" in caplog.text


# --- Settings ---------------------------------------------------------------------------------------------------

def test_the_user_agent_and_the_food_library_switch_it_on():
    settings = load_off_library_settings(OFF_SECRETS)
    assert (settings.enabled, settings.collection, settings.database, settings.user_agent) == (True, COLLECTION, "(default)", AGENT)
    assert load_off_library_settings({**OFF_SECRETS, "FOOD_CACHE_DATABASE": "nutri-db"}).database == "nutri-db"
    assert load_off_library_settings({**OFF_SECRETS, "FOOD_CACHE_ENABLED": False, "OFF_LIBRARY_ENABLED": "on"}).enabled is True
    assert "example.com" not in repr(settings) and "PRIVATE KEY" not in repr(settings)


@pytest.mark.parametrize("changes,named", [
    ({"OFF_LIBRARY_ENABLED": False}, None), ({"FOOD_CACHE_ENABLED": False}, None), ({"FOOD_CACHE_MATCH_DISTANCE": "close"}, None),
    ({"OFF_LIBRARY_ENABLED": "maybe"}, "OFF_LIBRARY_ENABLED"), ({"OFF_USER_AGENT": ""}, "OFF_USER_AGENT"),
    ({"OFF_USER_AGENT": "secret-agent"}, "OFF_USER_AGENT"), ({"OFF_USER_AGENT": "secret-agent/1.0"}, "OFF_USER_AGENT"),
    ({"OFF_USER_AGENT": "secret-agent/1.0 ()"}, "OFF_USER_AGENT"), ({"OFF_USER_AGENT": "secret-agent (me@example.com)"}, "OFF_USER_AGENT"),
    ({"OFF_USER_AGENT": "secret-agent/1.0 (ฉัน@example.com)"}, "OFF_USER_AGENT"),
    ({"OFF_USER_AGENT": "secret-agent/1.0 (a\nb@example.com)"}, "OFF_USER_AGENT"),
    ({"OFF_USER_AGENT": "secret-agent/1.0 (replace-with-your-email)"}, "OFF_USER_AGENT"),
    ({"OFF_LIBRARY_COLLECTION": "a/b"}, "OFF_LIBRARY_COLLECTION"), ({"OFF_LIBRARY_COLLECTION": "food_cache_v1"}, "OFF_LIBRARY_COLLECTION"),
    ({"OFF_LIBRARY_COLLECTION": "dishes", "FOOD_CACHE_COLLECTION": "dishes"}, "OFF_LIBRARY_COLLECTION"),
    ({"FOOD_CACHE_COLLECTION": COLLECTION}, "OFF_LIBRARY_COLLECTION"),
    ({"OFF_LIBRARY_ENABLED": True, "FOOD_CACHE_ENABLED": False, "FOOD_CACHE_DATABASE": "Bad Name"}, "FOOD_CACHE_DATABASE"),
    ({"OFF_LIBRARY_ENABLED": True, "gcp_service_account": "not json"}, "gcp_service_account"),
])
def test_a_missing_or_invalid_setting_switches_it_off(changes, named, caplog):
    off_library_settings._warn_once.cache_clear()
    for _ in range(2):
        assert load_off_library_settings({**OFF_SECRETS, **changes}).enabled is False
    lines = [message for message in caplog.messages if message.startswith("Open Food Facts")]
    assert len(lines) == (named is not None) and (named is None or named in lines[0])
    assert "secret-agent" not in caplog.text and "example.com" not in caplog.text and "c2VjcmV0" not in caplog.text


def test_a_damaged_key_or_a_missing_package_switches_it_off(monkeypatch, caplog):
    off_library._warn_once.cache_clear()
    assert open_off_library(OffLibrarySettings()) is None
    assert open_off_library(load_off_library_settings(OFF_SECRETS)) is None
    monkeypatch.setattr(off_library, "find_spec", lambda name: None)
    assert open_off_library(OFF_SETTINGS) is None
    assert "starting failed" in caplog.text and "c2VjcmV0" not in caplog.text


@pytest.mark.parametrize("settings", [OFF, ON, load_settings({})])
def test_it_is_announced_without_changing_the_version(settings):
    config = with_off_library(settings).public_config()
    # Photo consent is bound to the version, and this has nothing to do with photos.
    assert config.pop("offLibrary") == {"enabled": True} and config == settings.public_config()
    assert "offLibrary" not in settings.public_config()


# --- The bridge's server side -----------------------------------------------------------------------------------

class Recorder:
    def __init__(self):
        self.calls: list[list[str]] = []
        self.gate = threading.Event()
        self.gate.set()

    def remember(self, barcodes):
        self.calls.append(barcodes)
        self.gate.wait(5)


@pytest.fixture
def provider(monkeypatch):
    fake = Provider()
    monkeypatch.setattr("backend.maxplus._request_json", fake)
    return fake


class Browser(Phone):
    """The Phone of the food library's tests, with an Open Food Facts library as well."""

    def __init__(self, off, settings=None, library=None):
        self.off = off
        super().__init__(library, settings or with_off_library(OFF))
        accept = self.session.accept
        self.session.accept = lambda *args: accept(*args, self.off)

    def remember(self, payload, paced=True, request_id=None):
        if paced:
            self.session.last_off_products = float("-inf")
        self.count += 1
        request_id = request_id or f"products-{self.count}"
        self.session.accept({"frame": self.frame, "nonce": f"n{self.count}", "requests": [
            {"id": request_id, "action": "remember_off_products", "payload": payload}]}, self.settings, self.budget, self.library)
        return [(event["kind"], event.get("code")) for event in self.session.snapshot()["events"] if event["id"] == request_id]


def settle_products():
    for thread in threading.enumerate():
        if thread.name == "nutriai-off-products":
            thread.join(6)
            assert not thread.is_alive()


def test_barcodes_are_accepted_without_consent_or_access_code(provider):
    locked = with_off_library(AnalysisSettings("offline-test-key", "vision-model", OFF.base_url, "sixteen-characters", 20))
    # Without a Maxplus key it works as well.
    for settings in (locked, with_off_library(load_settings({}))):
        browser = Browser(Recorder(), settings)
        assert browser.remember({"barcodes": [CODE, "88501234", CODE]}) == [("accepted", None)]
        settle_products()
        assert browser.off.calls == [[CODE, "88501234"]]
        assert not browser.session.jobs and not browser.session.attempts and browser.budget.count == browser.budget.active == 0
    assert provider.requests == []


@pytest.mark.parametrize("payload", [
    None, {}, {"barcodes": None}, {"barcodes": CODE}, {"barcodes": []}, {"barcodes": codes(16)}, {"barcodes": [int(CODE)]},
    {"barcodes": ["8850123"]}, {"barcodes": ["885012345"]}, {"barcodes": ["88501234567"]}, {"barcodes": [CODE + "12"]},
    {"barcodes": [CODE + "\n"]}, {"barcodes": ["๘๘๕๐๑๒๓๔๕๖๗๘๙"]}, {"barcodes": [CODE, "../x"]}, {"barcodes": [CODE], "query": "mama"},
    {"barcodes": [CODE], "language": "en"}, {"barcodes": [CODE], "products": [{"code": CODE, "product_name": "Mine"}]},
])
def test_anything_but_barcodes_is_refused(payload):
    browser = Browser(Recorder())
    assert read_barcodes(payload) is None and browser.remember(payload) == [("error", "request_invalid")]
    # A refused request does not use up the five seconds.
    assert browser.remember({"barcodes": [CODE]}, paced=False) == [("accepted", None)]
    settle_products()
    assert browser.off.calls == [[CODE]]


def test_one_request_every_five_seconds_and_each_id_once():
    browser = Browser(Recorder())
    assert browser.remember({"barcodes": [CODE]}, request_id="first") == [("accepted", None)]
    assert browser.remember({"barcodes": [OTHER]}, paced=False) == []
    assert browser.remember({"barcodes": [CODE]}, request_id="first") == [("accepted", None)]
    browser.session.last_off_products -= 5
    assert browser.remember({"barcodes": [OTHER]}, paced=False) == [("accepted", None)]
    settle_products()
    assert browser.off.calls == [[CODE], [OTHER]]
    # A request from a page that is gone is not for this session.
    browser.frame = "another-frame"
    assert browser.remember({"barcodes": [CODE]}) == [] and len(browser.off.calls) == 2


def test_with_the_library_off_the_action_is_unknown():
    for off, settings in ((None, with_off_library(OFF)), (Recorder(), OFF)):
        browser = Browser(off, settings)
        assert browser.send("remember_off_products", barcodes=[CODE]) == "request_invalid"
        assert len(browser.session.attempts) == 1 and (off is None or off.calls == [])


def test_no_thread_to_spare_is_not_an_error(monkeypatch):
    browser = Browser(Recorder())

    def refuse(_thread):
        raise RuntimeError("can't start new thread")

    monkeypatch.setattr(threading.Thread, "start", refuse)
    assert browser.remember({"barcodes": [CODE]}) == [("accepted", None)]


def test_a_scan_and_a_product_request_do_not_disturb_each_other(provider, monkeypatch):
    gate = threading.Event()

    async def held(*args, **kwargs):
        await asyncio.to_thread(gate.wait, 5)
        return await provider(*args, **kwargs)

    monkeypatch.setattr("backend.maxplus._request_json", held)
    browser = Browser(Recorder())
    # The products are still being fetched when the scan comes, and the scan is still running when more products come.
    browser.off.gate.clear()
    assert browser.remember({"barcodes": [CODE]}) == [("accepted", None)]
    scan = browser.start("analyze", photo=photo())
    assert browser.remember({"barcodes": [OTHER]}) == [("accepted", None)]
    assert list(browser.session.jobs) == [scan] and len(browser.session.attempts) == 1
    gate.set()
    assert browser.answer(scan)["result"]["analysisProvider"] == "Maxplus"
    settle_threads()
    browser.off.gate.set()
    settle_products()
    assert browser.off.calls == [[CODE], [OTHER]] and browser.budget.count == 1


def test_a_browsers_word_is_never_stored_and_the_food_library_never_touched(provider, library, web, firestore):
    dishes = FakeStore()
    browser = Browser(library, with_off_library(ON), FoodLibrary(SETTINGS, dishes, FakeEmbedder()))
    assert browser.remember({"barcodes": [CODE], "products": [product(product_name_en="Forged")]}) == [("error", "request_invalid")]
    assert browser.remember({"barcodes": [CODE, OTHER]}) == [("accepted", None)]
    settle_products()
    assert list(firestore.collections) == [COLLECTION] and list(firestore.collections[COLLECTION]) == [CODE]
    stored = json.dumps(firestore.collections, default=str)
    assert "Forged" not in stored and "secret" not in stored and "contact@" not in stored
    assert dishes.calls == [] and dishes.documents == {}


# --- The bridge page --------------------------------------------------------------------------------------------

BRIDGE = """
const { readFileSync } = require('node:fs');
const script = /<script>([\\s\\S]*)<\\/script>/.exec(readFileSync(process.argv[1], 'utf8'))[1];
let listen, leave; const toServer = [], toApp = [];
const parent = { postMessage: message => { if (message.type === 'streamlit:setComponentValue') toServer.push(message.value); } };
const app = { parent, postMessage: message => toApp.push(message) };
require('node:vm').runInNewContext(script, { crypto, window: { parent, addEventListener(type, listener) { if (type === 'message') listen = listener; if (type === 'pagehide') leave = listener; } } });
const frame = toServer[0].frame, origin = 'https://app.example', channel = 'nutriai-food-analysis-v1';
const render = args => listen({ source: parent, origin, data: { type: 'streamlit:render', args: { frame, config: null, accepted: [], events: [], ...args } } });
const say = message => listen({ source: app, origin, data: { channel, frame, ...message } });
const ask = (id, action, payload) => say({ type: 'request', id, action, payload });
const waiting = () => toServer.at(-1).requests.map(request => request.id);
const responses = () => toApp.filter(message => message.type === 'response').map(({ id, kind, code }) => [id, kind, code ?? null]);
const code = '8850123456789', photo = process.argv[2], products = { barcodes: [code] };
render({}); say({ type: 'hello' });
const seen = [];
"""


def bridge(scenario: str, picture: str = "AAAA"):
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    page = ROOT / "streamlit_component/index.html"
    done = subprocess.run([node, "-e", BRIDGE + scenario, str(page), picture], capture_output=True, text=True, encoding="utf-8",
                          stdin=subprocess.DEVNULL, timeout=30, check=True)
    return json.loads(done.stdout)


def test_the_page_sends_barcodes_and_a_scan_right_after_them():
    waiting, answers = bridge("""
ask('p1', 'remember_off_products', products); seen.push(waiting());
ask('p2', 'remember_off_products', products); seen.push(waiting());
ask('scan', 'analyze', { photo }); seen.push(waiting());
ask('p3', 'remember_off_products', products); seen.push(waiting());
render({ accepted: ['p1', 'scan'], events: [{ id: 'p1', seq: 1, kind: 'accepted' }] }); seen.push(waiting());
ask('p4', 'remember_off_products', products); seen.push(waiting());
render({ events: [{ id: 'scan', seq: 2, kind: 'result', result: {} }] });
ask('p5', 'remember_off_products', products); seen.push(waiting(), [toServer.at(-1).ack]);
console.log(JSON.stringify([seen, responses()]));
""")
    # p2 finds p1 on its way. p3 and p4 find a scan. Only the scan is ever answered.
    assert waiting == [["p1"], ["p1"], ["p1", "scan"], ["p1", "scan"], [], [], ["p5"], [2]] and answers == [["scan", "result", None]]


def test_the_page_drops_anything_but_barcodes_without_a_word():
    waiting, answers = bridge("""
for (const payload of [undefined, null, 'x', [], {}, { barcodes: code }, { barcodes: [] }, { barcodes: Array(16).fill(code) },
  { barcodes: [8850123456789] }, { barcodes: ['885012345'] }, { barcodes: [code + '\\n'] }, { ...products, query: 'mama' }])
  { ask('bad', 'remember_off_products', payload); seen.push(...waiting()); }
ask('good', 'remember_off_products', { barcodes: Array(15).fill(code) }); seen.push(...waiting());
console.log(JSON.stringify([seen, responses()]));
""")
    assert waiting == ["good"] and answers == []


def test_the_page_and_the_server_understand_each_other(provider):
    values = bridge("""
ask('products', 'remember_off_products', products);
ask('scan', 'analyze', { photo, language: 'en', consent: true, configVersion: '%s' });
console.log(JSON.stringify(toServer));
""" % OFF.public_config()["version"], photo())
    session, off, budget = BrowserSession(), Recorder(), ScanBudget()
    # Streamlit may skip values and only deliver the last one.
    for value in (values[0], values[-1]):
        session.accept(value, with_off_library(OFF), budget, None, off)
    settle_threads()
    settle_products()
    ends = {event["id"]: event["kind"] for event in session.snapshot()["events"]}
    assert off.calls == [[CODE]] and ends == {"products": "accepted", "scan": "result"}
