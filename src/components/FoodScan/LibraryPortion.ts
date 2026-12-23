import { tr, trHtml } from '../../i18n/index.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { inputNumber, readReviewNumber, resolveCookingFatDraft } from '../../services/foodScanService.ts';
import { PORTION_STEPS, portionBasis, portionStepGrams } from '../../utils/libraryPortion.ts';
import type { FoodScanItem, FoodScanReview, ScannedFood } from '../../types/index.ts';

export function renderLibraryBadge(): string {
  return `<p class="scan-library-badge"><span class="material-symbols-outlined" aria-hidden="true">menu_book</span>${trHtml('From the NutriAI food library')}</p>`;
}

/** Portion-dependent sentences by element id. The first render and the in-place update share them. */
export function portionTexts(food: ScannedFood): Record<string, string> {
  const cooking = food.cookingFat;
  const known = (value: number | null | undefined) => value !== null && value !== undefined;
  return {
    ...(known(food.servingWeightGrams) ? { 'scan-portion-weight': tr('Estimated portion weight: {0} g', formatDisplayNumber(food.servingWeightGrams)) } : {}),
    ...(known(cooking?.estimatedGrams) ? { 'scan-cooking-estimate': tr('AI cooking-fat estimate: {0} g', formatDisplayNumber(cooking!.estimatedGrams)) } : {}),
    ...(known(cooking?.rangeMinGrams) && known(cooking?.rangeMaxGrams)
      ? { 'scan-cooking-range': tr('Estimated range: {0}–{1} g', formatDisplayNumber(cooking!.rangeMinGrams), formatDisplayNumber(cooking!.rangeMaxGrams)) } : {}),
  };
}

/** Simple mode's one line about cooking oil. Empty while the amount is unknown or cannot be read. */
export function simpleOilText(review: FoodScanReview): string {
  let grams: number | null = null;
  // A typing mistake in calories or fat says nothing about the oil, so that amount is also read on its own.
  try { grams = readReviewNumber(resolveCookingFatDraft(review).cookingFatGrams); }
  catch { try { grams = readReviewNumber(review.cookingFatInput); } catch { /* Not a number yet. */ } }
  return grams === null ? '' : tr('Cooking oil about {0} g, already in total fat', formatDisplayNumber(grams));
}

/** Only for a library meal with a known weight; other results have no per-gram basis to scale from. */
export function renderLibraryPortion(item: FoodScanItem | undefined): string {
  const meal = item?.libraryMeal;
  const basis = portionBasis(meal);
  if (!item || !meal || basis === null) return '';
  const grams = item.result?.servingWeightGrams ?? basis;
  return `<section class="phasic-tool-card flex flex-col gap-4" aria-labelledby="scan-portion-title">
    <h2 id="scan-portion-title" class="font-heading font-bold text-base">${trHtml('How much did you eat?')}</h2>
    <div class="flex flex-wrap gap-2" role="group" aria-labelledby="scan-portion-title">
      ${PORTION_STEPS.filter(step => portionStepGrams(meal, step) !== null).map(step => `<button type="button" id="scan-portion-step-${step * 10}" class="ui-chip" data-scan-portion="${step}"
        aria-pressed="${portionStepGrams(meal, step) === grams}" onclick="window.scanPortionStep(${step})">${step}×</button>`).join('')}
    </div>
    <div class="nutrition-field-group"><label for="scan-portion-grams">${trHtml('Portion in grams')}</label>
      <input id="scan-portion-grams" class="ui-field" type="text" inputmode="decimal" maxlength="8" autocomplete="off"
        aria-describedby="scan-portion-error scan-portion-help" value="${escapeHtml(item.portionInput ?? inputNumber(grams))}" oninput="window.scanPortionGrams(this.value)" />
      <p id="scan-portion-error" class="nutrition-field-error" role="alert"></p>
      <p id="scan-portion-help" class="scan-help">${trHtml('Calories, macros, cooking fat and nutrients change together.')}</p></div>
  </section>`;
}
