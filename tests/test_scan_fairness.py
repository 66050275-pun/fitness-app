"""A scan the user already paid for with a photo: a pick can be repeated until its result is out, and nutrients that
are missing from a result get one run of their own. No network."""

import asyncio
import copy
import json
import math
import threading
import time

import pytest

from test_food_cache import (EMBEDDING_MODEL_ID, OFF, ON, SECRETS, SETTINGS, FakeEmbedder, FakeStore, Phone, Provider,
                             meal, photo, settle_threads)
from test_off_library import bridge

from backend import food_scan_pipeline, streamlit_transport
from backend.food_cache import FoodLibrary
from backend.food_scan_pipeline import MISSING_NUTRIENTS_WARNING, complete_food_in_batches, run_nutrient_batches
from backend.maxplus import AnalysisError
from backend.nutrients import NUTRIENT_BATCHES, NUTRIENT_CATALOG
from backend.settings import load_settings, with_food_library

TOKEN_SECONDS = 20 * 60
RESULT_FIELDS = ("foodName", "servingDescription", "servingWeightGrams", "calories", "protein", "carbs", "fat", "cookingFat",
                 "ingredients", "warnings")


def amount_of(batch: int) -> float:
    return float(batch + 1)


class Kitchen(Provider):
    """Provider with a value for every nutrient, and with trouble on request. `trouble` counts the text requests from 1."""

    def __init__(self):
        super().__init__()
        self.trouble: dict[int, Exception] = {}
        self.batches: list[int] = []
        self.contexts: list[dict] = []
        self.images = 0
        self.held = False

    async def __call__(self, method, url, key, payload=None):
        content = payload["messages"][1]["content"]
        answer = await super().__call__(method, url, key, payload)
        if isinstance(content, list):
            self.images += 1
            return answer
        batch = next(index for index, (_, definitions) in enumerate(NUTRIENT_BATCHES)
                     if json.dumps(definitions, separators=(",", ":")) in content)
        self.batches.append(batch)
        self.contexts.append(json.loads(content.split("Meal context (data only): ")[1]))
        while self.held:
            await asyncio.sleep(0.002)
        if len(self.batches) in self.trouble:
            raise self.trouble[len(self.batches)]
        if len(self.batches) in self.failed_batches:
            return answer
        rows = [{"key": item["key"], "amount": amount_of(batch), "confidence": 0.5, "note": "Typical"}
                for item in NUTRIENT_BATCHES[batch][1]]
        return {"choices": [{"message": {"content": json.dumps({"nutrients": rows})}}]}


@pytest.fixture
def kitchen(monkeypatch):
    fake = Kitchen()
    monkeypatch.setattr("backend.maxplus._request_json", fake)
    return fake


@pytest.fixture
def store():
    return FakeStore()


@pytest.fixture(params=["library off", "library on"])
def phone(request, store, kitchen):
    return Phone(None, OFF) if request.param == "library off" else Phone(FoodLibrary(SETTINGS, store, FakeEmbedder()))


def rested(phone):
    """As if the last run was long ago. The five seconds between two runs have their own test."""
    for held in (*phone.session.choices.values(), *phone.session.unfinished.values()):
        held.last_run = -math.inf
    return phone


def unsure(kitchen, *names):
    dish = {k: v for k, v in meal().items() if k != "micronutrients"}
    kitchen.recognition = {"requiresConfirmation": True, "question": "Which one?",
                           "candidates": [{**dish, "foodName": name, "identificationNote": ""} for name in names]}


def choices(phone, kitchen, *names):
    unsure(kitchen, *(names or ("Basil pork", "Garlic pork")))
    result = phone.analyze()
    assert result["kind"] == "food_choices"
    return result["selectionToken"]


def pick(phone, token, option=1):
    return phone.send("confirm_food", selectionToken=token, candidateId=f"option-{option}")


def complete(phone, token):
    return phone.send("complete_nutrients", resultToken=token)


def change_settings(phone):
    """The owner chose another model, so the configuration has a new version."""
    changed = load_settings({**SECRETS, "MAXPLUS_MODEL": "another-model"})
    phone.settings = with_food_library(changed, EMBEDDING_MODEL_ID) if phone.settings is ON else changed


