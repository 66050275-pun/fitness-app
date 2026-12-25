/**
 * What happens on the screen about credits (AICreditsScreen.ts draws it): signing in, the balance, signing out, deleting the account.
 * Nothing is asked before the screen is open, and what it knows is forgotten when it closes or the vault locks.
 */
import { BillingError, LINK_LIFETIME_MS, closingAccount, completeLink, deletionAskedAt, dropDeletionRequest, dropLink, getAccount, getHistory, getPublic, hasBillingSession, hasLinkJustEnded,
  keepAccount, pendingLink, reopenGoogleLink, requestDeletion, setLinkAside, signOut, startEmailLink, startGoogleLink, stopBillingRequests,
  type BillingErrorCode, type BillingOverview, type BillingPublic, type GoogleLink, type HistoryLine, type LinkPurpose, type PendingLink } from '../../services/billingClient.ts';
import { isVaultUnlocked } from '../../services/privateStorage.ts';
import { isBillingAvailable } from '../../services/streamlitFoodAnalysis.ts';
import { tr } from '../../i18n/index.ts';

const TITLE = 'credits-title', NOTICE = 'credits-notice', CODE = 'credits-code', EMAIL = 'credits-email', DELETE_TITLE = 'credits-delete-title', MORE = 'credits-more', HISTORY_TITLE = 'credits-history-title';
/** A key of messages.json with its value, whether something went wrong, and the field that has to be changed. */
export interface CreditsNotice { text: string; value?: number; bad?: boolean; field?: typeof CODE | typeof EMAIL }
export interface CreditsState {
  step: 'loading' | 'unavailable' | 'start' | 'code' | 'account' | 'delete' | 'closing';
  busy: boolean;
  notice: CreditsNotice | null;
  offer: BillingPublic | null;
  google: GoogleLink | null;
  link: PendingLink | null;
  /** The last mail may never have been asked for, so another one can be sent at once. */
  mailUncertain: boolean;
  overview: BillingOverview | null;
  history: { lines: HistoryLine[]; next: string | null; is: 'loading' | 'ready' | 'failed' };
  /** After a deletion was asked for. */
  deleteAfter: string | null;
}
export const EMPTY_CREDITS: Readonly<CreditsState> = Object.freeze({ step: 'loading', busy: false, notice: null, offer: null, google: null, link: null, mailUncertain: false, overview: null,
  history: Object.freeze({ lines: [], next: null, is: 'loading' }) as CreditsState['history'], deleteAfter: null });

export const CANNOT_LOAD = 'Credits cannot be loaded right now. The rest of the app works as usual.';
const DID_NOT_WORK: CreditsNotice = { text: 'That did not work. You can try again.', bad: true };
const SIGNED_OUT: CreditsNotice = { text: 'You are signed out. Sign in to see your credits.' };
/** Signing in would stop the deletion, so whoever wants it has to know. */
const MAY_BE_DELETED: CreditsNotice = { text: 'You are signed out on all devices. If you asked to delete your account, it will be deleted 7 days after that. Sign in before then only if you want to keep it.' };
const DELETION_UNCERTAIN: CreditsNotice = { text: 'No answer came, so it is not certain yet whether your account will be deleted. Look here again in a few minutes.', bad: true };
const NOT_DELETED: CreditsNotice = { text: 'Your account is not being deleted. Your request did not arrive. You can try again.', bad: true };
const STILL_CLOSING: CreditsNotice = { text: 'This sign-in did not stop a deletion. To keep another account, sign in with that one.' };
const CODE_OVER: CreditsNotice = { text: 'This code no longer works. Start again.', bad: true };
const NO_EMAIL: CreditsNotice = { text: 'This is not an email address.', bad: true, field: EMAIL };
const KEPT: CreditsNotice = { text: 'Your account will not be deleted.' };
/** After these the sign-in on its way is used up, or the session: the screen starts again and says why. */
const START_AGAIN: Partial<Record<BillingErrorCode, CreditsNotice | null>> = {
  link_expired: CODE_OVER, too_many_tries: CODE_OVER, signed_out: SIGNED_OUT,
  provider_off: { text: 'This way to sign in is switched off right now. Use another one or try again later.', bad: true },
  use_first_method: null,
  other_account: { text: 'That sign-in belongs to another account. Nothing was deleted.', bad: true },
  open_hold: { text: 'A scan is still running. Try again in a few minutes.', bad: true },
};
const RESEND_AFTER_MS = 60_000;
/** A request for deletion whose answer got lost may still be on its way for so long. */
const SETTLED_AFTER_MS = 2 * 60_000;

