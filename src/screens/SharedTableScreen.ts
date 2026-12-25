import { renderFoodInfoButton } from '../components/Food/FoodSourceNote.ts';
import { tr, trHtml } from '../i18n/index.ts';
import { store } from '../store/appState.ts';
import { renderFoodEntryHeader } from '../components/Food/FoodEntryHeader.ts';
import { renderFoodThumbnail } from '../components/Food/FoodThumbnail.ts';
import { renderPhotoButton, renderPhotoRow } from '../components/Food/MealPhoto.ts';
import { renderSharePlate } from '../components/Food/PlateBits.ts';
import { isPlateLook } from '../utils/look.ts';
import { BUILT_IN_FOOD_DEFINITIONS } from '../data/foodDefinitions.ts';
import { foodLabel } from '../i18n/foodLabels.ts';
import { searchFoodDefinitions } from '../utils/foodSearch.ts';
import { MAX_DISH_NAME, MAX_PEOPLE, MAX_SHARED_DISHES, MIN_PEOPLE, myShare, shareFraction, tableSummary, validateDraft } from '../utils/sharedTable.ts';
import { MAX_AMOUNT_LABEL } from '../services/sharedTableDraft.ts';
import { formatFriendlyDate, getTodayKey, getYesterdayKey } from '../utils/dateUtils.ts';
import { escapeHtml, htmlJsArg } from '../utils/sanitize.ts';
import { formatDisplayNumber } from '../utils/safeNumbers.ts';
import type { MealType, ShareChoice, SharedDish, SharedDishSheet, SharedTableDraft } from '../types/index.ts';

const MEAL_TYPES: readonly MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];

const known = (value: number | null, digits: number, unit: string) =>
  value === null ? tr('unknown') : `${formatDisplayNumber(value, digits)} ${tr(unit)}`;

export function shareLineText(dish: SharedDish, people: number): string {
  if (shareFraction(dish.choice, people) <= 0) return tr('Your share: nothing');
  const share = myShare(dish, people);
  return tr('Your share: {0} · protein {1}', known(share.calories, 0, 'kcal'), known(share.protein, 1, 'g'));
}

function choiceChips(dish: SharedDish, people: number): string {
  const options: { key: string; label: string; choice: ShareChoice }[] = [
    { key: 'equal', label: tr('Equal (1/{0})', people), choice: { kind: 'equal' } },
    { key: 'quarter', label: '1/4', choice: { kind: 'fraction', value: 0.25 } },
    { key: 'third', label: '1/3', choice: { kind: 'fraction', value: 0.3333 } },
    { key: 'half', label: '1/2', choice: { kind: 'fraction', value: 0.5 } },
    { key: 'whole', label: tr('Whole'), choice: { kind: 'fraction', value: 1 } },
    { key: 'percent', label: tr('Custom %'), choice: { kind: 'percent', value: 50 } },
    { key: 'none', label: tr("Didn't eat"), choice: { kind: 'none' } },
  ];
  return options.map(({ key, label, choice }) => {
    const on = dish.choice.kind === choice.kind && (choice.kind !== 'fraction' || (dish.choice as typeof choice).value === choice.value);
    return `<button type="button" id="shared-${key}-${escapeHtml(dish.id)}" class="ui-chip shared-chip" aria-pressed="${on}"
      onclick="window.setSharedDishChoice(${htmlJsArg(dish.id)}, '${key}')">${escapeHtml(label)}</button>`;
  }).join('');
}

/** The dish with the user's part in colour. A photo still opens in full. */
function sharePicture(dish: SharedDish, people: number): string {
  const plate = renderSharePlate(dish, people);
  return dish.photoId ? `<button id="${escapeHtml(`shared-photo-${dish.id}`)}" type="button" class="share-plate-button" onclick="window.openMealPhoto(${htmlJsArg(dish.photoId)}, ${htmlJsArg(dish.name)})"
    aria-label="${trHtml('View photo of {0}', dish.name)}">${plate}</button>` : plate;
}

