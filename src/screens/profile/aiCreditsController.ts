/**
 * What happens on the screen about credits (AICreditsScreen.ts draws it): signing in, the balance, signing out, deleting the account.
 * Nothing is asked before the screen is open, and what it knows is forgotten when it closes or the vault locks.
 */
import { BillingError, LINK_LIFETIME_MS, completeLink, dropLink, getAccount, getHistory, getPublic, hasBillingSession, keepAccount, pendingLink, reopenGoogleLink,
  requestDeletion, signOut, startEmailLink, startGoogleLink, stopBillingRequests,
  type BillingErrorCode, type BillingOverview, type BillingPublic, type GoogleLink, type HistoryLine, type LinkPurpose, type PendingLink } from '../../services/billingClient.ts';
import { isVaultUnlocked } from '../../services/privateStorage.ts';
import { isBillingAvailable } from '../../services/streamlitFoodAnalysis.ts';
import { tr } from '../../i18n/index.ts';

/** A key of messages.json with its values, and whether it went wrong. */
export interface CreditsNotice { text: string; value?: number; bad?: boolean }
export interface CreditsState {
  step: 'loading' | 'unavailable' | 'start' | 'code' | 'account' | 'delete' | 'closing';
  busy: boolean;
  notice: CreditsNotice | null;
  offer: BillingPublic | null;
  google: GoogleLink | null;
  link: PendingLink | null;
  overview: BillingOverview | null;
  history: { lines: HistoryLine[]; next: string | null; is: 'loading' | 'ready' | 'failed' };
  /** After a deletion was asked for. */
  deleteAfter: string | null;
}
export const EMPTY_CREDITS: Readonly<CreditsState> = Object.freeze({ step: 'loading', busy: false, notice: null, offer: null, google: null, link: null, overview: null,
  history: Object.freeze({ lines: [], next: null, is: 'loading' }) as CreditsState['history'], deleteAfter: null });

export const CANNOT_LOAD = 'Credits cannot be loaded right now. The rest of the app works as usual.';
const SIGNED_OUT: CreditsNotice = { text: 'You are signed out. Sign in to see your credits.' };
const CODE_OVER: CreditsNotice = { text: 'This code no longer works. Start again.', bad: true };
const NO_EMAIL: CreditsNotice = { text: 'This is not an email address.', bad: true };
const KEPT: CreditsNotice = { text: 'Your account will not be deleted.' };
/** After these the sign-in on its way is used up, so the screen starts again and says why. */
const START_AGAIN: Partial<Record<BillingErrorCode, CreditsNotice | null>> = {
  link_expired: CODE_OVER, too_many_tries: CODE_OVER, signed_out: SIGNED_OUT, provider_off: null,
  other_account: { text: 'That sign-in belongs to another account. Nothing was deleted.', bad: true },
  open_hold: { text: 'A scan is still running. Try again in a few minutes.', bad: true },
};
const RESEND_AFTER_MS = 60_000;
const TITLE = 'credits-title', CODE = 'credits-code', EMAIL = 'credits-email';

interface CreditsHandlers {
  openedGoogle(): void; sendEmail(event: Event): void; mailMe(): void; submitCode(event: Event): void; sendAgain(): void; startOver(): void;
  retry(): void; moreHistory(): void; signOut(everywhere: boolean): void; askDelete(): void; keep(): void;
}
declare global { interface Window { aiCredits: CreditsHandlers } }

let state: CreditsState = EMPTY_CREDITS;
let isOpen = false;
/** Goes up when the screen starts afresh, so that a late answer is not taken for a new one. */
let visit = 0;
/** For a second mail. Only as long as the screen is open. */
let mailedTo = '';
let focusNext: string | null = null;
let clock: ReturnType<typeof setInterval> | null = null;
let draw = () => {};

export function creditsState(): Readonly<CreditsState> { return state; }

function show(change: Partial<CreditsState>, focus?: string): void {
  state = { ...state, ...change };
  if (focus) focusNext = focus;
  if (state.step === 'code') clock ??= setInterval(tick, 1000); else stopClock();
  draw();
}
function stopClock(): void { if (clock !== null) clearInterval(clock); clock = null; }
function forget(): void { visit++; state = EMPTY_CREDITS; mailedTo = ''; focusNext = null; stopClock(); }