interface CreditsHandlers {
  openedGoogle(): void; sendEmail(event: Event): void; mailMe(): void; submitCode(event: Event): void; sendAgain(): void; startOver(): void;
  retry(): void; moreHistory(): void; signOut(everywhere: boolean): void; askDelete(): void; keep(): void; useAnother(): void;
}
declare global { interface Window { aiCredits: CreditsHandlers } }

let state: CreditsState = EMPTY_CREDITS;
let isOpen = false;
/** Goes up when the screen starts afresh, so that a late answer is not taken for a new one. */
let visit = 0;
/** What the user has asked for and the service has not answered yet. It goes on when the screen is left. */
let running: Promise<void> | null = null;
/** What there was to say about it while nobody was there to read it. */
let unread: CreditsNotice | null = null;
/** For a second mail. Only as long as the screen is open. */
let mailedTo = '';
let focusNext: { id: string; stay?: boolean } | null = null;
let clock: ReturnType<typeof setInterval> | null = null;
let draw = () => {};

export function creditsState(): Readonly<CreditsState> { return state; }

function show(change: Partial<CreditsState>, focus?: string): void {
  state = { ...state, ...change };
  if (focus) focusNext = { id: focus };
  if (state.step === 'code') clock ??= setInterval(tick, 1000); else stopClock();
  draw();
}
function stopClock(): void { if (clock !== null) clearInterval(clock); clock = null; }
function forget(): void { visit++; state = EMPTY_CREDITS; mailedTo = ''; focusNext = null; stopClock(); }
const isCode = (error: unknown, code: BillingErrorCode): error is BillingError => error instanceof BillingError && error.code === code;

/** Begins with whatever there is: a sign-in that waits for its code, an account, one that is about to be deleted, or none.
 * `toKeep`: the user wants to sign in to stop that deletion. */
