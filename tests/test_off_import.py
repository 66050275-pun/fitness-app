"""The import job, the export for people who ask, and the workflow. No network, no Firestore: both are stood in for here."""

from datetime import datetime, timedelta, timezone
import gzip
import json
from pathlib import Path
import re
import subprocess
import sys
from types import SimpleNamespace

from google.cloud.firestore import DELETE_FIELD
import httpx
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import off_export  # noqa: E402
import off_import  # noqa: E402
from backend import off_search  # noqa: E402
from backend.off_library_settings import OffLibrarySettings  # noqa: E402
from backend.off_search import IndexStore, OffSearch, part_ids  # noqa: E402
from off_import import Limits, Stop, as_from_api, run  # noqa: E402
from test_food_cache import ACCOUNT  # noqa: E402

PRODUCTS, INDEX, SYNC = "off_products_v1", "off_search_index_v1", "off_sync_v1"
AGENT = "ExampleApp/1.0 (contact@example.com)"
SETTINGS = OffLibrarySettings(True, user_agent=AGENT, service_account=ACCOUNT)
FULL = "openfoodfacts-products.jsonl.gz"
DAY = 86_400
# The start of the first daily file. The full export of these tests was made after day 5.
START = 1_798_000_000
NOW = datetime(2026, 12, 25, 20, 30, tzinfo=timezone.utc)


def code(number: int) -> str:
    return str(8850000000000 + number)


def daily(number: int) -> str:
    """The name of a daily file: every one starts where the one before it ended."""
    return f"openfoodfacts_products_{START + number * DAY}_{START + (number + 1) * DAY}.json.gz"


def record(number: int = 1, *, kcal: float | None = 450, modified: int = START, **changes) -> dict:
    """A record of the data files as they are now, with the fields that matter here."""
    nutrients = {"energy-kcal": {"value": kcal, "unit": "kcal"}, "proteins": {"value": 9.5, "unit": "g"},
                 "sodium": {"value": 1.5, "unit": "g"}}
    fields = {
        "_id": code(number), "code": code(number), "product_name": f"Noodles {number}", "product_name_en": f"Noodles {number}",
        "product_name_th": f"บะหมี่ {number}", "brands": "Mama,มาม่า", "countries_tags": ["en:thailand"], "lang": "th",
        "last_modified_t": modified, "schema_version": 1004, "quantity": "55 g", "product_quantity": "55", "product_quantity_unit": "g",
        "serving_quantity": 27.5, "serving_quantity_unit": "g",
        "nutrition": {"aggregated_set": {"preparation": "as_sold", "per": "100g", "nutrients": nutrients}} if kcal is not None else {},
        "images": {"selected": {"front": {"th": {"rev": 7, "imgid": 1, "sizes": {"200": {"w": 1, "h": 1}}}}}}, **changes}
    return {name: value for name, value in fields.items() if value is not None}


def packed(records) -> bytes:
    return gzip.compress(b"".join(json.dumps(item, ensure_ascii=False, separators=(",", ":")).encode() + b"\n" for item in records))


class Web:
    """Open Food Facts' file server."""

    def __init__(self):
        self.files: dict[str, bytes] = {}
        self.requests: list[httpx.Request] = []
        # What to do instead of a normal answer, first come first served.
        self.trouble: list = []
        self.etag = '"one"'

    def publish(self, name, records):
        self.files[name] = packed(records)

    def list_daily(self, *numbers):
        self.files["delta/index.txt"] = "".join(f"{daily(number)}\n" for number in sorted(numbers, reverse=True)).encode()

    @property
    def asked(self) -> list[str]:
        return [request.url.path.removeprefix("/data/") for request in self.requests]

    def __call__(self, request):
        self.requests.append(request)
        assert request.headers["User-Agent"] == AGENT and request.url.host == "static.openfoodfacts.org"
        if self.trouble and self.asked[-1] != "delta/index.txt":
            trouble = self.trouble.pop(0)
            if isinstance(trouble, httpx.Response):
                return trouble
            if trouble is not None:
                raise trouble
        content = self.files.get(self.asked[-1])
        if content is None:
            return httpx.Response(404)
        start = int(re.fullmatch(r"bytes=(\d+)-", request.headers["Range"])[1]) if "Range" in request.headers else 0
        if start and request.headers["If-Range"] != self.etag:
            start = 0
        return self.answer(206 if start else 200, content[start:])

    def answer(self, status, content):
        # In pieces, as from a network.
        pieces = (content[at:at + 1000] for at in range(0, len(content), 1000))
        return httpx.Response(status, content=pieces, headers={"ETag": self.etag, "Content-Length": str(len(content))})

    def cut_after(self, name, length):
        """An answer that breaks off."""
        def broken():
            yield self.files[name][:length]
            raise httpx.ReadError("broken")
        return httpx.Response(200, content=broken(), headers={"ETag": self.etag, "Content-Length": str(len(self.files[name]))})


