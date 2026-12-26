import { trHtml } from '../../i18n/index.ts';
import { cachedThumbUrl } from '../../services/mealPhotoStore.ts';
import type { PhotoSlot } from '../../services/mealPhotoDrafts.ts';
import { store } from '../../store/appState.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import type { MealItem } from '../../types/index.ts';
import { renderFoodThumbnail, renderPhotoImage } from './FoodThumbnail.ts';
import { renderPlateDish } from './PlateDish.ts';
import { isPlateLook } from '../../utils/look.ts';

const icon = (name: string) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
const ACCEPT = 'image/jpeg,image/png,image/webp';

/** A thumbnail that opens the full photo. `prefix` keeps the id unique, so focus can come back to it. */
export function renderPhotoButton(photoId: string, name: string, fallback: string, prefix: string, className = 'food-thumbnail'): string {
  return `<button id="${escapeHtml(prefix)}" type="button" class="${className} meal-photo-button" onclick="window.openMealPhoto(${htmlJsArg(photoId)}, ${htmlJsArg(name)})"
    aria-label="${trHtml('View photo of {0}', name)}">${renderPhotoImage(photoId, fallback)}</button>`;
}

/** A diary row's picture: its own photo, else the food's artwork, else its icon. A product's picture is the meal's own photo. */
export function renderMealThumbnail(meal: MealItem, name: string, prefix: string): string {
  if (meal.photoId) return renderPhotoButton(meal.photoId, name, meal.icon, prefix);
  const food = meal.foodId ? store.getFoodDefinitionById(meal.foodId) : undefined;
  return food ? renderFoodThumbnail({ ...food, photoId: undefined })
    : `<span class="food-thumbnail" aria-hidden="true"><span class="food-thumbnail-fallback material-symbols-outlined">${escapeHtml(meal.icon || 'restaurant')}</span></span>`;
}

function pickers(id: string, target: string, take: string, choose: string, busy: boolean): string {
  const input = (camera: boolean) => `<input id="${id}-${camera ? 'camera' : 'gallery'}" type="file" accept="${ACCEPT}"${camera ? ' capture="environment"' : ''} onchange="window.pickedMealPhoto(${target}, this)" hidden>`;
  const button = (camera: boolean, label: string) => `<button type="button" id="${id}-${camera ? 'take' : 'choose'}" class="ui-secondary-button" onclick="window.pickMealPhoto('${id}', ${camera})"${busy ? ' aria-disabled="true"' : ''}>${icon(camera ? 'photo_camera' : 'photo_library')}${trHtml(label)}</button>`;
  return `${input(true)}${input(false)}<div class="meal-photo-actions">${button(true, take)}${button(false, choose)}</div>`;
}

const status = (busy: boolean, error: string | null) => busy ? `<p class="nutrition-help" role="status">${trHtml('Preparing photo')}</p>`
  : error ? `<p class="nutrition-field-error" role="alert">${trHtml(error)}</p>` : '';

/** "Add photo" in a form. The photo is stored when the form is saved. */
export function renderPhotoRow(slot: PhotoSlot): string {
  const draft = store.photoDrafts.get(slot);
  // While the AI reads it, the photo stays as it is.
  const isHeld = draft.busy || store.isPhotoInScan(slot);
  const id = `meal-photo-${slot}`;
  const preview = draft.previewUrl ? `<span class="food-thumbnail"><img class="meal-photo-thumb" src="${escapeHtml(draft.previewUrl)}" alt="${trHtml('Photo preview')}"></span>`
    : draft.photoId ? `<span class="food-thumbnail">${renderPhotoImage(draft.photoId, 'photo')}</span>` : '';
  return `<section class="meal-photo-row" aria-labelledby="${id}-title">
    <h3 id="${id}-title" class="ui-section-title">${trHtml('Photo (optional)')}</h3>
    ${preview ? `<div class="meal-photo-preview">${preview}
      <button type="button" id="${id}-remove" class="ui-text-button is-danger" onclick="window.removeMealPhotoDraft('${slot}')"${isHeld ? ' aria-disabled="true"' : ''}>${trHtml('Remove photo')}</button></div>` : ''}
    ${pickers(id, `'${slot}'`, 'Take photo', 'Choose photo', isHeld)}
    ${status(draft.busy, draft.error)}
  </section>`;
}

