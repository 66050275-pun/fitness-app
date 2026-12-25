import { tr, trHtml } from '../../i18n/index.ts';
import { store } from '../../store/appState.ts';
import type { MealType, SharedDish, SharedTableDraft } from '../../types/index.ts';
import { formatFriendlyDate, getTodayKey, getYesterdayKey } from '../../utils/dateUtils.ts';
import { layoutTable, TABLE_WIDTH } from '../../utils/plateTable.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import { MAX_PEOPLE, MAX_SHARED_DISHES, MIN_PEOPLE, myShare, shareFraction, tableSummary, validateDraft } from '../../utils/sharedTable.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { renderFoodInfoButton } from '../Food/FoodSourceNote.ts';
import { renderSharePlate } from '../Food/PlateBits.ts';
import { renderPlateHead } from '../Navigation/PlateHeader.ts';
import { icon, renderSegments, whole } from './plateParts.ts';

const MEALS: readonly MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];

/** The dish whose share is being chosen. It is only a place on the screen, so it is not saved. */
let picked = '';
export function pickPlateDish(id: string): void { picked = id; }
let shown = 0;
/** A dish that was just added is the one to choose a share for. */
function pickedDish(table: SharedTableDraft): SharedDish | undefined {
  const last = table.dishes[table.dishes.length - 1];
  const current = table.dishes.find(dish => dish.id === picked);
  const added = table.dishes.length > shown && shown > 0;
  shown = table.dishes.length;
  const dish = added ? last : current ?? last;
  picked = dish?.id ?? '';
  return dish;
}

function choices(dish: SharedDish, people: number): string {
  const { choice } = dish;
  const id = escapeHtml(dish.id);
  const options: [string, string, boolean][] = [
    ['equal', trHtml('plate-equal', people), choice.kind === 'equal'],
    ['quarter', '1/4', choice.kind === 'fraction' && choice.value === 0.25],
    ['third', '1/3', choice.kind === 'fraction' && choice.value === 0.3333],
    ['half', '1/2', choice.kind === 'fraction' && choice.value === 0.5],
    ['whole', trHtml('plate-whole'), choice.kind === 'fraction' && choice.value === 1],
    ['percent', trHtml('plate-percent'), choice.kind === 'percent'],
    ['none', trHtml('plate-none'), choice.kind === 'none'],
  ];
  return `<div class="plate-choices" role="group" aria-label="${trHtml('Your share of {0}', dish.name)}">${options.map(([key, label, on]) =>
    `<button type="button" id="shared-${key}-${id}" aria-pressed="${on}" onclick="window.setSharedDishChoice(${htmlJsArg(dish.id)}, '${key}')">${label}</button>`).join('')}</div>
    ${choice.kind === 'percent' ? `<div class="shared-percent"><input id="shared-slider-${id}" type="range" min="5" max="100" step="5" value="${choice.value}" aria-label="${trHtml('Percent you ate')}"
      oninput="window.previewSharedPercent(${htmlJsArg(dish.id)}, this.value)" onchange="window.setSharedPercent(${htmlJsArg(dish.id)}, this.value)"><output id="shared-readout-${id}" class="ui-number">${choice.value}%</output></div>` : ''}`;
}

function dishOnTable(dish: SharedDish, people: number, style: string, on: boolean): string {
  const fraction = shareFraction(dish.choice, people);
  const kcal = myShare(dish, people).calories;
  // The slice starts at twelve o'clock and goes clockwise; the number stands in the middle of it.
  const turn = fraction * Math.PI;
  const at = fraction > 0.94 || fraction === 0 ? [50, 50] : [50 + 33 * Math.sin(turn), 50 - 33 * Math.cos(turn)];
  return `<li class="plate-item" style="${style}"><button type="button" id="shared-dish-${escapeHtml(dish.id)}" aria-pressed="${on}" onclick="window.pickPlateDish(${htmlJsArg(dish.id)})"
    aria-label="${escapeHtml(`${dish.name}. ${fraction > 0 ? tr('Your share: {0} kcal', kcal === null ? tr('unknown') : whole(kcal)) : tr('Your share: nothing')}`)}">${renderSharePlate(dish, people)}
    <b class="plate-share-tag ui-number" aria-hidden="true" style="left:${at[0]!.toFixed(1)}%;top:${at[1]!.toFixed(1)}%">${fraction === 0 ? '0' : kcal === null ? '?' : whole(kcal)}</b></button></li>`;
}

/** The sheet at the bottom: what of the table is the user's. Redrawn alone while the percent slider moves. */
export function renderPlateSharedSummary(table: SharedTableDraft): string {
  const { myTotal, eatenDishes } = tableSummary(table);
  const error = validateDraft(table);
  const left = Math.round(store.getNetRemainingCalories(table.date) - (myTotal.calories ?? 0));
  const parts = table.dishes.filter(dish => shareFraction(dish.choice, table.people) > 0).map(dish => `${dish.name} ${whole(myShare(dish, table.people).calories)}`);
  const total = eatenDishes && myTotal.calories === null ? '?' : whole(myTotal.calories ?? 0);
  return `<div class="plate-title-row"><h2>${trHtml('My part')}</h2><p class="ui-number shared-total"><b>${total}</b> ${trHtml('kcal')}</p></div>
    ${parts.length ? `<p>${escapeHtml(parts.join('  '))}</p>` : ''}
    <p>${left >= 0 ? trHtml('Then {0} kcal left', whole(left)) : trHtml('Then {0} kcal over', whole(-left))} · ${trHtml('Protein')} ${formatDisplayNumber(myTotal.protein, 0)} ${trHtml('g-short')}</p>
    ${error ? `<p id="shared-log-reason" class="shared-reason">${trHtml(error)}</p>` : ''}
    <button type="button" id="shared-log" class="plate-action" onclick="window.logSharedTable()"${error ? ' disabled aria-describedby="shared-log-reason"' : ''}>${trHtml('Log my share')}</button>`;
}