function dishCard(dish: SharedDish, people: number): string {
  const id = escapeHtml(dish.id);
  const food = dish.foodId ? store.getFoodDefinitionById(dish.foodId) : undefined;
  const meta = [dish.amountLabel, tr('Whole dish: {0}', known(dish.totalNutrition.calories, 0, 'kcal'))].filter(Boolean).join(' · ');
  return `<li class="nutrition-card shared-dish">
    <div class="shared-dish-heading">
      ${isPlateLook() ? sharePicture(dish, people) : dish.photoId ? renderPhotoButton(dish.photoId, dish.name, food?.icon || 'nutrition', `shared-photo-${dish.id}`) : renderFoodThumbnail(food)}
      <div class="shared-dish-title"><h3>${escapeHtml(dish.name)}</h3><p class="nutrition-help">${escapeHtml(meta)}</p></div>
      <div class="shared-dish-actions">${renderFoodInfoButton(food, `shared-${dish.id}`)}
        <button type="button" id="shared-edit-${id}" class="ui-icon-button" onclick="window.openSharedDishSheet(${htmlJsArg(dish.id)})" aria-label="${trHtml('Edit {0}', dish.name)}"><span class="material-symbols-outlined" aria-hidden="true">edit</span></button>
        <button type="button" id="shared-remove-${id}" class="ui-icon-button" onclick="window.removeSharedDish(${htmlJsArg(dish.id)})" aria-label="${trHtml('Remove {0}', dish.name)}"><span class="material-symbols-outlined" aria-hidden="true">delete_outline</span></button>
      </div>
    </div>
    <div class="shared-chips" role="group" aria-label="${trHtml('Your share of {0}', dish.name)}">${choiceChips(dish, people)}</div>
    ${dish.choice.kind === 'percent' ? `<div class="shared-percent">
      <input id="shared-slider-${id}" type="range" min="5" max="100" step="5" value="${dish.choice.value}" aria-label="${trHtml('Percent you ate')}"
        oninput="window.previewSharedPercent(${htmlJsArg(dish.id)}, this.value)" onchange="window.setSharedPercent(${htmlJsArg(dish.id)}, this.value)">
      <output id="shared-readout-${id}" class="ui-number">${dish.choice.value}%</output></div>` : ''}
    <p id="shared-share-${id}" class="shared-share ui-number">${escapeHtml(shareLineText(dish, people))}</p>
  </li>`;
}

/** Redrawn alone while the percent slider moves. */
export function renderSharedSummary(table: SharedTableDraft): string {
  const { myTotal, eatenDishes } = tableSummary(table);
  const error = validateDraft(table);
  const calories = eatenDishes && myTotal.calories === null ? tr('Unknown calories') : `${formatDisplayNumber(myTotal.calories ?? 0, 0)} ${tr('kcal')}`;
  return `<p class="shared-total ui-number">${escapeHtml(eatenDishes === 1 ? tr('Your total: {0} from 1 dish', calories) : tr('Your total: {0} from {1} dishes', calories, eatenDishes))}</p>
    <p class="nutrition-help">${trHtml('Shares are estimates. Adjust them if you ate more or less.')}</p>
    ${error ? `<p id="shared-log-reason" class="nutrition-help shared-reason">${trHtml(error)}</p>` : ''}
    <button type="button" id="shared-log" class="ui-primary-button" onclick="window.logSharedTable()"${error ? ' disabled aria-describedby="shared-log-reason"' : ''}>${trHtml('Log my share')}</button>`;
}

