/** "Same as before": the ways in (Diary and Home) and the bottom sheet, for both looks. */
import { getLocale, tr, trHtml } from '../../i18n/index.ts';
import { mealLabel, portionLabel } from '../../i18n/foodLabels.ts';
import { store } from '../../store/appState.ts';
import type { MealType } from '../../types/index.ts';
import { getTodayKey, getYesterdayKey, mealTypeForTime, parseLocalDateKey } from '../../utils/dateUtils.ts';
import { getMealNutrientForDisplay } from '../../utils/mealNutritionDisplay.ts';
import { repeatTotal, type RepeatSet } from '../../utils/repeatMeals.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';

const TYPES: readonly MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const number = (value: number | null) => value === null ? '–' : formatDisplayNumber(value, 0);
const icon = (name: string) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;

function dayLabel(dateKey: string): string {
  return dateKey === getYesterdayKey() ? tr('Yesterday')
    : parseLocalDateKey(dateKey).toLocaleDateString(getLocale(), { weekday: 'long', day: 'numeric', month: 'short' });
}

/** The button in a meal's heading in the Diary. Empty when there is nothing to repeat. */
export function renderRepeatDiaryButton(mealType: MealType, date: string): string {
  if (!store.getRepeatableSets(mealType, date).length) return '';
  return `<button id="diary-repeat-${mealType}" type="button" class="nutrition-secondary-button ui-secondary-button repeat-open" aria-haspopup="dialog"
    onclick="window.openRepeatMeal('${mealType}', ${htmlJsArg(date)})" aria-label="${trHtml('Same as before: {0}', tr(mealType))}">${icon('history')}${trHtml('Same as before')}</button>`;
}

/** The plate look has no meal headings: one button for each meal that has something to repeat. */
export function renderPlateRepeatRow(date: string): string {
  const types = TYPES.filter(type => store.getRepeatableSets(type, date).length);
  if (!types.length) return '';
  return `<div class="repeat-plate-row" role="group" aria-labelledby="repeat-plate-title">
    <p id="repeat-plate-title">${icon('history')}${trHtml('Same as before')}</p>
    ${types.map(type => `<button id="diary-repeat-${type}" type="button" class="plate-pill" aria-haspopup="dialog" onclick="window.openRepeatMeal('${type}', ${htmlJsArg(date)})" aria-label="${trHtml('Same as before: {0}', tr(type))}">${trHtml(`plate-${type}`)}</button>`).join('')}
  </div>`;
}

/** Home, today only: offered while the meal of this time of day is still empty. */
export function renderRepeatHomeChip(date: string, now = new Date()): string {
  const today = getTodayKey();
  const mealType = mealTypeForTime(now);
  if (date !== today || store.isRepeatChipHidden(mealType) || store.getMealsForDate(today).some(meal => meal.mealType === mealType)) return '';
  const set = store.getRepeatableSets(mealType, today)[0];
  if (!set) return '';
  const meal = tr(mealType);
  const question = set.sourceDate === getYesterdayKey() ? tr("Same as yesterday's {0}?", meal) : tr('Same {0} as {1}?', meal, dayLabel(set.sourceDate));
  return `<div class="repeat-chip glass-note">
    <button id="home-repeat-open" type="button" class="repeat-chip-open" aria-haspopup="dialog" onclick="window.openRepeatMeal('${mealType}', ${htmlJsArg(today)}, ${htmlJsArg(set.key)})">
      ${icon('history')}<span>${escapeHtml(question)} · <span class="ui-number">${number(set.totals.calories)}</span> ${trHtml('kcal')}</span></button>
    <button id="home-repeat-hide" type="button" class="repeat-chip-hide" aria-label="${trHtml('Hide this for today')}" onclick="window.hideRepeatChip('${mealType}');document.getElementById('dashboard-meals-title')?.focus({preventScroll:true})">${icon('close')}</button>
  </div>`;
}