class Firestore:
    """A Firestore client in memory. It writes down what was done, in order."""

    def __init__(self):
        self.collections: dict[str, dict[str, dict]] = {}
        self.log: list[tuple[str, str, str]] = []
        self.fail = lambda action, collection, doc_id: None

    def act(self, action, collection, doc_id, fields=None, merge=False):
        self.fail(action, collection, doc_id)
        self.log.append((action, collection, doc_id))
        documents = self.collections.setdefault(collection, {})
        if action == "delete":
            documents.pop(doc_id, None)
            return
        document = dict(documents.get(doc_id, {})) if merge else {}
        for name, value in fields.items():
            if value is DELETE_FIELD:
                document.pop(name, None)
            else:
                document[name] = value
        documents[doc_id] = document

    def collection(self, name):
        return Collection(self, name)

    def batch(self):
        writes = []

        def commit(*, timeout):
            assert len(writes) <= 500
            for write in writes:
                self.fail("set", write[0], write[1])
            for collection, doc_id, fields, merge in writes:
                self.act("set", collection, doc_id, fields, merge)

        return SimpleNamespace(commit=commit, set=lambda reference, fields, merge: writes.append(
            (reference.parent, reference.id, fields, merge)))

    def get_all(self, references, *, timeout):
        for reference in references:
            yield reference.get(timeout=timeout)

    def written(self, collection=PRODUCTS) -> list[str]:
        return [doc_id for action, name, doc_id in self.log if name == collection and action == "set"]

    @property
    def products(self) -> dict[str, dict]:
        return self.collections.get(PRODUCTS, {})

    @property
    def meta(self) -> dict:
        return self.collections[INDEX]["meta"]

    def rows(self) -> list[list]:
        return [row for name in part_ids(self.meta["version"], self.meta["parts"])
                for row in json.loads(self.collections[INDEX][name]["rows"])]


class Reference:
    def __init__(self, client, parent, doc_id):
        self.client, self.parent, self.id = client, parent, doc_id

    def get(self, *, timeout):
        document = self.client.collections.get(self.parent, {}).get(self.id)
        return SimpleNamespace(id=self.id, exists=document is not None, to_dict=lambda: None if document is None else dict(document))

    def set(self, fields, *, timeout):
        self.client.act("set", self.parent, self.id, fields)

    def delete(self, *, timeout):
        self.client.act("delete", self.parent, self.id)


class Collection:
    def __init__(self, client, name, after="", size=None, fields=()):
        self.client, self.name, self.after, self.size, self.fields = client, name, after, size, fields

    def document(self, doc_id):
        return Reference(self.client, self.name, doc_id)

    def list_documents(self, *, timeout):
        return [self.document(doc_id) for doc_id in self.client.collections.get(self.name, {})]

    def select(self, fields):
        return Collection(self.client, self.name, self.after, self.size, fields)

    def order_by(self, field):
        assert field == "__name__"
        return self

    def limit(self, size):
        return Collection(self.client, self.name, self.after, size, self.fields)

    def start_after(self, snapshot):
        return Collection(self.client, self.name, snapshot.id, self.size, self.fields)

    def stream(self, *, timeout):
        self.client.fail("read", self.name, "")
        ids = sorted(doc_id for doc_id in self.client.collections.get(self.name, {}) if doc_id > self.after)
        for doc_id in ids[:self.size]:
            document = dict(self.client.collections[self.name][doc_id])
            chosen = {name: value for name, value in document.items() if not self.fields or name in self.fields}
            yield SimpleNamespace(id=doc_id, exists=True, to_dict=lambda chosen=chosen: chosen)


class Job:
    def __init__(self):
        self.web, self.firestore, self.now = Web(), Firestore(), NOW
        self.web.list_daily(*range(7))
        # The newest change tells when the export was made.
        self.web.publish(FULL, [record(1, modified=START + 5 * DAY + 100), record(2), record(3)])
        for number in range(7):
            self.web.publish(f"delta/{daily(number)}", [])

    def run(self, mode="full", limits=None):
        self.firestore.log.clear()
        self.web.requests.clear()
        self.now += timedelta(days=1)
        with httpx.Client(transport=httpx.MockTransport(self.web), headers={"User-Agent": AGENT}) as client:
            return run(mode, self.firestore, client, SETTINGS, limits or Limits(), self.now)

    @property
    def last_file(self):
        return self.firestore.collections[SYNC]["state"]["lastDeltaFile"]


