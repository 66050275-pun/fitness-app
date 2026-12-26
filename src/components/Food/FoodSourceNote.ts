import { getLocale, tr, trHtml } from '../../i18n/index.ts';
import { isOffLibraryOn, offCopyDate, offDataContact } from '../../services/streamlitFoodAnalysis.ts';
import type { FoodDefinition, FoodInfo, MealItem } from '../../types/index.ts';
import { offProductIds } from '../../utils/offProductIds.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';

const LINK = 'class="text-primary dark:text-primary-container underline underline-offset-2" target="_blank" rel="noopener noreferrer"';

/** The attribution the Open Database License asks for, with both links inside the sentence. */
export function renderOffAttribution(): string {
  return trHtml('Contains data from {0}, available under the {1}', '\u0001', '\u0002')
    .replace('\u0001', `<a href="https://world.openfoodfacts.org" ${LINK}>Open Food Facts</a>`)
    .replace('\u0002', `<a href="https://opendatacommons.org/licenses/odbl/1-0/" ${LINK}>${trHtml('Open Database License (ODbL)')}</a>`);
}

/** What has to stand under every list with product photos of Open Food Facts. */
export function renderOffPhotoCredit(): string {
  return `${trHtml('Product photos: Open Food Facts contributors')} · <a href="https://creativecommons.org/licenses/by-sa/3.0/" ${LINK}>CC BY-SA 3.0</a>`;
}

/** Where product data in the app comes from, under which licences, and how to ask for our copy of it. */
export function renderDataSources(): string {
  const licence = (name: string, what: string, url: string) => `<li>${trHtml(what)}: <a href="${url}" ${LINK}>${name}</a></li>`;
  const copied = offCopyDate();
  const contact = offDataContact();
  const isWebPage = contact?.startsWith('https://');
  return `<section id="profile-data-sources" class="flex flex-col gap-1.5 text-xs leading-relaxed text-ui-muted" aria-labelledby="profile-data-sources-title">
    <h2 id="profile-data-sources-title" class="ui-section-title">${trHtml('Data sources')}</h2>
    <p>${renderOffAttribution()}</p>
    <ul class="flex flex-col gap-0.5">
      ${licence('ODbL 1.0', 'Database', 'https://opendatacommons.org/licenses/odbl/1-0/')}
      ${licence('DbCL 1.0', 'Contents', 'https://opendatacommons.org/licenses/dbcl/1-0/')}
      ${licence('CC BY-SA 3.0', 'Product photos', 'https://creativecommons.org/licenses/by-sa/3.0/')}
    </ul>
    ${copied ? `<p id="profile-off-copy-date">${trHtml('Our latest copy: {0}', new Date(copied).toLocaleDateString(getLocale(), { day: 'numeric', month: 'short', year: 'numeric' }))}</p>` : ''}
    ${isOffLibraryOn() ? `<p id="profile-off-data-request">${contact
      ? `${trHtml('You can ask for a copy of this product data under the ODbL')}: <a href="${escapeHtml(isWebPage ? contact : `mailto:${contact}`)}" ${LINK}>${
        escapeHtml(isWebPage ? new URL(contact).host : contact)}</a>`
      : trHtml('Ask the app owner for a copy of this product data (ODbL)')}</p>` : ''}
  </section>`;
}

/** The one line that stays in sight under a list of products: the licences ask for a credit that nobody has to look for. */
export function renderOffShortCredit(): string {
  return `${trHtml('Data and photos')}: <a href="https://world.openfoodfacts.org" ${LINK}>Open Food Facts</a> · <a href="https://opendatacommons.org/licenses/odbl/1-0/" ${LINK}>ODbL</a> · <a href="https://creativecommons.org/licenses/by-sa/3.0/" ${LINK}>CC BY-SA</a>`;
}

const infoButton = (id: string, action: string, name: string) => `<button type="button" id="${escapeHtml(id)}" class="food-info-button" onclick="${action}"
  aria-label="${trHtml('Source of {0}', name)}" aria-haspopup="dialog"><span class="material-symbols-outlined" aria-hidden="true">info</span></button>`;

/** Opens where a product's data and picture come from. Nothing for a food that is not from Open Food Facts. */
export function renderFoodInfoButton(food: FoodDefinition | undefined, place: string): string {
  return food?.dataProvenance?.provider === 'open_food_facts'
    ? infoButton(`food-info-${place}-${food.id}`, `window.openFoodInfo(${htmlJsArg(food.id)})`, food.name) : '';
}

/** The same for a logged meal. Only the meal itself is asked: the food in My Foods may have been changed or deleted since. */
export function renderMealInfoButton(meal: MealItem): string {
  return mealProductIds(meal) ? infoButton('meal-off-source', `window.openMealInfo(${htmlJsArg(meal.id)})`, meal.name) : '';
}

export const renderListInfoButton = (): string => infoButton('food-info-list', "window.openFoodInfo('')", tr('Packaged products in Thailand'));

export function mealProductIds(meal: MealItem): string[] | undefined {
  return offProductIds([meal.foodId]) ?? offProductIds(meal.offProductIds ?? []);
}

export function renderFoodInfoDialog(info: FoodInfo | null): string {
  if (!info) return '';
  const { name, productIds, isEdited } = info;
  const product = (id: string) => `<li><a href="https://world.openfoodfacts.org/product/${escapeHtml(id.slice('off_'.length))}" ${LINK}>${
    productIds.length > 1 ? escapeHtml(id.slice('off_'.length)) : trHtml('See this product at Open Food Facts')}</a></li>`;
  return `<div id="food-info-backdrop" class="ui-dialog-layer bg-black/60 backdrop-blur-xs" data-dialog-close="window.closeFoodInfo()" onclick="if(event.target === this) window.closeFoodInfo()" role="dialog" aria-modal="true" aria-labelledby="food-info-title">
    <div class="ui-dialog-panel food-entry-dialog bg-surface-container-lowest dark:bg-dark-surface-card shadow-modal">
      <div class="ui-dialog-header">
        <h2 id="food-info-title">${name ? escapeHtml(name) : trHtml('Packaged products in Thailand')}</h2>
        <button type="button" id="food-info-close" class="ui-icon-button" onclick="window.closeFoodInfo()" aria-label="${trHtml('Close')}"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>
      </div>
      <div class="ui-dialog-body food-info-body text-sm leading-relaxed text-ui-muted">
        <p>${trHtml('People add these products to Open Food Facts themselves. Check the values on the label.')}</p>
        ${isEdited ? `<p class="font-semibold">${trHtml('Edited locally from Open Food Facts.')}</p>` : ''}
        ${productIds.length ? `<ul>${productIds.map(product).join('')}</ul>` : ''}
        <p>${renderOffAttribution()}</p>
        <p>${renderOffPhotoCredit()}</p>
        ${productIds.length ? '' : `<p>${trHtml('Your search text goes to the NutriAI server, which does not save it. Product photos load from Open Food Facts, which can see the displayed products and your network address.')}</p>`}
      </div>
    </div>
  </div>`;
}

/** A note on recipe estimates. Products of Open Food Facts have their info button instead. */
export function renderFoodSourceNote(food: FoodDefinition, compact = false): string {
  if (food.dataProvenance?.provider !== 'user_estimate') return '';
  return `
    <div class="min-w-0 text-xs leading-relaxed text-ui-muted">
      <span class="font-semibold">${trHtml('Estimated recipe nutrition')}</span>
      ${compact ? '' : `<p class="mt-0.5">${trHtml('Actual nutrition varies with the recipe and portion.')}</p>`}
    </div>
  `;
}
