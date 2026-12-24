"""Search in our copy of Open Food Facts: ranking, loading, the bridge, and the public settings. No Firestore, no network."""

from datetime import datetime, timedelta, timezone
import json
import logging
from pathlib import Path
import threading
import time

import pytest

from test_food_cache import ACCOUNT, OFF
from test_off_library import AGENT, FIXTURES, OFF_SECRETS, Browser, Recorder, bridge

from backend import off_library_settings, off_search
from backend.off_library import build_document
from backend.off_library_settings import load_off_library_settings
from backend.off_search import (CHECK_SECONDS, MAX_RESULTS, RETRY_SECONDS, OffSearch, SearchIndex, index_row, normalize, pack, part_ids,
                                read_query)
from backend.settings import AnalysisSettings, load_settings, with_off_library
from backend.streamlit_transport import CONFIRMED_REQUESTS, OFF_SEARCH_SPACING_SECONDS, BrowserSession, ScanBudget

ROOT = Path(__file__).resolve().parents[1]
BUILT = datetime(2026, 12, 24, 20, 31, 5, tzinfo=timezone.utc)
BUILT_TEXT = "2026-12-24T20:31:05.000Z"


def row(barcode: int, name: str, thai=None, english=None, brand=None, unit="g", kcal=100, image=None) -> list:
    return [str(8850000000000 + barcode), name, thai, english, brand, unit, kcal, 1, 2, 3, None, 4, 500.5, image, 55, None]


SHELF = [
    row(1, "Tom Yum Shrimp Flavour", "มาม่า รสต้มยำกุ้ง", brand="Mama"),
    row(2, "มาม่า"),
    row(3, "Big pack of mama noodles", brand="Mama"),
    row(4, "Supermama sauce", brand="Other"),
    row(5, "Milk", "นมจืด", brand="เมจิ, Meiji", unit="ml"),
    row(6, "ขนมปัง", brand="Farmhouse"),
    row(7, "Café Crème 3in1", brand="Nescafé"),
    row(8, "Coconut water", "น้ำมะพร้าว", unit="ml"),
]


def found(query: str, rows=SHELF) -> list[int]:
    return [int(food["barcode"]) - 8850000000000 for food in SearchIndex("v", BUILT_TEXT, rows).search(query)]


# --- Ranking ----------------------------------------------------------------------------------------------------------

def test_the_ranks_are_barcode_name_start_word_then_anywhere():
    # The names are the longer, the better the match is, so the length does not give this order.
    numbered = [row(4, "A sauce with quite a long name"), row(9, "8850000000004 x")]
    assert found("8850000000004", numbered) == [4, 9]
    ranked = [row(1, "Mama noodles with chicken and egg"), row(2, "Big pack of mama noodles"), row(3, "Supermama"),
              row(4, "Sauce of mamaland"), row(5, "Ma ma")]
    assert found("mama", ranked) == [1, 2, 4, 3, 5]
    # Starts a name; starts a word, also of the brand; somewhere inside a word.
    assert found("mama") == [1, 3, 4] and found("big") == [3]
    assert found("มาม่า") == [2, 1]
    assert found("นม") == [5, 6]


@pytest.mark.parametrize("query, expected", [
    ("MAMA  Shrimp", [1]), ("shrimp mama", [1]), ("ต้มยำ มาม่า", [1]), ("meiji", [5]), ("เมจิ นม", [5]), ("cafe creme", [7]), ("CAFÉ", [7]),
    ("3in1", [7]), ("๓in๑", [7]), ("nescafe", [7]), ("mama meiji", []), ("mama | mama", [1, 3, 4]), ("ไม่มี", []), ("!!", []), ("_ _", []),
    # The vowel am as one letter, as two, and with the tone mark after its first half.
    ("น้ำ", [8]), ("น้\u0e4dา", [8]), ("น\u0e4d้า", [8]),
])
def test_words_in_any_order_and_any_spelling_of_a_letter(query, expected):
    assert found(query) == expected


def test_the_text_as_it_is_comes_before_its_words_in_any_order():
    shelf = [row(1, "Pork sausage", brand="S & P"), row(2, "Soy p"), row(3, "Soypop s"), row(4, "Chocolate", brand="M&M's"),
             row(5, "Mango milk shake"), row(6, "A long name of a root beer", brand="A&W"), row(7, "Water and"), row(8, "Potato", brand="Lay\u2019s"),
             row(9, "Bake a wish")]
    assert found("S&P", shelf)[0] == 1 and found("s&p", shelf)[0] == 1 and found("M&M's", shelf)[0] == 4 and found("m&ms", shelf)[0] == 4
    assert found("A&W", shelf)[0] == 6 and found("lays", shelf) == found("Lay's", shelf) == [8]


