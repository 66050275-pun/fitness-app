/** "Type how you ate": one field, a row for each food that was read, and one save. Nothing on this page uses the network. */
import { renderFoodEntryHeader } from '../components/Food/FoodEntryHeader.ts';
import { renderFoodPicker } from '../components/Food/FoodPicker.ts';
import { renderPlateHead } from '../components/Navigation/PlateHeader.ts';
import { foodLabel } from '../i18n/foodLabels.ts';
import { tr, trHtml } from '../i18n/index.ts';
import { store } from '../store/appState.ts';
import type { FoodDefinition, MealType, NutritionValues, TypeMealRow } from '../types/index.ts';
import { isPlateLook } from '../utils/look.ts';
import { times, toMealDraft, usualAmount, usualNoun, type ChosenAmount } from '../utils/mealSentence.ts';
import { formatDisplayNumber } from '../utils/safeNumbers.ts';
import { escapeHtml, htmlJsArg } from '../utils/sanitize.ts';

const icon = (name: string) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
const COUNTS = [0.5, 1, 1.5] as const;
const button = () => isPlateLook() ? 'plate-pill' : 'ui-secondary-button';

export interface TypeMealViewRow { row: TypeMealRow; food: FoodDefinition | null; nutrition: NutritionValues | null }
export interface TypeMealView { rows: TypeMealViewRow[]; mealType: MealType; date: string; calories: number; protein: number; isPartlyUnknown: boolean; /** Why nothing can be saved yet. */ reason: string | null }

export function typeMealView(): TypeMealView | null {
  const draft = store.getState().typeMealDraft;
  if (!draft) return null;
  const rows = draft.rows.map(row => {
    const food = (row.foodId && store.getFoodDefinitionById(row.foodId)) || null;
    return { row, food, nutrition: food && row.amount ? toMealDraft(food, row.amount)?.nutrition ?? null : null };
  });
  const sum = (key: 'calories' | 'protein') => rows.reduce((total, { nutrition }) => total + (nutrition?.[key] ?? 0), 0);
  const reason = !rows.length ? 'Type what you ate first.' : rows.some(({ food }) => !food) ? 'Find or remove the foods that were not found first.'
    : rows.some(({ nutrition }) => !nutrition) ? 'Choose how much first, where it is not clear.' : null;
  return { rows, ...store.getTypeMealWhen(), calories: sum('calories'), protein: sum('protein'), reason,
    isPartlyUnknown: rows.some(({ nutrition }) => nutrition && (nutrition.calories === null || nutrition.protein === null)) };
}

const number = (value: number) => formatDisplayNumber(value, 2);
const inUnit = ({ quantity, unit }: ChosenAmount) => `${number(quantity)} ${tr(unit)}`;

/** "1.5 plate · 525 g"; only the weight when a portion of the food has no name. */
function amountText(food: FoodDefinition, amount: ChosenAmount): string {
  const usual = usualAmount(food), noun = usualNoun(food);
  if (!noun || usual.unit !== amount.unit) return inUnit(amount);
  const counted = `${number(amount.quantity / usual.quantity)} ${tr(`sentence-${noun}`)}`;
  return usual.quantity === 1 ? counted : `${counted} · ${inUnit(amount)}`;
}

const nutritionText = (nutrition: NutritionValues): string =>
  `${nutrition.calories === null ? tr('Calories unknown') : `${formatDisplayNumber(nutrition.calories, 0)} ${tr('kcal')}`} · ${nutrition.protein === null ? tr('Protein unknown') : `${tr('Protein')} ${formatDisplayNumber(nutrition.protein, 1)} ${tr('g-short')}`}`;

/** The next two are drawn again alone while a number is typed. */
export function renderTypeMealNumbers({ row, food, nutrition }: TypeMealViewRow): string {
  return nutrition && food && row.amount ? `<span>${escapeHtml(amountText(food, row.amount))}</span><b>${escapeHtml(nutritionText(nutrition))}</b>`
    : `<span class="type-meal-ask">${trHtml(row.item.vague ? 'How much is “{0}”?' : 'How much was it?', row.item.vague)}</span>`;
}
export function renderTypeMealChips({ row, food }: TypeMealViewRow, index: number): string {
  if (!food) return '';
  const usual = usualAmount(food);
  return COUNTS.map((count, i) => {
    const amount = times(usual, count);
    const isOn = row.amount?.unit === amount.unit && row.amount.quantity === amount.quantity;
    return `<button type="button" id="type-meal-chip-${index}-${i}" class="type-meal-chip" aria-pressed="${isOn}" onclick="window.setTypeMealAmount(${htmlJsArg(row.key)}, ${amount.quantity}, ${htmlJsArg(amount.unit)})">${escapeHtml(amountText(food, amount))}</button>`;
  }).join('');
}

