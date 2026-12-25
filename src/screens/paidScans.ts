/**
 * What the scan queue does when scans use credits (docs/PAYMENT_AND_CREDIT_PLAN.md, 3.1 and 3.3): the check before a press, the permission
 * right before a photo goes out, a cancel that costs something, and the result of a scan whose answer was lost.
 * Without credits nothing here does anything. What a scan has cost is always the server's word.
 */
import { tr } from '../i18n/index.ts';
import { store } from '../store/appState.ts';
import { getFoodAnalysisBackend, type PaidUpload, type UploadPass } from '../services/foodAnalysisBackend.ts';
import { FoodAnalysisServiceError } from '../services/streamlitFoodAnalysis.ts';
import { BillingError } from '../services/billingClient.ts';
import { findPaidScan, forgetPaidScan, keepPaidScan, markPaidScanCharged, paidScans } from '../services/paidScanRecords.ts';
import { createScanTicket, creditsProblem, CREDITS_PROBLEMS, hasEnoughCredits, isHoldingCredits, paysWithCredits, problemOf, readScanCredits, scanPrice, type CreditsProblem } from '../services/scanCredits.ts';
import { createFoodScanItem, creditsAtStake, waitUnlessAborted } from '../utils/foodScanQueue.ts';
import { countdownOver, givePressUp, pressOf } from './scanPresses.ts';
import type { FoodScanItem, FoodScanNotice, ProfileConfirmModalState } from '../types/index.ts';

/** The parts of the queue that this needs (foodScanController.ts). */
export interface PaidScanQueue {
  isOpen(): boolean;
  redraw(): void;
  /** Ends an analysis that brought no result. */
  end(item: FoodScanItem, status: 'ready' | 'error'): void;
  /** Puts a result or choices into the item. Throws when they cannot be used. */
  take(item: FoodScanItem, answer: unknown): void;
  /** Another scan takes the place of the choices it had. */
  replace(item: FoodScanItem): void;
}

export const NOTICES = {
  free: { text: 'Canceled. No credits used.' },
  unknown: { text: 'Canceled. See AI credits for what was used.' },
  canceling: { text: 'Canceling…' },
  hidden: { text: 'The countdown stopped because the app was not in front. Press Scan again.' },
  offline: { text: 'The countdown stopped because there is no internet connection. Press Scan again when you are online.' },
  price: { text: 'The price has changed. Check it before you press Scan again.' },
} as const satisfies Record<string, FoodScanNotice>;
const RETURNED = 'Your credits were returned.', UNUSED = 'No credits were used.', SEE_CREDITS = 'See AI credits for what was used.';
const NOT_FETCHED = 'The connection was lost, and your result could not be fetched yet. It waits for 20 minutes. Try again.';
/** The server refused before anything was sent to the AI. */
const REFUSALS: Partial<Record<string, CreditsProblem>> = { insufficient_credits: 'no_credits', account_required: 'account', billing_unavailable: 'service' };
/** The server takes this question once a second, and a scan needs about a minute. */
const ASK_AGAIN_MS = 3000;
/** After so many questions without an answer the user decides whether to go on asking. */
const SILENCE = 5;
/** After an error the credits of a scan can be held for a moment longer. */
const HELD_MS = 3000;

let queue: PaidScanQueue;
export function connectPaidScans(its: PaidScanQueue): void { queue = its; }

export function say(notice: FoodScanNotice | null): void {
  if (queue.isOpen()) store.updateFoodScan({ notice }, false);
}

// ------------------------------------------------- before a press

