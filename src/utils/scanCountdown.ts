/** The 3 seconds between a press and the AI (docs/PAYMENT_AND_CREDIT_PLAN.md, D5). The clock and the timers come from outside. */
export class ScanGateStopped extends Error {
  readonly reason: string;
  constructor(reason: string) { super(`The countdown was stopped: ${reason}`); this.name = 'ScanGateStopped'; this.reason = reason; }
}
export interface ScanGate {
  /** What will be sent, for example 'food_scan'. A photo of a menu can use the same gate. */
  readonly feature: string;
  /** Resolves when the time is over, or rejects with ScanGateStopped. */
  readonly done: Promise<void>;
  readonly secondsLeft: number;
  /** On the clock that came from outside. */
  readonly startedAt: number;
  readonly state: 'running' | 'over' | 'stopped';
  /** Does nothing when it is over or stopped already. */
  cancel(reason: string): void;
}
interface ScanGateOptions {
  feature: string;
  seconds?: number;
  now: () => number;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
  onTick?: (secondsLeft: number) => void;
}

export const COUNTDOWN_SECONDS = 3;
export function createScanGate({ feature, seconds = COUNTDOWN_SECONDS, now, setTimer, clearTimer, onTick }: ScanGateOptions): ScanGate {
  const startedAt = now(), end = startedAt + seconds * 1000;
  let state: ScanGate['state'] = 'running', timer: unknown;
  let open!: () => void, close!: (error: Error) => void;
  const done = new Promise<void>((resolve, reject) => { open = resolve; close = reject; });
  done.catch(() => { /* Nobody may be waiting for it. */ });
  const secondsLeft = () => state === 'running' ? Math.max(0, Math.ceil((end - now()) / 1000)) : 0;
  const wait = () => {
    // To the next full second, so that the number changes when it is true.
    timer = setTimer(() => {
      if (now() >= end) { state = 'over'; open(); } else wait();
      onTick?.(secondsLeft());
    }, end - now() - (secondsLeft() - 1) * 1000);
  };
  wait();
  return {
    feature, done, startedAt,
    get secondsLeft() { return secondsLeft(); },
    get state() { return state; },
    cancel(reason) {
      if (state !== 'running') return;
      state = 'stopped'; clearTimer(timer); close(new ScanGateStopped(reason));
    },
  };
}
