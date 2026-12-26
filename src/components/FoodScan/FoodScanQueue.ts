import { trHtml } from '../../i18n/index.ts';
import { store } from '../../store/appState.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { foodScanProgressLabel } from '../../utils/foodScanProgress.ts';
import { countScanPhotos, scanActivityDetail, scanActivityLabel, scanItemStatus, scanQueuePercent } from '../../utils/foodScanQueue.ts';
import { isDetailedMode } from '../../utils/displayMode.ts';
import { renderLibraryBadge } from './LibraryPortion.ts';
import { renderSidePhotoControls } from './SidePhoto.ts';
import { renderAtStake, renderCreditsNote, renderCreditsWay, renderPriceHint } from './ScanCredits.ts';
import { icon } from '../Plate/plateParts.ts';
import { isPlateLook } from '../../utils/look.ts';
import type { FoodScanItem } from '../../types/index.ts';
import { renderFold } from '../Plate/plateFold.ts';

/** Under choices that are still there after a pick failed or was stopped. */
export const PICK_AGAIN = 'Could not finish this dish. Pick it again: no new photo is needed.';

interface ItemOptions { index: number; canSelect: boolean; detailed: boolean; busy: boolean; waits: boolean }
const STATUS_ICON: Record<FoodScanItem['status'], string> = { ready: 'image', queued: 'schedule', analyzing: 'progress_activity',
  needs_choice: 'help', review: 'fact_check', error: 'error', saved: 'check_circle', skipped: 'skip_next' };
/** What both looks show of a photo. */
function viewOf(item: FoodScanItem, { detailed, waits }: ItemOptions) {
  return {
    // In the countdown the AI has not begun, although the look into the food library has.
    shown: waits && item.status === 'analyzing' ? { ...item, status: 'queued' as const } : item,
    finished: item.status === 'saved' || item.status === 'skipped',
    hintEditable: !item.isResumed && ['ready', 'error', 'needs_choice'].includes(item.status),
    progressLabel: item.progress ? foodScanProgressLabel(item.progress, detailed) : '',
    // Without its photo a scan from before a lock can be reviewed or picked from, but not sent again.
    canSend: !item.isResumed, isLost: item.status === 'error' && !!item.paid?.isLost,
    libraryChoices: item.status === 'needs_choice' && item.choices?.source === 'library',
  };
}
const progressBar = (id: string, percent: number, label: string, track: string, fill: string, spoken = '') =>
  `<div id="${id}-progress" class="${track}" role="progressbar" aria-label="${trHtml(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"${spoken ? ` aria-valuetext="${escapeHtml(`${percent}% · ${spoken}`)}"` : ''}>
    <div id="${id}-fill" class="${fill}" style="width:${percent}%"></div></div>`;
export function errorText(item: FoodScanItem): string {
  return `${item.status === 'needs_choice' && item.error !== PICK_AGAIN ? `${trHtml(item.error!)} ` : ''}${trHtml(item.status === 'needs_choice' ? PICK_AGAIN : item.error!)}${renderCreditsNote(item)}`;
}