export interface Means { pays: boolean; problem: CreditsProblem | null }
let answered: Means | null = null;
let checks = 0;
/** What there is to pay a scan with. Null: the service has to be asked first, and `again` is the same press once more, after its answer. */
export function meansFor(again: () => void): Means | null {
  if (!paysWithCredits()) return { pays: false, problem: null };
  if (answered) return answered;
  if (hasEnoughCredits()) return { pays: true, problem: null };
  if (store.getState().foodScan.checkingCredits) return null;
  const check = ++checks;
  store.updateFoodScan({ checkingCredits: true, notice: null });
  void readScanCredits().then(problem => {
    if (check !== checks || !queue.isOpen()) return;
    store.updateFoodScan({ checkingCredits: false }, false);
    // A countdown that nobody sees must not begin either.
    if (document.hidden) { say(NOTICES.hidden); queue.redraw(); return; }
    answered = { pays: true, problem };
    try { again(); } finally { answered = null; }
    queue.redraw();
  });
  return null;
}
/** The press that waits for the answer is off. */
export function stopCheck(): void { checks++; if (queue.isOpen() && store.getState().foodScan.checkingCredits) store.updateFoodScan({ checkingCredits: false }, false); }

let reading = 0;
/** The balance after a scan, on the scanner and on the screen of the credits. `isBack`: the user comes to the scanner, perhaps from signing in. */
export async function refreshCredits(isBack = false): Promise<void> {
  const mine = ++reading, shown = () => `${scanPrice()} ${creditsProblem()}`, before = shown();
  for (let tries = 0; tries < 3; tries++) {
    if (tries) await new Promise(resolve => { window.setTimeout(resolve, HELD_MS); });
    if (mine !== reading || !queue.isOpen() || !paysWithCredits()) return;
    await readScanCredits();
    if (mine !== reading || !queue.isOpen()) return;
    document.dispatchEvent(new Event('nutriai:credits-used'));
    let hasChanged = false;
    if (isBack && !creditsProblem()) for (const item of store.getState().foodScan.items) if (item.creditsProblem === 'account' || item.creditsProblem === 'no_credits') {
      // What was missing is there now.
      if (item.status === 'error' && item.photoUrl) queue.end(item, 'ready');
      item.error = null; item.creditsProblem = undefined; hasChanged = true;
    }
    // A tap can get lost while the page is drawn anew, so only when there is something new to see.
    if (hasChanged || shown() !== before) queue.redraw();
    if (!isHoldingCredits()) return;
  }
}

// ------------------------------------------------- right before a photo goes out

const aborted = () => new DOMException('Aborted', 'AbortError');
interface Upload {
  signal: AbortSignal;
  canBeInLibrary: boolean;
  /** Waits until the next image request is allowed. */
  turn(): Promise<void>;
  sent(): void;
  /** The user has agreed to another price, so this must not go out. */
  priceChanged(): void;
}
/** Waits for the countdown and gives what the server needs for a scan with credits. */
export async function passToAI(item: FoodScanItem, { signal, canBeInLibrary, turn, sent, priceChanged }: Upload): Promise<UploadPass> {
  const libraryOnly = async () => { if (canBeInLibrary) await turn(); return { libraryOnly: true } as const; };
  // Credits of the scan before this one may be on their way back.
  if (paysWithCredits() && isHoldingCredits() && !hasEnoughCredits()) { await readScanCredits(); if (signal.aborted) throw aborted(); }
  let press = pressOf(item.id);
  if (!press) throw aborted();
  // Who signs out while credits are optional scans as everybody did before.
  const isFree = () => !paysWithCredits(), goFree = async () => { await countdownOver(item.id); if (signal.aborted) throw aborted(); await turn(); };
  if (isFree()) return goFree();
  // The photos before this one may have used up the credits.
  const problem = press.problem ?? creditsProblem();
  if (problem) { givePressUp(press, problem); return libraryOnly(); }
  const ticket = createScanTicket();
  let token = '', price = 0;
  try {
    // A refusal ends the countdown at once.
    const refused = ticket.token().then(() => new Promise<never>(() => {}));
    press = await Promise.race([countdownOver(item.id), refused]);
    if (!press.problem) { await turn(); ({ token, price } = await ticket.token()); }
  } catch (error) {
    if (!(error instanceof BillingError)) throw error;
    press = pressOf(item.id);
    if (!press || signal.aborted) throw aborted();
    if (isFree()) return goFree();
    givePressUp(press, problemOf(error)); queue.redraw();
  }
  if (signal.aborted) throw aborted();
  // The permission may be older than a sign-out.
  if (isFree()) return;
  if (!press.problem && creditsProblem() === 'account') givePressUp(press, 'account');
  if (press.problem) return libraryOnly();
  if (price !== press.price) { priceChanged(); throw aborted(); }

  const { jobId, resumeKey } = ticket;
  const paid: NonNullable<FoodScanItem['paid']> = { jobId, price, isSent: false };
  queue.replace(item); item.paid = paid;
  try { await keepPaidScan({ jobId, resumeKey, startedAt: Date.now(), price }); }
  catch { if (item.paid === paid) item.paid = undefined; throw signal.aborted ? aborted() : new FoodAnalysisServiceError('scan_not_saved'); }
  if (signal.aborted || item.paid !== paid) { forgetPaidScan(jobId); throw aborted(); }
  const upload: PaidUpload = { jobId, token, resumeKey,
    onSent() { paid.isSent = true; sent(); },
    onCharged(credits) {
      if (item.paid !== paid || paid.isCharged) return;
      paid.isCharged = true; paid.price = credits; markPaidScanCharged(jobId); queue.redraw();
    } };
  return upload;
}