export function renderSharedTableScreen(): string {
  const table = store.getState().sharedTableDraft;
  const header = renderFoodEntryHeader('Shared dishes', 'Log only your part of the table',
    table?.dishes.length ? `<button id="shared-start-over" type="button" class="ui-text-button" onclick="window.startSharedTableOver()">${trHtml('Start over')}</button>` : '');
  if (!table) return `<div class="nutrition-screen shared-table-screen flex flex-col min-h-screen">${header}</div>`;
  const today = getTodayKey();
  const yesterday = getYesterdayKey();
  const dates = [today, yesterday, ...(table.date === today || table.date === yesterday ? [] : [table.date])];
  return `<div class="nutrition-screen shared-table-screen flex flex-col min-h-screen">
    ${header}
    <main class="nutrition-main">
      <section class="nutrition-card shared-setup">
        <h2 id="shared-people-title" class="ui-section-title">${trHtml('How many people?')}</h2>
        <div class="shared-stepper" role="group" aria-labelledby="shared-people-title">
          <button type="button" id="shared-fewer" class="ui-icon-button" onclick="window.setSharedPeople(${table.people - 1})" aria-label="${trHtml('Fewer people')}"${table.people <= MIN_PEOPLE ? ' disabled' : ''}><span class="material-symbols-outlined" aria-hidden="true">remove</span></button>
          <output class="ui-number" aria-live="polite">${table.people}</output>
          <button type="button" id="shared-more" class="ui-icon-button" onclick="window.setSharedPeople(${table.people + 1})" aria-label="${trHtml('More people')}"${table.people >= MAX_PEOPLE ? ' disabled' : ''}><span class="material-symbols-outlined" aria-hidden="true">add</span></button>
        </div>
        <div class="shared-chips" role="group" aria-label="${trHtml('Meal type')}">${MEAL_TYPES.map(type => `<button type="button" id="shared-type-${type}" class="ui-chip shared-chip" aria-pressed="${type === table.mealType}" onclick="window.setSharedMealType('${type}')">${trHtml(type)}</button>`).join('')}</div>
        <div class="shared-chips" role="group" aria-label="${trHtml('Date')}">${dates.map(date => `<button type="button" id="shared-date-${escapeHtml(date)}" class="ui-chip shared-chip" aria-pressed="${date === table.date}" onclick="window.setSharedDate(${htmlJsArg(date)})">${escapeHtml(date === today ? tr('Today') : date === yesterday ? tr('Yesterday') : formatFriendlyDate(date))}</button>`).join('')}</div>
      </section>
      <h2 class="ui-section-title">${trHtml('Dishes on the table')}</h2>
      ${table.dishes.length ? `<ul class="shared-list">${table.dishes.map(dish => dishCard(dish, table.people)).join('')}</ul>`
        : `<p class="nutrition-help">${trHtml('No dishes yet. Add what was on the table.')}</p>`}
      ${table.dishes.length >= MAX_SHARED_DISHES ? `<p class="nutrition-help">${trHtml('A table can hold up to 12 dishes.')}</p>`
        : `<button type="button" id="shared-add" class="ui-secondary-button" onclick="window.openSharedDishSheet()"><span class="material-symbols-outlined" aria-hidden="true">add</span>${trHtml('Add a dish')}</button>`}
      <p class="nutrition-help">${trHtml('Ate your own plate of rice? Add it as a dish and pick Whole.')}</p>
      <section id="shared-summary" class="shared-summary" aria-live="polite">${renderSharedSummary(table)}</section>
    </main>
  </div>`;
}

export function renderSharedResults(query: string): string {
  if (!query.trim()) return '';
  const results = searchFoodDefinitions([...store.getCustomFoods(), ...BUILT_IN_FOOD_DEFINITIONS], query).slice(0, 6);
  if (!results.length) return `<p class="nutrition-help">${trHtml('No food found. Type it in by hand instead.')}</p>`;
  return `<ul class="shared-results">${results.map(food => `<li><button type="button" id="shared-result-${escapeHtml(food.id)}" onclick="window.pickSharedFood(${htmlJsArg(food.id)})">
    <span>${escapeHtml(foodLabel(food, food.name))}</span><span class="material-symbols-outlined" aria-hidden="true">add</span></button></li>`).join('')}</ul>`;
}