async function load(notice: CreditsNotice | null = null, focus?: string, toKeep = false): Promise<void> {
  const here = ++visit;
  // The title is there at once, a field only later.
  const field = focus === TITLE ? undefined : focus;
  show({ ...EMPTY_CREDITS, notice }, focus && TITLE);
  let askedAt: number | null = null;
  try {
    if (running) await running;
    if (here !== visit) return;
    if (unread) { notice = unread; unread = null; show({ notice }); }
    if (hasLinkJustEnded()) notice ??= CODE_OVER;
    askedAt = deletionAskedAt();
    const link = pendingLink(), closing = closingAccount();
    // The code of an unanswered request is used up, or nobody knows. One that was asked for since is good.
    const isGood = link && (askedAt === null || link.expiresAt - LINK_LIFETIME_MS[link.provider] > askedAt);
    if (isGood && (link.purpose === 'sign_in' || hasBillingSession())) {
      const google = await reopenGoogleLink();
      if (here === visit) show({ step: 'code', link, google, notice }, field);
    } else if (hasBillingSession()) {
      const overview = await getAccount();
      if (here !== visit) return;
      if (askedAt !== null) {
        setLinkAside();
        const isSettled = Date.now() - askedAt >= SETTLED_AFTER_MS;
        if (isSettled) dropDeletionRequest();
        notice = isSettled ? NOT_DELETED : DELETION_UNCERTAIN;
      }
      show({ step: 'account', overview, notice }, field);
      await loadHistory();
    } else if (closing?.isCertain && !toKeep) show({ step: 'closing', deleteAfter: closing.on, notice });
    else {
      const offer = await getPublic();
      const google = offer.providers.includes('google') ? await startGoogleLink() : null;
      if (here === visit) show({ step: 'start', offer, google, notice: notice ?? (closing && !closing.isCertain ? MAY_BE_DELETED : null) }, field);
    }
  } catch (error) {
    if (here !== visit) return;
    // The session is forgotten by now, so this comes here once.
    if (isCode(error, 'signed_out')) await load(wordsFor(error), TITLE);
    else show({ step: 'unavailable', notice: askedAt === null ? notice : DELETION_UNCERTAIN });
  }
}
async function loadHistory(): Promise<void> {
  const here = visit, { lines, next } = state.history, hadFocus = document.activeElement?.id === MORE;
  show({ history: { lines, next, is: 'loading' } });
  try {
    const page = await getHistory(next ?? undefined);
    if (here !== visit) return;
    // The button is gone with the last page. The older lines are where it was, so the page stays there.
    if (hadFocus && !page.next) focusNext = { id: HISTORY_TITLE, stay: true };
    show({ history: { lines: [...lines, ...page.lines], next: page.next, is: 'ready' } });
  } catch (error) {
    if (here !== visit) return;
    if (isCode(error, 'signed_out')) await load(wordsFor(error), TITLE);
    else show({ history: { lines, next, is: 'failed' } });
  }
}
/** The user comes back to a balance that may have changed since. By the time of the answer they may have gone on to something else. */
async function checkBalance(): Promise<void> {
  const here = visit, before = JSON.stringify(state.overview), isStillThere = () => here === visit && !state.busy && state.step === 'account';
  try {
    const overview = await getAccount();
    if (isStillThere() && (JSON.stringify(overview) !== before || deletionAskedAt() !== null)) await load(null, TITLE);
  } catch (error) {
    if (isCode(error, 'signed_out')) { if (here === visit && !state.busy) await load(wordsFor(error), TITLE); }
    else if (isStillThere()) show({ ...EMPTY_CREDITS, step: 'unavailable' }, TITLE);
  }
}

/** A scan has ended while this screen is open. The numbers change where they are: the user may be reading, or about to press something. */
async function updateNumbers(): Promise<void> {
  const here = visit, isStillThere = () => here === visit && !state.busy && state.step === 'account';
  try {
    const overview = await getAccount();
    if (!isStillThere()) return;
    show({ overview });
    const page = await getHistory();
    if (!isStillThere() || state.history.is !== 'ready') return;
    const last = page.lines.at(-1)?.at ?? '', older = state.history.lines.filter(line => line.at < last);
    show({ history: { lines: [...page.lines, ...older], next: older.length ? state.history.next : page.next, is: 'ready' } });
  } catch { /* It is looked at again when the user comes back. */ }
}

function wordsFor(error: unknown, otherwise: CreditsNotice = DID_NOT_WORK): CreditsNotice | null {
  const { code, left, provider, deletionAsked } = error instanceof BillingError ? error : new BillingError('unavailable');
  if (code === 'code_wrong') return { text: 'This code is not right. Tries left: {0}', value: left, bad: true, field: CODE };
  if (code === 'email_invalid') return NO_EMAIL;
  if (code === 'use_first_method') return { text: provider === 'google' ? 'This account was made with Google. Use that to sign in.' : 'This account was made with an email code. Use that to sign in.', bad: true };
  if (code === 'signed_out' && deletionAsked) return MAY_BE_DELETED;
  return code in START_AGAIN ? START_AGAIN[code]! : otherwise;
}
/**
 * One thing that the user has asked for. A second press before its answer does nothing. `late` gives what to say about an answer to
 * somebody who has left the screen meanwhile and comes back.
 */