function amountPicker(view: TypeMealViewRow, index: number): string {
  const { row, food } = view;
  if (!food) return '';
  const unit = row.amount?.unit ?? usualAmount(food).unit;
  return `<div class="type-meal-amount" role="group" aria-label="${trHtml('How much of {0}', foodLabel(food, food.name))}">
    <div id="type-meal-chips-${index}" class="type-meal-chips">${renderTypeMealChips(view, index)}</div>
    <label for="type-meal-number-${index}">${trHtml('Or type it')} <input id="type-meal-number-${index}" class="ui-field" type="number" min="0" step="any" inputmode="decimal" value="${row.amount?.quantity ?? ''}"
      oninput="window.typeTypeMealAmount(${htmlJsArg(row.key)}, this.value, ${htmlJsArg(unit)})"> ${trHtml(unit)}</label></div>`;
}

function otherFoods(row: TypeMealRow, index: number, title: string): string {
  const foods = row.alternativeIds.flatMap(id => store.getFoodDefinitionById(id) ?? []);
  return foods.length ? `<p class="type-meal-small">${trHtml(title)}</p><div class="type-meal-chips">${foods.map((food, i) =>
    `<button type="button" id="type-meal-other-${index}-${i}" class="type-meal-chip" onclick="window.pickTypeMealFood(${htmlJsArg(food.id)}, ${htmlJsArg(row.key)})">${escapeHtml(foodLabel(food, food.name))}</button>`).join('')}</div>` : '';
}

function renderRow(view: TypeMealViewRow, index: number): string {
  const { row, food, nutrition } = view;
  const editing = store.getState().typeMealDraft?.editing;
  const isOpen = editing?.key === row.key;
  const name = food ? foodLabel(food, food.name) : row.item.text;
  const remove = `<button type="button" id="type-meal-remove-${index}" class="type-meal-round" onclick="window.removeTypeMealRow(${htmlJsArg(row.key)})" aria-label="${trHtml('Take out {0}', name)}">${icon('close')}</button>`;
  if (!food) return `<li class="type-meal-row is-missing"><div class="type-meal-line"><div class="type-meal-name"><h3>${escapeHtml(name)}</h3><p>${trHtml('Not found in your foods or the list')}</p></div>${remove}</div>
    ${otherFoods(row, index, 'Is it one of these?')}
    <div class="type-meal-buttons"><button type="button" id="type-meal-find-${index}" class="${button()}" onclick="window.handOverTypeMealRow(${htmlJsArg(row.key)}, 'foodSearch')">${icon('search')}${trHtml('Search myself')}</button>
      <button type="button" id="type-meal-quick-${index}" class="${button()}" onclick="window.handOverTypeMealRow(${htmlJsArg(row.key)}, 'quickLog')">${icon('edit_note')}${trHtml('Quick Log')}</button></div></li>`;
  return `<li class="type-meal-row${nutrition ? '' : ' is-asking'}"><div class="type-meal-line"><div class="type-meal-name"><h3>${escapeHtml(name)}</h3>
      ${name === row.item.text ? '' : `<p>${trHtml('You typed: {0}', row.item.text)}</p>`}</div>
      <button type="button" id="type-meal-change-${index}" class="type-meal-change" aria-expanded="${isOpen}" onclick="window.changeTypeMealRow(${htmlJsArg(row.key)})" aria-label="${trHtml(isOpen ? 'Close {0}' : 'Change {0}', name)}">${trHtml(isOpen ? 'Done' : 'sentence-change')}</button>${remove}</div>
    <p id="type-meal-numbers-${index}" class="type-meal-numbers ui-number">${renderTypeMealNumbers(view)}</p>
    ${isOpen || !nutrition || row.item.vague ? amountPicker(view, index) : ''}
    ${isOpen ? `${otherFoods(row, index, 'Another food')}<label class="type-meal-small" for="type-meal-search">${trHtml('Search foods')}</label>
      <input id="type-meal-search" class="ui-field" type="text" maxlength="120" autocomplete="off" value="${escapeHtml(editing.query)}" oninput="window.searchTypeMealFood(this.value)">
      <div id="type-meal-results">${renderFoodPicker(editing.query, 'typeMeal')}</div>` : ''}</li>`;
}