/** Begins with whatever there is: a sign-in that waits for its code, an account, or neither. */
async function load(notice: CreditsNotice | null = null, focus?: string): Promise<void> {
  const here = ++visit;
  show({ ...EMPTY_CREDITS, notice }, focus);
  try {
    const link = pendingLink();
    if (link && (link.purpose === 'sign_in' || hasBillingSession())) {
      const google = await reopenGoogleLink();
      if (here === visit) show({ step: 'code', link, google });
    } else if (hasBillingSession()) {
      const overview = await getAccount();
      if (here !== visit) return;
      show({ step: 'account', overview });
      await loadHistory();
    } else {
      const offer = await getPublic();
      const google = offer.providers.includes('google') ? await startGoogleLink() : null;
      if (here === visit) show({ step: 'start', offer, google });
    }
  } catch (error) {
    if (here !== visit) return;
    // The session is forgotten by now, so this comes here once.
    if (error instanceof BillingError && error.code === 'signed_out') await load(SIGNED_OUT, TITLE);
    else show({ step: 'unavailable' });
  }
}
async function loadHistory(): Promise<void> {
  const here = visit, { lines, next } = state.history;
  show({ history: { lines, next, is: 'loading' } });
  try {
    const page = await getHistory(next ?? undefined);
    if (here === visit) show({ history: { lines: [...lines, ...page.lines], next: page.next, is: 'ready' } });
  } catch (error) {
    if (here !== visit) return;
    if (error instanceof BillingError && error.code === 'signed_out') await load(SIGNED_OUT, TITLE);
    else show({ history: { lines, next, is: 'failed' } });
  }
}

/** One request that the user has asked for. A second press before its answer does nothing. */
async function act<T>(request: () => Promise<T>, done: (answer: T) => void, otherwise?: CreditsNotice): Promise<void> {
  if (state.busy || !isOpen) return;
  const here = visit;
  show({ busy: true, notice: null });
  let next: () => void;
  try { const answer = await request(); next = () => done(answer); }
  catch (error) { next = () => trouble(error, otherwise); }
  if (here !== visit) return;
  state = { ...state, busy: false };
  next();
}
function trouble(error: unknown, otherwise: CreditsNotice = { text: CANNOT_LOAD, bad: true }): void {
  const { code, left, provider } = error instanceof BillingError ? error : new BillingError('unavailable');
  if (code === 'code_wrong') {
    const field = document.getElementById(CODE) as HTMLInputElement | null;
    if (field) field.value = '';
    show({ notice: { text: 'This code is not right. Tries left: {0}', value: left, bad: true } }, CODE);
  } else if (code === 'email_invalid') show({ notice: NO_EMAIL }, EMAIL);
  else if (code === 'use_first_method')
    void load({ text: provider === 'google' ? 'This account was made with Google. Use that to sign in.' : 'This account was made with an email code. Use that to sign in.', bad: true }, TITLE);
  else if (code in START_AGAIN) void load(START_AGAIN[code], TITLE);
  else show({ notice: otherwise });
}

function mail(address: string, purpose: LinkPurpose, notice: CreditsNotice | null = null): void {
  void act(() => startEmailLink(address, purpose), () => { mailedTo = address; show({ step: 'code', link: pendingLink(), google: null, notice }, CODE); });
}

