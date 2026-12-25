/** What a scan costs, whether there is enough for it, and the permission for one scan. The billing service decides; this only asks it. */
import { BillingError, getAccount, getScanToken, hasBillingSession } from './billingClient.ts';
import { getBillingConfig, isBillingAvailable } from './streamlitFoodAnalysis.ts';
import { toBase64 } from './privateStorage.ts';

/** Why the AI cannot be asked. The food library and manual entry work with all of them. */
export type CreditsProblem = 'no_credits' | 'account' | 'service';
export const CREDITS_PROBLEMS: Record<CreditsProblem, string> = {
  no_credits: 'Not enough credits for an AI scan. You can still enter it yourself, free.',
  account: 'Link an account to scan with AI.',
  service: 'The credit system does not answer, so nothing was sent to the AI and no credits were used.',
};
/** The server refuses a token after 5 minutes. */
const TOKEN_IS_GOOD_MS = 4 * 60_000;
/** After an error the credits of a scan can be held for a moment longer. */
const HELD_AGAIN_MS = 3000;
const HELD_TRIES = 3;

let known: { price: number; balance: number; held: number } | null = null;
let failed = false;
/** Goes up when everything is forgotten, so that a late answer stays out. */
let generation = 0;

/** The one question before a scan. False: everything is as it is without credits. */
export function paysWithCredits(): boolean { return isBillingAvailable() && (hasBillingSession() || getBillingConfig()!.mode === 'required'); }
/** What the user is told before they press. Null while nobody knows. */
export function scanPrice(): number | null { return hasBillingSession() ? known?.price ?? null : null; }
/** What was last known. Null also while nobody knows. */
export function creditsProblem(): CreditsProblem | null {
  if (!hasBillingSession()) return 'account';
  if (failed) return 'service';
  return known && known.balance < known.price && !known.held ? 'no_credits' : null;
}
export function hasEnoughCredits(): boolean { return !!known && hasBillingSession() && known.balance >= known.price; }
export function isHoldingCredits(): boolean { return !!known?.held; }
export function forgetScanCredits(): void { generation++; known = null; failed = false; }

const pause = (ms: number) => new Promise<void>(resolve => { window.setTimeout(resolve, ms); });
/** Asks the billing service. While credits are held for a scan that has just ended, it asks again before it says that there are too few. */
export async function readScanCredits(): Promise<CreditsProblem | null> {
  const here = generation;
  for (let tries = 1; ; tries++) {
    if (!hasBillingSession()) { known = null; return 'account'; }
    try {
      const { wallet, price } = await getAccount();
      if (here !== generation) return 'service';
      known = { price, balance: wallet.total, held: wallet.held }; failed = false;
    } catch (error) {
      if (here !== generation) return 'service';
      known = null;
      if (error instanceof BillingError && error.code === 'signed_out') return 'account';
      failed = true; return 'service';
    }
    if (known.balance >= known.price) return null;
    if (!known.held || tries >= HELD_TRIES) return 'no_credits';
    await pause(HELD_AGAIN_MS);
    if (here !== generation) return 'service';
  }
}
export function problemOf(error: unknown): CreditsProblem {
  const code = error instanceof BillingError ? error.code : '';
  return code === 'insufficient_credits' ? 'no_credits' : code === 'signed_out' || code === 'account_closing' ? 'account' : 'service';
}

/** The permission for one photo. Asking for it costs nothing and holds nothing. */
export interface ScanTicket { readonly jobId: string; readonly resumeKey: string; token(): Promise<{ token: string; price: number }> }
export function createScanTicket(): ScanTicket {
  const jobId = crypto.randomUUID();
  const resumeKey = toBase64(crypto.getRandomValues(new Uint8Array(32))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const ask = () => { const at = performance.now(), answer = getScanToken(jobId); answer.catch(() => {}); return { at, answer }; };
  let asked = ask();
  return { jobId, resumeKey, token() {
    if (performance.now() - asked.at > TOKEN_IS_GOOD_MS) asked = ask();
    return asked.answer;
  } };
}
