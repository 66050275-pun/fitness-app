import { tr, trHtml } from '../../i18n/index.ts';
import { store } from '../../store/appState.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { creditsAtStake, scanActivityDetail, scanActivityLabel, scanQueuePercent } from '../../utils/foodScanQueue.ts';
import { paysWithCredits } from '../../services/scanCredits.ts';
import { COUNTDOWN_SECONDS } from '../../utils/scanCountdown.ts';
import { foodScanActivityLayout } from './FoodScanActivityLayout.ts';
import { isPlateLook } from '../../utils/look.ts';
import type { FoodScanItem, FoodScanState } from '../../types/index.ts';

/** With credits, until the photo has left: a slow look into the food library, for example. */
export function isFreeToCancel({ status, paid, choices, selectedCandidateId }: FoodScanItem): boolean {
  return status === 'analyzing' && (choices ? !selectedCandidateId : !paid?.isSent) && paysWithCredits();
}

/** Fills up in the 3 seconds before a photo is sent. The style sheet moves it, so the page is not drawn again for it. */
export const COUNTDOWN_BAR = '<span class="countdown-bar" aria-hidden="true"><span></span></span>';
/** A bar that was drawn late goes on from where the time is. Without motion it grows once a second. */
function runCountdownBars({ countdown }: FoodScanState): void {
  if (!countdown) return;
  for (const bar of document.querySelectorAll<HTMLElement>('.countdown-bar > span')) {
    bar.style.setProperty('--countdown-part', String(1 - countdown.seconds / COUNTDOWN_SECONDS));
    if (bar.dataset.start === String(countdown.startedAt)) continue;
    bar.dataset.start = String(countdown.startedAt);
    // Another press starts the 3 seconds again, also for a bar that is there already.
    bar.style.animation = 'none'; void bar.offsetWidth; bar.style.animation = '';
    bar.style.animationDelay = `${Math.round(countdown.startedAt - performance.now())}ms`;
  }
}

/** What the pill says. With credits it also has the countdown, what a cancel would cost, and what one has cost. */
function pillTexts(scan: FoodScanState): { ring: string; label: string; detail: string } {
  const texts = { ring: `${scanQueuePercent(scan)}%`, label: scanActivityLabel(scan), detail: scanActivityDetail(scan) };
  // The label is read out, so it stays as it is while the number runs.
  if (scan.countdown) return { ring: String(scan.countdown.seconds), label: tr('Sending your photo to the AI'), detail: tr('Cancel now and no credits are used.') };
  const { notice } = scan, active = scan.items.find(item => item.status === 'analyzing'), atStake = active ? creditsAtStake(active) : 0;
  if (scan.running) {
    if (active && isFreeToCancel(active)) return { ...texts, detail: tr('Cancel now and no credits are used.') };
    if (atStake) return { ...texts, detail: tr('Your photo is with the AI. If you cancel now, you lose {0} credits. If something goes wrong on our side, we return them automatically.', atStake) };
    return notice ? { ...texts, detail: tr(notice.text, notice.value) } : texts;
  }
  // What a cancel has cost must not look like the end of another scan.
  if (notice && scan.items.some(item => item.status === 'review' || item.status === 'needs_choice')) return { ...texts, detail: tr(notice.text, notice.value) };
  if (notice) return { ...texts, label: tr(notice.text, notice.value), detail: scan.items.length ? texts.detail : '' };
  if (scan.items.some(item => item.isResumed && item.paid && (item.status === 'review' || item.status === 'needs_choice'))) return { ...texts, label: tr('Your last scan is ready') };
  return texts;
}

