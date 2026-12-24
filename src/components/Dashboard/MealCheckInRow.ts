import { tr, trHtml } from '../../i18n/index.ts';
import { mealLabel } from '../../i18n/foodLabels.ts';
import { store } from '../../store/appState.ts';
import { getTodayKey } from '../../utils/dateUtils.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import { renderCheckInChoices } from '../Food/MealCheckInControls.ts';
import type { MealType } from '../../types/index.ts';

const QUESTION: Record<MealType, string> = {
  breakfast: 'How was breakfast? ({0}, {1})',
  lunch: 'How was lunch? ({0}, {1})',
  dinner: 'How was dinner? ({0}, {1})',
  snack: 'How was your snack? ({0}, {1})',
};

/** Home's question a while after a meal. Only on today, and only while the setting is on. */
export function renderMealCheckInRow(selectedDate: string, now = new Date()): string {
  const state = store.getState();
  if (!state.userPreferences.mealCheckInPrompts || selectedDate !== getTodayKey()) return '';
  // A row already being answered stays until it is finished.
  const open = state.homeCheckIn;
  const meal = (open && state.meals.find(item => item.id === open.mealId)) || store.getPendingCheckIn(now);
  if (!meal) return '';
  if (open?.mealId === meal.id && open.done) {
    return `<div class="checkin-row glass-note" role="status"><p class="checkin-thanks"><span class="material-symbols-outlined" aria-hidden="true">check_circle</span>${trHtml('Thanks, saved')}</p></div>`;
  }
  return `<div class="checkin-row glass-note" role="group" aria-labelledby="home-checkin-title">
    <p id="home-checkin-title" class="checkin-title">${escapeHtml(tr(QUESTION[meal.mealType], mealLabel(meal, meal.name), meal.time))}</p>
    ${renderCheckInChoices('home', meal.id, state.mealCheckIns[meal.id])}
    <button id="home-checkin-later" type="button" class="ui-text-button" onclick="window.dismissMealCheckIn(${htmlJsArg(meal.id)})">${trHtml('Not now')}</button>
  </div>`;
}