export function renderTypeMealList(): string {
  const view = typeMealView(), draft = store.getState().typeMealDraft;
  if (!view || !draft) return '';
  if (draft.refused) return `<p class="type-meal-note is-error">${trHtml(draft.refused === 'text' ? 'That is too long. Use up to 300 letters.' : 'Those are more than 12 foods. Log them in two parts.')}</p>`;
  if (!view.rows.length) return draft.readText.trim() ? `<p class="type-meal-note">${trHtml('No food left here. Change the text to go on.')}</p>` : '';
  return `<h2 class="sr-only">${trHtml(view.rows.length === 1 ? '1 item' : '{0} items', view.rows.length)}</h2><ul class="type-meal-rows">${view.rows.map(renderRow).join('')}</ul>`;
}

/** The total and the button, drawn again alone while a number is typed. */
export function renderTypeMealTotal(): string {
  const view = typeMealView(), draft = store.getState().typeMealDraft;
  if (!view || !draft) return '';
  return `<p class="type-meal-total ui-number">${trHtml('Total')} <b>${formatDisplayNumber(view.calories, 0)}</b> ${trHtml('kcal')} · ${trHtml('Protein')} <b>${formatDisplayNumber(view.protein, 1)}</b> ${trHtml('g-short')}</p>
    ${view.isPartlyUnknown ? `<p class="type-meal-small">${trHtml('Some numbers are unknown and are not in the total.')}</p>` : ''}
    ${draft.error ? `<p class="type-meal-note is-error" role="alert">${escapeHtml(draft.error)}</p>` : ''}
    ${view.reason ? `<p id="type-meal-reason" class="type-meal-small">${trHtml(view.reason)}</p>` : ''}
    <button type="button" id="type-meal-save" class="${isPlateLook() ? 'plate-action' : 'ui-primary-button'}" onclick="window.saveTypeMeal()"${view.reason ? ' disabled aria-describedby="type-meal-reason"' : ''}>${trHtml('Save all')}</button>`;
}

export function renderTypeMealFoot(): string {
  const view = typeMealView();
  if (!view?.rows.length) return '';
  return `<section class="type-meal-card ${isPlateLook() ? 'plate-pane' : 'nutrition-card'}">
    <fieldset><legend>${trHtml('Meal Category')}</legend><div class="nutrition-meal-options">${(['breakfast', 'lunch', 'dinner', 'snack'] as const).map(type =>
      `<label><input id="type-meal-${type}" type="radio" name="type-meal-type" value="${type}"${type === view.mealType ? ' checked' : ''} class="sr-only" onchange="window.setTypeMealWhen({ mealType: this.value })"><span>${trHtml(isPlateLook() ? `plate-${type}` : type)}</span></label>`).join('')}</div></fieldset>
    <label for="type-meal-date">${trHtml('Log Date')}</label><input id="type-meal-date" class="ui-field" type="date" value="${escapeHtml(view.date)}" onchange="window.setTypeMealWhen({ date: this.value })">
    <div id="type-meal-total" class="type-meal-end">${renderTypeMealTotal()}</div></section>`;
}

export function renderTypeMealScreen(): string {
  const plateLook = isPlateLook();
  const text = store.getState().typeMealDraft?.text ?? '';
  return `<div class="nutrition-screen type-meal-screen ${plateLook ? 'plate-screen ' : ''}flex flex-col min-h-screen">
    ${plateLook ? renderPlateHead({ title: tr('Type how you ate'), back: { onclick: 'window.goBackFromScreen()', label: 'Back', id: 'food-entry-back' } })
      : renderFoodEntryHeader('Type how you ate', 'The whole meal in one sentence')}
    <main class="${plateLook ? 'plate-main' : 'nutrition-main'}">
      <form id="type-meal-form" data-preserve-draft class="type-meal-card ${plateLook ? 'plate-pane' : 'nutrition-card'}" onsubmit="event.preventDefault(); window.readTypeMeal();">
        <label for="type-meal-text">${trHtml('What did you eat?')}</label>
        <textarea id="type-meal-text" class="ui-field" rows="3" autocomplete="off" aria-describedby="type-meal-hint" placeholder="${trHtml('e.g. lunch chicken rice, papaya salad and a glass of iced tea')}" oninput="window.typeTypeMeal(this.value)">${escapeHtml(text)}</textarea>
        <p id="type-meal-hint" class="type-meal-small">${trHtml('You can also speak it with the mic on your keyboard.')}</p>
        <button type="submit" id="type-meal-read" class="${button()}">${trHtml('Split into items')}</button>
      </form>
      <div id="type-meal-list" aria-live="polite">${renderTypeMealList()}</div>
      <div id="type-meal-foot">${renderTypeMealFoot()}</div>
    </main>
  </div>`;
}