def test_a_text_without_spaces_is_found_too():
    shelf = [row(1, "โค้ก ซีโร่", brand="Coca-Cola"), row(2, "โค้ก"), row(3, "Tom hot tea"), row(4, "7 Up", "เซเว่น อัพ")]
    assert found("โค้กซีโร่", shelf) == [1] and found("cocacola", shelf) == [1] and found("เซเว่นอัพ", shelf) == [4]
    # But not from one field into the next, and not with a few letters that fall together by chance.
    assert found("ซีโร่coca", shelf) == [] and found("mho", shelf) == []


def test_a_word_never_matches_across_two_fields():
    assert found("flavourmama") == [] and found("flavour มาม่า") == [1]


def test_a_barcode_may_differ_in_leading_zeros_only():
    short = [["12345670", "Gum", *SHELF[0][2:]], ["0012345670123", "Other", *SHELF[0][2:]]]
    assert [food["name"] for food in SearchIndex("v", BUILT_TEXT, short).search("0000012345670")] == ["Gum"]
    assert [food["name"] for food in SearchIndex("v", BUILT_TEXT, short).search("0012345670123")] == ["Other"]


def test_at_most_fifteen_and_the_shorter_name_first():
    many = [row(number, "Mama " + "x" * (40 - number)) for number in range(40)]
    assert found("mama", many) == list(range(39, 39 - MAX_RESULTS, -1))


def test_a_shelf_of_ten_thousand_is_searched_quickly():
    index = SearchIndex("v", BUILT_TEXT, [row(number, f"Noodles number {number}", f"บะหมี่ {number}", brand="Mama") for number in range(10_000)])
    started = time.perf_counter()
    assert len(index.search("mama บะหมี่ 99")) == MAX_RESULTS
    assert time.perf_counter() - started < 0.5


# --- What a product looks like ----------------------------------------------------------------------------------------

def answer_for_the_fixtures() -> dict:
    """What the app gets for the shared parser fixtures, through the whole way: document, row, pack and search."""
    foods, names = [], []
    for fixture in FIXTURES:
        product = fixture["product"]
        document = build_document(fixture["expected"]["barcode"], product, BUILT) if fixture["expected"] else None
        packed_row = index_row(document) if document else None
        if packed_row:
            _, texts = pack([packed_row])
            foods += SearchIndex("v", BUILT_TEXT, json.loads(texts[0])).search(document["barcode"])
            names.append(fixture["name"])
    return {"fixtures": names, "kind": "off_products", "builtAt": BUILT_TEXT, "products": foods}


def test_the_answer_is_the_one_the_app_was_tested_with():
    # tests/off-search.test.ts reads the same file and compares it with what the app makes of the products themselves.
    # To renew it: PYTHONPATH=.:tests python tests/test_off_search.py
    saved = json.loads((ROOT / "tests/fixtures/off-search-answer.json").read_text(encoding="utf-8"))
    assert saved == answer_for_the_fixtures() and len(saved["products"]) == len(saved["fixtures"]) >= 7


def test_only_products_that_can_be_logged_are_in_the_index():
    document = {"barcode": "8850000000001", "name": "A", "names": {"default": "ก", "th": None, "en": "A"}, "nutritionBasis": {"unit": "g"},
                "nutrition": {"calories": 0.0, "protein": 3.14159, "carbs": None}, "imageUrl": "https://images.openfoodfacts.org/images/x.jpg", "packageSize": 21.123, "servingSize": None}
    assert index_row(document) == ["8850000000001", "A", "ก", None, None, "g", 0, 3.14, None, None, None, None, None, "/images/x.jpg", 21.12, None]
    assert index_row({**document, "removedFromOff": True}) is None
    assert index_row({**document, "nutrition": {"calories": None}}) is None and index_row({**document, "nutrition": None}) is None


# --- Loading ------------------------------------------------------------------------------------------------------------