function act<T>(request: () => Promise<T>, done: (answer: T) => void, { otherwise, late }: { otherwise?: CreditsNotice; late?: (answer: T) => CreditsNotice | null } = {}): void {
  if (state.busy || running || !isOpen) return;
  const here = visit;
  show({ busy: true, notice: null });
  const mine: Promise<void> = request().then(
    answer => ({ next: () => done(answer), words: late?.(answer) ?? null }),
    error => ({ next: () => trouble(error, otherwise), words: wordsFor(error, otherwise) }),
  ).then(({ next, words }) => {
    // The vault has been locked since.
    if (running !== mine) return;
    running = null;
    if (here !== visit) { unread = words; return; }
    state = { ...state, busy: false };
    next();
  });
  running = mine;
}
function trouble(error: unknown, otherwise?: CreditsNotice): void {
  const notice = wordsFor(error, otherwise), code = error instanceof BillingError ? error.code : 'unavailable';
  if (code in START_AGAIN) { void load(notice, TITLE); return; }
  const wrong = notice?.field === CODE ? document.getElementById(CODE) as HTMLInputElement | null : null;
  if (wrong) wrong.value = '';
  show({ notice }, notice?.field ?? NOTICE);
}

function mail(address: () => Promise<string> | string, purpose: LinkPurpose, notice: CreditsNotice | null = null): void {
  act(async () => {
    const to = await address();
    try { await startEmailLink(to, purpose); return { to, isCertain: true }; }
    // The mail may have been sent. Then its code needs a field.
    catch (error) { if (isCode(error, 'unavailable')) return { to, isCertain: false }; throw error; }
  }, ({ to, isCertain }) => {
    mailedTo = to;
    show({ step: 'code', link: pendingLink(), google: null, mailUncertain: !isCertain,
      notice: isCertain ? notice : { text: 'No answer came. If a mail arrives, type its code here. If not, send a new code.', bad: true } }, CODE);
  });
}

const handlers: CreditsHandlers = {
  /** In the click on the link to Google. The link has to stay until the browser has followed it, so the screen changes after that. */
  openedGoogle() {
    if (!state.google) return;
    const here = visit;
    state.google.opened();
    setTimeout(() => { if (here === visit) show({ step: 'code', link: pendingLink(), notice: null }, CODE); });
  },
  sendEmail(event) {
    event.preventDefault();
    const address = (document.getElementById(EMAIL) as HTMLInputElement | null)?.value.trim() ?? '';
    if (/^[^\s@]+@[^\s@]+$/.test(address)) mail(() => address, 'sign_in');
    else show({ notice: NO_EMAIL }, EMAIL);
  },
  mailMe() { const address = state.overview?.account.email; if (address) mail(() => address, 'delete'); },
  submitCode(event) {
    event.preventDefault();
    const code = (document.getElementById(CODE) as HTMLInputElement | null)?.value.replace(/\s/g, '') ?? '';
    if (!/^\d{6}$/.test(code)) { show({ notice: { text: 'Enter all 6 digits.', bad: true, field: CODE } }, CODE); return; }
    if (state.link?.purpose !== 'delete') {
      const words = ({ deletionStopped, stillClosing }: { deletionStopped: boolean; stillClosing: boolean }) => deletionStopped ? KEPT : stillClosing ? STILL_CLOSING : null;
      act(() => completeLink(code), answer => void load(words(answer), TITLE), { late: words });
      return;
    }
    // Done, or without an answer: load() finds out how it stands, and says so.
    act(() => requestDeletion(code).catch(error => { if (!isCode(error, 'unavailable')) throw error; }), () => void load(null, TITLE));
  },
  sendAgain() {
    const again: CreditsNotice = { text: 'If a new mail could be sent, it arrives in a minute. If none comes, use the last code.' };
    if (!state.link) return;
    if (mailedTo) { const address = mailedTo; mail(() => address, state.link.purpose, again); }
    // After a lock the address is forgotten.
    else if (state.link.purpose === 'delete') mail(async () => (await getAccount()).account.email, 'delete', again);
    else if (!state.busy) { setLinkAside(); void load({ text: 'Type your email again to get a new code.' }, EMAIL); }
  },
  startOver() { if (state.busy) return; setLinkAside(); void load(null, TITLE); },
  retry() { void load(null, TITLE); },
  moreHistory() { if (state.step === 'account' && state.history.is !== 'loading') void loadHistory(); },
  signOut(everywhere) {
    if (everywhere) act(() => signOut(true), () => void load({ text: 'You are signed out on all devices.' }, TITLE),
      { otherwise: { text: 'No answer came. It is not certain that all devices are signed out. Try again.', bad: true }, late: () => ({ text: 'You are signed out on all devices.' }) });
    else if (!state.busy) { void signOut(false); void load({ text: 'You are signed out on this device.' }, TITLE); }
  },
  /** Asks again what is there to lose. That also finds out whether this session is still good for deleting anything. */
  askDelete() {
    if (!state.overview) return;
    act(async () => {
      try {
        const overview = await getAccount(), offer = await getPublic(), ways = overview.account.providers;
        return { overview, offer: { ...offer, providers: offer.providers.filter(way => ways.includes(way)) },
          google: offer.providers.includes('google') && ways.includes('google') ? await startGoogleLink('delete') : null };
      } catch (error) { if (isCode(error, 'unavailable')) return null; throw error; }
    }, found => { if (found) show({ step: 'delete', ...found }, DELETE_TITLE); else show({ ...EMPTY_CREDITS, step: 'unavailable' }, TITLE); });
  },
  /** A deletion ends every session. So "Keep my account" is mostly a new sign-in, which stops the deletion by itself. */
  keep() {
    if (state.overview) { act(keepAccount, () => void load(KEPT, TITLE), { late: () => KEPT }); return; }
    // Nothing is stopped before the sign-in: whoever turns back sees the day again.
    void load({ text: 'Sign in to keep your account.' }, TITLE, true);
  },
  useAnother() { if (!state.busy) void load(null, TITLE, true); },
};

