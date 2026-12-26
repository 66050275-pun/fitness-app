import { tr, trHtml } from '../../i18n/index.ts';
import { mealLabel } from '../../i18n/foodLabels.ts';
import type { MealItem } from '../../types/index.ts';
import { getMealNutrientForDisplay } from '../../utils/mealNutritionDisplay.ts';
import { layoutTable, type PlacedDish } from '../../utils/plateTable.ts';
import { formatDisplayNumber, formatRemainingCalories, safeRatio } from '../../utils/safeNumbers.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import { renderPlateDish } from '../Food/PlateDish.ts';
import type { DashboardEnergy } from './DashboardWidgets.ts';

const MAX_DISHES = 6;
/** At this size a 128px thumbnail looks soft on a phone. */
const SHARP_FROM = 100;

/** About how wide "620 lunch" is. Thai vowels and tone marks above and below a letter take no width. */
const labelWidth = (kcal: number | null, word: string) => formatDisplayNumber(kcal ?? 0, 0).length * 10 + 5 + word.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '').length * 8.2;

export function renderPlateTable(data: DashboardEnergy, meals: readonly MealItem[]): string {
  const hasTarget = Number.isFinite(data.target) && data.target > 0;
  const balance = formatRemainingCalories(data.remaining);
  const ordered = [...meals].sort((a, b) => a.time.localeCompare(b.time));
  const shown = ordered.length > MAX_DISHES ? ordered.slice(-(MAX_DISHES - 1)) : ordered;
  const earlier = ordered.slice(0, ordered.length - shown.length);
  const kcal = (meal: MealItem) => getMealNutrientForDisplay(meal, 'calories');
  const dishes = [
    ...(earlier.length ? [{ id: 'earlier', kcal: earlier.reduce((sum, meal) => sum + (kcal(meal) ?? 0), 0), label: 48 }] : []),
    ...shown.map(meal => ({ id: meal.id, kcal: kcal(meal), label: labelWidth(kcal(meal), tr(`plate-${meal.mealType}`)) })),
  ];
  const table = layoutTable(dishes, hasTarget ? data.remaining : 0);
  const sharp = new Set([...table.dishes].filter(dish => dish.d >= SHARP_FROM).sort((a, b) => b.d - a.d).slice(0, 2).map(dish => dish.id));
  // Left and top edges, not a transform: a transform would keep the calorie labels under the glass plate.
  const box = ({ x, y, d }: { x: number; y: number; d: number }) => `left:${((x - d / 2) / table.width * 100).toFixed(2)}%;top:${((y - d / 2) / table.height * 100).toFixed(2)}%;width:${(d / table.width * 100).toFixed(2)}%`;
  const label = (dish: PlacedDish, html: string) => `<span class="plate-label${dish.text ? ' is-beside' : table.plate && dish.y < table.plate.y ? ' is-above' : ''}" aria-hidden="true"${dish.text
    ? ` style="left:${((dish.text.x - dish.x) / dish.d * 100 + 50).toFixed(1)}%;top:${((dish.text.y - dish.y) / dish.d * 100 + 50).toFixed(1)}%"` : ''}>${html}</span>`;
  const items = table.dishes.map(dish => {
    if (dish.id === 'earlier') return `<li class="plate-item" data-dish-id="earlier" style="${box(dish)}"><button id="plate-earlier" type="button" onclick="window.navigateApp('diary')"
      aria-label="${trHtml('{0} earlier meals, {1} kcal. View Diary', earlier.length, formatDisplayNumber(dish.kcal, 0))}"><span class="plate-dish is-plain"><strong>+${earlier.length}</strong></span>
      ${label(dish, `<b class="ui-number">${formatDisplayNumber(dish.kcal, 0)}</b>`)}</button></li>`;
    const meal = shown.find(item => item.id === dish.id)!;
    const name = mealLabel(meal, meal.name);
    const macros = (['protein', 'carbs', 'fat'] as const).flatMap(key => {
      const grams = getMealNutrientForDisplay(meal, key);
      return grams === null ? [] : [`${tr('plate-' + key)} ${formatDisplayNumber(grams, 0)} ${tr('g-short')}`];
    }).join(' · ');
    return `<li class="plate-item" data-dish-id="${escapeHtml(meal.id)}" style="${box(dish)}">
      <button id="plate-meal-${escapeHtml(meal.id)}" type="button" data-peek-title="${escapeHtml(name)}" data-peek-macros="${escapeHtml(macros)}"
      aria-description="${escapeHtml(macros)}" onclick="window.openMealDetail(${htmlJsArg(meal.id)})"
      aria-label="${trHtml('{0}, {1}, {2} kcal. Open details', name, tr(meal.mealType), dish.kcal === null ? tr('unknown') : formatDisplayNumber(dish.kcal, 0))}">${renderPlateDish(meal, sharp.has(meal.id))}
      ${label(dish, `<b class="ui-number">${dish.kcal === null ? '?' : formatDisplayNumber(dish.kcal, 0)}</b> ${trHtml(`plate-${meal.mealType}`)}`)}</button></li>`;
  }).join('');
  const reading = `<strong class="ui-number">${hasTarget ? formatDisplayNumber(balance.value, 0) : '—'}</strong>
      <span>${trHtml(hasTarget ? balance.isOver ? 'kcal over' : 'kcal left' : 'Target unavailable')}</span>`;
  return `<section class="plate-table dashboard-energy" aria-labelledby="dashboard-energy-title">
    <h2 id="dashboard-energy-title" class="sr-only" tabindex="-1">${trHtml('Daily Energy Budget')}</h2>
    <div class="plate-stage" style="aspect-ratio:${table.width}/${table.height.toFixed(1)}">
      ${dishes.length ? `<ul>${items}</ul>` : ''}
      ${table.plate ? `<div class="plate-glass" data-kcal="${balance.value}" style="${box(table.plate)}">${reading}</div>` : ''}
    </div>
    ${table.plate ? '' : `<p class="plate-over ${balance.isOver ? 'is-over' : ''}">${reading}</p>`}
    ${data.burned > 0 ? `<p class="plate-burned"><b class="ui-number">+${formatDisplayNumber(data.burned, 0)}</b> ${trHtml('from exercise')}</p>` : ''}
    <dl class="sr-only">
      <div><dt>${trHtml('Food')}</dt><dd>${formatDisplayNumber(data.consumed, 0)}</dd></div>
      <div><dt>${trHtml('Target')}</dt><dd>${hasTarget ? formatDisplayNumber(data.target, 0) : '—'}</dd></div>
    </dl>
    ${hasTarget ? `<p class="sr-only">${trHtml('Food logged: {0}% of daily target', formatDisplayNumber(safeRatio(data.consumed, data.target) * 100, 0))}</p>` : `<p class="dashboard-note">${trHtml('Set your daily target in Profile.')}</p>`}
    ${data.missingCalories ? `<p class="dashboard-data-note">${trHtml('Known calories only. Missing entries: {0}.', formatDisplayNumber(data.missingCalories, 0))}</p>` : ''}
    ${data.refeedCalories > 0 ? `<p class="dashboard-program-note">${trHtml('Refeed day: +{0} kcal and +{1} g carbs. Log meals as usual.', formatDisplayNumber(data.refeedCalories, 0), formatDisplayNumber(data.refeedCarbs))}</p>` : ''}
  </section>`;
}