class Store:
    def __init__(self, rows=SHELF, built=BUILT):
        self.documents: dict[str, dict] = {}
        self.reads: list = []
        self.trouble: Exception | None = None
        self.publish(rows, built)

    def publish(self, rows, built=BUILT):
        version, texts = pack(rows)
        self.documents = {name: {"version": version, "rows": text} for name, text in zip(part_ids(version, len(texts)), texts)}
        self.current = {"schemaVersion": 2, "version": version, "builtAt": built, "rows": len(rows), "parts": len(texts)}

    def meta(self):
        self.reads.append("meta")
        if self.trouble:
            raise self.trouble
        return self.current

    def parts(self, ids):
        self.reads.append(ids)
        return {name: self.documents[name] for name in ids if name in self.documents}


@pytest.fixture
def clock(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(off_search.time, "monotonic", lambda: now[0])
    return now


def look(search: OffSearch) -> str | None:
    """The date after any reading that the question started."""
    search.built_at
    for thread in threading.enumerate():
        if thread.name == "nutriai-off-search":
            thread.join(5)
    return search.built_at


def test_the_index_is_read_once_and_checked_every_six_hours(clock, monkeypatch):
    monkeypatch.setattr(off_search, "PART_BYTES", 300)
    store = Store()
    search = OffSearch(store)
    # The question never waits, so while the reading goes on the answer is that there is nothing yet.
    gate, meta = threading.Event(), store.meta
    store.meta = lambda: gate.wait(5) and meta()
    assert search.built_at is None and search.built_at is None and search.search("mama") is None
    gate.set()
    assert look(search) == BUILT_TEXT and store.reads == ["meta", part_ids(store.current["version"], store.current["parts"])]
    assert store.current["parts"] > 1 and len(search.search("mama")["products"]) == 3
    clock[0] += CHECK_SECONDS - 1
    look(search)
    assert len(store.reads) == 2
    # The same version again costs one read, and only its date changes.
    store.current["builtAt"] = BUILT + timedelta(days=1)
    clock[0] += 1
    assert look(search) == "2026-12-25T20:31:05.000Z" and store.reads[2:] == ["meta"] and len(search.search("mama")["products"]) == 3
    store.publish(SHELF[:1])
    clock[0] += CHECK_SECONDS
    look(search)
    assert len(search.search("mama")["products"]) == 1 and len(store.reads) == 5


def test_without_an_index_there_is_nothing_to_search(clock):
    for meta in (None, {"schemaVersion": 1, "rows": 5}, {"schemaVersion": 2, "rows": 0}):
        store = Store()
        store.current = meta
        search = OffSearch(store)
        assert look(search) is None and search.search("mama") is None and store.reads == ["meta"]
        clock[0] += RETRY_SECONDS - 1
        look(search)
        assert store.reads == ["meta"]
        # The first import may just have finished.
        store.publish(SHELF)
        clock[0] += 1
        assert look(search) == BUILT_TEXT
    store.current = None
    clock[0] += CHECK_SECONDS
    assert look(search) is None and search.search("mama") is None


def test_trouble_keeps_the_index_in_use_and_is_tried_again(clock, caplog):
    caplog.set_level(logging.WARNING)
    store = Store()
    search = OffSearch(store)
    look(search)
    store.trouble = RuntimeError("secret project name")
    clock[0] += CHECK_SECONDS
    assert look(search) == BUILT_TEXT and len(search.search("mama")["products"]) == 3
    assert "RuntimeError" in caplog.text and "secret" not in caplog.text
    store.trouble = None
    store.publish(SHELF[:1])
    clock[0] += RETRY_SECONDS
    look(search)
    assert len(search.search("mama")["products"]) == 1
    # Half an index is worse than the old one.
    store.publish(SHELF)
    store.current["rows"] += 1
    clock[0] += CHECK_SECONDS
    look(search)
    assert len(search.search("mama")["products"]) == 1


def test_parts_that_were_just_replaced_are_looked_up_again(clock):
    store = Store()
    old = dict(store.current)
    store.publish(SHELF[:2])
    new, answers = store.current, [old, store.current]
    store.meta = lambda: answers.pop(0)
    search = OffSearch(store)
    assert look(search) == BUILT_TEXT and search._index.version == new["version"] and answers == []
    # The same again, but it stays broken.
    store.meta = lambda: old
    search = OffSearch(store)
    assert look(search) is None


def test_a_row_that_is_not_one_is_left_out(clock):
    broken = [[], ["x", *SHELF[0][1:]], [*SHELF[0][:5], "kg", *SHELF[0][6:]], [*SHELF[0][:6], None, *SHELF[0][7:]], SHELF[0][:-1]]
    store = Store()
    name = part_ids(store.current["version"], 1)[0]
    store.documents[name]["rows"] = json.dumps([*broken, SHELF[1]])
    store.current["rows"] = 6
    search = OffSearch(store)
    look(search)
    assert len(search._index) == 1
    # A picture address that is not one of theirs is dropped, the product stays.
    assert "previewImageUrl" not in SearchIndex("v", BUILT_TEXT, [row(1, "A", image="/images/../x")]).search("8850000000001")[0]


def test_no_thread_to_spare_is_tried_later(clock, monkeypatch):
    start = threading.Thread.start
    monkeypatch.setattr(threading.Thread, "start", lambda thread: (_ for _ in ()).throw(RuntimeError("can't start new thread")))
    search = OffSearch(Store())
    assert search.built_at is None
    monkeypatch.setattr(threading.Thread, "start", start)
    assert look(search) is None
    clock[0] += RETRY_SECONDS
    assert look(search) == BUILT_TEXT


# --- The bridge ------------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("payload", [None, [], {}, {"query": None}, {"query": 12}, {"query": ""}, {"query": "a"}, {"query": " a "},
                                     {"query": "a" * 121}, {"query": "mama", "language": "th"}, {"q": "mama"}, {"query": ["mama"]}])