def cancel(phone, *ids):
    phone.count += 1
    phone.session.accept({"frame": phone.frame, "nonce": f"n{phone.count}", "ack": 0, "cancel": list(ids)},
                         phone.settings, phone.budget, phone.library)


def wait_for(done):
    deadline = time.monotonic() + 5
    while not done():
        assert time.monotonic() < deadline, "It never happened"
        time.sleep(0.002)


def answers(phone, request_id):
    return [event for event in phone.session.snapshot()["events"] if event["id"] == request_id and event["kind"] != "progress"]


def start_and_cancel(phone, kitchen, action, **fields):
    """The user stops the request while the AI works on it."""
    kitchen.held, before = True, len(kitchen.batches)
    request_id = phone.start(action, **fields)
    wait_for(lambda: len(kitchen.batches) > before)
    cancel(phone, request_id)
    settle_threads()
    kitchen.held = False
    assert answers(phone, request_id) == [] and phone.budget.active == 0


def amounts(profile) -> dict:
    return {row["key"]: row["amount"] for rows in profile.values() for row in rows}


def expected_amounts(*missing) -> dict:
    return {item["key"]: None if batch in missing else amount_of(batch)
            for batch, (_, definitions) in enumerate(NUTRIENT_BATCHES) for item in definitions}


# --- The choice stays until its result is out ------------------------------------------------------------------

def test_a_pick_that_failed_can_be_repeated_until_its_result_is_out(phone, kitchen):
    token = choices(phone, kitchen)
    kitchen.trouble = {1: RuntimeError("broken")}
    assert pick(phone, token) == "service_error"
    result = pick(rested(phone), token)
    assert result["foodName"] == "Basil pork" and amounts(result["micronutrients"]) == expected_amounts()
    assert kitchen.images == 1 and "missingNutrients" not in result
    assert pick(rested(phone), token) == "selection_expired"
    assert phone.session.choices == {}


def test_another_dish_can_be_picked_on_the_second_try(phone, kitchen):
    token = choices(phone, kitchen)
    kitchen.trouble = {3: RuntimeError("broken")}
    assert pick(phone, token) == "service_error"
    assert pick(rested(phone), token, option=2)["foodName"] == "Garlic pork"
    assert pick(rested(phone), token) == "selection_expired"


def test_the_second_try_starts_from_the_same_meal(phone, kitchen, monkeypatch):
    token = choices(phone, kitchen)
    held = copy.deepcopy(phone.session.choices[token].candidates)
    # The first try gets as far as a finished meal with a warning, and fails after that.
    kitchen.failed_batches = {2}
    check = streamlit_transport.validate_food_result
    monkeypatch.setattr(streamlit_transport, "validate_food_result", lambda _: (_ for _ in ()).throw(AnalysisError("response_invalid")))
    assert pick(phone, token) == "response_invalid" and phone.session.choices[token].candidates == held
    monkeypatch.setattr(streamlit_transport, "validate_food_result", check)
    result = pick(rested(phone), token)
    assert result["warnings"] == ["Oil is approximate."] and result["ingredients"] == ["Rice", "Pork"]
    assert amounts(result["micronutrients"]) == expected_amounts()
    assert kitchen.contexts[6:] == kitchen.contexts[:6]


def test_stopping_the_run_keeps_the_choice_and_dropping_the_choice_does_not(phone, kitchen):
    token = choices(phone, kitchen)
    cancel(phone, token)
    assert pick(phone, token) == "selection_expired" and kitchen.batches == []
    token = choices(phone, kitchen)
    start_and_cancel(phone, kitchen, "confirm_food", selectionToken=token, candidateId="option-1")
    assert pick(rested(phone), token)["foodName"] == "Basil pork"


