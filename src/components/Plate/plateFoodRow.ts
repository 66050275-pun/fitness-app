import { tr, trHtml } from '../../i18n/index.ts';
import type { FoodDefinition } from '../../types/index.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import { renderFoodInfoButton } from '../Food/FoodSourceNote.ts';
import { foodPlate } from '../Food/PlateBits.ts';
import { renderVariantTag } from '../Food/VariantBits.ts';
import { icon, whole } from './plateParts.ts';

export interface PlateFoodRow {
  food: FoodDefinition | undefined; foodId: string; id: string; name: string; per: string; label: string; place: string;
  calories: number | null | undefined; protein?: number | null; line?: string; other?: string;
  /** Trusted, app-owned markup. */
  extra?: string; note?: string;
}

/** A food on its tray: a plate half over the edge, what it is, and a round button. The whole row opens the portion, as the button does. */
export function renderPlateFoodRow(row: PlateFoodRow): string {
  const more = `${renderFoodInfoButton(row.food, row.place)}${row.extra ?? ''}`;
  return `<li class="plate-food plate-half-tray"><button type="button" id="${escapeHtml(row.id)}" onclick="window.openSetPortion(${htmlJsArg(row.foodId)})" aria-label="${escapeHtml([row.label, row.food?.variantOf ? tr('My version') : '', row.other, `${whole(row.calories)} kcal`].filter(Boolean).join(', '))}">
      <span class="plate-food-dish" aria-hidden="true">${foodPlate(row.food, 'nutrition')}</span>
      <span class="plate-meal-text"><strong>${escapeHtml(row.name)}</strong>${renderVariantTag(row.food)}
        <span class="plate-meal-kcal"><b class="ui-number">${whole(row.calories)}</b> ${trHtml('kcal')}</span><span>${escapeHtml([row.other, row.per].filter(Boolean).join(', '))}</span>
        ${row.protein === undefined ? '' : `<span>${trHtml('Protein')} ${row.protein === null ? '—' : `${formatDisplayNumber(row.protein)} ${trHtml('g-short')}`}</span>`}${row.line ? `<span>${escapeHtml(row.line)}</span>` : ''}</span>
      <span class="plate-round" aria-hidden="true">${icon('add')}</span></button>
    ${more || row.note ? `<div class="plate-food-more">${row.note ?? ''}${more}</div>` : ''}</li>`;
}