function renderItem(item: FoodScanItem, options: ItemOptions): string {
  const { id, progress } = item, { index, canSelect, detailed, busy } = options;
  const { shown, finished, hintEditable, progressLabel, canSend, isLost, libraryChoices } = viewOf(item, options);
  return `<article class="phasic-tool-card food-scan-queue-item flex flex-col gap-3" aria-labelledby="scan-item-${id}-title">
    <div class="flex items-start gap-3">
      <div class="min-w-0 flex-1"><h3 id="scan-item-${id}-title" tabindex="-1" class="font-heading font-bold">${item.isResumed ? trHtml('Your last scan') : trHtml('Photo {0}', index + 1)}</h3>
        <p class="scan-status mt-2" data-status="${shown.status}"><span class="material-symbols-outlined" aria-hidden="true">${STATUS_ICON[shown.status]}</span>${escapeHtml(scanItemStatus(shown))}</p></div>
      ${!finished ? `<button type="button" id="scan-skip-${id}" class="food-scan-skip" onclick="window.scanSkipPhoto('${id}')" aria-label="${trHtml('Skip photo {0}', index + 1)}">
        <span class="material-symbols-outlined" aria-hidden="true">close</span></button>` : ''}
    </div>
    ${item.photoUrl ? `<img src="${escapeHtml(item.photoUrl)}" alt="${trHtml('Food photo {0}', index + 1)}" class="food-scan-queue-photo" />` : ''}
    ${detailed && !finished ? renderSidePhotoControls(item, busy) : ''}
    ${hintEditable ? `<label for="scan-hint-${id}" class="flex flex-col gap-2 text-sm font-heading font-bold">
      ${trHtml('Dish name or clue (optional)')}
      <input id="scan-hint-${id}" type="text" class="ui-field w-full font-sans font-normal" maxlength="160" autocomplete="off"
        value="${escapeHtml(item.dishHint)}" placeholder="${trHtml('For example: papaya salad, no peanuts')}" oninput="window.scanDishHint('${id}',this.value)" />
    </label>` : ''}
    ${shown.status === 'analyzing' && progress ? `<div class="food-scan-queue-progress space-y-2">
      <div class="flex gap-2 items-center"><span class="material-symbols-outlined animate-spin text-primary" aria-hidden="true">progress_activity</span>
        <p id="scan-item-${id}-stage" class="flex-1 text-sm">${escapeHtml(progressLabel)}</p>
        <span id="scan-item-${id}-percent" class="font-bold tabular-nums shrink-0" aria-hidden="true">${progress.percent}%</span></div>
      ${progressBar(`scan-item-${id}`, progress.percent, 'Food analysis progress', 'food-scan-progress-track', 'food-scan-progress-fill', progressLabel)}</div>` : ''}
    ${item.status === 'analyzing' && item.paid?.isLost ? `<p class="flex gap-2 items-center text-sm"><span class="material-symbols-outlined animate-spin text-primary" aria-hidden="true">progress_activity</span>${trHtml('Getting your result back…')}</p>` : ''}
    ${renderAtStake(item)}
    ${item.status === 'needs_choice' && item.choices ? `<div class="food-scan-choices flex flex-col gap-2">
      ${libraryChoices && detailed ? renderLibraryBadge() : ''}
      <h4 class="font-heading font-bold">${trHtml(libraryChoices && detailed ? 'Similar dishes in the NutriAI food library' : 'Which food is in this photo?')}</h4>
      ${item.choices.question ? `<p class="phasic-tool-muted text-sm">${escapeHtml(item.choices.question)}</p>` : ''}
      ${libraryChoices && !detailed ? '' : `<p class="phasic-tool-muted text-sm">${trHtml(libraryChoices ? 'Library values are earlier AI estimates of the same dish.' : 'Choose one portion. Nutrition is calculated only for your selection.')}</p>`}
      ${item.isResumed && !canSelect ? `<p class="scan-help">${trHtml('Agree to photo analysis above to enable AI scanning.')}</p>` : ''}
      ${item.choices.candidates.map(candidate => `<button type="button" id="scan-choice-${id}-${candidate.id}" class="food-scan-choice" onclick="window.scanChooseFood('${id}','${candidate.id}')" ${canSelect ? '' : 'disabled'}>
        <span class="material-symbols-outlined text-primary shrink-0" aria-hidden="true">restaurant</span>
        <span class="min-w-0 flex-1 text-left"><span class="block font-heading font-bold">${escapeHtml(candidate.name)}</span>
          <span class="block text-sm phasic-tool-muted">${escapeHtml(candidate.description)}</span>
          ${candidate.reason && detailed ? `<span class="block mt-1 text-xs phasic-tool-muted">${escapeHtml(candidate.reason)}</span>` : ''}
        </span><span class="material-symbols-outlined shrink-0" aria-hidden="true">chevron_right</span></button>`).join('')}
      ${libraryChoices ? `<button type="button" id="scan-library-none-${id}" class="ui-secondary-button" ${detailed ? `aria-describedby="scan-library-none-help-${id}"` : ''} onclick="window.scanAnalyzeWithAI('${id}')" ${canSelect ? '' : 'disabled'}>${trHtml('None of these, analyze with AI')}</button>
      ${detailed ? `<p id="scan-library-none-help-${id}" class="scan-help">${trHtml(item.sidePhotoUrl ? 'Sends both photos to the AI.' : 'Sends this photo for a new AI analysis.')}</p>` : ''}${renderPriceHint()}`
        : `<p class="phasic-tool-muted text-xs">${trHtml(canSend ? 'None of these? Add a dish name and retry, or enter nutrition manually.' : 'None of these? Enter nutrition manually.')}</p>`}
    </div>` : ''}
    ${item.status === 'review' && item.result ? `<p class="font-heading font-bold">${escapeHtml(item.review?.name || item.result.name || '')}</p>
      <button type="button" id="scan-review-photo-${id}" class="ui-primary-button" onclick="window.scanReviewPhoto('${id}')">${trHtml('Review and log this meal')}</button>` : ''}
    ${item.error ? `<p class="phasic-tool-error text-sm" role="alert">${errorText(item)}</p>` : ''}
    ${renderCreditsWay(item)}
    ${item.error && item.status === 'review' ? `<p class="scan-help">${trHtml('The library result and your changes are still here.')}</p>` : ''}
    ${item.status === 'error' || item.status === 'needs_choice' ? `<div class="${libraryChoices || !(canSend || isLost) ? 'grid' : 'scan-primary-actions'}">
      ${isLost ? `<button type="button" class="phasic-tool-secondary ui-secondary-button text-sm" id="scan-fetch-${id}" onclick="window.scanFetchResult('${id}')">${trHtml('Get the result')}</button>`
        : libraryChoices || !canSend ? '' : `<button type="button" class="phasic-tool-secondary ui-secondary-button text-sm" id="scan-retry-${id}" onclick="window.scanRetryPhoto('${id}')" ${canSelect ? '' : 'disabled'}>${trHtml('Retry this photo')}</button>`}
      <button type="button" class="phasic-tool-secondary ui-secondary-button text-sm" id="scan-manual-${id}" onclick="window.scanManualReview('${id}')">${trHtml('Enter manually')}</button></div>
    ${libraryChoices || !canSend || isLost ? '' : renderPriceHint()}` : ''}
    ${!finished ? `<button type="button" class="scan-skip-link" onclick="window.scanSkipPhoto('${id}')">${trHtml('Skip this photo / duplicate dish')}</button>` : ''}
  </article>`;
}

