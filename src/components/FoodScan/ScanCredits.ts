/** What scanning says about credits: the price before a press, the countdown after it, and why the AI cannot be asked. All of it is empty while scans cost nothing. */
import { trHtml } from '../../i18n/index.ts';
import { store } from '../../store/appState.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { creditsProblem, CREDITS_PROBLEMS, paysWithCredits, scanPrice, type CreditsProblem } from '../../services/scanCredits.ts';
import { creditsAtStake } from '../../utils/foodScanQueue.ts';
import { getFoodAnalysisBackend } from '../../services/foodAnalysisBackend.ts';
import { COUNTDOWN_BAR, isFreeToCancel } from './FoodScanActivity.ts';
import { isPlateLook } from '../../utils/look.ts';
import type { FoodScanItem, FoodScanState } from '../../types/index.ts';

function renderCreditsButton(problem: CreditsProblem | null, id: string): string {
  // When the service does not answer, its screen has nothing to say either.
  return problem === 'account' || problem === 'no_credits'
    ? `<button type="button" id="${id}" class="ui-text-button" onclick="window.scanOpenCredits()">${trHtml('Open AI credits')}</button>` : '';
}

/** Nobody promises a food library that is switched off. */
function upTo(price: number, photos: number): string {
  return trHtml(getFoodAnalysisBackend()?.library ? 'Up to {0} credits for {1} photos. Photos found in the food library are free.' : 'Up to {0} credits for {1} photos.', price * photos, photos);
}
/** Next to the Scan button. `hasWay`: with the way to the credits, which leaves the screen. */
export function renderScanPrice(photos: number, hasWay = true): string {
  if (!paysWithCredits()) return '';
  const problem = creditsProblem(), price = scanPrice();
  if (problem) return `<div class="flex flex-col items-start"><p id="scan-price" class="scan-help">${trHtml(problem === 'service' ? 'The credit system does not answer right now, so the AI cannot scan.' : CREDITS_PROBLEMS[problem])}</p>${hasWay ? renderCreditsButton(problem, 'scan-price-credits') : ''}</div>`;
  if (price === null) return '';
  return `<div id="scan-price" class="scan-help">${photos > 1
    ? `<p>${upTo(price, photos)}</p><p>${trHtml('You can cancel for free within 3 seconds after you press Scan.')}</p>`
    : `<p>${trHtml('Uses {0} credits. You can cancel for free within 3 seconds after you press Scan.', price)}</p>`}</div>`;
}
/** Under the other buttons that send one photo to the AI. */
export function renderPriceHint(): string {
  if (store.getState().foodScan.checkingCredits) return renderCheckingCredits();
  const price = paysWithCredits() && !creditsProblem() ? scanPrice() : null;
  return price === null ? '' : `<p class="scan-help">${trHtml('Uses {0} credits.', price)}</p>`;
}

export function renderCheckingCredits(): string { return `<p class="scan-help" role="status">${trHtml('Checking your credits…')}</p>`; }

type Countdown = NonNullable<FoodScanState['countdown']>;
const countdownPrice = ({ items, price }: Countdown) => items.length > 1 ? upTo(price, items.length) : trHtml('Uses {0} credits.', price);
function renderPlateCountdown({ items }: FoodScanState, countdown: Countdown): string {
  const photos = items.filter(item => countdown.items.includes(item.id)).map(item => `<img src="${escapeHtml(item.photoUrl)}" alt="">`);
  return `<section id="scan-countdown" class="plate-countdown" aria-label="${trHtml('Countdown before the AI')}">
    <div class="plate-ring${photos.length > 1 ? ' is-many' : ''}" aria-hidden="true">${photos.length > 1 ? photos.map(photo => `<span class="plate-dish is-photo">${photo}</span>`).join('') : photos.join('')}
      <strong id="scan-countdown-number" class="ui-number">${countdown.seconds}</strong></div>
    ${COUNTDOWN_BAR}
    <div class="plate-camera-sheet"><p id="scan-countdown-text" role="status">${trHtml('Sending your photo to the AI in 3 seconds. Cancel now and no credits are used. After it is sent, canceling does not return them.')}</p>
      <p class="plate-small">${countdownPrice(countdown)}</p>
      <button type="button" id="scan-countdown-cancel" class="plate-action is-quiet" aria-describedby="scan-countdown-text" onclick="window.scanCancelCountdown()">${trHtml('Cancel (no credits used)')}</button></div>
  </section>`;
}

/** In place of the Scan button. The number changes in the page itself; what it means is said once. In the plate look the photos are on the plate, with the number over them. In a form the photo is above it already. */
export function renderCountdown(scan: FoodScanState, isInForm = false): string {
  const { countdown } = scan;
  if (countdown && isPlateLook() && !isInForm) return renderPlateCountdown(scan, countdown);
  return countdown ? `<section id="scan-countdown" class="${isInForm ? '' : 'phasic-tool-note '}scan-countdown" aria-label="${trHtml('Countdown before the AI')}">
    <span id="scan-countdown-number" class="scan-countdown-number ui-number" aria-hidden="true">${countdown.seconds}</span>
    ${COUNTDOWN_BAR}
    <p id="scan-countdown-text" role="status">${trHtml('Sending your photo to the AI in 3 seconds. Cancel now and no credits are used. After it is sent, canceling does not return them.')}</p>
    <p class="scan-help">${countdownPrice(countdown)}</p>
    <button type="button" id="scan-countdown-cancel" class="ui-secondary-button phasic-tool-secondary" aria-describedby="scan-countdown-text" onclick="window.scanCancelCountdown()">${trHtml('Cancel (no credits used)')}</button>
  </section>` : '';
}
export function renderScanNotice({ notice }: FoodScanState): string {
  if (!paysWithCredits() && !notice) return '';
  return `<div class="${notice ? 'phasic-tool-note scan-notice' : 'sr-only'}"><p id="scan-notice" class="text-sm" role="status" tabindex="-1">${notice ? trHtml(notice.text, notice.value) : ''}</p>
    ${notice ? `<button type="button" id="scan-notice-close" class="ui-icon-button" onclick="window.scanCloseNotice()" aria-label="${trHtml('Close')}"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>` : ''}</div>`;
}

/** What a cancel of this photo would cost. */
export function renderAtStake(item: FoodScanItem): string {
  const credits = creditsAtStake(item);
  // During the countdown its panel says it.
  if (isFreeToCancel(item) && !store.getState().foodScan.countdown) return `<p class="scan-help">${trHtml('Cancel now and no credits are used.')}</p>`;
  if (item.status !== 'analyzing' || !credits) return '';
  return `<p class="scan-help">${trHtml('Your photo is with the AI. If you cancel now, you lose {0} credits. If something goes wrong on our side, we return them automatically.', credits)}</p>`;
}
/** After the error of a photo. */
export function renderCreditsNote({ creditsNote }: FoodScanItem): string { return creditsNote ? ` ${trHtml(creditsNote)}` : ''; }
export function renderCreditsWay({ id, creditsProblem: problem }: FoodScanItem): string { return renderCreditsButton(problem ?? null, `scan-credits-${escapeHtml(id)}`); }