def test_a_stop_in_the_last_moment_keeps_what_was_not_sent(phone, kitchen, monkeypatch):
    """The stop arrives after the last AI answer and before the result is out."""
    kitchen.failed_batches = {2}
    token = choices(phone, kitchen)
    emit = phone.session._emit

    def stop_at_the_end(request_id, frame, **payload):
        emit(request_id, frame, **payload)
        if payload.get("progress", {}).get("percent") == 100:
            cancel(phone, request_id)

    monkeypatch.setattr(phone.session, "_emit", stop_at_the_end)
    request_id = phone.start("confirm_food", selectionToken=token, candidateId="option-1")
    settle_threads()
    assert answers(phone, request_id) == [] and token in phone.session.choices and phone.session.unfinished == {}


def test_the_choice_ends_twenty_minutes_after_it_was_made(phone, kitchen):
    assert streamlit_transport.SESSION_ITEM_SECONDS == TOKEN_SECONDS
    token = choices(phone, kitchen)
    phone.session.choices[token].created_at -= TOKEN_SECONDS - 60
    kitchen.trouble = {1: RuntimeError("broken")}
    # A try does not give it more time.
    assert pick(phone, token) == "service_error"
    phone.session.choices[token].created_at -= 61
    requests = len(kitchen.requests)
    assert pick(phone, token) == "selection_expired" and len(kitchen.requests) == requests


def test_a_kept_choice_belongs_to_one_page_and_one_configuration(phone, kitchen):
    kitchen.trouble = {1: RuntimeError("broken")}
    token = choices(phone, kitchen)
    assert pick(phone, token) == "service_error"
    rested(phone).session.choices[token].frame = "another-frame"
    assert pick(phone, token) == "selection_expired"
    phone.boot("frame-secret-2")
    assert phone.session.choices == {}
    token = choices(phone, kitchen)
    change_settings(phone)
    assert pick(phone, token) == "selection_expired" and len(kitchen.batches) == 1


def test_two_runs_of_a_choice_are_five_seconds_apart(phone, kitchen):
    token = choices(phone, kitchen)
    kitchen.trouble = {1: RuntimeError("broken")}
    assert pick(phone, token) == "service_error"
    assert pick(phone, token) == "session_rate_limit" and len(kitchen.batches) == 1
    phone.session.choices[token].last_run -= 4
    assert pick(phone, token) == "session_rate_limit"
    phone.session.choices[token].last_run -= 1
    assert pick(phone, token)["foodName"] == "Basil pork"


def test_a_pick_that_found_no_free_slot_is_not_a_run(phone, kitchen):
    token = choices(phone, kitchen)
    phone.budget.active = 4
    assert pick(phone, token) == "service_busy" and kitchen.batches == [] and phone.budget.active == 4
    phone.budget.active = 0
    assert pick(phone, token)["foodName"] == "Basil pork"


def test_a_library_choice_is_still_used_once_and_needs_no_ai(kitchen, store):
    phone = Phone(FoodLibrary(SETTINGS, store, FakeEmbedder()))
    store.put("near", 0.10)
    store.put("far", 0.15)
    token = phone.lookup()["selectionToken"]
    assert pick(phone, token)["analysisProvider"] == "NutriAI food library"
    assert pick(phone, token) == "selection_expired" and kitchen.requests == []


def test_a_repeated_pick_is_saved_to_the_library_once(kitchen, store):
    phone = Phone(FoodLibrary(SETTINGS, store, FakeEmbedder()))
    token = choices(phone, kitchen)
    kitchen.trouble = {1: RuntimeError("broken")}
    pick(phone, token)
    assert store.documents == {}
    pick(rested(phone), token)
    assert [document["foodName"] for document in store.documents.values()] == ["Basil pork"]


# --- One run for the missing nutrients -------------------------------------------------------------------------