function tick(): void {
  const { link, mailUncertain } = state;
  if (!link) return;
  const left = link.expiresAt - Date.now();
  if (left <= 0 && !state.busy) { dropLink(); void load(CODE_OVER, TITLE); return; }
  const seconds = Math.max(0, Math.ceil(left / 1000));
  const label = document.getElementById('credits-time-left'), again = document.getElementById('credits-resend');
  if (label) label.textContent = link.isExact ? tr('Time left: {0}', `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`) : tr('A code works for 10 minutes.');
  if (again) again.hidden = !mailUncertain && left > LINK_LIFETIME_MS.email - RESEND_AFTER_MS;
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
  const target = focusNext && document.getElementById(focusNext.id);
  // A new step begins at its top, also when the button for it was far down.
  if (target && !focusNext!.stay) window.scrollTo({ top: 0, behavior: 'instant' });
  target?.focus({ preventScroll: true });
  focusNext = null;
}
/** For a lock, and for "Delete all local data", which has emptied the vault. The service is not told. */
export function forgetCredits(): void { stopBillingRequests(); forget(); running = null; unread = null; }

export function bindAICreditsHandlers(redraw: () => void): void {
  draw = redraw;
  window.aiCredits = handlers;
  document.addEventListener('nutriai:lock-start', forgetCredits);
  // The vault could not be locked. The lock screen is still in front and tries again every second, so nothing is asked before the
  // user is back and presses the button.
  document.addEventListener('nutriai:lock-end', () => { if (isOpen && isVaultUnlocked()) show({ ...EMPTY_CREDITS, step: 'unavailable' }); });
  document.addEventListener('nutriai:billing-change', () => { if (isOpen && isBillingAvailable()) void load(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && isOpen && state.step === 'account' && !state.busy) void checkBalance(); });
  document.addEventListener('nutriai:credits-used', () => { if (isOpen) void updateNumbers(); });
}
