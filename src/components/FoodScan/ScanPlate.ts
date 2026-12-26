import { tr, trHtml } from '../../i18n/index.ts';
import { store } from '../../store/appState.ts';
import type { FoodScanItem } from '../../types/index.ts';
import { getTodayKey } from '../../utils/dateUtils.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { inputNumber } from '../../services/foodScanService.ts';
import { icon } from '../Plate/plateParts.ts';
import { PORTION_STEPS, portionBasis, portionStepGrams } from '../../utils/libraryPortion.ts';

/** Grams under the plate, with the same ids as renderLibraryPortion. */
function renderPlatePortion(item: FoodScanItem | undefined): string {
  const basis = portionBasis(item?.libraryMeal);
  if (!item || basis === null) return '';
  const grams = item.result?.servingWeightGrams ?? basis;
  return `<section class="scan-portion" aria-labelledby="scan-portion-title">
    <h2 id="scan-portion-title" class="sr-only">${trHtml('How much did you eat?')}</h2>
    <div class="scan-stepper"><button type="button" id="scan-portion-less" onclick="window.scanPortionNudge(-10)" aria-label="${trHtml('10 g less')}">${icon('remove')}</button>
      <label for="scan-portion-grams" class="sr-only">${trHtml('Portion in grams')}</label>
      <input id="scan-portion-grams" type="text" inputmode="decimal" maxlength="8" autocomplete="off"
        aria-describedby="scan-portion-error scan-portion-help" value="${escapeHtml(item.portionInput ?? inputNumber(grams))}" oninput="window.scanPortionGrams(this.value)" /><span aria-hidden="true">${trHtml('grams')}</span>
      <button type="button" id="scan-portion-more" onclick="window.scanPortionNudge(10)" aria-label="${trHtml('10 g more')}">${icon('add')}</button></div>
    <p id="scan-portion-error" class="nutrition-field-error" role="alert"></p>
    <p id="scan-portion-help" class="sr-only">${trHtml('Calories, macros, cooking fat and nutrients change together.')}</p>
  </section>`;
}

/** Half, one, one and a half or two portions, as plates of that size. */
export function renderPlateSteps(item: FoodScanItem | undefined): string {
  const meal = item?.libraryMeal;
  const basis = portionBasis(meal);
  if (!item || !meal || basis === null) return '';
  const grams = item.result?.servingWeightGrams ?? basis;
  return `<div class="scan-steps" role="group" aria-label="${trHtml('How much did you eat?')}"><p aria-hidden="true">${trHtml('How much?')}</p>${PORTION_STEPS.filter(step => portionStepGrams(meal, step) !== null).map(step =>
    `<button type="button" id="scan-portion-step-${step * 10}" data-scan-portion="${step}" aria-pressed="${portionStepGrams(meal, step) === grams}" onclick="window.scanPortionStep(${step})"><i style="width:${Math.round(42 * Math.sqrt(step))}px" aria-hidden="true"></i>${step}×</button>`).join('')}</div>`;
}

/** The glass plate is what is left on the chosen date before this meal. Both areas follow calories. */
export function scanPlateState(calories: number | null, dateKey = getTodayKey()): { size: number; text: string; over: boolean } {
  const target = store.getEffectiveNutritionGoals(dateKey).calorieTarget;
  if (calories === null || !Number.isFinite(target) || target <= 0) return { size: 72, text: '', over: false };
  const left = store.getNetRemainingCalories(dateKey);
  const after = Math.round(left - calories);
  const size = left > 0 ? Math.sqrt(calories / left) * 100 : 100;
  return { size: Math.round(Math.min(100, Math.max(34, size))), over: after < 0,
    text: after < 0 ? tr('{0} kcal over after this', formatDisplayNumber(-after, 0)) : tr('{0} kcal left after this', formatDisplayNumber(after, 0)) };
}

/** Called after every edit. The form and the keyboard stay mounted. */
export function updateScanPlate(calories: number | null, dateKey = getTodayKey()): void {
  const plate = document.getElementById('scan-plate');
  const label = document.getElementById('scan-left-after');
  if (!plate || !label) return;
  const state = scanPlateState(calories, dateKey);
  plate.setAttribute('style', `--dish:${state.size}%`);
  label.textContent = state.text;
  label.classList.toggle('is-over', state.over);
  label.hidden = !state.text;
}

/** The pill in the page's head. */
export function renderScanLeft(calories: number | null, dateKey = getTodayKey()): string {
  const state = scanPlateState(calories, dateKey);
  return `<p id="scan-left-after" class="plate-pill scan-left${state.over ? ' is-over' : ''}" role="status"${state.text ? '' : ' hidden'}>${escapeHtml(state.text)}</p>`;
}

export function renderScanPlate(photoUrl: string | null, calories: number | null, item: FoodScanItem | undefined, dateKey = getTodayKey()): string {
  return `<section class="scan-stage">
    <div id="scan-plate" class="plate-glass" style="--dish:${scanPlateState(calories, dateKey).size}%">
      ${photoUrl ? `<button id="scan-photo-whole" type="button" class="plate-dish is-photo" aria-pressed="false" aria-label="${trHtml('Show the whole photo')}"
        onclick="this.setAttribute('aria-pressed', String(this.getAttribute('aria-pressed') !== 'true'))"><img src="${escapeHtml(photoUrl)}" alt="${trHtml('Selected food photo')}"></button>`
        : `<span class="plate-dish is-plain">${icon('restaurant')}</span>`}
    </div>
    ${renderPlatePortion(item)}
  </section>`;
}
