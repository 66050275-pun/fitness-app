import { tr } from '../i18n/index.ts';
import type { FoodScanItem, FoodScanState } from '../types/index.ts';

export const MAX_SCAN_PHOTOS = 5;

/** Resolves after the delay, or rejects as soon as the scan is cancelled. */
export function waitUnlessAborted(delay: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    const abort = () => { window.clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); };
    const timer = window.setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, Math.max(0, delay));
    signal.addEventListener('abort', abort, { once: true });
  });
}

export function createFoodScanItem(photoUrl: string | null): FoodScanItem {
  return { id: crypto.randomUUID(), photoUrl, dishHint: '', status: 'ready', progress: null, error: null,
    choices: null, selectedCandidateId: null, result: null, review: null };
}

/** A scan from before a lock has no photo any more, so it takes no place. A photo from a form was never one of the five. */
export function countScanPhotos(items: readonly FoodScanItem[]): number { return items.filter(item => !item.isResumed && !item.formPhotoId).length; }
/** Its answer is not there yet, or waits for a pick. */
export function isFormScanOpen(item: FoodScanItem | undefined): boolean { return !!item && (['queued', 'analyzing', 'needs_choice'].includes(item.status) || !!item.paid?.isLost); }

/** Before an analysis, and on a library result, where a side photo is the reason to ask the AI about the portion. */
export function canChangeSidePhoto(item: FoodScanItem): boolean {
  return !!item.photoUrl && (item.status === 'ready' || item.status === 'error' || (item.status === 'review' && !!item.libraryMeal));
}

/** What a cancel of this photo can cost: from the moment it has left, and while nobody knows how far a lost one is. */
export function creditsAtStake({ status, paid, choices }: FoodScanItem): number {
  return paid && (paid.isLost || (paid.isSent && status === 'analyzing' && !choices)) ? paid.price : 0;
}

export function scanItemStatus(item: FoodScanItem): string {
  if (item.paid?.isLost && (item.status === 'queued' || item.status === 'analyzing')) return tr('Getting your result back…');
  const labels: Record<FoodScanItem['status'], string> = {
    ready: 'Ready to analyze', queued: 'Waiting in queue', analyzing: 'Analyzing food',
    needs_choice: 'Choose the food', review: 'Ready to review', error: 'Needs attention', saved: 'Logged', skipped: 'Skipped'
  };
  return tr(labels[item.status]);
}

/** Completed milestones across the queue, including failures/skips as handled items. */
export function scanQueuePercent(scan: FoodScanState): number {
  if (!scan.items.length) return 0;
  const total = scan.items.reduce((sum, item) => sum + (
    ['review', 'saved', 'skipped', 'error'].includes(item.status) ? 100
      : item.status === 'needs_choice' || (item.status === 'queued' && item.selectedCandidateId) ? 30
        : item.progress?.percent ?? 0), 0);
  return Math.max(0, Math.min(100, Math.floor(total / scan.items.length)));
}

export function scanActivityLabel(scan: FoodScanState): string {
  const choices = scan.items.filter(item => item.status === 'needs_choice').length;
  if (choices) return tr('Choose food for {0} photo(s)', choices);
  if (scan.countdown?.items.includes(scan.activeItemId ?? '')) return tr('Sending your photo to the AI');
  if (scan.running) return tr(scan.items.some(item => item.id === scan.activeItemId && item.paid?.isLost) ? 'Getting your result back…' : 'Analyzing your food');
  const ready = scan.items.filter(item => item.status === 'review').length;
  if (ready) return tr('{0} result(s) ready to review', ready);
  if (scan.items.some(item => item.status === 'error')) return tr('A photo needs attention');
  return tr('Food analysis paused');
}

export function scanActivityDetail(scan: FoodScanState): string {
  return tr('{0} ready · {1} choose · {2} errors', scan.items.filter(item => item.status === 'review').length,
    scan.items.filter(item => item.status === 'needs_choice').length, scan.items.filter(item => item.status === 'error').length);
}