@pytest.fixture
def job(monkeypatch):
    monkeypatch.setattr(off_import.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(off_import, "CHUNK_BYTES", 10)
    return Job()


# --- What is read ------------------------------------------------------------------------------------------------

def test_a_full_run_saves_named_thai_products_only(job):
    job.web.publish(FULL, [
        record(1), record(2, countries_tags=["en:france"]), record(3, product_name=None, product_name_en=None, product_name_th=None),
        record(4, code="12345"), record(5, kcal=None), record(6, countries_tags=["en:france"], labels_tags=["en:thailand"]),
        record(7, countries_tags=["en:france", "en:thailand"])])
    counts = job.run()
    assert sorted(job.firestore.products) == [code(1), code(5), code(7)]
    assert (counts.read, counts.kept, counts.written, counts.unchanged, counts.removed, counts.failed) == (7, 3, 3, 0, 0, 0)
    saved = job.firestore.products[code(1)]
    assert saved == {
        "schemaVersion": 2, "barcode": code(1), "name": "Noodles 1", "brand": "Mama, มาม่า",
        "names": {"default": "Noodles 1", "th": "บะหมี่ 1", "en": "Noodles 1"},
        "imageUrl": "https://images.openfoodfacts.org/images/products/885/000/000/0001/front_th.7.200.jpg",
        "nutritionBasis": {"amount": 100, "unit": "g"}, "packageSize": 55.0, "servingSize": 27.5,
        "nutrition": {"calories": 450.0, "protein": 9.5, "carbs": None, "fat": None, "fiber": None, "sugar": None, "sodium": 1500.0},
        "source": "open_food_facts", "licence": "ODbL-1.0", "imageLicence": "CC-BY-SA-3.0",
        "productUrl": f"https://world.openfoodfacts.org/product/{code(1)}", "offLastModified": START,
        "fetchedAt": job.now, "importedAt": job.now, "importSource": f"full {FULL}"}
    # Search has only what can be logged, with how much is in the package.
    assert [(row[0], *row[-2:]) for row in job.firestore.rows()] == [(code(1), 55, 27.5), (code(7), 55, 27.5)]


OLD = {"energy-kcal_100g": 40, "proteins_100g": 1}


@pytest.mark.parametrize("changes, per, nutriments", [
    ({}, "100g", {"energy-kcal_100g": 450, "proteins_100g": 9.5, "sodium_100g": 1.5}),
    ({"nutrition": {"aggregated_set": {"preparation": "as_sold", "per": "100ml", "nutrients": {"fat": {"value": 1, "unit": "g"}}}},
      "nutrition_data_per": "serving", "product_quantity_unit": "g"}, "100ml", {"fat_100g": 1}),
    # Of the prepared food, in a unit that is not the usual one, or not there: not known.
    ({"nutrition": {"aggregated_set": {"preparation": "prepared", "per": "100ml", "nutrients": {"fat": {"value": 1, "unit": "g"}}}}},
     "100g", {}),
    ({"nutrition": {"aggregated_set": {"preparation": "as_sold", "per": "100g", "nutrients": {"fat": {"value": 1, "unit": "mg"}}}}},
     "100g", {}),
    ({"nutrition": {"aggregated_set": None}}, "100g", {}), ({"nutrition": []}, "100g", {}), ({"nutrition": None}, "100g", None),
    # Records from before the change. The API says ml for a drink there, whatever the record says.
    ({"nutriments": OLD, "nutrition": None, "nutrition_data_per": "100g", "product_quantity_unit": "ml"}, "100ml", OLD),
    ({"nutriments": OLD, "nutrition": None, "nutrition_data_per": "serving", "product_quantity_unit": "g", "serving_quantity_unit": "ml"},
     "100g", OLD),
    ({"nutriments": OLD, "nutrition": None, "nutrition_data_per": "serving", "product_quantity_unit": None, "serving_quantity_unit": "ml"},
     "100ml", OLD),
    ({"nutriments": OLD, "nutrition": None, "nutrition_data_per": "serving", "product_quantity_unit": None, "serving_quantity_unit": None}, "100g", OLD),
    ({"nutriments": OLD, "nutrition": None, "nutrition_data_per": "100ml", "product_quantity_unit": None, "serving_quantity_unit": None}, "100ml", OLD),
])
def test_both_forms_of_nutrition_become_what_the_api_answers(changes, per, nutriments):
    product = as_from_api(record(**changes))
    assert (product["nutrition_data_per"], product.get("nutriments")) == (per, nutriments)


def front(**languages):
    return {language: {"rev": rev, "sizes": {"200": {}}} for language, rev in languages.items()}


@pytest.mark.parametrize("barcode, images, lang, expected", [
    ("8850000000001", {"selected": {"front": front(th=3, en="4")}}, "th", "885/000/000/0001/front_en.4"),
    ("8850000000001", {"selected": {"front": front(fr=3, th=4)}}, "fr", "885/000/000/0001/front_fr.3"),
    ("8850000000001", {"selected": {"front": front(ro=3)}}, "en", "885/000/000/0001/front_ro.3"),
    ("20443382", {"selected": {"front": front(en=93)}}, "en", "000/002/044/3382/front_en.93"),
    ("88500000000017", {"front_th": {"rev": "5", "sizes": {"200": {}}}, "1": {}, "ingredients_en": {"rev": 1}}, "th", "885/000/000/00017/front_th.5"),
    ("8850000000001", {"selected": {"front": {"th": {"rev": 3, "sizes": {"100": {}}}}}}, "th", None),
    ("8850000000001", {"selected": {"front": {"th": {"rev": "3/../x", "sizes": {"200": {}}}}}}, "th", None),
    ("8850000000001", {"uploaded": {"1": {}}}, "th", None), ("8850000000001", [], ["en"], None), ("8850000000001", None, None, None),
])
def test_the_picture_address_is_built_as_the_api_does(barcode, images, lang, expected):
    raw = {"code": barcode, "images": images, "lang": lang}
    address = as_from_api(raw)["image_front_small_url"]
    assert address == (expected and f"https://images.openfoodfacts.org/images/products/{expected}.200.jpg")
    # The one parser takes it as it is.
    parsed = off_import.build_document(barcode, {**as_from_api(raw), "product_name": "x", "countries_tags": ["en:thailand"]}, NOW)
    assert parsed.get("imageUrl") == address


# --- What is written ----------------------------------------------------------------------------------------------

def test_unchanged_products_are_not_written_again(job):
    job.run()
    before = json.dumps(job.firestore.products, default=str)
    counts = job.run()
    assert (counts.kept, counts.written, counts.unchanged) == (3, 0, 3) and job.firestore.written() == []
    assert json.dumps(job.firestore.products, default=str) == before
    # The index has the same content too, so only its date is new.
    assert job.firestore.written(INDEX) == ["meta"] and job.firestore.meta["builtAt"] == job.now


def test_what_a_search_wrote_survives_an_import(job):
    seen = datetime(2026, 12, 1, tzinfo=timezone.utc)
    job.firestore.collections[PRODUCTS] = {code(1): {
        "schemaVersion": 1, "barcode": code(1), "name": "Old", "names": {}, "brand": "Old brand", "imageUrl": "https://old.example",
        "nutritionBasis": {"amount": 100, "unit": "g"}, "nutrition": {"calories": 1}, "offLastModified": START - 1,
        "fetchedAt": seen, "lastSeenAt": seen, "seenCount": 12}}
    job.web.publish(FULL, [record(1, brands=None, images=None), record(2)])
    job.run()
    saved = job.firestore.products[code(1)]
    assert (saved["fetchedAt"], saved["lastSeenAt"], saved["seenCount"]) == (seen, seen, 12)
    assert saved["name"] == "Noodles 1" and "brand" not in saved and "imageUrl" not in saved and saved["importedAt"] == job.now
    # A new one counts as fetched now and as never seen.
    assert job.firestore.products[code(2)]["fetchedAt"] == job.now
    assert not {"seenCount", "lastSeenAt"} & set(job.firestore.products[code(2)])


def test_a_newer_state_from_a_search_is_not_overwritten(job):
    job.run()
    job.firestore.products[code(1)] |= {"name": "Newer", "offLastModified": START + 6 * DAY}
    assert job.run().unchanged == 3 and job.firestore.products[code(1)]["name"] == "Newer"


def test_what_a_search_saves_during_the_run_is_not_undone(job):
    job.run()
    def save_meanwhile(action, collection, doc_id):
        # The products are read, and by then the long download is over.
        if (action, collection) == ("read", PRODUCTS):
            job.firestore.products[code(1)] |= {"name": "Fresh from the API", "offLastModified": START + 6 * DAY}
    job.web.publish(FULL, [record(1, modified=START + 5 * DAY + 200), record(2, modified=START + 5 * DAY + 200), record(3)])
    job.firestore.fail = save_meanwhile
    job.run()
    assert job.firestore.products[code(1)]["name"] == "Fresh from the API" and job.firestore.written() == [code(2)]


def test_the_run_never_reads_when_users_found_a_product(job, monkeypatch):
    job.run()
    job.firestore.products[code(1)] |= {"seenCount": 5, "lastSeenAt": NOW}
    held = []
    put = off_import.Products.put
    monkeypatch.setattr(off_import.Products, "put", lambda self, *args: held.append(self.saved) or put(self, *args))
    job.run()
    assert held and not {"seenCount", "lastSeenAt", "importedAt"} & {name for document in held[0].values() for name in document}
    assert job.firestore.products[code(1)]["seenCount"] == 5


def test_a_full_run_marks_what_is_gone_and_clears_it_when_it_is_back(job):
    job.run()
    everything = job.web.files[FULL]
    job.web.publish(FULL, [record(1, modified=START + 5 * DAY + 100), record(3)])
    # A search fetched this one after the export was made, so it cannot be in there.
    job.firestore.products["8851111111111"] = {**job.firestore.products[code(1)], "barcode": "8851111111111", "offLastModified": START + 7 * DAY}
    counts = job.run()
    gone = job.firestore.products[code(2)]
    assert counts.removed == 1 and gone["removedFromOff"] is True and gone["name"] == "Noodles 2" and gone["importedAt"] == job.now
    assert "removedFromOff" not in job.firestore.products["8851111111111"]
    assert [row[0] for row in job.firestore.rows()] == [code(1), code(3), "8851111111111"]
    assert job.run().removed == 0 and job.firestore.written() == []
    job.web.files[FULL] = everything
    assert job.run().written == 1 and "removedFromOff" not in job.firestore.products[code(2)]
    assert code(2) in [row[0] for row in job.firestore.rows()]


# --- Daily files ---------------------------------------------------------------------------------------------------

def test_daily_files_are_applied_in_order_and_the_last_one_is_remembered(job):
    job.run()
    # The export was made during day 5, so what was not surely in it is read again: from the end of day 3 on.
    assert job.last_file == daily(3)
    job.web.publish(f"delta/{daily(4)}", [record(1, modified=START + 4 * DAY)])
    job.web.publish(f"delta/{daily(5)}", [record(1, kcal=100, modified=START + 5 * DAY + 200), record(9, modified=START + 5 * DAY + 300)])
    job.web.publish(f"delta/{daily(6)}", [record(1, kcal=200, modified=START + 6 * DAY + 5), record(8, countries_tags=["en:france"])])
    counts = job.run("delta")
    assert job.web.asked == ["delta/index.txt", *(f"delta/{daily(number)}" for number in (4, 5, 6))]
    # One product, one write, with its newest state.
    assert sorted(job.firestore.written()) == [code(1), code(9)] and (counts.read, counts.kept, counts.written) == (5, 2, 2)
    assert job.firestore.products[code(1)]["nutrition"]["calories"] == 200
    assert job.firestore.products[code(1)]["importSource"] == f"delta {daily(6)}"
    assert job.last_file == daily(6)
    assert job.run("delta").written == 0 and job.web.asked == ["delta/index.txt"]


def test_a_delta_marks_a_product_that_is_not_thai_or_has_no_name_any_more(job):
    job.run()
    names = dict.fromkeys(("product_name", "product_name_en", "product_name_th"))
    later = {"modified": START + 6 * DAY}
    job.web.publish(f"delta/{daily(5)}", [record(1, countries_tags=["en:france"], **later), record(2, **names, **later),
                                          # An older state than the saved one says nothing.
                                          record(3, countries_tags=[], modified=START)])
    counts = job.run("delta")
    assert counts.removed == 2 and [row[0] for row in job.firestore.rows()] == [code(3)]
    assert job.firestore.products[code(1)]["removedFromOff"] and job.firestore.products[code(2)]["name"] == "Noodles 2"
    # The same files again change nothing, and a later change brings the product back.
    job.firestore.collections[SYNC]["state"]["lastDeltaFile"] = daily(4)
    assert job.run("delta").removed == 0 and job.firestore.written() == []
    job.web.publish(f"delta/{daily(7)}", [record(1, modified=START + 7 * DAY)])
    job.web.list_daily(*range(1, 8))
    assert job.run("delta").written == 1 and "removedFromOff" not in job.firestore.products[code(1)]


@pytest.mark.parametrize("state", [None, {"lastDeltaFile": None}, {"lastDeltaFile": daily(0)}])
def test_a_gap_in_the_daily_files_runs_full(job, state):
    if state:
        job.run()
        job.firestore.collections[SYNC]["state"] = dict(state)
    job.web.list_daily(*range(2, 7))
    job.run("delta")
    assert job.web.asked == ["delta/index.txt", FULL] and job.last_file == daily(3)
    assert job.firestore.collections[SYNC]["state"]["lastMode"] == "full"


def test_a_deleted_product_does_not_come_back_with_an_older_daily_file(job):
    job.run()
    # It changed on day 4, so the file of that day has it. Then it was deleted, so the next export has it no more.
    old = record(2, modified=START + 4 * DAY + 100)
    job.web.publish(f"delta/{daily(4)}", [old, record(7, modified=START + 4 * DAY + 200)])
    job.web.publish(FULL, [record(1, modified=START + 5 * DAY + 100), record(3)])
    job.firestore.collections[SYNC]["state"]["lastDeltaFile"] = None
    assert job.run().removed == 1 and job.last_file == daily(3)
    # This run reads the file of day 4. Neither the product we had nor one we never had is in the export, so both are gone.
    assert job.run("delta").written == 0 and job.web.asked[1] == f"delta/{daily(4)}"
    assert job.firestore.products[code(2)]["removedFromOff"] and code(7) not in job.firestore.products
    # What changed while the export was made is taken, because it may have missed that.
    job.firestore.collections[SYNC]["state"]["lastDeltaFile"] = daily(3)
    job.web.publish(f"delta/{daily(4)}", [record(8, modified=START + 5 * DAY - 100)])
    assert job.run("delta").written == 1 and code(8) in job.firestore.products


def test_a_product_made_while_the_export_was_is_not_marked_as_gone(job):
    job.run()
    job.firestore.products["8851111111111"] = {**job.firestore.products[code(1)], "barcode": "8851111111111", "offLastModified": START + 5 * DAY}
    assert job.run().removed == 0 and "removedFromOff" not in job.firestore.products["8851111111111"]


def test_a_full_run_never_goes_back_behind_the_last_daily_file(job, capsys):
    job.run()
    job.run("delta")
    assert job.last_file == daily(6)
    job.run()
    assert job.last_file == daily(6) and job.run("delta").read == 0
    # The export is not made any more, and all daily files are newer than it.
    job.web.list_daily(*range(20, 33))
    for number in range(20, 34):
        job.web.publish(f"delta/{daily(number)}", [record(50, modified=START + number * DAY + 5)])
    job.now = datetime.fromtimestamp(START + 33 * DAY, timezone.utc)
    capsys.readouterr()
    job.run()
    assert "::warning::The full export of Open Food Facts is 29 days old." in capsys.readouterr().out
    # It goes on with the daily files there are, and does not start a full run every night.
    assert job.last_file == daily(20) and job.run("delta").written == 1 and job.last_file == daily(32)
    job.web.list_daily(*range(21, 34))
    assert job.run().unchanged == 3 and job.last_file == daily(32)


def test_documents_of_an_older_form_are_all_written_again(job):
    job.run()
    del job.firestore.collections[SYNC]["state"]["schemaVersion"]
    for document in job.firestore.products.values():
        document |= {"schemaVersion": 1}
        del document["packageSize"]
    # The daily files have only what changed, so a delta run reads everything, once.
    counts = job.run("delta")
    assert job.web.asked == ["delta/index.txt", FULL] and counts.written == 3
    assert {document["packageSize"] for document in job.firestore.products.values()} == {55}
    assert job.run("delta").read == 0 and FULL not in job.web.asked


def test_a_new_form_does_not_bring_back_what_the_daily_files_had_changed(job):
    job.run()
    job.web.publish(f"delta/{daily(5)}", [record(1, kcal=300, modified=START + 5 * DAY + 200), record(9, modified=START + 5 * DAY + 300)])
    job.run("delta")
    job.firestore.collections[SYNC]["state"]["schemaVersion"] = 1
    for document in job.firestore.products.values():
        document |= {"schemaVersion": 1}
    # The full export is older than that daily file, so the file is read again the night after.
    job.run("delta")
    job.run("delta")
    assert job.firestore.products[code(1)]["nutrition"]["calories"] == 300
    assert {document["schemaVersion"] for document in job.firestore.products.values()} == {2} and code(9) in job.firestore.products
    assert job.run("delta").read == 0


def test_only_known_file_names_become_addresses(job):
    job.run()
    job.web.files["delta/index.txt"] += b"../../secret.json.gz\nopenfoodfacts_products_9_9.json.gz\nhttps://example.com/x.json.gz\n"
    job.run("delta")
    assert job.web.asked == ["delta/index.txt", *(f"delta/{daily(number)}" for number in (4, 5, 6))]


# --- The index -----------------------------------------------------------------------------------------------------

def test_new_parts_then_meta_then_the_old_parts_go(job, monkeypatch):
    monkeypatch.setattr(off_search, "PART_BYTES", 250)
    job.run()
    old = [name for name in job.firestore.collections[INDEX] if name != "meta"]
    assert len(old) == 3
    job.web.publish(FULL, [record(number, modified=START + 6 * DAY) for number in range(1, 8)])
    job.run()
    steps = [(action, name) for action, collection, name in job.firestore.log if collection == INDEX]
    new = part_ids(job.firestore.meta["version"], 7)
    assert steps == [*(("set", name) for name in new), ("set", "meta"), *(("delete", name) for name in sorted(old))]
    assert not set(old) & set(new) and sorted(job.firestore.collections[INDEX]) == sorted(["meta", *new])
    meta = job.firestore.meta
    assert (meta["rows"], meta["parts"], meta["licence"], meta["source"]) == (7, 7, "ODbL-1.0", "Open Food Facts")
    assert "Open Database License" in meta["attribution"]


def test_every_part_fits_a_document():
    rows = [[code(number), "น" * 200, "ชื่อ" * 50, None, "ยี่ห้อ" * 20, "g", *[1.25] * 7, None] for number in range(3000)]
    version, texts = off_search.pack(rows)
    assert len(texts) > 2 and all(len(text.encode()) < 900_000 for text in texts)
    assert [row for text in texts for row in json.loads(text)] == rows
    # The same content is the same version, in any order.
    assert off_search.pack(reversed(rows)) == (version, texts) and off_search.pack(rows[1:])[0] != version


@pytest.mark.parametrize("action, collection, doc_id", [
    ("set", PRODUCTS, code(3)), ("set", INDEX, "part"), ("set", INDEX, "meta"), ("delete", INDEX, "part"), ("set", SYNC, "state")])
def test_a_run_that_fails_leaves_an_index_that_works(job, action, collection, doc_id):
    job.run()
    before = job.firestore.meta["version"]
    job.web.publish(FULL, [record(number, kcal=100, modified=START + 6 * DAY) for number in range(1, 5)])

    def fail(*step):
        if step[:2] == (action, collection) and step[2].startswith(doc_id):
            raise RuntimeError(f"no more quota for {doc_id}")

    job.firestore.fail = fail
    with pytest.raises((Stop, RuntimeError)):
        job.run()
    # Whatever is stored now, a reader finds a whole index: the old one, or once meta was written the new one.
    store = IndexStore(SETTINGS)
    store._client = job.firestore
    search = OffSearch(store)
    search.check()
    replaced = (action, collection) in (("delete", INDEX), ("set", SYNC))
    assert (job.firestore.meta["version"] != before) == replaced and len(search.search("noodles")["products"]) == (4 if replaced else 3)
    # The state did not move, so the next run does it again.
    assert job.last_file == daily(3)
    job.firestore.fail = lambda *step: None
    job.run()
    assert job.firestore.meta["rows"] == 4 and len(job.firestore.collections[INDEX]) == 2


# --- Limits and trouble ----------------------------------------------------------------------------------------------

def stopped(job, text, mode="full", **limits):
    """The run ends with this message and touches neither products nor index."""
    with pytest.raises(Stop, match=text):
        job.run(mode, Limits(**limits) if limits else None)
    assert not any(collection in (PRODUCTS, INDEX) for _, collection, _ in job.firestore.log)


def test_a_download_over_the_limit_or_a_run_that_takes_too_long_stops(job, monkeypatch, capsys):
    assert (off_import.MAX_DOWNLOAD_GB, off_import.MAX_SECONDS) == (15, 50 * 60)
    job.run()
    stopped(job, "too long", seconds=-1)
    stopped(job, "over the limit of 0 GB", gigabytes=0)
    size = len(job.web.files[FULL])
    limits = Limits()
    limits.left = size - 1
    with pytest.raises(Stop, match="OFF_MAX_DOWNLOAD_GB"):
        limits.expect(size)
    assert capsys.readouterr().out.count("::warning::") == 0
    limits.left = size + 1
    limits.expect(size)
    assert "::warning::" in capsys.readouterr().out
    # The size that was announced is not trusted either.
    with pytest.raises(Stop, match="GB were downloaded"):
        limits.use(size + 2)


def test_a_broken_download_goes_on_where_it_stopped(job):
    whole = len(job.web.files[FULL])
    job.web.trouble = [httpx.ConnectError("x"), httpx.Response(503), job.web.cut_after(FULL, whole // 2)]
    assert job.run().kept == 3
    assert [request.headers.get("Range") for request in job.web.requests if request.url.path.endswith(FULL)] == [None, None, None, f"bytes={whole // 2 // 10 * 10}-"]


def test_a_file_that_was_replaced_meanwhile_is_not_glued_to_the_first_half(job):
    job.run()
    job.web.trouble = [job.web.cut_after(FULL, 100)]
    # The first answer already has the old mark. Everything after it has the new one.
    job.web.etag = '"two"'
    stopped(job, "HTTP 200")


@pytest.mark.parametrize("trouble, text", [
    ([httpx.ConnectError("secret address")] * 6, "ConnectError"), ([httpx.Response(403)], "HTTP 403"), ([httpx.Response(200, content=iter([b"x"]))], "how large")])
def test_a_download_that_cannot_work_stops_the_run(job, trouble, text):
    job.run()
    job.web.trouble = trouble
    stopped(job, text)


def test_a_damaged_or_cut_off_file_is_refused(job):
    job.run()
    whole = job.web.files[FULL]
    for content, text in ((whole[:-9], "not complete"), (b"\x1f\x8b" + b"x" * 50, "damaged"), (whole[:40] + b"\0" * 9 + whole[49:], "damaged|not complete")):
        job.web.files[FULL] = content
        stopped(job, text)


def test_several_gzip_files_in_a_row_are_one_file(job):
    job.web.files[FULL] = packed([record(1)]) + packed([record(2)])
    assert job.run().kept == 2


def test_a_file_in_another_format_is_refused_before_anything_is_written(job):
    many = [record(number, modified=START + 5 * DAY) for number in range(300)]
    job.web.publish(FULL, many)
    job.run()
    # A new name for the nutrition, as in 2025.
    changed = [{**{name: value for name, value in item.items() if name != "nutrition"}, "nutrition_v3": {}, "last_modified_t": START + 6 * DAY} for item in many]
    job.web.publish(FULL, changed)
    stopped(job, "changed its data format")
    job.web.publish(f"delta/{daily(6)}", changed)
    stopped(job, "changed its data format", mode="delta")


def test_an_export_that_lost_most_products_is_refused(job):
    many = [record(number, modified=START + (0 if number else 5 * DAY)) for number in range(300)]
    job.web.publish(FULL, many)
    job.run()
    job.web.publish(FULL, many[:200])
    stopped(job, "far fewer")
    job.web.publish(FULL, many[:215])
    assert job.run().removed == 85
    job.web.publish(FULL, [])
    stopped(job, "no Thai product")


def test_a_first_run_without_a_thai_product_stops(job):
    job.web.publish(FULL, [record(1, countries_tags=["en:france"])])
    stopped(job, "no Thai product")


# --- The command ------------------------------------------------------------------------------------------------------

KEY = json.dumps(ACCOUNT)


@pytest.fixture
def command(job, monkeypatch, capsys):
    for name in ("GCP_SERVICE_ACCOUNT_JSON", "OFF_USER_AGENT", "FOOD_CACHE_DATABASE", "OFF_LIBRARY_COLLECTION", "OFF_MAX_DOWNLOAD_GB", "GITHUB_EVENT_NAME"):
        monkeypatch.delenv(name, raising=False)
    opened = []
    monkeypatch.setattr(off_import, "open_client", lambda settings: opened.append(settings) or job.firestore)
    client = httpx.Client
    monkeypatch.setattr(off_import.httpx, "Client", lambda **options: client(transport=httpx.MockTransport(job.web), **options))

    def call(mode="full", **environment):
        for name, value in environment.items():
            monkeypatch.setenv(name, value)
        status = off_import.main([mode])
        output = capsys.readouterr()
        return status, output.out + output.err
    call.opened = opened
    return call


def test_the_command_prints_counts_and_never_a_product_or_a_secret(job, command):
    status, output = command(GCP_SERVICE_ACCOUNT_JSON=KEY, OFF_USER_AGENT=AGENT)
    assert status == 0 and "read 3, kept 3, written 3, unchanged 0, removed 0, failed 0" in output
    assert (command.opened[0].collection, command.opened[0].database) == (PRODUCTS, "(default)")

    def refuse(action, collection, doc_id):
        if action == "set":
            raise RuntimeError(f"quota {doc_id} {KEY}")

    job.firestore.fail = refuse
    job.web.publish(FULL, [record(number, modified=START + 6 * DAY) for number in (1, 2, 3)])
    status, failed = command()
    assert status == 1 and "3 of 3 changes could not be saved (RuntimeError). Run the workflow again with the same mode" in failed
    for text in (code(1), "Noodles", "บะหมี่", "contact@", ACCOUNT["project_id"], ACCOUNT["client_email"], "PRIVATE KEY"):
        assert text not in output + failed


def test_missing_secrets_are_an_error_only_for_somebody_who_started_it(command):
    status, output = command("delta", GITHUB_EVENT_NAME="schedule")
    assert status == 0 and "::notice::" in output and "OFF_USER_AGENT" in output
    status, output = command("full", GITHUB_EVENT_NAME="workflow_dispatch")
    assert status == 1 and "::error::" in output
    # Half of it is a mistake at any time.
    status, output = command("delta", GITHUB_EVENT_NAME="schedule", OFF_USER_AGENT=AGENT)
    assert status == 1 and "GCP_SERVICE_ACCOUNT_JSON" in output
    assert command.opened == []


@pytest.mark.parametrize("wrong", [
    {"GCP_SERVICE_ACCOUNT_JSON": "{}"}, {"GCP_SERVICE_ACCOUNT_JSON": "not json"}, {"OFF_USER_AGENT": "NutriAI"},
    {"FOOD_CACHE_DATABASE": "A b"}, {"OFF_LIBRARY_COLLECTION": "food_cache_v1"}, {"OFF_LIBRARY_COLLECTION": INDEX},
    {"OFF_LIBRARY_COLLECTION": SYNC}, {"OFF_MAX_DOWNLOAD_GB": "0"}, {"OFF_MAX_DOWNLOAD_GB": "many"}])
def test_a_wrong_setting_stops_before_anything_is_opened(command, wrong):
    status, output = command(**{"GCP_SERVICE_ACCOUNT_JSON": KEY, "OFF_USER_AGENT": AGENT, **wrong})
    assert status == 1 and command.opened == [] and "contact@" not in output


def test_the_command_takes_only_its_two_modes():
    assert off_import.main([]) == off_import.main(["both"]) == off_import.main(["full", "delta"]) == 2


# --- The export for somebody who asks -----------------------------------------------------------------------------------

def test_the_export_writes_both_files_without_what_is_ours(job, tmp_path):
    job.run()
    job.firestore.products[code(1)] |= {"seenCount": 5, "lastSeenAt": NOW}
    job.firestore.products[code(2)]["removedFromOff"] = True
    folder = tmp_path / "for" / "somebody"
    assert off_export.export(job.firestore.collection(PRODUCTS), folder, NOW) == 2
    with gzip.open(folder / "off-thailand.jsonl.gz", "rt", encoding="utf-8") as file:
        lines = [json.loads(line) for line in file]
    assert [line["barcode"] for line in lines] == [code(1), code(3)]
    assert lines[0]["names"]["th"] == "บะหมี่ 1" and lines[0]["licence"] == "ODbL-1.0" and lines[0]["offLastModified"] == START + 5 * DAY + 100
    # Nothing tells a product that users looked for from any other.
    assert set(lines[0]) == set(lines[1]) and not {"seenCount", "lastSeenAt", "fetchedAt", "importedAt", "importSource"} & set(lines[0])
    readme = (folder / "README.txt").read_text(encoding="utf-8")
    for text in ("Open Food Facts", "ODbL) 1.0", "DbCL) 1.0", "CC BY-SA 3.0", "2026-12-25", "2 products"):
        assert text in readme


def test_the_export_refuses_the_repository(job, tmp_path, capsys):
    link = tmp_path / "link"
    link.symlink_to(ROOT / "docs", target_is_directory=True)
    file = tmp_path / "file"
    file.write_text("x")
    for folder in (ROOT, ROOT / "exports", ROOT / "docs" / ".." / "new", link, link / "deeper", file):
        with pytest.raises(Stop):
            off_export.export(job.firestore.collection(PRODUCTS), folder, NOW)
    assert not (ROOT / "exports").exists() and not (ROOT / "new").exists()
    # The folder is checked before the key is even read.
    assert off_export.main(["--key", str(tmp_path / "missing.json"), "--out", str(ROOT / "exports")]) == 1
    assert "outside the repository" in capsys.readouterr().err


def test_the_export_refuses_another_name_of_the_repository(tmp_path, monkeypatch):
    # As on a Mac, where Fitness-App and fitness-app are one folder: another path, and not a link.
    other = tmp_path / "Other-Name"
    other.mkdir()
    samefile = Path.samefile
    monkeypatch.setattr(Path, "samefile", lambda path, target: path == other or samefile(path, target))
    with pytest.raises(Stop, match="outside the repository"):
        off_export.check_folder(other / "new" / "folder")
    assert off_export.check_folder(tmp_path / "good") == tmp_path / "good"


def test_the_key_may_not_lie_in_the_repository_either(tmp_path, capsys):
    assert off_export.main(["--key", str(ROOT / "package.json"), "--out", str(tmp_path / "out")]) == 1
    assert "--key must be outside the repository" in capsys.readouterr().err
    for name in ("service-account.json", "my-project-123456-0a1b2c3d4e5f.json", "off-thailand.jsonl.gz"):
        assert subprocess.run(["git", "check-ignore", "-q", name], cwd=ROOT).returncode == 0, name


def test_the_export_command(job, tmp_path, monkeypatch, capsys):
    job.run()
    key = tmp_path / "key.json"
    key.write_text(KEY)
    monkeypatch.setattr(off_export, "open_client", lambda settings: job.firestore)
    assert off_export.main(["--key", str(key), "--out", str(tmp_path / "out")]) == 0
    assert "3 products" in capsys.readouterr().out and (tmp_path / "out" / "README.txt").exists()
    key.write_text("{}")
    assert off_export.main(["--key", str(key), "--out", str(tmp_path / "other")]) == 1 and not (tmp_path / "other").exists()


# --- The workflow ---------------------------------------------------------------------------------------------------------

def test_the_workflow_publishes_nothing_and_may_only_read():
    text = (ROOT / ".github/workflows/off-sync.yml").read_text(encoding="utf-8")
    code_lines = "\n".join(line.split(" #")[0] for line in text.splitlines() if not line.lstrip().startswith("#"))
    assert re.findall(r"permissions:.*(?:\n[ \t]+\S.*)*", code_lines) == ["permissions:\n  contents: read"]
    assert "write" not in code_lines
    for word in ("release", "artifact", "cache:", "cache@", "cache/", "gh ", "git ", "curl", "GITHUB_TOKEN", "github.token", "pull_request", "push:"):
        assert word not in code_lines, word
    # Only one action, pinned to a commit, and it leaves no login behind.
    assert re.findall(r"uses: (.+)", code_lines) == ["actions/checkout@08c6903cd8c0fde910a37f88322edcfb5dd907a8"]
    assert "persist-credentials: false" in code_lines
    assert set(re.findall(r"secrets\.(\w+)", code_lines)) == {"GCP_SERVICE_ACCOUNT_JSON", "OFF_USER_AGENT"}
    assert re.findall(r'cron: "(.+)"', code_lines) == ["30 20 * * 0-5", "30 20 * * 6"]
    assert "github.event.schedule == '30 20 * * 6' && 'full' || 'delta'" in code_lines
    assert "tee" not in code_lines and ">" not in re.sub(r"run: \|", "", code_lines)


def test_the_jobs_packages_are_pinned_and_stay_out_of_the_app():
    lines = [line for line in (ROOT / "scripts/requirements-off-import.txt").read_text().splitlines() if not line.startswith("#")]
    assert lines and all(re.fullmatch(r"[A-Za-z-]+==[0-9.]+", line) for line in lines)