/** The plate look: a row for each photo, with the photo on a round plate. */
function renderPlateItem(item: FoodScanItem, options: ItemOptions): string {
  const { id, progress, choices } = item, { index, canSelect, detailed, busy } = options;
  const { shown, finished, hintEditable, progressLabel, canSend, isLost, libraryChoices } = viewOf(item, options);
  const locked = canSelect ? '' : 'disabled';
  const pill = (name: string, action: string, label: string, more = '') => `<button type="button" id="${name}-${id}" class="plate-pill" onclick="window.${action}('${id}')" ${more}>${trHtml(label)}</button>`;
  return `<article class="plate-row plate-photo" aria-labelledby="scan-item-${id}-title">
    <div class="plate-photo-top">
      ${item.photoUrl ? `<span class="plate-dish is-photo"><img src="${escapeHtml(item.photoUrl)}" alt="${trHtml('Food photo {0}', index + 1)}"></span>` : `<span class="plate-dish">${icon('restaurant')}</span>`}
      <div><h3 id="scan-item-${id}-title" tabindex="-1">${item.isResumed ? trHtml('Your last scan') : trHtml('Photo {0}', index + 1)}</h3>
        <p class="plate-photo-status" data-status="${shown.status}">${icon(STATUS_ICON[shown.status])}${escapeHtml(scanItemStatus(shown))}</p>
        ${item.status === 'review' && item.result ? `<p class="plate-photo-dish">${escapeHtml(item.review?.name || item.result.name || '')}</p>` : ''}</div>
      ${finished ? '' : `<button type="button" id="scan-skip-${id}" class="plate-round" onclick="window.scanSkipPhoto('${id}')" aria-label="${item.isResumed ? trHtml('Skip this photo / duplicate dish') : trHtml('Skip photo {0}', index + 1)}">${icon('close')}</button>`}
    </div>
    ${shown.status === 'analyzing' && progress ? `<div class="plate-progress"><p id="scan-item-${id}-stage">${escapeHtml(progressLabel)}</p><b id="scan-item-${id}-percent" class="ui-number" aria-hidden="true">${progress.percent}%</b>
      ${progressBar(`scan-item-${id}`, progress.percent, 'Food analysis progress', 'plate-bar', '', progressLabel)}</div>` : ''}
    ${item.status === 'analyzing' && item.paid?.isLost ? `<p class="plate-small">${trHtml('Getting your result back…')}</p>` : ''}
    ${renderAtStake(item)}
    ${detailed && !finished ? renderSidePhotoControls(item, busy) : ''}
    ${hintEditable ? `<label class="plate-field" for="scan-hint-${id}">${trHtml('Dish name or clue (optional)')}<input id="scan-hint-${id}" type="text" class="ui-field" maxlength="160" autocomplete="off"
      value="${escapeHtml(item.dishHint)}" placeholder="${trHtml('For example: papaya salad, no peanuts')}" oninput="window.scanDishHint('${id}',this.value)" /></label>` : ''}
    ${item.status === 'needs_choice' && choices ? `<div class="plate-picks">
      <h4>${trHtml(libraryChoices && detailed ? 'Similar dishes in the NutriAI food library' : 'Which food is in this photo?')}</h4>
      ${choices.question ? `<p class="plate-small">${escapeHtml(choices.question)}</p>` : ''}
      ${libraryChoices && !detailed ? '' : `<p class="plate-small">${trHtml(libraryChoices ? 'Library values are earlier AI estimates of the same dish.' : 'Choose one portion. Nutrition is calculated only for your selection.')}</p>`}
      ${item.isResumed && !canSelect ? `<p class="plate-small">${trHtml('Agree to photo analysis above to enable AI scanning.')}</p>` : ''}
      ${choices.candidates.map(candidate => `<button type="button" id="scan-choice-${id}-${candidate.id}" class="plate-pick" onclick="window.scanChooseFood('${id}','${candidate.id}')" ${locked}>
        <span><b>${escapeHtml(candidate.name)}</b><span>${escapeHtml(candidate.description)}</span>${candidate.reason && detailed ? `<span class="plate-small">${escapeHtml(candidate.reason)}</span>` : ''}</span>${icon('chevron_right')}</button>`).join('')}
      ${libraryChoices ? `${pill('scan-library-none', 'scanAnalyzeWithAI', 'None of these, analyze with AI', `${detailed ? `aria-describedby="scan-library-none-help-${id}"` : ''} ${locked}`)}
        ${detailed ? `<p id="scan-library-none-help-${id}" class="plate-small">${trHtml(item.sidePhotoUrl ? 'Sends both photos to the AI.' : 'Sends this photo for a new AI analysis.')}</p>` : ''}${renderPriceHint()}`
        : `<p class="plate-small">${trHtml(canSend ? 'None of these? Add a dish name and retry, or enter nutrition manually.' : 'None of these? Enter nutrition manually.')}</p>`}
    </div>` : ''}
    ${item.status === 'review' && item.result ? `<button type="button" id="scan-review-photo-${id}" class="plate-action" onclick="window.scanReviewPhoto('${id}')">${trHtml('Review and log this meal')}</button>` : ''}
    ${item.error ? `<p class="plate-error" role="alert">${errorText(item)}</p>` : ''}
    ${renderCreditsWay(item)}
    ${item.error && item.status === 'review' ? `<p class="plate-small">${trHtml('The library result and your changes are still here.')}</p>` : ''}
    ${item.status === 'error' || item.status === 'needs_choice' ? `<div class="plate-photo-ways">${isLost ? pill('scan-fetch', 'scanFetchResult', 'Get the result')
      : libraryChoices || !canSend ? '' : pill('scan-retry', 'scanRetryPhoto', 'Retry this photo', locked)}${pill('scan-manual', 'scanManualReview', 'Enter manually')}</div>
      ${libraryChoices || !canSend || isLost ? '' : renderPriceHint()}` : ''}
  </article>`;
}

