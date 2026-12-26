/** Under the photo of New batch and Add a dish: the scan that fills in the form. Nothing is sent before the button is pressed, and without a connected AI there is nothing here. */
import { getLanguage, trHtml } from '../../i18n/index.ts';
import { store } from '../../store/appState.ts';
import { getFoodAnalysisBackend } from '../../services/foodAnalysisBackend.ts';
import { getFoodAnalysisAccessCode, isFoodAnalysisAccessCodeRequired } from '../../services/streamlitFoodAnalysis.ts';
import { isStillScanned } from '../../services/formScan.ts';
import { paysWithCredits } from '../../services/scanCredits.ts';
import { isDetailedMode } from '../../utils/displayMode.ts';
import { foodScanProgressLabel } from '../../utils/foodScanProgress.ts';
import { scanItemStatus } from '../../utils/foodScanQueue.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { errorText } from './FoodScanQueue.ts';
import { renderAtStake, renderCheckingCredits, renderCountdown, renderPriceHint, renderScanNotice, renderScanPrice } from './ScanCredits.ts';
import type { FoodScanItem, FormScanSlot } from '../../types/index.ts';

const icon = (name: string) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
const button = (id: string, onclick: string, label: string, look = 'ui-secondary-button', more = '') =>
  `<button type="button" id="${id}" class="${look}" onclick="${onclick}"${more}>${label}</button>`;

/** Next to a dish or an ingredient whose numbers come from a photo. */
export function renderEstimateBadge(source: string | undefined): string {
  return source === 'ai_estimate' ? `<span class="nutrition-badge form-scan-badge">${trHtml('AI estimate')}</span>` : '';
}

function consent(slot: FormScanSlot, isAgreed: boolean): string {
  const backend = getFoodAnalysisBackend()!;
  return `${isFoodAnalysisAccessCodeRequired() ? `<div class="nutrition-field-group"><label for="form-scan-code">${trHtml('AI access code')}</label>
      <input id="form-scan-code" type="password" class="ui-field" autocomplete="off" maxlength="256" value="${escapeHtml(getFoodAnalysisAccessCode())}" oninput="window.scanAIServiceCode(this.value)"></div>` : ''}
    <label class="scan-consent flex items-start gap-3"><input id="form-scan-consent" type="checkbox" class="h-5 w-5 mt-0.5 shrink-0" onchange="window.scanFormConsent('${slot}', this.checked)" ${isAgreed ? 'checked' : ''}>
      <span>${trHtml('I agree to send this photo for analysis.')}</span></label>
    <details class="scan-privacy"><summary>${trHtml('Photo privacy')}</summary>
      <p class="scan-help">${trHtml(backend.library ? 'NutriAI checks its food library first. Only photos that need AI go to {0}.' : 'Your photos will be processed by {0}.', backend.label)} ${escapeHtml(backend.photoProcessingNotice[getLanguage()])}</p></details>`;
}

function ready(slot: FormScanSlot, isAgreed: boolean, item?: FoodScanItem): string {
  const scan = store.getState().foodScan;
  // The error has already said why the AI cannot be asked.
  const price = item?.creditsProblem ? '' : renderScanPrice(1, false);
  return `${item?.error ? `<p class="nutrition-field-error" role="alert">${errorText(item)}</p>` : `<p class="scan-help">${trHtml('The AI reads the photo and fills in what is still empty. You can change all of it.')}</p>`}
    ${consent(slot, isAgreed)}${price}${scan.checkingCredits ? renderCheckingCredits() : ''}
    ${button('form-scan-start', `window.scanFormPhoto('${slot}')`, `${icon('auto_awesome')}${trHtml('Scan this photo')}`, 'ui-secondary-button form-scan-main',
      `${price ? ' aria-describedby="scan-price"' : ''}${isAgreed && !scan.checkingCredits ? '' : ' disabled'}`)}`;
}

function underway(item: FoodScanItem): string {
  const { id, progress, status, paid } = item, scan = store.getState().foodScan;
  if (scan.countdown?.items.includes(id)) return renderCountdown(scan, true);
  const label = progress ? foodScanProgressLabel(progress, isDetailedMode()) : '';
  return `${status === 'analyzing' && progress ? `<div class="food-scan-queue-progress">
      <div class="form-scan-stage"><p id="scan-item-${id}-stage">${escapeHtml(label)}</p><b id="scan-item-${id}-percent" class="ui-number" aria-hidden="true">${progress.percent}%</b></div>
      <div id="scan-item-${id}-progress" class="food-scan-progress-track" role="progressbar" aria-label="${trHtml('Food analysis progress')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress.percent}" aria-valuetext="${escapeHtml(`${progress.percent}% · ${label}`)}">
        <div id="scan-item-${id}-fill" class="food-scan-progress-fill" style="width:${progress.percent}%"></div></div></div>` : `<p class="scan-help" role="status">${escapeHtml(scanItemStatus(item))}</p>`}
    ${status === 'queued' && !paid && paysWithCredits() ? `<p class="scan-help">${trHtml('Cancel now and no credits are used.')}</p>` : renderAtStake(item)}
    ${paid?.isSent ? `<p class="scan-help">${trHtml('If you close this form, the scan goes on and its result waits in the scan queue.')}</p>` : ''}
    ${button('form-scan-cancel', `window.scanSkipPhoto('${id}')`, trHtml('Cancel scan'))}`;
}

