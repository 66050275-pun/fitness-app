import { getLocale, trHtml } from '../../i18n/index.ts';
import { isOffLibraryOn, offCopyDate, offDataContact } from '../../services/streamlitFoodAnalysis.ts';
import type { FoodDefinition, MealItem } from '../../types/index.ts';
import { offProductIds } from '../../utils/offProductIds.ts';
import { escapeHtml } from '../../utils/sanitize.ts';

function safeProductUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    const hosts = ['world.openfoodfacts.org', 'th.openfoodfacts.org', 'en.openfoodfacts.org', 'openfoodfacts.org'];
    if (url.protocol !== 'https:' || url.username || url.password || !hosts.includes(url.hostname) || !url.pathname.startsWith('/product/')) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

const LINK = 'class="text-primary dark:text-primary-container underline underline-offset-2" target="_blank" rel="noopener noreferrer"';

/** The attribution the Open Database License asks for, with both links inside the sentence. */
export function renderOffAttribution(): string {
  return trHtml('Contains data from {0}, available under the {1}', '\u0001', '\u0002')
    .replace('\u0001', `<a href="https://world.openfoodfacts.org" ${LINK}>Open Food Facts</a>`)
    .replace('\u0002', `<a href="https://opendatacommons.org/licenses/odbl/1-0/" ${LINK}>Open Database License (ODbL)</a>`);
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

/** Where the nutrition of a logged meal comes from, when that is Open Food Facts. Only the meal itself is asked: the food in
 * My Foods may have been changed or deleted since. */
export function renderMealSourceNote(meal: MealItem): string {
  const ids = offProductIds([meal.foodId]) ?? offProductIds(meal.offProductIds ?? []);
  if (!ids) return '';
  const url = ids.length === 1 ? `https://world.openfoodfacts.org/product/${ids[0]!.slice('off_'.length)}` : 'https://world.openfoodfacts.org';
  return `<p id="meal-off-source" class="text-xs leading-relaxed text-ui-muted">
    <a href="${url}" ${LINK}>${trHtml('Nutrition from Open Food Facts')}</a> · <a href="https://opendatacommons.org/licenses/odbl/1-0/" ${LINK}>ODbL</a>${
  meal.foodSource === 'custom' ? `<br>${trHtml('Edited locally from Open Food Facts.')}` : ''}
  </p>`;
}

/** Keep recipe estimates distinct from nutrition sourced from a product database. */
export function renderFoodSourceNote(food: FoodDefinition, compact = false): string {
  const provenance = food.dataProvenance;
  if (!provenance) return '';

  if (provenance.provider === 'user_estimate') {
    return `
      <div class="min-w-0 text-xs leading-relaxed text-ui-muted">
        <span class="font-semibold">${trHtml('Estimated recipe nutrition')}</span>
        ${compact ? '' : `<p class="mt-0.5">${trHtml('Actual nutrition varies with the recipe and portion.')}</p>`}
      </div>
    `;
  }

  if (provenance.provider !== 'open_food_facts') return '';
  const productUrl = safeProductUrl(provenance.url);
  return `
    <div class="min-w-0 text-xs leading-relaxed text-ui-muted">
      <div class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        ${productUrl
          ? `<a href="${escapeHtml(productUrl)}" target="_blank" rel="noopener noreferrer" class="font-semibold text-primary dark:text-primary-container underline underline-offset-2">Open Food Facts</a>`
          : '<span class="font-semibold">Open Food Facts</span>'}
        <span aria-hidden="true">·</span>
        <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener noreferrer" class="text-primary dark:text-primary-container underline underline-offset-2">ODbL</a>
      </div>
      ${provenance.modifiedLocally ? `<p class="mt-0.5 font-semibold">${trHtml('Edited locally from Open Food Facts.')}</p>` : ''}
      ${compact ? '' : `<p class="mt-0.5">${trHtml('Community-provided nutrition; check the product label.')}</p>`}
    </div>
  `;
}
