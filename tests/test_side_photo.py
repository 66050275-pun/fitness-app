"""A side photo of the same serving: checked like the main photo, shown only to the AI, never kept."""

import base64
import io
import json
from pathlib import Path

import pytest
from PIL import Image

from test_food_cache import (EMBEDDING_MODEL_ID, OFF, ON, PHOTO_VECTOR, SETTINGS, FakeEmbedder, FakeStore, Phone, Provider)

from backend.food_cache import FoodLibrary
from backend.maxplus import SIDE_VIEW_PROMPT, AnalysisError
from backend.streamlit_transport import MAX_PHOTO_TEXT


def picture(colour, size=(64, 48), **options) -> str:
    output = io.BytesIO()
    Image.new("RGB", size, colour).save(output, "JPEG", **options)
    return base64.b64encode(output.getvalue()).decode()


TOP, SIDE = picture((180, 90, 40)), picture((20, 160, 60))


def colour_of(part) -> tuple:
    data = base64.b64decode(part["image_url"]["url"].removeprefix("data:image/jpeg;base64,"))
    return Image.open(io.BytesIO(data)).getpixel((10, 10))


@pytest.fixture
def provider(monkeypatch):
    fake = Provider()
    monkeypatch.setattr("backend.maxplus._request_json", fake)
    return fake


@pytest.fixture
def phone(provider):
    return Phone(FoodLibrary(SETTINGS, FakeStore(), FakeEmbedder()))


def image_requests(provider) -> list:
    return [request for request in provider.requests if isinstance(request["messages"][1]["content"], list)]


@pytest.mark.parametrize("settings", [ON, OFF])
def test_both_photos_go_out_in_one_request_top_first(phone, provider, settings, capsys):
    if settings is OFF:
        phone = Phone(None, OFF)
    result = phone.analyze(photo=TOP, sidePhoto=SIDE)
    assert result["views"] == "top_side" and phone.budget.count == 1 and len(provider.requests) == 7
    (request,) = image_requests(provider)
    text, *images = request["messages"][1]["content"]
    assert [part["type"] for part in images] == ["image_url", "image_url"] and request["max_tokens"] == 2500
    assert colour_of(images[0])[0] > 150 and colour_of(images[1])[1] > 130
    assert SIDE_VIEW_PROMPT in text["text"] and "Image 1 is the top view" in SIDE_VIEW_PROMPT
    log = capsys.readouterr().out
    assert log == "Food scan: 1 AI photo request with 2 images\n"


def test_without_a_side_photo_the_request_is_as_before(phone, provider, capsys):
    assert phone.analyze(photo=TOP)["views"] == "top"
    (request,) = image_requests(provider)
    text, *images = request["messages"][1]["content"]
    assert len(images) == 1 and "side view" not in text["text"] and capsys.readouterr().out == ""


def test_the_users_hint_stays_the_last_untrusted_text(phone, provider):
    phone.analyze(photo=TOP, sidePhoto=SIDE, dishHint="basil")
    text = image_requests(provider)[0]["messages"][1]["content"][0]["text"]
    assert text.index(SIDE_VIEW_PROMPT) < text.index("User's food description") and text.endswith('"basil"')


@pytest.mark.parametrize("bad", [None, 7, ["x"], "", "AAAA", "not base64!", "A" * 5_592_412,
                                 base64.b64encode(b"\x89PNG\r\n").decode(), picture((1, 2, 3), (1700, 100))])
def test_a_bad_side_photo_is_refused(phone, provider, bad):
    assert phone.analyze(photo=TOP, sidePhoto=bad) == "request_invalid"
    assert provider.requests == [] and phone.budget.active == 0
    assert phone.send("confirm_food", selectionToken="abc", candidateId="option-1", sidePhoto=SIDE) == "request_invalid"
    assert phone.send("lookup_food", vector=PHOTO_VECTOR, embeddingModel=EMBEDDING_MODEL_ID, sidePhoto=SIDE) == "request_invalid"


def test_metadata_is_stripped_from_the_side_photo_too(phone, provider):
    exif = Image.Exif()
    exif[0x010E] = "home-address-secret"
    phone.analyze(photo=TOP, sidePhoto=picture((20, 160, 60), exif=exif))
    sent = json.dumps(image_requests(provider)[0])
    for part in image_requests(provider)[0]["messages"][1]["content"][1:]:
        data = base64.b64decode(part["image_url"]["url"].split(",")[1])
        assert b"home-address-secret" not in data and not Image.open(io.BytesIO(data)).getexif()
    assert SIDE not in sent