export function renderPlateShared(table: SharedTableDraft): string {
  const today = getTodayKey();
  const yesterday = getYesterdayKey();
  const dates = [today, yesterday, ...(table.date === today || table.date === yesterday ? [] : [table.date])];
  const active = pickedDish(table);
  const layout = layoutTable(table.dishes.map(dish => ({ id: dish.id, kcal: dish.totalNutrition.calories })), 0);
  const people = `<div class="plate-pill plate-people" role="group" aria-label="${trHtml('How many people?')}">
    <button type="button" id="shared-fewer" onclick="window.setSharedPeople(${table.people - 1})" aria-label="${trHtml('Fewer people')}"${table.people <= MIN_PEOPLE ? ' disabled' : ''}>${icon('remove')}</button>
    <output aria-live="polite"><b class="ui-number">${table.people}</b> ${trHtml('plate-people')}</output>
    <button type="button" id="shared-more" onclick="window.setSharedPeople(${table.people + 1})" aria-label="${trHtml('More people')}"${table.people >= MAX_PEOPLE ? ' disabled' : ''}>${icon('add')}</button></div>`;
  const food = active?.foodId ? store.getFoodDefinitionById(active.foodId) : undefined;
  return `<div class="nutrition-screen shared-table-screen plate-screen flex flex-col min-h-screen">
    ${renderPlateHead({ title: tr('Shared dishes'), back: { onclick: "window.navigateApp('dashboard')", label: 'Back to Dashboard', id: 'food-entry-back' }, action: people })}
    <main class="plate-main plate-shared">
      ${table.dishes.length ? `<div class="plate-stage" style="aspect-ratio:${layout.width}/${layout.height.toFixed(1)}"><ul aria-label="${trHtml('Dishes on the table')}">${layout.dishes.map(({ id, x, y, d }) => {
        const dish = table.dishes.find(item => item.id === id)!;
        return dishOnTable(dish, table.people, `left:${((x - d / 2) / TABLE_WIDTH * 100).toFixed(2)}%;top:${((y - d / 2) / layout.height * 100).toFixed(2)}%;width:${(d / TABLE_WIDTH * 100).toFixed(2)}%`, dish.id === active?.id);
      }).join('')}</ul></div>`
        : `<section class="plate-empty"><div class="plate-empty-plate"><span class="plate-glass"></span><p><b>${trHtml('What is on the table?')}</b><span>${trHtml('No dishes yet. Add what was on the table.')}</span></p></div></section>`}
      <div class="plate-shared-row">${table.dishes.length >= MAX_SHARED_DISHES ? `<p class="plate-small">${trHtml('A table can hold up to 12 dishes.')}</p>`
        : `<button type="button" id="shared-add" class="plate-pill" onclick="window.openSharedDishSheet()">${icon('add')}${trHtml('plate-add-dish')}</button>`}
        ${table.dishes.length ? `<button id="shared-start-over" type="button" class="plate-link" onclick="window.startSharedTableOver()">${trHtml('Start over')}</button>` : ''}</div>
      ${active ? `<section class="plate-pane plate-shared-dish"><div class="plate-shared-name"><p><b>${escapeHtml(active.name)}</b> ${escapeHtml([active.amountLabel, tr('whole dish {0}', whole(active.totalNutrition.calories))].filter(Boolean).join(' · '))}</p>
          <div>${active.photoId ? `<button type="button" id="shared-photo-${escapeHtml(active.id)}" onclick="window.openMealPhoto(${htmlJsArg(active.photoId)}, ${htmlJsArg(active.name)})" aria-label="${trHtml('View photo of {0}', active.name)}">${icon('image')}</button>` : ''}${renderFoodInfoButton(food, `shared-${active.id}`)}
          <button type="button" id="shared-edit-${escapeHtml(active.id)}" onclick="window.openSharedDishSheet(${htmlJsArg(active.id)})" aria-label="${trHtml('Edit {0}', active.name)}">${icon('edit')}</button>
          <button type="button" id="shared-remove-${escapeHtml(active.id)}" onclick="window.removeSharedDish(${htmlJsArg(active.id)})" aria-label="${trHtml('Remove {0}', active.name)}">${icon('delete_outline')}</button></div></div>
        ${choices(active, table.people)}</section>` : ''}
      <section class="plate-sheet"><div id="shared-summary" aria-live="polite">${renderPlateSharedSummary(table)}</div>
        ${renderSegments(MEALS.map(type => ({ id: `shared-type-${type}`, label: trHtml(`plate-${type}`), on: type === table.mealType, onclick: `window.setSharedMealType('${type}')` })), 'Meal type')}
        ${renderSegments(dates.map(date => ({ id: `shared-date-${escapeHtml(date)}`, label: escapeHtml(date === today ? tr('Today') : date === yesterday ? tr('Yesterday') : formatFriendlyDate(date)), on: date === table.date, onclick: `window.setSharedDate(${htmlJsArg(date)})` })), 'Date')}
        <p class="plate-small">${trHtml('Shares are estimates. Adjust them if you ate more or less.')} ${trHtml('Ate your own plate of rice? Add it as a dish and pick Whole.')}</p></section>
    </main>
  </div>`;
}