/** App-local background activity. Mounted outside transformed screen and below modal/vault layers. */
export function renderFoodScanActivity(): string {
  const { foodScan: scan, currentScreen, scannerMode } = store.getState();
  // An open form shows the scan of its own photo.
  const isOpen = scan.started && scan.items.some(item => !item.form && item.status !== 'saved' && item.status !== 'skipped');
  if (!(isOpen || (scan.notice && !store.openFoodForm())) || currentScreen === 'onboarding') return '';
  // These show the queue themselves, or a result. A countdown must be seen everywhere, and stopped, and so must what a cancel has cost: the barcode tab has no other place for them.
  const isQueueShown = currentScreen === 'scanner' && scannerMode === 'food';
  if (scan.countdown ? isQueueShown : isQueueShown || currentScreen === 'foodResult' || (currentScreen === 'scanner' && !scan.notice)) return '';
  const percent = scanQueuePercent(scan);
  const entering = !document.getElementById('food-scan-activity');
  const { ring, label, detail } = pillTexts(scan);
  // The photo that is counted down for, or worked on, or waits for the user.
  const photo = (scan.items.find(item => scan.countdown ? scan.countdown.items.includes(item.id) : item.id === scan.activeItemId) ?? scan.items.find(item => item.photoUrl && item.status !== 'saved' && item.status !== 'skipped'))?.photoUrl;
  const button = scan.countdown ? { action: 'scanCancelCountdown', name: 'Cancel (no credits used)' } : scan.running ? { action: 'scanCancelAnalysis', name: 'Stop food analysis' }
    : isOpen && !scan.notice ? null : { action: 'scanCloseNotice', name: 'Close' };
  return `<aside id="food-scan-activity" class="food-scan-activity ${entering ? 'food-scan-activity-enter' : ''}" style="--scan-progress:${percent}%" aria-label="${trHtml('Food analysis activity')}">
    <button id="scan-activity-open" type="button" class="food-scan-activity-open" onclick="window.scanOpenQueue()" aria-label="${trHtml('Open food analysis queue')}" aria-describedby="scan-activity-label scan-activity-detail scan-activity-progress">
      ${isOpen ? isPlateLook() ? `<span class="plate-dish is-photo" aria-hidden="true">${photo ? `<img src="${escapeHtml(photo)}" alt="">` : ''}<b id="scan-activity-percent" class="ui-number">${ring}</b></span>`
        : `<span class="food-scan-activity-ring" aria-hidden="true">
        <span id="scan-activity-percent" class="tabular-nums">${ring}</span>
      </span>` : ''}
      <span class="min-w-0 flex-1 text-left">
        <span class="block font-heading font-bold text-sm leading-snug" id="scan-activity-label" role="status">${escapeHtml(label)}</span>
        <span class="block text-xs text-ui-muted" id="scan-activity-detail">${escapeHtml(detail)}</span>
        ${scan.countdown ? COUNTDOWN_BAR : isOpen && isPlateLook() ? '<span class="plate-bar" aria-hidden="true"><span></span></span>' : ''}
        <span class="sr-only" id="scan-activity-progress">${trHtml('Workflow progress: {0}%. Open the queue for individual results.', percent)}</span>
      </span>
      <span class="material-symbols-outlined shrink-0" aria-hidden="true">chevron_right</span>
    </button>
    ${button ? `<button id="scan-activity-stop" type="button" onclick="window.${button.action}()" class="food-scan-activity-cancel" aria-label="${trHtml(button.name)}">
      <span class="material-symbols-outlined" aria-hidden="true">close</span></button>` : ''}
  </aside>`;
}

/** Progress does not rerender the user's current screen or any open form. */
export function refreshFoodScanActivity(): void {
  foodScanActivityLayout.sync();
  const scan = store.getState().foodScan;
  const percent = scanQueuePercent(scan);
  const texts = pillTexts(scan);
  const activity = document.getElementById('food-scan-activity');
  if (activity) activity.inert = document.documentElement.classList.contains('ui-dialog-open');
  activity?.style.setProperty('--scan-progress', `${percent}%`);
  const label = document.getElementById('scan-activity-label');
  if (label && label.textContent !== texts.label) label.textContent = texts.label;
  const number = document.getElementById('scan-activity-percent');
  if (number) number.textContent = texts.ring;
  const accessibleProgress = document.getElementById('scan-activity-progress');
  if (accessibleProgress) accessibleProgress.textContent = tr('Workflow progress: {0}%. Open the queue for individual results.', percent);
  const detail = document.getElementById('scan-activity-detail');
  if (detail) detail.textContent = texts.detail;
  runCountdownBars(scan);
}
