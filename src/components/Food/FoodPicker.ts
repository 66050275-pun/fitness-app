/** What the search in a form finds, the same in New batch and in Add a dish: the user's foods and the built-in list, then packaged products. */
import { foodLabel } from '../../i18n/foodLabels.ts';
import { tr, trHtml } from '../../i18n/index.ts';
import { BUILT_IN_FOOD_DEFINITIONS } from '../../data/foodDefinitions.ts';
import { store } from '../../store/appState.ts';
import type { FoodDefinition } from '../../types/index.ts';
import { searchFoodDefinitions } from '../../utils/foodSearch.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import { renderOffShortCredit } from './FoodSourceNote.ts';

export type FoodForm = 'mealPrep' | 'sharedDish' | 'typeMeal';
const OWN_ROWS = 6;
const PRODUCT_ROWS = 8;
const FORMS: Record<FoodForm, { results: string; row: string; pick: string }> = {
  mealPrep: { results: 'meal-prep-results', row: 'meal-prep-result', pick: 'pickMealPrepFood' },
  sharedDish: { results: 'shared-results', row: 'shared-result', pick: 'pickSharedFood' },
  typeMeal: { results: 'type-meal-results', row: 'type-meal-result', pick: 'pickTypeMealFood' },
};
export const pickerResultsId = (form: FoodForm): string => FORMS[form].results;

/** "165 kcal per 100 g", or per serving for a food that is counted. */
function energyLine(food: FoodDefinition): string {
  const { amount, unit, servingDescription } = food.nutritionBasis;
  const per = unit === 'serving' ? foodLabel(food, servingDescription ?? '') || tr('1 serving') : tr('per {0} {1}', formatDisplayNumber(amount), tr(unit));
  return `${formatDisplayNumber(food.nutrition.calories, 0)} ${tr('kcal')} ${per}`;
}

function renderRows(foods: readonly FoodDefinition[], form: FoodForm): string {
  const { row, pick } = FORMS[form];
  return `<ul class="picker-results">${foods.map(food => `<li><button type="button" id="${row}-${escapeHtml(food.id)}" onclick="window.${pick}(${htmlJsArg(food.id)})">
    <span><b>${escapeHtml(foodLabel(food, food.name))}</b><small>${escapeHtml([food.brand ? foodLabel(food, food.brand) : '', energyLine(food)].filter(Boolean).join(' · '))}</small></span><span class="material-symbols-outlined" aria-hidden="true">add</span></button></li>`).join('')}</ul>`;
}

export function renderFoodPicker(query: string, form: FoodForm): string {
  const text = query.trim();
  if (!text) return '';
  const { copy, online } = store.foodPicker;
  const own = searchFoodDefinitions([...store.getCustomFoods(), ...BUILT_IN_FOOD_DEFINITIONS], text).slice(0, OWN_ROWS);
  // The typed meal is read and searched on the device only. Food Search is where products are looked up.
  if (form === 'typeMeal') return own.length ? renderRows(own, form) : `<p class="nutrition-help">${trHtml('No food found. Try other words.')}</p>`;
  const listed = new Set(own.map(food => food.id));
  const others = (foods: readonly FoodDefinition[]) => foods.filter(food => !listed.has(food.id) && !!listed.add(food.id)).slice(0, PRODUCT_ROWS);
  const isOnlineShown = online.query === text && online.status === 'loaded';
  const products = others(copy.foods);
  const fromOnline = isOnlineShown ? others(online.foods) : [];
  const isLooking = copy.status === 'loading' && !products.length;
  // Without our copy, or when it has nothing, the user can ask Open Food Facts itself.
  const canAskOnline = text.length >= 2 && !products.length && !isLooking && !isOnlineShown;
  const isAsking = online.status === 'loading';
  const hasFound = own.length + products.length + fromOnline.length > 0;
  return `${own.length ? renderRows(own, form) : ''}
    ${products.length || fromOnline.length ? `<p class="picker-title">${trHtml('Packaged products')}</p>${renderRows([...products, ...fromOnline], form)}<p class="nutrition-help picker-credit">${renderOffShortCredit()}</p>` : ''}
    ${isLooking ? `<p class="nutrition-help" role="status">${trHtml('Searching packaged products…')}</p>` : ''}
    ${!hasFound && !isLooking && !isAsking ? `<p class="nutrition-help">${trHtml(isOnlineShown ? 'No matching products found online. Try another name or add your own food.' : 'No food found. Type it in by hand instead.')}</p>` : ''}
    ${canAskOnline ? `<div class="picker-online"><button type="button" id="picker-online" class="nutrition-secondary-button ui-secondary-button" onclick="window.searchPickerOnline()"${isAsking ? ' aria-disabled="true"' : ''}><span class="material-symbols-outlined" aria-hidden="true">travel_explore</span>${trHtml(isAsking ? 'Searching online...' : 'Search packaged products online')}</button>
      <p class="nutrition-help" role="status">${trHtml(online.status === 'error' ? 'Online search is unavailable. Try again or use the local food catalog.' : 'Your search text is sent to Open Food Facts.')}</p></div>` : ''}`;
}