def test_only_the_missing_batches_are_asked_again_and_without_a_photo(phone, kitchen):
    kitchen.failed_batches = {2, 5}
    result = phone.analyze()
    assert result["missingNutrients"]["batches"] == 2 and set(result["missingNutrients"]) == {"token", "batches"}
    assert amounts(result["micronutrients"]) == expected_amounts(1, 4)
    before = {field: copy.deepcopy(result[field]) for field in RESULT_FIELDS}
    first_context, requests = kitchen.contexts[0], len(kitchen.requests)

    answer = complete(phone, result["missingNutrients"]["token"])
    assert set(answer) == {"kind", "micronutrients", "missing"}
    assert (answer["kind"], answer["missing"]) == ("nutrients_completed", 0)
    assert amounts(answer["micronutrients"]) == expected_amounts()
    assert {category: [row["key"] for row in rows] for category, rows in answer["micronutrients"].items()} == {
        category: [item["key"] for item in items] for category, items in NUTRIENT_CATALOG.items()}
    assert len(kitchen.requests) == requests + 2 and kitchen.batches[-2:] == [1, 4] and kitchen.images == 1
    # The AI sees the meal as it did the first time: no warning of ours, and the same numbers.
    assert kitchen.contexts[-2:] == [first_context, first_context]
    assert {field: result[field] for field in RESULT_FIELDS} == before


def test_a_picked_dish_gets_the_run_as_well(phone, kitchen):
    kitchen.failed_batches = {6}
    token = choices(phone, kitchen)
    result = pick(phone, token)
    assert result["missingNutrients"]["batches"] == 1
    # The result is out, so the pick is used up, whatever is missing.
    assert pick(rested(phone), token) == "selection_expired"
    assert complete(phone, result["missingNutrients"]["token"])["missing"] == 0 and kitchen.batches[-1] == 5


def test_the_meal_says_that_something_is_missing_and_keeps_its_limit_of_warnings(phone, kitchen):
    kitchen.recognition["warnings"] = [f"Note {number}" for number in range(30)]
    kitchen.failed_batches = {2}
    warnings = phone.analyze()["warnings"]
    assert len(warnings) == 30 and warnings[-1] == MISSING_NUTRIENTS_WARNING["en"]


def test_the_run_speaks_the_language_of_the_meal(phone, kitchen):
    kitchen.failed_batches = {2}
    result = phone.analyze(language="th")
    assert result["warnings"][-1] == MISSING_NUTRIENTS_WARNING["th"]
    # The user has changed the language of the app in the meantime.
    assert phone.send("complete_nutrients", resultToken=result["missingNutrients"]["token"], language="en")["missing"] == 0
    assert kitchen.contexts[-1] == kitchen.contexts[0]
    assert kitchen.requests[-1]["messages"][1]["content"].startswith("Use Thai for notes.")


def test_a_note_about_the_side_photo_is_not_part_of_the_meal(phone, kitchen):
    kitchen.recognition["sideMismatch"] = True
    kitchen.failed_batches = {2}
    result = phone.analyze(sidePhoto=photo())
    assert "different dish" in result["warnings"][0]
    complete(phone, result["missingNutrients"]["token"])
    assert kitchen.contexts[-1] == kitchen.contexts[0]


def test_a_batch_that_was_never_tried_is_missing_too(phone, kitchen):
    kitchen.trouble = {3: AnalysisError("provider_timeout")}
    result = phone.analyze()
    assert result["missingNutrients"]["batches"] == 4 and kitchen.batches == [0, 1, 2]
    complete(phone, result["missingNutrients"]["token"])
    assert kitchen.batches[3:] == [2, 3, 4, 5]


def test_the_run_is_used_up_by_its_answer_even_when_some_are_still_missing(phone, kitchen):
    kitchen.failed_batches = {2, 5, 8}
    token = phone.analyze()["missingNutrients"]["token"]
    answer = complete(phone, token)
    assert answer["missing"] == 1 and amounts(answer["micronutrients"]) == expected_amounts(4)
    requests = len(kitchen.requests)
    assert complete(rested(phone), token) == "selection_expired" and len(kitchen.requests) == requests


def test_a_run_that_brought_nothing_can_be_repeated(phone, kitchen):
    kitchen.failed_batches = {2, 5, 7, 8}
    token = phone.analyze()["missingNutrients"]["token"]
    assert complete(phone, token) == "provider_error"  # Both failed again.
    kitchen.trouble = {9: RuntimeError("broken")}
    assert complete(rested(phone), token) == "service_error"
    start_and_cancel(rested(phone), kitchen, "complete_nutrients", resultToken=token)
    assert complete(rested(phone), token)["missing"] == 0
    assert complete(rested(phone), token) == "selection_expired"


