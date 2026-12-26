import { tr, trHtml } from '../../i18n/index.ts';
import { foodLabel, mealLabel } from '../../i18n/foodLabels.ts';
import { store } from '../../store/appState.ts';
import type { DashboardWidgetId, MealItem } from '../../types/index.ts';
import { getTodayKey, mealTypeForTime } from '../../utils/dateUtils.ts';
import { getMealNutrientForDisplay } from '../../utils/mealNutritionDisplay.ts';
import { clampProgressRatio } from '../../utils/safeNumbers.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import type { DashboardMacro } from '../Dashboard/DashboardWidgets.ts';
import { icon, whole } from './plateParts.ts';
import { renderFilledIcon } from './plateIcons.ts';
import { renderSuggestionDish } from '../Food/PlateBits.ts';
import { renderPlateDish } from '../Food/PlateDish.ts';

/** Until someone moves the cards, the plate look shows them in its own order: what is left first, then what to add. */
const APP_ORDER: readonly DashboardWidgetId[] = ['energy', 'dayContext', 'macros', 'hydration', 'coach', 'meals'];
const PLATE_ORDER: readonly DashboardWidgetId[] = ['energy', 'macros', 'hydration', 'meals', 'dayContext', 'coach'];
export const plateWidgetOrder = (order: readonly DashboardWidgetId[]): readonly DashboardWidgetId[] =>
  order.length === APP_ORDER.length && order.every((id, i) => id === APP_ORDER[i]) ? PLATE_ORDER : order;

/** The card's title says the one thing worth knowing: how much protein the next meal can still add. */
function macrosTitle(date: string, macros: readonly DashboardMacro[], now: Date): string {
  const protein = macros.find(macro => macro.id === 'protein');
  if (!protein || protein.missing || !(protein.target > 0)) return tr('Macronutrients');
  const left = Math.round(protein.target - (protein.amount ?? 0));
  if (left <= 0) return tr('Protein target reached for this day.');
  if (date !== getTodayKey()) return tr('{0} g of protein short that day', whole(left));
  return tr(`plate-room-${mealTypeForTime(now)}`, whole(left));
}

export function renderPlateMacros(date: string, macros: readonly DashboardMacro[], fatNote: string, now = new Date()): string {
  return `<section class="plate-pane plate-macros" aria-labelledby="dashboard-macros-title">
    <h2 id="dashboard-macros-title" tabindex="-1">${escapeHtml(macrosTitle(date, macros, now))}</h2>
    ${macros.map(macro => {
      const hasTarget = Number.isFinite(macro.target) && macro.target > 0;
      const value = Math.round(clampProgressRatio((macro.amount ?? 0) / (hasTarget ? macro.target : 1)) * 100);
      return `<div class="plate-macro is-${macro.id}"><h3>${trHtml(`plate-${macro.id}`)}</h3>
        <p class="ui-number"><b>${whole(macro.amount)}</b>${hasTarget ? ` / ${whole(macro.target)}` : ''} ${trHtml('g-short')}</p>
        ${hasTarget ? `<div role="progressbar" aria-label="${trHtml(macro.label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${value}"><span style="width:${value}%"></span></div>` : ''}
        ${macro.missing ? `<small>${trHtml('Incomplete data · missing entries: {0}', whole(macro.missing))}</small>` : ''}</div>`;
    }).join('')}
    ${fatNote ? `<p class="plate-small">${escapeHtml(fatNote)}</p>` : ''}
  </section>`;
}

