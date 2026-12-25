import { tr, trHtml } from '../../i18n/index.ts';
import { store } from '../../store/appState.ts';
import type { FoodScanItem } from '../../types/index.ts';
import { getTodayKey } from '../../utils/dateUtils.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { inputNumber } from '../../services/foodScanService.ts';
import { PORTION_STEPS, portionBasis, portionStepGrams } from '../../utils/libraryPortion.ts';

/** The same portion control as renderLibraryPortion, with the same ids, laid over the edge of the plate. */
function renderPlatePortion(item: FoodScanItem | undefined): string {
  const meal = item?.libraryMeal;
  const basis = portionBasis(meal);
  if (!item || !meal || basis === null) return '';
  const grams = item.result?.servingWeightGrams ?? basis;
  return `<section class="scan-portion" aria-labelledby="scan-portion-title">
    <h2 id="scan-portion-title" class="sr-only">${trHtml('How much did you eat?')}</h2>
    <div class="scan-stepper"><button type="button" id="scan-portion-less" onclick="window.scanPortionNudge(-10)" aria-label="${trHtml('10 g less')}"><span class="material-symbols-outlined" aria-hidden="true">remove</span></button>
      <label for="scan-portion-grams" class="sr-only">${trHtml('Portion in grams')}</label>
      <input id="scan-portion-grams" type="text" inputmode="decimal" maxlength="8" autocomplete="off"
        aria-describedby="scan-portion-error scan-portion-help" value="${escapeHtml(item.portionInput ?? inputNumber(grams))}" oninput="window.scanPortionGrams(this.value)" /><span aria-hidden="true">${trHtml('g')}</span>
      <button type="button" id="scan-portion-more" onclick="window.scanPortionNudge(10)" aria-label="${trHtml('10 g more')}"><span class="material-symbols-outlined" aria-hidden="true">add</span></button></div>
    <div class="scan-portion-steps" role="group" aria-labelledby="scan-portion-title">
      ${PORTION_STEPS.filter(step => portionStepGrams(meal, step) !== null).map(step => `<button type="button" id="scan-portion-step-${step * 10}" class="ui-chip" data-scan-portion="${step}"
        aria-pressed="${portionStepGrams(meal, step) === grams}" onclick="window.scanPortionStep(${step})">${step}×</button>`).join('')}
    </div>
    <p id="scan-portion-error" class="nutrition-field-error" role="alert"></p>
    <p id="scan-portion-help" class="sr-only">${trHtml('Calories, macros, cooking fat and nutrients change together.')}</p>
  </section>`;
}

/** The glass plate is what is left today before this meal. Both areas follow calories. */
export function scanPlateState(calories: number | null): { size: number; text: string; over: boolean } {
  const target = store.getEffectiveNutritionGoals(getTodayKey()).calorieTarget;
  if (calories === null || !Number.isFinite(target) || target <= 0) return { size: 72, text: '', over: false };
  const left = store.getNetRemainingCalories(getTodayKey());
  const after = Math.round(left - calories);
  const size = left > 0 ? Math.sqrt(calories / left) * 100 : 100;
  return { size: Math.round(Math.min(100, Math.max(34, size))), over: after < 0,
    text: after < 0 ? tr('This meal {0} · over by {1} kcal', formatDisplayNumber(calories, 0), formatDisplayNumber(-after, 0)) : tr('This meal {0} · {1} kcal left after', formatDisplayNumber(calories, 0), formatDisplayNumber(after, 0)) };
}

/** Called after every edit. The form and the keyboard stay mounted. */
export function updateScanPlate(calories: number | null): void {
  const plate = document.getElementById('scan-plate');
  const label = document.getElementById('scan-left-after');
  if (!plate || !label) return;
  const state = scanPlateState(calories);
  plate.setAttribute('style', `--dish:${state.size}%`);
  label.textContent = state.text;
  label.classList.toggle('is-over', state.over);
  label.hidden = !state.text;
}

export function renderScanPlate(photoUrl: string, calories: number | null, item: FoodScanItem | undefined): string {
  const state = scanPlateState(calories);
  return `<section class="scan-stage">
    <p id="scan-left-after" class="scan-left ${state.over ? 'is-over' : ''}" role="status"${state.text ? '' : ' hidden'}>${escapeHtml(state.text)}</p>
    <div id="scan-plate" class="plate-glass" style="--dish:${state.size}%">
      <button id="scan-photo-whole" type="button" class="plate-dish is-photo" aria-pressed="false" aria-label="${trHtml('Show the whole photo')}"
        onclick="this.setAttribute('aria-pressed', String(this.getAttribute('aria-pressed') !== 'true'))"><img src="${escapeHtml(photoUrl)}" alt="${trHtml('Selected food photo')}"></button>
    </div>
    ${renderPlatePortion(item)}
  </section>`;
}
