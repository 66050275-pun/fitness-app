import { trHtml } from '../../i18n/index.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { canChangeSidePhoto } from '../../utils/foodScanQueue.ts';
import type { FoodScanItem } from '../../types/index.ts';

export function renderSideThumbnail(url: string): string {
  return `<figure class="scan-side-photo"><img src="${escapeHtml(url)}" alt="${trHtml('Side photo of the food')}" />
    <figcaption>${trHtml('Side')}</figcaption></figure>`;
}

/** Detailed mode only: one optional photo taken at plate level, so the AI can judge how high the food is. */
export function renderSidePhotoControls(item: FoodScanItem, busy: boolean): string {
  const id = item.id;
  const url = item.sidePhotoUrl;
  if (!canChangeSidePhoto(item)) return url ? renderSideThumbnail(url) : '';
  const disabled = busy ? 'disabled' : '';
  return `<div class="flex flex-col gap-2">
    ${url ? `<div class="flex items-center gap-3">${renderSideThumbnail(url)}
      <button type="button" id="scan-side-remove-${id}" class="ui-text-button is-danger" onclick="window.scanRemoveSidePhoto('${id}')" ${disabled}>${trHtml('Remove side photo')}</button></div>`
      : `<input id="scan-side-camera-${id}" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onchange="window.scanSelectSidePhoto('${id}',this)" hidden />
      <input id="scan-side-gallery-${id}" type="file" accept="image/jpeg,image/png,image/webp" onchange="window.scanSelectSidePhoto('${id}',this)" hidden />
      <button type="button" id="scan-side-add-${id}" class="ui-secondary-button flex items-center justify-center gap-2" aria-describedby="scan-side-tip-${id}" onclick="window.scanChooseSidePhoto('${id}',true)" ${disabled}>
        <span class="material-symbols-outlined" aria-hidden="true">photo_camera</span>${trHtml('Add side photo (optional)')}</button>
      <button type="button" id="scan-side-browse-${id}" class="ui-text-button" onclick="window.scanChooseSidePhoto('${id}',false)" ${disabled}>${trHtml('Choose the side photo from your gallery')}</button>`}
    ${item.sidePhotoError ? `<p id="scan-side-error-${id}" class="phasic-tool-error text-sm" role="alert">${trHtml(item.sidePhotoError)}</p>` : ''}
    <p id="scan-side-tip-${id}" class="scan-help">${trHtml('Shoot at plate level so the height of the food shows. A spoon or your hand in the photo helps judge size; a clear bowl or glass shows depth best.')}</p>
  </div>`;
}