def test_only_a_search_text_is_a_request(payload):
    assert read_query(payload) is None


def test_two_to_120_characters_are():
    assert read_query({"query": "นม"}) == "นม" and read_query({"query": "a" * 120}) and read_query({"query": "a b"})
    # As the page counts them: an emoji is two.
    assert read_query({"query": "\N{STEAMING BOWL}"}) and read_query({"query": "\N{STEAMING BOWL}" * 60}) and not read_query({"query": "\N{STEAMING BOWL}" * 61})
    assert not read_query({"query": "\u00a0a\ufeff"})


def test_the_limits_are_the_agreed_ones():
    assert (MAX_RESULTS, CHECK_SECONDS, OFF_SEARCH_SPACING_SECONDS) == (15, 6 * 3600, 1)


class Searcher(Browser):
    def __init__(self, search, settings=None):
        self.searching = search
        super().__init__(Recorder(), settings or with_off_library(OFF, BUILT_TEXT))
        self.session.accept = lambda *args: BrowserSession.accept(self.session, *args[:4], self.off, self.searching)

    def ask(self, payload, paced=True):
        if paced:
            self.session.last_off_search = float("-inf")
        self.count += 1
        request_id = f"search-{self.count}"
        self.session.accept({"frame": self.frame, "nonce": f"n{self.count}", "requests": [
            {"id": request_id, "action": "search_products", "payload": payload}]}, self.settings, self.budget, self.library)
        return [event.get("code") or event["result"] for event in self.session.snapshot()["events"] if event["id"] == request_id]


@pytest.fixture
def ready():
    search = OffSearch(Store())
    look(search)
    return search


def test_a_search_needs_no_consent_no_code_and_no_ai(ready):
    locked = with_off_library(AnalysisSettings("offline-test-key", "vision-model", OFF.base_url, "sixteen-characters", 20), BUILT_TEXT)
    for settings in (locked, with_off_library(load_settings({}), BUILT_TEXT)):
        browser = Searcher(ready, settings)
        [answer] = browser.ask({"query": "มาม่า"})
        assert answer["kind"] == "off_products" and answer["builtAt"] == BUILT_TEXT and [food["name"] for food in answer["products"]] == ["มาม่า", "Tom Yum Shrimp Flavour"]
        assert not browser.session.jobs and not browser.session.attempts and browser.budget.count == browser.budget.active == 0
        # A scan started right after it is not held back by the scans' own spacing.
        assert browser.session.last_attempt == 0.0


def test_one_search_a_second_and_a_refused_one_costs_nothing(ready):
    browser = Searcher(ready)
    assert browser.ask({"query": "a"}) == ["request_invalid"]
    assert browser.ask({"query": "mama"}, paced=False)[0]["kind"] == "off_products"
    assert browser.ask({"query": "milk"}, paced=False) == ["session_rate_limit"]
    browser.session.last_off_search -= 0.9
    assert browser.ask({"query": "milk"}, paced=False) == ["session_rate_limit"]
    browser.session.last_off_search -= 0.1
    assert browser.ask({"query": "milk"}, paced=False)[0]["products"][0]["name"] == "Milk"


