import { getFoodArtwork } from '../../data/foodArtwork.ts';
import { cachedThumbUrl } from '../../services/mealPhotoStore.ts';
import { store } from '../../store/appState.ts';
import type { MealItem } from '../../types/index.ts';
import { exerciseImageUrl } from '../../utils/exerciseImageUrl.ts';
import { escapeHtml } from '../../utils/sanitize.ts';

const SHEET_WIDTH = 1536;

/** Shows only the round plate of a contact sheet inside a round, clipped box. */
export function plateCropStyle([x, y, r]: readonly [number, number, number]): string {
  const percent = (value: number) => `${(value / (2 * r) * 100).toFixed(2)}%`;
  return `width:${percent(SHEET_WIDTH)};left:-${percent(x - r)};top:-${percent(y - r)}`;
}

/**
 * The round picture of a meal. A photo keeps its background and sits inside a white rim, so nothing has to be cut out.
 * Built-in artwork already shows a round plate, so only that circle of the sheet is shown.
 */
export function renderPlateDish(meal: Pick<MealItem, 'photoId' | 'foodId' | 'icon'>, fullPhoto = false): string {
  if (meal.photoId) {
    const src = cachedThumbUrl(meal.photoId);
    return `<span class="plate-dish is-photo"><span class="material-symbols-outlined">${escapeHtml(meal.icon || 'restaurant')}</span>
      <img data-meal-photo-thumb="${escapeHtml(meal.photoId)}"${fullPhoto ? ` data-meal-photo-sharp="${escapeHtml(meal.photoId)}"` : ''} alt="" decoding="async"${src ? ` src="${escapeHtml(src)}"` : ' hidden'} onerror="this.hidden=true"></span>`;
  }
  const art = meal.foodId ? getFoodArtwork(meal.foodId) ?? getFoodArtwork(store.getFoodDefinitionById(meal.foodId)?.variantOf ?? '') : undefined;
  if (art?.plate) {
    return `<span class="plate-dish is-art"><img src="${escapeHtml(exerciseImageUrl(art.src))}" alt="" decoding="async"
      style="${plateCropStyle(art.plate)}"></span>`;
  }
  return `<span class="plate-dish is-plain">${art ? `<img src="${escapeHtml(exerciseImageUrl(art.src))}" alt="" decoding="async">`
    : `<span class="material-symbols-outlined">${escapeHtml(meal.icon || store.getFoodDefinitionById(meal.foodId ?? '')?.icon || 'restaurant')}</span>`}</span>`;
}