const handlers: CreditsHandlers = {
  /** In the click on the link to Google. The link has to stay until the browser has followed it, so the screen changes after that. */
  openedGoogle() {
    if (!state.google || state.busy) return;
    const here = visit;
    state.google.opened();
    setTimeout(() => { if (here === visit) show({ step: 'code', link: pendingLink(), notice: null }, CODE); });
  },
  sendEmail(event) {
    event.preventDefault();
    const address = (document.getElementById(EMAIL) as HTMLInputElement | null)?.value.trim() ?? '';
    if (/^[^\s@]+@[^\s@]+$/.test(address)) mail(address, 'sign_in');
    else show({ notice: NO_EMAIL }, EMAIL);
  },
  mailMe() { if (state.overview) mail(state.overview.account.email, 'delete'); },
  submitCode(event) {
    event.preventDefault();
    const code = (document.getElementById(CODE) as HTMLInputElement | null)?.value.replace(/\s/g, '') ?? '';
    if (!/^\d{6}$/.test(code)) { show({ notice: { text: 'Enter all 6 digits.', bad: true } }, CODE); return; }
    if (state.link?.purpose === 'delete') void act(() => requestDeletion(code), deleteAfter => { visit++; show({ ...EMPTY_CREDITS, step: 'closing', deleteAfter }, TITLE); });
    else void act(() => completeLink(code), ({ deletionStopped }) => void load(deletionStopped ? KEPT : null, TITLE));
  },
  sendAgain() {
    if (!state.link) return;
    // After a lock the address is forgotten.
    if (mailedTo) mail(mailedTo, state.link.purpose, { text: 'If a new mail could be sent, it arrives in a minute. If none comes, use the last code.' });
    else handlers.startOver();
  },
  startOver() { if (state.busy) return; dropLink(); void load(null, TITLE); },
  retry() { void load(null, TITLE); },
  moreHistory() { if (state.step === 'account' && state.history.is !== 'loading') void loadHistory(); },
  signOut(everywhere) {
    if (everywhere) void act(() => signOut(true), () => void load({ text: 'You are signed out on all devices.' }, TITLE), { text: 'That did not work. You are still signed in.', bad: true });
    else if (!state.busy) { void signOut(false); void load(null, TITLE); }
  },
  askDelete() {
    const ways = state.overview?.account.providers;
    if (!ways) return;
    void act(async () => {
      const offer = await getPublic();
      return { offer: { ...offer, providers: offer.providers.filter(way => ways.includes(way)) }, google: offer.providers.includes('google') && ways.includes('google') ? await startGoogleLink('delete') : null };
    }, found => show({ step: 'delete', ...found }, 'credits-delete-title'));
  },
  /** A deletion ends every session. So "Keep my account" is mostly a new sign-in, which stops the deletion by itself. */
  keep() {
    if (state.overview) void act(keepAccount, () => void load(KEPT, TITLE));
    else void load({ text: 'Sign in to keep your account.' }, TITLE);
  },
};

function tick(): void {
  const { link } = state;
  if (!link) return;
  const left = link.expiresAt - Date.now();
  if (left <= 0 && !state.busy) { dropLink(); void load(CODE_OVER); return; }
  const seconds = Math.max(0, Math.ceil(left / 1000));
  const label = document.getElementById('credits-time-left'), again = document.getElementById('credits-resend');
  if (label) label.textContent = tr('Time left: {0}', `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
  if (again) again.hidden = left > LINK_LIFETIME_MS - RESEND_AFTER_MS;
}

/** Call with every drawing of the app: whether this screen is the one on show. */
export function syncAICredits(open: boolean): void {
  if (open === isOpen) return;
  isOpen = open;
  forget();
  const here = visit;
  // Not at once: the app is drawing right now.
  if (open) queueMicrotask(() => { if (here === visit) void load(); });
}
/** After the app is drawn: what is not part of the drawing. */
export function refreshAICredits(): void {
  if (!isOpen) return;
  if (state.step === 'code') tick();
  const target = focusNext && document.getElementById(focusNext);
  focusNext = null;
  // A new step begins at its top, also when the button for it was far down.
  if (target) { window.scrollTo({ top: 0, behavior: 'instant' }); target.focus({ preventScroll: true }); }
}
/** For "Delete all local data", which has emptied the vault. The service is not told. */
export function forgetCredits(): void { stopBillingRequests(); forget(); }

export function bindAICreditsHandlers(redraw: () => void): void {
  draw = redraw;
  window.aiCredits = handlers;
  document.addEventListener('nutriai:lock-start', forgetCredits);
  // The vault could not be locked, and the user went back to the app.
  document.addEventListener('nutriai:lock-end', () => { if (isOpen && isVaultUnlocked()) void load(); });
  document.addEventListener('nutriai:billing-change', () => { if (isOpen && isBillingAvailable()) void load(); });
}