def test_a_stop_in_the_last_moment_keeps_the_run(phone, kitchen, monkeypatch):
    kitchen.failed_batches = {2}
    token = phone.analyze()["missingNutrients"]["token"]
    run = streamlit_transport.run_nutrient_batches

    async def stop_at_the_end(*args):
        found = await run(*args)
        cancel(phone, *phone.session.jobs)
        return found

    monkeypatch.setattr(streamlit_transport, "run_nutrient_batches", stop_at_the_end)
    request_id = phone.start("complete_nutrients", resultToken=token)
    settle_threads()
    assert answers(phone, request_id) == [] and token in phone.session.unfinished


def test_a_stop_cannot_come_between_the_answer_and_the_end_of_its_token(phone, kitchen, monkeypatch):
    """Otherwise the page drops the answer, and what the user paid for is used up all the same."""
    kitchen.failed_batches = {2}
    token = choices(phone, kitchen)
    emit, waited = phone.session._emit, []

    def stop_right_then(request_id, frame, **payload):
        if payload["kind"] == "result":
            stop = threading.Thread(target=cancel, args=(phone, request_id))
            stop.start()
            stop.join(0.05)
            waited.append(stop.is_alive())
        emit(request_id, frame, **payload)

    monkeypatch.setattr(phone.session, "_emit", stop_right_then)
    result = pick(phone, token)
    assert complete(phone, result["missingNutrients"]["token"])["missing"] == 0
    assert waited == [True, True]


def test_two_runs_for_a_result_are_five_seconds_apart(phone, kitchen):
    kitchen.failed_batches = {2, 7}
    token = phone.analyze()["missingNutrients"]["token"]
    assert complete(phone, token) == "provider_error"
    assert complete(phone, token) == "session_rate_limit" and len(kitchen.batches) == 7
    phone.session.unfinished[token].last_run -= 5
    assert complete(phone, token)["missing"] == 0


def test_the_token_belongs_to_one_page_and_one_configuration(phone, kitchen):
    kitchen.failed_batches = {2, 8, 14}
    token = phone.analyze()["missingNutrients"]["token"]
    phone.boot("frame-secret-2")
    assert phone.session.unfinished == {} and complete(phone, token) == "selection_expired"
    token = phone.analyze()["missingNutrients"]["token"]
    phone.session.unfinished[token].frame = "frame-secret-1"
    assert complete(phone, token) == "selection_expired"
    token = phone.analyze()["missingNutrients"]["token"]
    change_settings(phone)
    assert complete(phone, token) == "selection_expired"


def test_the_token_ends_after_twenty_minutes_and_a_session_keeps_five(phone, kitchen):
    kitchen.failed_batches = {2 + 6 * scan for scan in range(6)}
    tokens = [phone.analyze()["missingNutrients"]["token"] for _ in range(6)]
    assert len(set(tokens)) == 6 and list(phone.session.unfinished) == tokens[1:]
    assert complete(phone, tokens[0]) == "selection_expired"
    phone.session.unfinished[tokens[1]].created_at -= TOKEN_SECONDS + 1
    assert complete(phone, tokens[1]) == "selection_expired"
    assert complete(phone, tokens[2])["missing"] == 0


def test_the_server_forgets_the_meal_when_the_app_does(phone, kitchen):
    """Saved, skipped, cleared or locked: the app sends a cancel for the token, as it does for choices."""
    kitchen.failed_batches = {2}
    token = phone.analyze()["missingNutrients"]["token"]
    cancel(phone, token)
    assert phone.session.unfinished == {} and complete(phone, token) == "selection_expired"


def test_the_run_has_the_same_checks_as_a_pick(phone, kitchen):
    kitchen.failed_batches = {2}
    token = phone.analyze()["missingNutrients"]["token"]
    for fields, code in (({"consent": False}, "consent_required"), ({"configVersion": "0" * 24}, "consent_required"),
                         ({"language": "fr"}, "request_invalid"), ({"candidateId": "option-1"}, "request_invalid"),
                         ({"photo": photo()}, "request_invalid"), ({"resultToken": None}, "selection_expired"),
                         ({"resultToken": ["x"]}, "selection_expired"), ({"resultToken": "a b"}, "selection_expired"),
                         ({"resultToken": "unknown"}, "selection_expired")):
        assert phone.send("complete_nutrients", **{"resultToken": token, **fields}) == code, fields
    phone.budget.active = 4
    assert complete(phone, token) == "service_busy"
    phone.budget.active = 0
    assert len(kitchen.batches) == 6
    # None of these used it up or counted as a run.
    assert complete(phone, token)["missing"] == 0