// ------------------------------------------------- after a scan

/** The user has seen the result, or wants it no more: nobody has to keep it. */
export function endPaidScan(item: FoodScanItem): void {
  const { paid } = item;
  if (!paid) return;
  item.paid = undefined; forgetPaidScan(paid.jobId);
  if (paid.isSent) getFoodAnalysisBackend()?.paid?.received(paid.jobId);
}
/** The user does not want it any more. A lost one may still run, or its photo may still wait in the bridge, so it has to be stopped. */
export function giveUpPaidScan(item: FoodScanItem): void {
  if (item.paid?.isLost || (item.status === 'analyzing' && !item.choices)) cancelPaidScan(item); else endPaidScan(item);
}
/** The AI cannot be asked about this photo, and the food library has nothing. */
export function refuse(item: FoodScanItem, problem: CreditsProblem): void {
  queue.end(item, 'error'); item.error = CREDITS_PROBLEMS[problem]; item.creditsProblem = problem;
}
export function isLibraryMiss(answer: unknown): boolean { return (answer as { kind?: unknown } | null)?.kind === 'food_library_miss'; }
/** True when the server refused because of the credits. The other photos of the press are only looked up then. */
export function refusedForCredits(item: FoodScanItem, code: string): boolean {
  const problem = REFUSALS[code], press = pressOf(item.id);
  if (!problem || !press) return false;
  endPaidScan(item); givePressUp(press, problem); refuse(item, problem);
  return true;
}
/** What the scan has cost, after an error that the server or the way to it had. `isUnreadable`: there was a result, but the app cannot use it. */
export function settleFailure(item: FoodScanItem, isUnreadable = false): void {
  // With choices it never went out, and what is paid for are the choices.
  if (item.choices) { item.creditsNote = UNUSED; return; }
  item.creditsNote = isUnreadable && item.paid?.isSent ? SEE_CREDITS : item.paid?.isCharged ? RETURNED : UNUSED;
  endPaidScan(item);
}

// ------------------------------------------------- cancel

/** The cancels whose cost the server has not told yet, and what the others of the same moment have cost. */
let open = 0, spent = 0, isUncertain = false;
/** The photo of a press was stopped before it went out. */
export function sayFree(): void { say(open ? NOTICES.canceling : NOTICES.free); }
/** For a scan that has gone out, or was about to. The server says what it has cost. */
export function cancelPaidScan(item: FoodScanItem): void {
  const { paid } = item;
  if (!paid) return;
  item.paid = undefined; forgetPaidScan(paid.jobId);
  const service = getFoodAnalysisBackend()?.paid;
  if (!paid.isSent) { sayFree(); return; }
  say(NOTICES.canceling);
  if (!open++) { spent = 0; isUncertain = false; }
  void (service ? service.cancel(paid.jobId) : Promise.resolve(null)).then(credits => {
    open--; spent += credits ?? 0; isUncertain ||= credits === null;
    if (open || !queue.isOpen()) return;
    say(isUncertain ? NOTICES.unknown : spent ? { text: 'Canceled. {0} credits used.', value: spent } : NOTICES.free);
    queue.redraw(); void refreshCredits();
  });
}