def test_without_an_index_or_a_library_the_action_is_unknown(ready):
    for search, settings in ((None, with_off_library(OFF, BUILT_TEXT)), (ready, with_off_library(OFF)), (ready, OFF)):
        browser = Searcher(search, settings)
        assert browser.send("search_products", query="mama") == "request_invalid"
        # As any unknown action always did, it counts as an attempt.
        assert len(browser.session.attempts) == 1


def test_trouble_in_a_search_is_only_an_error_code(ready, monkeypatch, caplog):
    browser = Searcher(ready)
    monkeypatch.setattr(ready, "search", lambda query: (_ for _ in ()).throw(RuntimeError(query)))
    assert browser.ask({"query": "private words"}) == ["service_error"]
    monkeypatch.setattr(ready, "search", lambda query: None)
    assert browser.ask({"query": "private words"}) == ["service_error"] and "private" not in caplog.text


def test_the_page_lets_a_search_run_next_to_a_scan_and_keeps_only_the_newest():
    waiting, answers = bridge("""
ask('scan', 'analyze', { photo }); seen.push(waiting());
ask('s1', 'search_products', { query: 'ma' }); seen.push(waiting());
ask('s2', 'search_products', { query: 'mama' }); seen.push(waiting());
render({ accepted: ['scan', 's1', 's2'], events: [{ id: 's1', seq: 1, kind: 'result', result: {} }] }); seen.push(waiting());
render({ events: [{ id: 's2', seq: 2, kind: 'result', result: {} }, { id: 'scan', seq: 3, kind: 'result', result: {} }] });
ask('s3', 'search_products', { query: 'milk' }); seen.push(waiting());
render({ accepted: ['s3'], events: [{ id: 's3', seq: 4, kind: 'error', code: 'session_rate_limit' }] }); seen.push(waiting(), [toServer.at(-1).ack]);
console.log(JSON.stringify([seen, responses()]));
""")
    assert waiting == [["scan"], ["scan", "s1"], ["scan", "s2"], [], ["s3"], [], [4]]
    assert answers == [["s2", "result", None], ["scan", "result", None], ["s3", "error", "session_rate_limit"]]


def test_the_page_refuses_anything_but_a_search_text():
    waiting, answers = bridge("""
for (const payload of [undefined, null, 'mama', {}, { query: 1 }, { query: 'a' }, { query: '  a  ' }, { query: 'a'.repeat(121) }, { query: 'mama', x: 1 }])
  { ask('bad', 'search_products', payload); seen.push(...waiting()); }
ask('good', 'search_products', { query: 'นม' }); seen.push(...waiting());
console.log(JSON.stringify([seen, responses().length]));
""")
    assert waiting == ["good"] and answers == 9


def test_the_page_and_the_server_understand_each_other(ready):
    values = bridge("""
ask('search', 'search_products', { query: 'มาม่า' });
console.log(JSON.stringify(toServer));
""")
    session = BrowserSession()
    for value in (values[0], values[-1]):
        session.accept(value, with_off_library(OFF, BUILT_TEXT), ScanBudget(), None, Recorder(), ready)
    [event] = session.snapshot()["events"]
    assert (event["id"], event["kind"], len(event["result"]["products"])) == ("search", "result", 2)


def test_a_page_that_outlives_its_session_still_gets_its_answers(ready):
    # The connection was lost, or the server restarted: a new session, and a page that has already seen 12 events.
    values = bridge("""
render({ events: Array.from({ length: 12 }, (_, index) => ({ id: 'old', seq: index + 1, kind: 'progress' })) });
ask('search', 'search_products', { query: 'มาม่า' });
console.log(JSON.stringify(toServer));
""")
    session = BrowserSession()
    session.accept(values[-1], with_off_library(OFF, BUILT_TEXT), ScanBudget(), None, Recorder(), ready)
    [event] = session.snapshot()["events"]
    assert (event["id"], event["seq"]) == ("search", 13)
    _, answers = bridge("""
render({ events: Array.from({ length: 12 }, (_, index) => ({ id: 'old', seq: index + 1, kind: 'progress' })) });
ask('search', 'search_products', { query: 'มาม่า' });
render({ accepted: ['search'], events: [{ id: 'search', seq: %d, kind: 'result', result: {} }] });
console.log(JSON.stringify([seen, responses()]));
""" % event["seq"])
    assert answers == [["search", "result", None]]
    # A new page starts from nothing, whatever a value claims.
    for ack in (-1, True, "9", 2**60, None, 1.5):
        session = BrowserSession()
        session.accept({**values[-1], "ack": ack}, with_off_library(OFF, BUILT_TEXT), ScanBudget(), None, Recorder(), ready)
        assert [event["seq"] for event in session.snapshot()["events"]] == [1]