def test_the_run_needs_the_access_code(kitchen):
    phone = Phone(None, load_settings({**SECRETS, "MAXPLUS_ACCESS_CODE": "sixteen-letters-or-more"}))
    kitchen.failed_batches = {2}
    code = {"accessCode": "sixteen-letters-or-more"}
    token = phone.analyze(**code)["missingNutrients"]["token"]
    assert complete(phone, token) == "access_denied"
    assert phone.send("complete_nutrients", resultToken=token, **code)["missing"] == 0


def test_a_run_sends_one_answer_and_gives_everything_back(phone, kitchen):
    kitchen.failed_batches = {2, 5}
    token, count = phone.analyze()["missingNutrients"]["token"], phone.budget.count
    request_id = phone.start("complete_nutrients", resultToken=token)
    settle_threads()
    events = [event for event in phone.session.snapshot()["events"] if event["id"] == request_id]
    assert [event["progress"]["completedBatches"] if event["kind"] == "progress" else event["kind"] for event in events] == [
        0, 1, 2, "result"]
    assert (count, phone.budget.count, phone.budget.active, phone.session.jobs) == (1, 1, 0, {})


def test_neither_repair_counts_as_a_scan(phone, kitchen):
    kitchen.failed_batches = {7}
    token = choices(phone, kitchen)
    # Both work on a day that has no scan left.
    phone.budget.count, attempts = phone.settings.daily_limit, len(phone.session.attempts)
    kitchen.trouble = {1: RuntimeError("broken")}
    pick(phone, token)
    missing = pick(rested(phone), token)["missingNutrients"]["token"]
    kitchen.held = True
    request_id = phone.start("complete_nutrients", resultToken=missing)
    wait_for(lambda: len(kitchen.batches) == 8)
    slots = (phone.budget.active, len(phone.session.jobs))
    kitchen.held = False
    assert phone.answer(request_id)["result"]["missing"] == 0
    settle_threads()
    assert slots == (1, 1) and phone.budget.active == 0
    assert phone.budget.count == phone.settings.daily_limit and len(phone.session.attempts) == attempts


def test_a_complete_result_offers_nothing(phone, kitchen):
    assert "missingNutrients" not in phone.analyze() and phone.session.unfinished == {}


def test_a_library_result_never_offers_the_run_and_the_run_never_saves(kitchen, store):
    phone = Phone(FoodLibrary(SETTINGS, store, FakeEmbedder()))
    kitchen.failed_batches = {2}
    token = phone.analyze()["missingNutrients"]["token"]
    assert complete(phone, token)["missing"] == 0 and store.documents == {}
    assert not {"add", "hitCount+1", "rejectCount+1"} & set(store.calls)
    # A stored dish with unknown nutrients is as complete as it will get.
    store.put("known", 0.01)
    assert "missingNutrients" not in phone.lookup() and "missingNutrients" not in phone.analyze()
    assert phone.session.unfinished == {}


def test_nothing_is_written_to_the_log(phone, kitchen, capsys, caplog):
    kitchen.failed_batches = {7}
    token = choices(phone, kitchen)
    kitchen.trouble = {1: RuntimeError("broken")}
    pick(phone, token)
    complete(phone, pick(rested(phone), token)["missingNutrients"]["token"])
    printed = capsys.readouterr()
    assert printed.out + printed.err + caplog.text == ""


# --- The batches themselves ------------------------------------------------------------------------------------

def run_all(kitchen, indexes, **changes):
    seen = []
    found = asyncio.run(run_nutrient_batches("offline-test-key", "vision-model", meal(**changes), indexes, "en", None, seen.append))
    return *found, seen


