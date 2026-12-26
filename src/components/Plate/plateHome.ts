import { tr, trHtml } from '../../i18n/index.ts';
import { foodLabel } from '../../i18n/foodLabels.ts';
import { store } from '../../store/appState.ts';
import type { DashboardWidgetId } from '../../types/index.ts';
import { getTodayKey, mealTypeForTime } from '../../utils/dateUtils.ts';
import { clampProgressRatio } from '../../utils/safeNumbers.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import type { DashboardMacro } from '../Dashboard/DashboardWidgets.ts';
import { icon, whole } from './plateParts.ts';
import { renderFilledIcon } from './plateIcons.ts';
import { renderSuggestionDish } from '../Food/PlateBits.ts';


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