function choices(slot: FormScanSlot, item: FoodScanItem, isAgreed: boolean): string {
  const { id } = item, { candidates, question, source } = item.choices!, isLibrary = source === 'library', off = isAgreed ? '' : ' disabled';
  return `<p><b>${trHtml('Which food is in this photo?')}</b></p>
    ${question ? `<p class="scan-help">${escapeHtml(question)}</p>` : ''}
    ${item.error ? `<p class="nutrition-field-error" role="alert">${errorText(item)}</p>` : ''}
    ${isAgreed ? '' : consent(slot, false)}
    ${candidates.map(candidate => button(`scan-choice-${escapeHtml(id)}-${escapeHtml(candidate.id)}`, `window.scanChooseFood('${escapeHtml(id)}','${escapeHtml(candidate.id)}')`,
      `<span class="min-w-0 flex-1 text-left"><b>${escapeHtml(candidate.name)}</b><small>${escapeHtml(candidate.description)}</small></span>${icon('chevron_right')}`, 'food-scan-choice', off)).join('')}
    ${isLibrary ? `${button(`scan-library-none-${id}`, `window.scanAnalyzeWithAI('${id}')`, trHtml('None of these, analyze with AI'), 'ui-secondary-button', off)}${renderPriceHint()}` : ''}
    ${button('form-scan-cancel', `window.scanSkipPhoto('${id}')`, trHtml('None of these, I will type it in'), 'ui-text-button')}`;
}

function filled(slot: FormScanSlot, isAgreed: boolean): string {
  const fill = store.formScanFill(slot)!, draft = store.getState().mealPrepDraft, sheet = store.getState().sharedDishSheet;
  const manual = slot === 'mealPrep' ? draft!.manual : sheet!.manual;
  // Next to other ingredients nothing is added by itself.
  const waits = slot === 'mealPrep' && !!draft!.ingredients.length && !!manual.name.trim() && isStillScanned(manual, fill);
  return `<p id="form-scan-done" class="form-scan-done" role="status">${icon('check_circle')}<span>${trHtml('Filled in from the photo. Check the numbers before you save. What the AI did not know is empty.')}
      ${isStillScanned(manual, fill) ? renderEstimateBadge('ai_estimate') : ''}</span></p>
    ${waits ? `<p class="scan-help">${trHtml('Press Add ingredient to count it in this batch.')}</p>` : ''}
    ${fill.fromLibrary ? `${paysWithCredits() ? `<p class="scan-help">${trHtml('Found in the food library, so it was free.')}</p>` : ''}${isAgreed ? '' : consent(slot, false)}
      ${button('form-scan-again', `window.scanFormWithAI('${slot}')`, trHtml('Not this dish? Scan it with AI'), 'ui-secondary-button', isAgreed && !store.getState().foodScan.checkingCredits ? '' : ' disabled')}${renderPriceHint()}` : ''}`;
}

export function renderFormScanPanel(slot: FormScanSlot): string {
  const { photoId, busy } = store.photoDrafts.get(slot);
  if (!getFoodAnalysisBackend() || busy) return '';
  if (!photoId) return `<p class="nutrition-help">${trHtml('With a photo, the AI can fill in the name and the numbers for you.')}</p>`;
  // A photo that was saved earlier stays as it is.
  if (!store.photoDrafts.peek(slot)) return '';
  const scan = store.getState().foodScan, item = store.formScanItem(slot), isAgreed = scan.formConsent === photoId;
  const isLost = item?.status === 'error' && !!item.paid?.isLost;
  return `<section class="form-scan" aria-labelledby="form-scan-title"><h3 id="form-scan-title" class="ui-section-title" tabindex="-1">${trHtml('Fill in from the photo')}</h3>
    ${item?.status === 'needs_choice' && item.choices ? choices(slot, item, isAgreed)
      : item?.status === 'queued' || item?.status === 'analyzing' ? underway(item)
        : isLost ? `<p class="nutrition-field-error" role="alert">${errorText(item)}</p>${button(`scan-fetch-${item.id}`, `window.scanFetchResult('${item.id}')`, trHtml('Get the result'))}${button('form-scan-cancel', `window.scanSkipPhoto('${item.id}')`, trHtml('Cancel scan'), 'ui-text-button')}`
          : !item && store.formScanFill(slot)?.photoId === photoId ? filled(slot, isAgreed) : ready(slot, isAgreed, item)}
    ${renderScanNotice(scan)}
  </section>`;
}
