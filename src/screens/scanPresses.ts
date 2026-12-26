/**
 * What one action of the user sends toward the AI, with the one countdown for all its photos (docs/PAYMENT_AND_CREDIT_PLAN.md, D5).
 * Only while the user pays with credits. Without them there are no presses, and a photo goes out at once.
 */
import { store } from '../store/appState.ts';
import { createScanGate, ScanGateStopped, type ScanGate } from '../utils/scanCountdown.ts';
import { refreshFoodScanActivity } from '../components/FoodScan/FoodScanActivity.ts';
import type { CreditsProblem } from '../services/scanCredits.ts';

export interface ScanPress {
  /** None when nothing may go to the AI. */
  readonly gate: ScanGate | null;
  /** What the user was told that one photo costs. */
  readonly price: number;
  /** Why nothing more of it may go to the AI. The food library is all that is left then. */
  problem: CreditsProblem | null;
  /** The countdown is followed by Home. */
  readonly goHome: boolean;
}
interface PressOptions { feature: string; price: number; problem: CreditsProblem | null; goHome: boolean; onOver: (press: ScanPress) => void }

/** By photo. A photo leaves when it is found, sent and answered, or taken back. */
const presses = new Map<string, ScanPress>();

export function pressOf(id: string): ScanPress | undefined { return presses.get(id); }
export function photosOf(press: ScanPress): string[] { return [...presses].filter(([, its]) => its === press).map(([id]) => id); }
/** The press whose 3 seconds run. There is never more than one. */
export function countingDown(): ScanPress | null { return [...presses.values()].find(press => press.gate?.state === 'running') ?? null; }

function showCountdown(press: ScanPress | null): void {
  store.updateFoodScan({ countdown: press?.gate?.state === 'running' ? { seconds: press.gate.secondsLeft, items: photosOf(press), price: press.price, startedAt: press.gate.startedAt } : null }, false);
  const number = document.getElementById('scan-countdown-number');
  if (number && press?.gate) number.textContent = String(press.gate.secondsLeft);
  refreshFoodScanActivity();
}

/** A press during the countdown of another one takes its photos along, so that one number and one Cancel are true for all of them. */
export function startPress(ids: string[], { feature, price, problem, goHome, onOver }: PressOptions): ScanPress {
  const before = problem ? null : countingDown();
  const photos = before ? [...new Set([...photosOf(before), ...ids])] : ids;
  const gate = problem ? null : createScanGate({ feature, now: () => performance.now(), setTimer: (run, ms) => window.setTimeout(run, ms),
    clearTimer: timer => window.clearTimeout(timer as number),
    onTick: () => { if (gate!.state === 'over') onOver(press); else showCountdown(press); } });
  const press: ScanPress = { gate, price, problem, goHome: goHome || !!before?.goHome };
  for (const id of photos) presses.set(id, press);
  before?.gate!.cancel('joined');
  if (gate) showCountdown(press);
  return press;
}

/** Resolves when this photo may go to the AI, or when it is clear that it must not (`problem`). Rejects when the user took it back. */
export async function countdownOver(id: string): Promise<ScanPress> {
  for (;;) {
    const press = presses.get(id);
    if (!press) throw new ScanGateStopped('left');
    // Stopped: taken back, given up, or joined by another press. The next round finds out which.
    if (press.problem || await press.gate!.done.then(() => true, () => false)) return press;
  }
}

/** This photo needs no countdown any more. When it was the last one, the countdown ends. */
export function leavePress(id: string): void {
  const press = presses.get(id);
  if (!press) return;
  presses.delete(id);
  if (press.gate?.state !== 'running') return;
  if (!photosOf(press).length) press.gate.cancel('left');
  showCountdown(press);
}
/** The AI cannot be asked, so there is nothing to count down to. */
export function givePressUp(press: ScanPress, problem: CreditsProblem): void {
  press.problem = problem;
  if (press.gate?.state !== 'running') return;
  press.gate.cancel('problem'); showCountdown(null);
}
/** Gives the photos that it still had. */
export function endPress(press: ScanPress, reason: string): string[] {
  const ids = photosOf(press);
  for (const id of ids) presses.delete(id);
  press.gate?.cancel(reason); showCountdown(null);
  return ids;
}
/** With a lock, and when the queue is cleared. */
export function forgetPresses(): void { for (const press of new Set(presses.values())) press.gate?.cancel('forgotten'); presses.clear(); }