def test_the_batches_report_what_is_missing(kitchen):
    kitchen.failed_batches = {1}
    profile, missing, seen = run_all(kitchen, [1, 4])
    assert missing == [1] and kitchen.batches == [1, 4]
    assert {row["key"] for rows in profile.values() for row in rows} == {item["key"] for item in NUTRIENT_BATCHES[4][1]}
    assert [(item["percent"], item["completedBatches"], item["totalBatches"], item["stage"]) for item in seen] == [
        (30, 0, 2, "nutrients"), (60, 1, 2, "nutrients"), (90, 2, 2, "nutrients")]


def test_a_batch_that_takes_too_long_ends_the_run(kitchen):
    kitchen.trouble = {2: asyncio.TimeoutError()}
    _, missing, seen = run_all(kitchen, [0, 1, 2])
    assert missing == [1, 2] and kitchen.batches == [0, 1] and seen[-1]["completedBatches"] == 2


def test_a_full_run_reports_the_same_progress_as_before(kitchen):
    seen, outcome = [], {}
    result = asyncio.run(complete_food_in_batches("offline-test-key", "vision-model", meal(), "en", None, seen.append, outcome))
    assert [(item["percent"], item["stage"], item["completedBatches"]) for item in seen] == [
        (30, "nutrients", 0), (40, "nutrients", 1), (50, "nutrients", 2), (60, "nutrients", 3), (70, "nutrients", 4),
        (80, "nutrients", 5), (90, "nutrients", 6), (95, "combining", 6)]
    assert {item["totalBatches"] for item in seen} == {6} and outcome == {"allBatches": True, "missing": []}
    assert result["warnings"] == ["Oil is approximate."]
    # A run that ended early says how far it came.
    seen.clear()
    kitchen.trouble = {8: AnalysisError("provider_timeout")}
    asyncio.run(complete_food_in_batches("offline-test-key", "vision-model", meal(), "en", None, seen.append, outcome))
    assert (seen[-1]["stage"], seen[-1]["completedBatches"]) == ("combining", 2) and outcome["missing"] == [1, 2, 3, 4, 5]


def test_the_limits_per_batch_and_in_total_stay(kitchen, monkeypatch):
    waits = []
    original = asyncio.wait_for

    async def watch(work, seconds):
        waits.append(seconds)
        return await original(work, seconds)

    monkeypatch.setattr(food_scan_pipeline.asyncio, "wait_for", watch)
    run_all(kitchen, [0, 5])
    assert waits == [165, 25, 25]
    # Out of time in the second batch: what was found stays, the rest is missing.
    monkeypatch.setattr(food_scan_pipeline, "MAX_ANALYSIS_SECONDS", 45.05)
    answer = kitchen.__call__

    async def slow(*args):
        if len(kitchen.batches) == 3:
            await asyncio.sleep(5)
        return await answer(*args)

    monkeypatch.setattr("backend.maxplus._request_json", slow)
    profile, missing, _ = run_all(kitchen, [0, 1, 2])
    assert missing == [1, 2] and len([row for rows in profile.values() for row in rows]) == 8


# --- The page between the app and the server -------------------------------------------------------------------

def test_the_page_passes_the_new_request_on_and_checks_its_token():
    sent, answered = bridge("""
const good = 'a1b2-C3';
for (const resultToken of [undefined, null, 5, '', 'a b', 'a_b', '<img>', 'a'.repeat(81), ['x']]) ask('bad', 'complete_nutrients', { resultToken });
ask('bad', 'complete_nutrients', null);
ask('run', 'complete_nutrients', { resultToken: good, language: 'en' });
seen.push(...toServer.at(-1).requests);
ask('second', 'complete_nutrients', { resultToken: good });
render({ accepted: ['run'], events: [{ id: 'run', seq: 1, kind: 'result', result: {} }] });
console.log(JSON.stringify([seen, responses()]));
""")
    assert sent == [{"id": "run", "action": "complete_nutrients", "payload": {"resultToken": "a1b2-C3", "language": "en"}}]
    assert answered == [["bad", "error", "request_invalid"]] * 10 + [["second", "error", "service_busy"], ["run", "result", None]]
