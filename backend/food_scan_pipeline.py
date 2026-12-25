"""One photo recognition plus small sequential text-only nutrient requests."""

from __future__ import annotations

import asyncio
from collections.abc import Callable

from .food_analysis import validate_recognition_result, validate_nutrient_batch
from .maxplus import AnalysisError, analyze_food_photo, analyze_nutrient_batch
from .nutrients import NUTRIENT_BATCHES, NUTRIENT_CATALOG, complete_micronutrients

TOTAL_BATCHES = len(NUTRIENT_BATCHES)
MAX_ANALYSIS_SECONDS = 210
STOP_BATCH_ERRORS = {
    "key_invalid", "key_rejected", "billing_required", "model_required", "configuration_invalid",
    "model_or_image_rejected", "provider_redirect", "provider_rate_limit", "provider_unavailable",
    "provider_timeout", "provider_error",
}
MISSING_NUTRIENTS_WARNING = {
    "en": "Some detailed nutrient batches could not be analyzed. Unavailable values remain unknown; review the meal totals before saving.",
    "th": "วิเคราะห์สารอาหารรองบางชุดไม่สำเร็จ ค่าที่ไม่มีข้อมูลยังไม่ทราบค่า โปรดตรวจสอบยอดอาหารก่อนบันทึก",
}


def _usage_of(outcome: dict | None) -> dict[str, int] | None:
    return outcome.get("usage") if outcome is not None else None


async def analyze_food_in_batches(key: str, model: str, photo: bytes, language: str, base_url: str | None = None,
                                  on_progress: Callable[[dict], None] | None = None, dish_hint: str = "",
                                  outcome: dict | None = None, shared: bool = False,
                                  side_photo: bytes | None = None) -> dict:
    """Recognizes the photo, and completes the meal when it is clear. `outcome` as in complete_food_in_batches."""
    if on_progress:
        on_progress({"percent": 15, "stage": "meal", "completedBatches": 0, "totalBatches": TOTAL_BATCHES})
    try:
        raw = await asyncio.wait_for(analyze_food_photo(key, model, photo, language, base_url, dish_hint, shared,
                                                           side_photo, _usage_of(outcome)), 45)
    except asyncio.TimeoutError:
        raise AnalysisError("provider_timeout") from None
    if outcome is not None:
        outcome["sideMismatch"] = side_photo is not None and isinstance(raw, dict) and raw.get("sideMismatch") is True
    recognition = validate_recognition_result(raw)
    if recognition["requiresConfirmation"]:
        return {"kind": "food_choices", "question": recognition["question"], "candidates": recognition["candidates"]}
    return await complete_food_in_batches(key, model, recognition["candidates"][0]["meal"], language, base_url, on_progress,
                                          outcome)


async def run_nutrient_batches(key: str, model: str, meal: dict, indexes: list[int], language: str, base_url: str | None = None,
                               on_progress: Callable[[dict], None] | None = None,
                               usage: dict[str, int] | None = None) -> tuple[dict, list[int]]:
    """Asks for these batches of NUTRIENT_BATCHES, one after the other. Returns what was found, and the indexes of the
    batches that failed or were never tried. The meal is only read. `usage` (maxplus.new_usage) counts what it cost."""
    profile: dict = {category: [] for category in NUTRIENT_CATALOG}
    missing = list(indexes)

    def progress(handled: int):
        if on_progress is not None:
            on_progress({"percent": 30 + handled * 60 // len(indexes), "stage": "nutrients", "completedBatches": handled,
                         "totalBatches": len(indexes)})

    async def run():
        # Detailed estimates use this fixed validated portion and never alter its primary totals.
        progress(0)
        for handled, index in enumerate(indexes, 1):
            category, definitions = NUTRIENT_BATCHES[index]
            try:
                result = await asyncio.wait_for(analyze_nutrient_batch(key, model, meal, definitions, language, base_url, usage), 25)
                profile[category].extend(validate_nutrient_batch(result, definitions))
                missing.remove(index)
            except asyncio.TimeoutError:
                progress(handled)
                break
            except AnalysisError as error:
                progress(handled)
                if error.code in STOP_BATCH_ERRORS:
                    break
                continue
            progress(handled)

    try:
        await asyncio.wait_for(run(), MAX_ANALYSIS_SECONDS - 45)
    except asyncio.TimeoutError:
        pass
    return profile, missing


async def complete_food_in_batches(key: str, model: str, primary: dict, language: str, base_url: str | None = None,
                                   on_progress: Callable[[dict], None] | None = None,
                                   outcome: dict | None = None) -> dict:
    """A failed detailed batch leaves its values unknown; a failed primary meal aborts the scan. Changes `primary`.

    `outcome["allBatches"]` tells the caller whether every batch succeeded and `outcome["missing"]` which did not,
    without changing the meal. A caller that puts new_usage() into `outcome["usage"]` finds there what the AI has cost.
    """
    meal: dict = primary
    handled = 0

    def report(progress: dict):
        nonlocal handled
        handled = progress["completedBatches"]
        if on_progress is not None:
            on_progress(progress)

    profile, missing = await run_nutrient_batches(key, model, meal, list(range(TOTAL_BATCHES)), language, base_url, report,
                                                  _usage_of(outcome))
    report({"percent": 95, "stage": "combining", "completedBatches": handled, "totalBatches": TOTAL_BATCHES})
    meal["micronutrients"] = complete_micronutrients(profile)
    if outcome is not None:
        outcome["allBatches"] = not missing
        outcome["missing"] = missing
    if missing:
        meal["warnings"] = meal["warnings"][:29] + [MISSING_NUTRIENTS_WARNING[language]]
    return meal