def test_only_the_latest_requests_are_confirmed_again_and_again(ready):
    browser = Searcher(ready)
    for _ in range(CONFIRMED_REQUESTS + 20):
        browser.ask({"query": "mama"})
    confirmed = browser.session.snapshot()["accepted"]
    assert len(confirmed) == CONFIRMED_REQUESTS and confirmed[-1] == f"search-{browser.count}"
    # An old one is still never done twice, and cancelling it is confirmed so that the page can forget it.
    browser.session.accept({"frame": browser.frame, "nonce": "again", "cancel": ["search-2"], "requests": [
        {"id": "search-3", "action": "search_products", "payload": {"query": "mama"}}]}, browser.settings, browser.budget, None)
    assert browser.session.snapshot()["accepted"][-1] == "search-2" and not [event for event in browser.session.events if event["id"] == "search-3" and event["seq"] > browser.count]


# --- Settings -----------------------------------------------------------------------------------------------------------------

CONTACTS = ["owner@example.com", "a.b+data@mail.example.co.th", "https://example.com", "https://forms.example.com/ask?form=1&lang=th#top"]


@pytest.mark.parametrize("contact", CONTACTS)
def test_a_contact_is_an_email_address_or_an_https_address(contact):
    settings = load_off_library_settings({**OFF_SECRETS, "OFF_DATA_CONTACT": f"  {contact} "})
    assert settings.enabled and settings.data_contact == contact
    public = with_off_library(OFF, BUILT_TEXT, settings.data_contact).public_config()
    assert public["offLibrary"] == {"enabled": True, "copyDate": BUILT_TEXT, "dataContact": contact}
    # Neither the address for Open Food Facts nor anything else of the owner's goes with it.
    assert AGENT not in json.dumps(public) and ACCOUNT["client_email"] not in json.dumps(public)


@pytest.mark.parametrize("contact", [
    "owner", "http://example.com", "javascript:alert(1)", "mailto:owner@example.com", "owner@example.com, other@example.com", "Me <owner@example.com>",
    "https://user:pass@example.com", "https://example.com/ x", 'https://example.com/"x', "https://example.com/<b>", "https://localhost", "https://",
    "owner@localhost", "owner@example.com\nBcc: x@example.com", "@example.com", "https://example.com/" + "a" * 254, "replace-with-your-email@example.com",
    "https://example.com\\@evil.example", "ชื่อ@example.com", "owner@example.com?subject=x"])
def test_anything_else_is_ignored_and_the_library_stays_on(contact, caplog):
    off_library_settings._warn_contact.cache_clear()
    settings = load_off_library_settings({**OFF_SECRETS, "OFF_DATA_CONTACT": contact})
    assert settings.enabled and settings.data_contact == ""
    assert "OFF_DATA_CONTACT" in caplog.text and contact not in caplog.text
    assert with_off_library(OFF, None, settings.data_contact).public_config()["offLibrary"] == {"enabled": True}


def test_a_misplaced_secret_never_becomes_the_contact():
    settings = AnalysisSettings("offline-test-key", "vision-model", OFF.base_url, "sixteen-characters", 20)
    for secret in ("offline-test-key", "sixteen-characters"):
        assert with_off_library(settings, None, f"https://example.com/{secret}").off_data_contact is None


def test_the_copy_date_does_not_touch_photo_consent():
    versions = {settings.public_config()["version"] for settings in (
        OFF, with_off_library(OFF), with_off_library(OFF, BUILT_TEXT), with_off_library(OFF, BUILT_TEXT, "owner@example.com"))}
    assert len(versions) == 1


@pytest.mark.parametrize("name", ["off_search_index_v1", "off_sync_v1"])
def test_products_never_go_into_the_index_or_the_sync_state(name):
    assert not load_off_library_settings({**OFF_SECRETS, "OFF_LIBRARY_COLLECTION": name}).enabled


def test_normalize_is_the_same_twice():
    for text in ("Café  Crème", "น้ำปลา ๑๒", "A_B-C", "İstanbul", "ＡＢＣ"):
        assert normalize(normalize(text)) == normalize(text)


if __name__ == "__main__":
    (ROOT / "tests/fixtures/off-search-answer.json").write_text(
        json.dumps(answer_for_the_fixtures(), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