export function renderFoodScanQueue(): string {
  const scan = store.getState().foodScan;
  if (!scan.items.length) return '';
  const percent = scanQueuePercent(scan);
  const detailed = isDetailedMode();
  const busy = scan.running || scan.status === 'preparing';
  const optionsOf = (item: FoodScanItem, index: number): ItemOptions => ({ index, canSelect: scan.consent, detailed, busy, waits: !!scan.countdown?.items.includes(item.id) });
  if (isPlateLook()) return `<section class="plate-queue" aria-label="${trHtml('Food photo queue')}">
    <div class="plate-title-row"><h2 id="scan-queue-title" tabindex="-1">${trHtml('Food photo queue')}</h2><p>${trHtml('{0} / 5 photos', countScanPhotos(scan.items))}</p></div>
    ${scan.started ? `<div class="plate-progress"><p id="scan-queue-label" ${scan.countdown ? '' : 'role="status"'}>${escapeHtml(scanActivityLabel(scan))}</p><b id="scan-queue-percent" class="ui-number" aria-hidden="true">${percent}%</b>
      ${progressBar('scan-queue', percent, 'Food analysis workflow progress', 'plate-bar', '')}</div>
      ${detailed ? `<p id="scan-queue-detail" class="plate-small">${escapeHtml(scanActivityDetail(scan))}</p>` : ''}`
      : `<p class="plate-small">${trHtml('Add a dish clue to help AI identify an unclear photo.')}</p>`}
    ${scan.items.map((item, index) => renderPlateItem(item, optionsOf(item, index))).join('')}
    ${scan.started && detailed ? renderFold(`<p>${trHtml('Progress counts handled steps, including errors and skipped photos. Review each result before logging.')}</p>`, 'How progress is counted') : ''}
  </section>`;
  return `<section class="flex flex-col gap-3" aria-label="${trHtml('Food photo queue')}">
    <div class="scan-queue-summary">
      <div class="scan-section-heading"><h2 id="scan-queue-title" tabindex="-1">${trHtml('Food photo queue')}</h2><span class="nutrition-badge">${trHtml('{0} / 5 photos', countScanPhotos(scan.items))}</span></div>
      ${scan.started ? `<div class="scan-section-heading mt-3"><p id="scan-queue-label" class="font-bold text-sm" ${scan.countdown ? '' : 'role="status"'}>${escapeHtml(scanActivityLabel(scan))}</p><span id="scan-queue-percent" class="font-bold ui-number" aria-hidden="true">${percent}%</span></div>
        ${progressBar('scan-queue', percent, 'Food analysis workflow progress', 'food-scan-progress-track', 'food-scan-progress-fill')}
        ${detailed ? `<p id="scan-queue-detail" class="scan-help">${escapeHtml(scanActivityDetail(scan))}</p>
        <p class="scan-help mt-2">${trHtml('Progress counts handled steps, including errors and skipped photos. Review each result before logging.')}</p>` : ''}`
        : `<p class="scan-help mt-2">${trHtml('Add a dish clue to help AI identify an unclear photo.')}</p>`}
    </div>
    ${scan.items.map((item, index) => renderItem(item, optionsOf(item, index))).join('')}
  </section>`;
}