/** Water on the right of the row, and on the left the way to food that still fits today. */
export function renderPlateHydration(date: string, glasses: number, targetMl: number, showWater: boolean, showFill: boolean, now = new Date()): string {
  const ideas = showFill && date === getTodayKey() && store.getState().userPreferences.fillMyDaySuggestions
    && store.getState().fillMyDayDismissedOn !== date ? store.getFillSuggestions(now).slice(0, 3) : [];
  const amount = glasses * 250;
  const fill = targetMl > 0 ? clampProgressRatio(amount / targetMl) * 100 : 0;
  const water = showWater ? `<div class="plate-water plate-pill" data-water-ml="${amount}" style="--water-fill:${fill}%" role="group" aria-label="${trHtml('Hydration Level')}">
      <span class="plate-water-drop">${renderFilledIcon('water_drop')}</span>
      <p id="dashboard-hydration-summary" role="status" aria-live="polite" aria-atomic="true"><b class="ui-number">${whole(amount)}</b> ${trHtml('ml')}<span class="sr-only"> ${targetMl > 0 ? trHtml('Target: {0} ml', whole(targetMl)) : ''}</span></p>
      ${glasses > 0 ? `<button id="dashboard-water-remove" type="button" onclick="window.removeWater(${htmlJsArg(date)})" aria-label="${trHtml('Remove 250 ml of water')}">${icon('remove')}</button>` : ''}
      <button id="dashboard-water-add" type="button" onclick="window.addWater(${htmlJsArg(date)})" aria-label="${trHtml('Add 250 ml of water')}">${icon('add')}</button></div>` : '';
  if (!ideas.length && !water) return '';
  return `<section class="plate-next" aria-label="${trHtml(ideas.length ? 'Fill my day' : 'Hydration Level')}">
    <div class="plate-next-row">${ideas.length ? `<button id="home-fill-open" type="button" class="plate-link" aria-haspopup="dialog" onclick="window.openFillMyDay()">${trHtml('See what fits')}${icon('chevron_right')}</button>` : '<span></span>'}${water}</div>
    ${ideas.length ? `<ul class="plate-ideas">${ideas.map((item, i) => {
      const food = item.foodId ? store.getFoodDefinitionById(item.foodId) : undefined;
      const kcal = item.nutrition.calories ?? 0;
      return `<li><button id="home-fill-${i}" type="button" aria-haspopup="dialog" style="--dish:${Math.round(Math.min(124, Math.max(78, 7 * Math.sqrt(kcal))))}px" onclick="window.openFillMyDay()">
        ${renderSuggestionDish(item)}<span>${escapeHtml(food ? foodLabel(food, item.name) : item.name)}</span><small class="ui-number">${whole(kcal)} ${trHtml('kcal')}</small></button></li>`;
    }).join('')}</ul>` : ''}
  </section>`;
}

/** The day's meals, one line each: the dish, its name and time, and its calories. A tap opens the meal, where it can be changed or deleted. */
export function renderPlateMeals(meals: readonly MealItem[], title: string, footerHtml: string): string {
  return `<section class="plate-pane plate-part plate-home-meals" aria-labelledby="dashboard-meals-title">
    <div class="plate-part-head"><h2 id="dashboard-meals-title" tabindex="-1">${escapeHtml(title)}</h2>
      <button id="dashboard-log-meal" type="button" class="plate-part-action" onclick="window.toggleQuickActions(true)">${icon('add')}${trHtml('Add')}</button></div>
    ${meals.length ? `<ul class="plate-lines">${meals.map(meal => {
      const name = mealLabel(meal, meal.name);
      return `<li><button id="dashboard-meal-${escapeHtml(meal.id)}" type="button" onclick="window.openMealDetail(${htmlJsArg(meal.id)})" aria-label="${trHtml('View meal {0}', name)}">
        <span class="plate-line-dish" aria-hidden="true">${renderPlateDish(meal)}</span>
        <span><strong>${escapeHtml(name)}</strong><span class="plate-when">${trHtml(`plate-${meal.mealType}`)} ${escapeHtml(meal.time)}</span></span>
        <b class="ui-number">${whole(getMealNutrientForDisplay(meal, 'calories'))}</b>${icon('chevron_right')}</button></li>`;
    }).join('')}</ul>` : `<p>${trHtml('No meals recorded yet')}</p>`}${footerHtml}
  </section>`;
}

/** The coach in one row. What it would say about protein is already the title of the macros. */
export function renderPlateCoach(): string {
  return `<button id="dashboard-open-coach" type="button" class="plate-pane plate-coach-row" onclick="window.navigateApp('coach')">${icon('chat')}
    <span><strong>${trHtml('Ask Coach for dinner ideas')}</strong><span>${trHtml('Demo Coach')}</span></span>${icon('chevron_right')}</button>`;
}