function renderSet(set: RepeatSet, index: number, expanded: boolean, unticked: readonly string[]): string {
  const names = set.items.map(item => mealLabel(item, item.name)).join(' + ');
  return `<li class="repeat-set">
    <button id="repeat-set-${index}" type="button" class="repeat-set-head" aria-expanded="${expanded}" onclick="window.toggleRepeatSet(${htmlJsArg(set.key)})">
      <span class="repeat-set-text"><b>${escapeHtml(dayLabel(set.sourceDate))}</b>
        <span>${escapeHtml(names)}</span>
        <small class="ui-number">${trHtml('{0} kcal · protein {1} g', number(set.totals.calories), number(set.totals.protein))}${set.count > 1 ? ` · ${trHtml('×{0} in 7 days', set.count)}` : ''}</small></span>
      ${icon(expanded ? 'expand_less' : 'expand_more')}
    </button>
    ${expanded ? `<ul class="repeat-items">${set.items.map((item, i) => {
      const amount = item.portion?.servingDescription ? portionLabel(item.portion, item.foodSource === 'built_in') : '';
      const fromBox = item.foodSource === 'meal_prep' || item.foodSource === 'shared_table';
      return `<li><label class="repeat-item" for="repeat-item-${i}">
        <input id="repeat-item-${i}" type="checkbox"${unticked.includes(item.id) ? '' : ' checked'} onchange="window.toggleRepeatItem(${htmlJsArg(item.id)})">
        <span><b>${escapeHtml(mealLabel(item, item.name))}</b>
          <small>${escapeHtml(amount)}${amount ? ' · ' : ''}<span class="ui-number">${number(getMealNutrientForDisplay(item, 'calories'))}</span> ${trHtml('kcal')}</small>
          ${fromBox ? `<small>${trHtml('Logged as a normal meal. No box is taken from the fridge.')}</small>` : ''}</span></label></li>`;
    }).join('')}</ul>` : ''}
  </li>`;
}

export function renderRepeatMealSheet(): string {
  const sheet = store.getState().repeatSheet;
  if (!sheet) return '';
  const sets = store.getRepeatableSets(sheet.sourceMealType, sheet.date);
  const chosen = sets.find(set => set.key === sheet.openKey);
  const ticked = chosen?.items.filter(item => !sheet.unticked.includes(item.id)) ?? [];
  const reason = !chosen ? tr('Choose a meal above.') : !ticked.length ? tr('Tick at least one item.') : '';
  const save = !ticked.length ? tr('Save') : ticked.length === 1 ? tr('Save 1 item') : tr('Save {0} items', ticked.length);
  return `<div id="repeat-meal-backdrop" class="ui-dialog-layer ui-bottom-sheet-layer fixed inset-0 z-50 flex justify-center bg-black/60 backdrop-blur-xs"
    data-dialog-close="window.closeRepeatMeal()" onclick="if(event.target === this) window.closeRepeatMeal()" role="dialog" aria-modal="true" aria-labelledby="repeat-meal-title">
    <div id="repeat-meal-sheet" class="ui-dialog-panel ui-bottom-sheet-panel w-full max-w-[430px] flex flex-col shadow-2xl" onclick="event.stopPropagation()">
      <span class="quick-add-sheet-handle" aria-hidden="true"></span>
      <div class="ui-dialog-header quick-add-sheet-header flex items-start justify-between gap-3">
        <div class="min-w-0"><h2 id="repeat-meal-title" class="font-heading text-lg font-bold leading-tight">${trHtml('Same as before')} · ${trHtml(sheet.sourceMealType)}</h2></div>
        <button type="button" id="repeat-meal-close" class="ui-icon-button quick-add-sheet-close" onclick="window.closeRepeatMeal()" aria-label="${trHtml('Close')}">${icon('close')}</button>
      </div>
      <div class="ui-dialog-body repeat-body">
        <ul class="repeat-sets" aria-live="polite">${sets.map((set, index) => renderSet(set, index, set.key === sheet.openKey, sheet.unticked)).join('')}</ul>
        <div class="repeat-meals" role="group" aria-label="${trHtml('Meal')}">${TYPES.map(type => `<button id="repeat-meal-${type}" type="button" class="repeat-meal-chip" aria-pressed="${type === sheet.mealType}" onclick="window.setRepeatMealType('${type}')">${trHtml(type)}</button>`).join('')}</div>
        <p class="repeat-total">${escapeHtml(parseLocalDateKey(sheet.date).toLocaleDateString(getLocale(), { weekday: 'long', day: 'numeric', month: 'short' }))}
          ${ticked.length ? ` · <b class="ui-number">${number(repeatTotal(ticked, 'calories'))}</b> ${trHtml('kcal')} · ${trHtml('Protein')} <span class="ui-number">${number(repeatTotal(ticked, 'protein'))}</span> ${trHtml('g-short')}` : ''}</p>
        ${sheet.error ? `<p class="repeat-note is-error" role="alert">${escapeHtml(sheet.error)}</p>` : ''}
        ${reason ? `<p id="repeat-reason" class="repeat-note">${escapeHtml(reason)}</p>` : ''}
        <button id="repeat-save" type="button" class="ui-primary-button repeat-save" onclick="window.saveRepeatMeal()"${reason ? ' disabled aria-describedby="repeat-reason"' : ''}>${escapeHtml(save)}</button>
      </div>
    </div>
  </div>`;
}