let question: { items: FoodScanItem[]; modal: ProfileConfirmModalState } | null = null;
/** A cancel that costs credits needs a second look, so the user is asked first. In all other cases `go` runs at once. */
export function askBeforeCancel(all: (FoodScanItem | undefined)[], go: () => void): void {
  const items = all.filter((item): item is FoodScanItem => !!item && creditsAtStake(item) > 0);
  const cost = () => all.reduce((sum, item) => sum + (item ? creditsAtStake(item) : 0), 0), credits = cost();
  if (!credits) { go(); return; }
  const modal: ProfileConfirmModalState = { title: tr('Cancel this scan?'), message: tr('The AI has already started. You will lose {0} credits and get no result.', credits),
    cancelLabel: tr('Keep scanning'), confirmLabel: tr('Cancel and lose {0} credits', credits),
    // Another photo may have gone out while the question was open.
    onConfirm: () => { closeQuestion(); if (cost() > credits) askBeforeCancel(all, go); else go(); } };
  question = { items, modal };
  store.openProfileConfirmModal(modal);
}
/** With `item`: only when it is about this one, because its scan has ended. */
export function closeQuestion(item?: FoodScanItem): void {
  if (!question || (item && !question.items.includes(item))) return;
  const { modal } = question;
  question = null;
  if (queue.isOpen() && store.getState().profileConfirmModal === modal) store.closeProfileConfirmModal();
}

// ------------------------------------------------- a scan whose answer was lost

/** The items for scans from before a lock or a reload. */
export function lostScanItems(items: readonly FoodScanItem[]): FoodScanItem[] {
  if (!getFoodAnalysisBackend()?.paid) return [];
  return paidScans().filter(({ jobId }) => !items.some(item => item.paid?.jobId === jobId)).map(({ jobId, price }) =>
    ({ ...createFoodScanItem(null), status: 'queued', isResumed: true, paid: { jobId, price, isSent: true, isLost: true } }));
}
/** Asks for the result of a lost scan until there is one, or it is clear that there will be none. */
export async function fetchLostScan(item: FoodScanItem, signal: AbortSignal): Promise<void> {
  const paid = item.paid!;
  item.status = 'analyzing'; item.progress = null; item.error = null; item.creditsNote = undefined;
  queue.redraw();
  const stopped = new Promise<never>((_, reject) => { signal.addEventListener('abort', () => reject(aborted()), { once: true }); });
  stopped.catch(() => {});
  const isOver = () => signal.aborted || !queue.isOpen() || item.paid !== paid;
  const fail = (error: string, note?: string) => { endPaidScan(item); queue.end(item, 'error'); item.error = error; item.creditsNote = note; };
  for (let silent = 0; !isOver(); await waitUnlessAborted(ASK_AGAIN_MS, signal)) {
    const record = findPaidScan(paid.jobId), service = getFoodAnalysisBackend()?.paid;
    const answer = !record ? { kind: 'scan_gone', creditsReturned: 0 } as const : service ? await Promise.race([service.resume(record.jobId, record.resumeKey), stopped]) : { kind: 'unknown' } as const;
    if (isOver()) return;
    if (answer.kind === 'scan_running') { silent = 0; continue; }
    if (answer.kind === 'unknown' && service && ++silent < SILENCE) continue;
    if (answer.kind === 'unknown') {
      // The record stays, and so does the way to ask again. Nothing has ended yet, so no earlier answer comes back.
      item.status = 'error'; item.error = NOT_FETCHED;
    } else if (answer.kind === 'scan_failed') fail(new FoodAnalysisServiceError(answer.code).message, record?.isCharged ? RETURNED : UNUSED);
    else if (answer.kind === 'scan_gone') fail('The result of this scan is no longer there.', answer.creditsReturned ? RETURNED : SEE_CREDITS);
    else {
      paid.isLost = undefined;
      try { queue.take(item, answer.result); }
      catch { fail('The analysis returned incomplete or invalid data. Retry or enter the meal manually.', SEE_CREDITS); }
    }
    return;
  }
}