def test_only_the_top_photo_reaches_the_library(provider):
    seen = []

    class Watching(FakeEmbedder):
        def embed(self, photo, timeout):
            seen.append(photo)
            return super().embed(photo, timeout)

        def each_view(self, photo, timeout, views):
            seen.append(photo)
            return super().each_view(photo, timeout, views)

    store = FakeStore()
    phone = Phone(FoodLibrary(SETTINGS, store, Watching()))
    phone.analyze(photo=TOP, sidePhoto=SIDE)
    phone.analyze(photo=TOP, sidePhoto=SIDE, clientVector=PHOTO_VECTOR, embeddingModel=EMBEDDING_MODEL_ID, skipCache=True)
    assert set(seen) == {base64.b64decode(TOP)} and len(seen) >= 3
    # A wide side photo says nothing about whether the top photo may be saved.
    store.documents.clear()
    phone.analyze(photo=TOP, sidePhoto=picture((20, 160, 60), (200, 40)))
    (document,) = store.documents.values()
    assert "views" not in document and SIDE not in json.dumps(document, default=str)


def test_a_library_match_needs_neither_the_ai_nor_the_side_photo(phone, provider):
    phone.library._store.put("known", 0.01)
    result = phone.analyze(photo=TOP, sidePhoto=SIDE)
    assert result["analysisProvider"] == "NutriAI food library" and "views" not in result
    assert provider.requests == [] and phone.budget.count == 0


def test_rechecking_the_portion_changes_nothing_in_the_library(phone, provider):
    known = phone.library._store.put("known", 0.01)
    assert phone.lookup()["cacheMatch"]
    assert phone.analyze(photo=TOP, sidePhoto=SIDE, skipCache=True)["views"] == "top_side"
    assert (known["hitCount"], known["rejectCount"]) == (1, 0) and list(phone.library._store.documents) == ["known"]


def test_a_picked_candidate_remembers_both_photos(phone, provider):
    provider.recognition["overallConfidence"] = 0.3
    for fields, views in (({"sidePhoto": SIDE}, "top_side"), ({}, "top")):
        choices = phone.analyze(photo=TOP, dishHint="basil", **fields)
        assert choices["kind"] == "food_choices" and SIDE not in repr(phone.session.choices)
        result = phone.send("confirm_food", selectionToken=choices["selectionToken"], candidateId="option-1")
        assert result["views"] == views
    # Picking is text only: no further photo was sent.
    assert len(image_requests(provider)) == 2


@pytest.mark.parametrize("language,words", [("en", "different dish"), ("th", "คนละจาน")])
def test_a_side_photo_of_another_dish_is_told_to_this_user_only(provider, language, words):
    provider.recognition["sideMismatch"] = True
    store = FakeStore()
    phone = Phone(FoodLibrary(SETTINGS, store, FakeEmbedder()))
    result = phone.analyze(photo=TOP, sidePhoto=SIDE, language=language)
    assert words in result["warnings"][0] and "sideMismatch" not in result
    (document,) = store.documents.values()
    assert words not in json.dumps(document, default=str, ensure_ascii=False)
    # Without a side photo the flag means nothing.
    assert words not in json.dumps(Phone(None, OFF).analyze(photo=TOP, language=language), ensure_ascii=False)


def test_a_picked_candidate_keeps_the_mismatch_warning(phone, provider):
    provider.recognition |= {"overallConfidence": 0.3, "sideMismatch": True}
    choices = phone.analyze(photo=TOP, sidePhoto=SIDE, dishHint="basil")
    assert "sideMismatch" not in choices
    result = phone.send("confirm_food", selectionToken=choices["selectionToken"], candidateId="option-1")
    assert "different dish" in result["warnings"][0]


def test_the_ai_is_told_to_keep_the_side_photo_out_of_its_texts():
    assert "Never mention the images" in SIDE_VIEW_PROMPT and '"sideMismatch":true' in SIDE_VIEW_PROMPT


def test_the_log_line_comes_with_the_request_not_with_its_success(phone, provider, monkeypatch, capsys):
    async def refused(*_args, **_kwargs):
        raise AnalysisError("provider_unavailable")

    monkeypatch.setattr("backend.streamlit_transport.analyze_food_in_batches", refused)
    assert phone.analyze(photo=TOP, sidePhoto=SIDE) == "provider_unavailable"
    assert capsys.readouterr().out == "Food scan: 1 AI photo request with 2 images\n"


def test_the_payload_is_dropped_when_the_scan_ends(phone, provider, monkeypatch):
    kept = {}
    submit = phone.session._submit

    def watch(message, *args):
        kept["message"] = message
        submit(message, *args)

    monkeypatch.setattr(phone.session, "_submit", watch)
    phone.analyze(photo=TOP, sidePhoto=SIDE)
    assert kept["message"] == {} and SIDE not in repr(phone.session.snapshot())


def test_the_bridge_checks_the_side_photo_like_the_photo():
    page = (Path(__file__).resolve().parents[1] / "streamlit_component/index.html").read_text(encoding="utf-8")
    assert "'sidePhoto' in payload && (typeof payload.sidePhoto !== 'string' || payload.sidePhoto.length > 5592408)" in page
    assert MAX_PHOTO_TEXT == 5592408
