import { tr, trHtml } from '../../i18n/index.ts';
import { store } from '../../store/appState.ts';
import type { FoodDefinition } from '../../types/index.ts';
import { canHaveVariant } from '../../utils/mealVariant.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';

export const renderVariantTag = (food: FoodDefinition | undefined): string => food?.variantOf ? `<span class="variant-tag">${trHtml('My version')}</span>` : '';

/** Opens "My version" of a dish that is logged often. Nothing for any other food. */
export function renderAdjustChip(food: FoodDefinition | undefined, name: string, place: string): string {
  return canHaveVariant(food, store.getState().recentFoods) ? `<button type="button" id="variant-adjust-${place}-${escapeHtml(food.id)}" class="variant-chip" onclick="window.openDishVariant(${htmlJsArg(food.id)})"
    aria-label="${trHtml('Make my version of {0}', name)}"><span class="material-symbols-outlined" aria-hidden="true">tune</span>${trHtml('Adjust')}</button>` : '';
}

/** A saved version: log a whole plate at once, or change it again while its original is still there. */
export function renderVariantChips(food: FoodDefinition | undefined, name: string, place: string): string {
  if (!food?.variantOf) return '';
  const id = escapeHtml(food.id);
  return `<button type="button" id="variant-log-${place}-${id}" class="variant-chip is-main" onclick="window.logDishVariant(${htmlJsArg(food.id)})" aria-label="${escapeHtml(tr('Log 1 plate of {0} now', name))}"><span class="material-symbols-outlined" aria-hidden="true">bolt</span>${trHtml('Log 1 plate')}</button>
    ${store.getFoodDefinitionById(food.variantOf) ? `<button type="button" id="variant-adjust-${place}-${id}" class="variant-chip" onclick="window.openDishVariant(${htmlJsArg(food.id)})" aria-label="${escapeHtml(tr('Adjust {0} again', name))}"><span class="material-symbols-outlined" aria-hidden="true">tune</span>${trHtml('Adjust')}</button>` : ''}`;
}
