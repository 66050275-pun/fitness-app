import { cachedThumbUrl } from '../../services/mealPhotoStore.ts';
import { getFoodArtwork } from '../../data/foodArtwork.ts';
import type { FoodDefinition } from '../../types/index.ts';
import { exerciseImageUrl } from '../../utils/exerciseImageUrl.ts';
import { safeOpenFoodFactsImageUrl } from '../../utils/openFoodFactsImage.ts';
import { isPlateLook } from '../../utils/look.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { plateCropStyle } from './PlateDish.ts';

/** The stored thumbnail over `fallback`, which shows again if the photo is missing or cannot be decoded. */
export function renderPhotoImage(photoId: string, fallback: string): string {
  const src = cachedThumbUrl(photoId);
  return `<span class="food-thumbnail-fallback material-symbols-outlined" aria-hidden="true">${escapeHtml(fallback)}</span>
    <img class="meal-photo-thumb" data-meal-photo-thumb="${escapeHtml(photoId)}" alt="" loading="lazy" decoding="async"${src ? ` src="${escapeHtml(src)}"` : ' hidden'} onerror="this.hidden=true">`;
}

/** The adjacent food name provides the accessible label; thumbnails are decorative. */
export function renderFoodThumbnail(food?: FoodDefinition, allowOnlineImage = false): string {
  if (food?.photoId) return `<span class="food-thumbnail" aria-hidden="true">${renderPhotoImage(food.photoId, food.icon || 'nutrition')}</span>`;
  const local = food && (food.source === 'built_in' || food.source === 'demo' || food.variantOf) ? getFoodArtwork(food.variantOf ?? food.id) : undefined;
  const remote = allowOnlineImage && food?.source === 'database' && food.dataProvenance?.provider === 'open_food_facts'
    ? safeOpenFoodFactsImageUrl(food.previewImageUrl, food.barcode ?? '') : undefined;
  const src = local ? exerciseImageUrl(local.src) : remote;
  const isSprite = local?.column !== undefined && local.row !== undefined;
  const plate = isPlateLook() ? local?.plate : undefined;
  const spriteStyle = plate ? ` style="${plateCropStyle(plate)}"` : isSprite ? ` style="left:-${(local?.column ?? 0) * 100}%;top:-${(local?.row ?? 0) * 100}%"` : '';
  const image = src ? `<img class="food-thumbnail-image${plate ? ' food-thumbnail-plate' : isSprite ? ' food-thumbnail-sprite' : ''}${remote ? ' food-thumbnail-product' : ''}" src="${escapeHtml(src)}" alt="" loading="lazy" decoding="async"${remote ? ' crossorigin="anonymous" referrerpolicy="no-referrer"' : ''}${spriteStyle} onload="this.previousElementSibling.hidden=true" onerror="this.hidden=true">` : '';
  return `<span class="food-thumbnail" aria-hidden="true"><span class="food-thumbnail-fallback material-symbols-outlined">${escapeHtml(food?.icon || 'nutrition')}</span>${image}</span>`;
}
