import { tr, trHtml } from '../../i18n/index.ts';
import { foodLabel } from '../../i18n/foodLabels.ts';
import { store } from '../../store/appState.ts';
import { isDetailedMode } from '../../utils/displayMode.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import { resolvePortionToBaseAmount } from '../../utils/portionCalculations.ts';
import type { FillSuggestion } from '../../utils/fillMyDay.ts';
import type { FoodDefinition } from '../../types/index.ts';
import { renderFoodThumbnail, renderPhotoImage } from '../Food/FoodThumbnail.ts';
import { batchFoodId, renderFillPlate } from '../Food/PlateBits.ts';
import { isPlateLook } from '../../utils/look.ts';

const number = (value: number | null) => formatDisplayNumber(value, 0);

function amountLabel(item: FillSuggestion, food?: FoodDefinition): string {
  if (item.source === 'meal_prep') {
    const batch = store.getState().mealPrepBatches.find(entry => entry.id === item.batchId);
    return tr('Box {0} of {1}', (item.boxIndex ?? 0) + 1, batch?.shares.length ?? 0);
  }
  const quantity = formatDisplayNumber(item.quantity ?? 0);
  if (item.source === 'recent') {
    return item.unit === 'serving' ? tr('{0} servings', quantity) : `${quantity} ${tr(item.unit ?? 'g')}`;
  }
  const servings = tr(item.multiplier === 1 ? '{0} serving' : '{0} servings', formatDisplayNumber(item.multiplier));
  const size = food && item.unit ? resolvePortionToBaseAmount(item.quantity ?? 0, item.unit, food) : null;
  return size && size.baseUnit !== 'serving' ? `${servings} (${formatDisplayNumber(size.baseAmount)} ${tr(size.baseUnit)})` : servings;
}

function thumbnail(item: FillSuggestion, food?: FoodDefinition): string {
  if (isPlateLook()) {
    const batch = item.source === 'meal_prep' ? store.getState().mealPrepBatches.find(entry => entry.id === item.batchId) : undefined;
    const calories = item.nutrition.calories ?? 0;
    const batchFood = batch && batchFoodId(batch);
    return renderFillPlate(batchFood ? store.getFoodDefinitionById(batchFood) : food, batch?.photoId, calories, item.after.kcal + calories);
  }
  if (item.source !== 'meal_prep') return renderFoodThumbnail(food, true);
  const photoId = store.getState().mealPrepBatches.find(entry => entry.id === item.batchId)?.photoId;
  return `<span class="food-thumbnail" aria-hidden="true">${photoId ? renderPhotoImage(photoId, 'kitchen')
    : '<span class="food-thumbnail-fallback material-symbols-outlined">kitchen</span>'}</span>`;
}

function renderCard(item: FillSuggestion, index: number): string {
  const food = item.foodId ? store.getFoodDefinitionById(item.foodId) : undefined;
  const name = food ? foodLabel(food, item.name) : item.name;
  const { after, nutrition } = item;
  const left = after.protein === null
    ? tr('Left after this: {0} kcal', number(Math.max(0, after.kcal)))
    : tr('Left after this: {0} kcal · protein {1} g', number(Math.max(0, after.kcal)), number(Math.max(0, after.protein)));
  return `<li class="fill-card glass-note">
    ${thumbnail(item, food)}
    <div class="fill-card-text">
      <h3 id="fill-name-${index}">${escapeHtml(name)}</h3>
      <p>${escapeHtml(amountLabel(item, food))}</p>
      <p class="ui-number">${trHtml('{0} kcal · protein {1} g', number(nutrition.calories), number(nutrition.protein))}</p>
      <p class="fill-card-note">${escapeHtml(left)}</p>
      ${isDetailedMode() ? `<p class="fill-card-note">${trHtml(item.reasonKey)}</p>` : ''}
    </div>
    <button id="fill-log-${index}" type="button" class="ui-primary-button fill-card-log" aria-describedby="fill-name-${index}" onclick="window.logFillSuggestion(${htmlJsArg(item.key)})">${trHtml('Log this')}</button>
  </li>`;
}

export function renderFillMyDaySheet(): string {
  if (!store.getState().fillMyDayOpen) return '';
  const items = store.getFillSuggestions();
  if (items.length === 0) return '';
  return `<div id="fill-my-day-backdrop" class="ui-dialog-layer ui-bottom-sheet-layer fixed inset-0 z-50 flex justify-center bg-black/60 backdrop-blur-xs"
    data-dialog-close="window.closeFillMyDay()" onclick="if(event.target === this) window.closeFillMyDay()" role="dialog" aria-modal="true" aria-labelledby="fill-my-day-title">
    <div id="fill-my-day-sheet" class="ui-dialog-panel ui-bottom-sheet-panel w-full max-w-[430px] flex flex-col shadow-2xl" onclick="event.stopPropagation()">
      <span class="quick-add-sheet-handle" aria-hidden="true"></span>
      <div class="ui-dialog-header quick-add-sheet-header flex items-start justify-between gap-3">
        <div class="min-w-0"><h2 id="fill-my-day-title" class="font-heading text-lg font-bold leading-tight">${trHtml('Fill my day')}</h2></div>
        <button type="button" id="fill-my-day-close" class="ui-icon-button quick-add-sheet-close" onclick="window.closeFillMyDay()" aria-label="${trHtml('Close')}"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>
      </div>
      <div class="ui-dialog-body fill-sheet-body">
        <ul class="fill-list">${items.map(renderCard).join('')}</ul>
        <p class="fill-card-note">${trHtml('Ideas from foods you already log. Skip any time.')}</p>
      </div>
    </div>
  </div>`;
}