/** The meal's own photo, in full. */
function detailPicture(photoId: string, name: string): string {
  const thumb = cachedThumbUrl(photoId);
  return `<figure class="meal-photo-full" data-meal-photo-full="${escapeHtml(photoId)}">
      <img alt="${trHtml('Photo of {0}', name)}" decoding="async"${thumb ? ` src="${escapeHtml(thumb)}"` : ' hidden'}>
      <figcaption class="nutrition-help" hidden></figcaption></figure>`;
}

/** The plate look: the meal on a glass plate. A photo is round, and a tap opens all of it. */
export function renderMealPicture(meal: MealItem, name: string): string {
  const { photoId } = meal;
  if (!photoId) return `<div class="meal-plate" aria-hidden="true"><span class="plate-glass"></span>${renderPlateDish(meal)}</div>`;
  return `<div class="meal-plate has-photo"><span class="plate-glass" aria-hidden="true"></span>${detailPicture(photoId, name)}
      <button type="button" id="meal-photo-detail-open" onclick="window.openMealPhoto(${htmlJsArg(photoId)}, ${htmlJsArg(name)})" aria-label="${trHtml('View photo of {0}', name)}"></button></div>`;
}

/** The photo section of meal details. Changes are saved at once. */
export function renderMealPhotoSection(meal: MealItem, name: string): string {
  const { busy, error } = store.getState().mealPhotoEdit?.mealId === meal.id ? store.getState().mealPhotoEdit! : { busy: false, error: null };
  const photoId = meal.photoId;
  return `<section class="meal-photo-section" aria-labelledby="meal-photo-title">
    <h3 id="meal-photo-title" class="sr-only">${trHtml('Meal photo')}</h3>
    ${photoId && !isPlateLook() ? detailPicture(photoId, name) : ''}
    ${pickers('meal-photo-detail', htmlJsArg(`meal:${meal.id}`), photoId ? 'Take new photo' : 'Take photo', photoId ? 'Change photo' : 'Choose photo', busy)}
    ${photoId ? `<button type="button" id="meal-photo-detail-remove" class="ui-text-button is-danger" onclick="window.removeMealPhoto(${htmlJsArg(meal.id)})"${busy ? ' aria-disabled="true"' : ''}>${trHtml('Remove photo')}</button>` : ''}
    ${status(busy, error)}
  </section>`;
}

export function renderMealPhotoViewer(): string {
  const viewer = store.getState().mealPhotoViewer;
  if (!viewer) return '';
  const thumb = cachedThumbUrl(viewer.photoId);
  return `<div id="meal-photo-viewer" class="ui-dialog-layer bg-black/60 backdrop-blur-xs" data-dialog-close="window.closeMealPhoto()" onclick="if(event.target === this) window.closeMealPhoto()" role="dialog" aria-modal="true" aria-labelledby="meal-photo-viewer-title">
    <div class="ui-dialog-panel food-entry-dialog meal-photo-dialog bg-surface-container-lowest dark:bg-dark-surface-card shadow-modal">
      <div class="ui-dialog-header">
        <h2 id="meal-photo-viewer-title">${escapeHtml(viewer.name)}</h2>
        <button type="button" id="meal-photo-viewer-close" class="ui-icon-button" onclick="window.closeMealPhoto()" aria-label="${trHtml('Close')}">${icon('close')}</button>
      </div>
      <div class="ui-dialog-body">
        <figure class="meal-photo-full" data-meal-photo-full="${escapeHtml(viewer.photoId)}">
          <img alt="${trHtml('Photo of {0}', viewer.name)}" decoding="async"${thumb ? ` src="${escapeHtml(thumb)}"` : ' hidden'}>
          <figcaption class="nutrition-help" hidden></figcaption></figure>
      </div>
    </div>
  </div>`;
}