function field(sheet: SharedDishSheet, key: keyof SharedDishSheet['manual'], label: string, numeric: boolean): string {
  const id = `shared-manual-${key}`;
  const attributes = numeric ? 'type="number" min="0" step="any" inputmode="decimal"' : `type="text" maxlength="${key === 'name' ? MAX_DISH_NAME : MAX_AMOUNT_LABEL}" autocomplete="off"`;
  return `<div class="nutrition-field-group"><label for="${id}">${trHtml(label)}</label><input id="${id}" class="ui-field" ${attributes} value="${escapeHtml(sheet.manual[key])}" oninput="window.setSharedManual('${key}', this.value)"></div>`;
}

export function renderSharedDishSheet(): string {
  const sheet = store.getState().sharedDishSheet;
  if (!sheet) return '';
  const editing = !!sheet.editingId;
  const photoBusy = store.photoDrafts.get('sharedDish').busy;
  return `<div id="shared-dish-backdrop" class="ui-dialog-layer bg-black/60 backdrop-blur-xs" data-dialog-close="window.closeSharedDishSheet()" onclick="if(event.target === this) window.closeSharedDishSheet()" role="dialog" aria-modal="true" aria-labelledby="shared-dish-title">
    <div class="ui-dialog-panel food-entry-dialog shared-dialog bg-surface-container-lowest dark:bg-dark-surface-card shadow-modal">
      <div class="ui-dialog-header">
        <h2 id="shared-dish-title">${trHtml(editing ? 'Edit dish' : 'Add a dish')}</h2>
        <button type="button" id="shared-dish-close" class="ui-icon-button" onclick="window.closeSharedDishSheet()" aria-label="${trHtml('Close')}"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>
      </div>
      <div class="ui-dialog-body shared-dialog-body">
        ${renderPhotoRow('sharedDish')}
        ${editing ? '' : `<div class="nutrition-field-group"><label for="shared-search">${trHtml('Search foods')}</label>
          <input id="shared-search" type="text" class="ui-field" maxlength="120" autocomplete="off" enterkeyhint="search" value="${escapeHtml(sheet.query)}" oninput="window.searchSharedFood(this.value)"></div>
        <div id="shared-results">${renderSharedResults(sheet.query)}</div>
        <h3 class="ui-section-title">${trHtml('Or type it in by hand')}</h3>`}
        ${field(sheet, 'name', 'Dish name', false)}
        ${field(sheet, 'amountLabel', 'Amount on the table (optional)', false)}
        <div class="shared-manual-grid">
          ${field(sheet, 'calories', 'Calories (kcal)', true)}
          ${field(sheet, 'protein', 'Protein (g)', true)}
          ${field(sheet, 'carbs', 'Carbs (g)', true)}
          ${field(sheet, 'fat', 'Fat (g)', true)}
        </div>
        <p class="nutrition-help">${trHtml('Numbers are for the whole dish. Leave one empty if you do not know it.')}</p>
        ${sheet.error ? `<p class="nutrition-field-error" role="alert">${trHtml(sheet.error)}</p>` : ''}
        <button type="button" id="shared-manual-save" class="ui-primary-button" onclick="window.saveSharedDish()"${photoBusy ? ' disabled' : ''}>${trHtml(editing ? 'Save' : 'Add dish')}</button>
      </div>
    </div>
  </div>`;
}

export function renderSharedTableToast(): string {
  const toast = store.getState().sharedTableToast;
  if (!toast) return '';
  const meal = tr(toast.mealType);
  return `<div class="shared-toast" role="status">
    <p>${escapeHtml(toast.count === 1 ? tr('Logged 1 dish to {0}', meal) : tr('Logged {0} dishes to {1}', toast.count, meal))}</p>
    <button type="button" id="shared-toast-diary" class="ui-text-button" onclick="window.openSharedDiary(${htmlJsArg(toast.date)})">${trHtml('View Diary')}</button>
  </div>`;
}
