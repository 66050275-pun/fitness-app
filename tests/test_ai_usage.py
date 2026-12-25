"""What a scan costs us: the calls and the tokens the provider reports. No network."""

import asyncio

import pytest

from test_food_cache import Provider, meal

from backend.food_scan_pipeline import analyze_food_in_batches, complete_food_in_batches, run_nutrient_batches
from backend.maxplus import AnalysisError, new_usage


class Meter(Provider):
    """Provider that reports usage as Maxplus does. `usage` changes what one request reports, counted from 1."""

    def __init__(self):
        super().__init__()
        self.usage = {}
        self.trouble = {}

    async def __call__(self, method, url, key, payload=None):
        answer = await super().__call__(method, url, key, payload)
        number = len(self.requests)
        if number in self.trouble:
            raise self.trouble[number]
        return {**answer, "usage": self.usage.get(number, {"prompt_tokens": 100, "completion_tokens": 10, "total_tokens": 110})}


@pytest.fixture
def meter(monkeypatch):
    fake = Meter()
    monkeypatch.setattr("backend.maxplus._request_json", fake)
    return fake


def scan(outcome):
    return asyncio.run(analyze_food_in_batches("offline-test-key", "vision-model", b"photo", "en", None, None, "", outcome))


def counted(calls, prompt, completion):
    return {"calls": calls, "promptTokens": prompt, "completionTokens": completion}


def test_a_clear_dish(meter):
    outcome = {"usage": new_usage()}
    scan(outcome)
    assert outcome["usage"] == counted(7, 700, 70)


def test_choices_and_the_pick_are_counted_apart(meter):
    meter.recognition["overallConfidence"] = 0.3
    outcome = {"usage": new_usage()}
    assert scan(outcome)["kind"] == "food_choices" and outcome["usage"] == counted(1, 100, 10)
    outcome = {"usage": new_usage()}
    asyncio.run(complete_food_in_batches("offline-test-key", "vision-model", meal(), "en", None, None, outcome))
    assert outcome["usage"] == counted(6, 600, 60)


def test_the_run_for_missing_nutrients(meter):
    usage = new_usage()
    asyncio.run(run_nutrient_batches("offline-test-key", "vision-model", meal(), [1, 4], "en", None, None, usage))
    assert usage == counted(2, 200, 20)


@pytest.mark.parametrize("strange", [None, "many", [], {}, {"prompt_tokens": "100"}, {"prompt_tokens": -1, "completion_tokens": 2.5}, {"prompt_tokens": True},
                                     {"prompt_tokens": 10 ** 12, "completion_tokens": float("nan")}, {"input_tokens": 5}])
def test_strange_usage_counts_as_no_tokens_and_the_call_still_counts(meter, strange):
    meter.usage[1] = strange
    outcome = {"usage": new_usage()}
    scan(outcome)
    assert outcome["usage"] == counted(7, 600, 60)


def test_one_half_of_the_usage_is_enough(meter):
    meter.usage[1] = {"prompt_tokens": 1500, "completion_tokens": None}
    outcome = {"usage": new_usage()}
    scan(outcome)
    assert outcome["usage"] == counted(7, 2100, 60)


def test_calls_that_failed_are_counted_too(meter):
    meter.trouble = {1: AnalysisError("provider_timeout")}
    outcome = {"usage": new_usage()}
    with pytest.raises(AnalysisError):
        scan(outcome)
    assert outcome["usage"] == counted(1, 0, 0)
    # An answer that cannot be used has cost its tokens all the same.
    meter.trouble, meter.recognition = {}, {"error": "no_food"}
    with pytest.raises(AnalysisError):
        scan(outcome)
    assert outcome["usage"] == counted(2, 100, 10)


def test_an_answer_that_is_no_object_is_the_providers_failure(monkeypatch):
    async def listed(*_):
        return []
    monkeypatch.setattr("backend.maxplus._request_json", listed)
    with pytest.raises(AnalysisError, match="response_invalid"):
        scan({"usage": new_usage()})


def test_nobody_has_to_count(meter):
    outcome = {}
    scan(outcome)
    assert "usage" not in outcome and scan(None)["foodName"] == "Pork basil rice"
