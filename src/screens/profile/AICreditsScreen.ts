/**
 * The account for AI credits: signing in, the balance and its history, signing out and deleting the account. Only there while the
 * scan server announces credits. aiCreditsController.ts does the work.
 */
import { getLanguage, getLocale, tr, trHtml } from '../../i18n/index.ts';
import type { HistoryLine } from '../../services/billingClient.ts';
import { getBillingConfig } from '../../services/streamlitFoodAnalysis.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { renderSubjectPlate } from '../../components/Plate/platePages.ts';
import { isPlateLook } from '../../utils/look.ts';
import { CANNOT_LOAD, creditsState, type CreditsNotice, type CreditsState } from './aiCreditsController.ts';

type Overview = NonNullable<CreditsState['overview']>;
const CARD = 'bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-5 border border-outline-variant/30 shadow-ambient flex flex-col gap-3 min-w-0';
const TEXT = 'text-sm text-ui-muted leading-relaxed break-words';
const number = (value: number) => value.toLocaleString(getLocale());
const day = (time: string) => new Date(time).toLocaleDateString(getLocale(), { day: 'numeric', month: 'long', year: 'numeric' });
const moment = (time: string) => new Date(time).toLocaleString(getLocale(), { dateStyle: 'medium', timeStyle: 'short' });
const card = (...parts: string[]) => `<section class="${CARD}">${parts.join('')}</section>`;
const text = (key: string, ...values: unknown[]) => `<p class="${TEXT}">${trHtml(key, ...values)}</p>`;
const heading = (key: string, id = '') => `<h2 class="ui-section-title"${id ? ` id="${id}" tabindex="-1"` : ''}>${trHtml(key)}</h2>`;
/** `action` is one of ours, never a text from outside. */
const button = (id: string, label: string, action: string, busy: boolean, look = 'ui-secondary-button w-full') =>
  `<button type="button" id="${id}" class="${look}" onclick="window.aiCredits.${action}" ${busy ? 'disabled' : ''}>${label}</button>`;
const ELSEWHERE = '<span class="material-symbols-outlined" aria-hidden="true">open_in_new</span>';
const link = (id: string, href: string, label: string, look: string, more = '') =>
  `<a id="${id}" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" class="${look}" ${more}>${label}${ELSEWHERE}</a>`;
/** A real link, because Safari opens a new tab only for the click itself. While something else runs it leads nowhere: the page behind
 * it would show a code that the app has no secret for. The middle button of a mouse opens it too. */
const googleLink = (id: string, href: string, label: string, look: string, busy: boolean) => busy
  ? `<a id="${id}" role="link" aria-disabled="true" class="${look} opacity-50">${label}${ELSEWHERE}</a>`
  : link(id, href, label, look, 'onclick="window.aiCredits.openedGoogle()" onauxclick="event.button === 1 && window.aiCredits.openedGoogle()"');
const MAIN_LINK = 'ui-primary-button flex items-center justify-center gap-2';

function renderNotice(notice: CreditsNotice | null): string {
  if (!notice) return '';
  return `<div id="credits-notice" tabindex="-1" role="${notice.bad ? 'alert' : 'status'}" class="rounded-2xl p-4 border flex items-start gap-3 text-sm font-semibold leading-relaxed ${notice.bad
    ? 'border-error/30 bg-error/10 text-[color:var(--ui-error)]' : 'border-primary/30 bg-primary/10 text-ui-text'}"><span class="material-symbols-outlined text-[20px]" aria-hidden="true">${notice.bad ? 'error' : 'info'}</span><span class="min-w-0 break-words">${trHtml(notice.text, notice.value)}</span></div>`;
}
/** One field with its button. The draft stays when the app draws the screen again. */
function renderForm(id: string, action: string, field: { id: 'credits-code' | 'credits-email'; label: string; attributes: string }, submit: string, busy: boolean, look = 'ui-primary-button'): string {
  return `<form id="${id}" class="flex flex-col gap-3" data-preserve-draft novalidate onsubmit="window.aiCredits.${action}(event)">
    <label class="text-sm font-semibold text-ui-text" for="${field.id}">${trHtml(field.label)}</label>
    <input id="${field.id}" class="ui-field w-full px-4" ${field.attributes} ${creditsState().notice?.field === field.id ? 'aria-invalid="true" aria-describedby="credits-notice"' : ''}>
    <button type="submit" id="${id}-submit" class="${look}" ${busy ? 'disabled' : ''}>${trHtml(submit)}</button></form>`;
}

function renderStart({ offer, google, busy }: CreditsState): string {
  if (!offer) return '';
  const byMail = offer.providers.includes('email');
  return card(
    text('Scanning with AI uses credits. The food library, manual entry and everything offline stay free and need no account.'),
    offer.trialCredits > 0 && !isPlateLook() ? `<p class="text-sm font-semibold text-ui-text">${trHtml('New accounts get {0} trial credits.', number(offer.trialCredits))}</p>` : '',
    google ? googleLink('credits-google', google.href, trHtml('Sign in with Google'), MAIN_LINK, busy) : '',
    byMail ? renderForm('credits-email-form', 'sendEmail', { id: 'credits-email', label: google ? 'Or get a code by email' : 'Get a code by email', attributes: 'type="email" inputmode="email" autocomplete="email" maxlength="254"' }, 'Send the code', busy, google ? 'ui-secondary-button w-full' : 'ui-primary-button') : '',
    google || byMail ? '' : text('Signing in is not possible right now. Try again later.'),
  ) + card(heading('What the server keeps'), renderKept());
}
function renderKept(): string {
  return text('With an account, the server holds your email, the sign-in method and its ID, your credit balance, and for each scan the time, a random job number, the credits used and how it ended. That shows when you used AI, not what you ate. No photo, dish or body data is kept with it.')
    + link('credits-privacy', `${getBillingConfig()?.apiUrl}/privacy?lang=${getLanguage()}`, trHtml('Read all that is kept'), 'ui-text-button self-start');
}

function renderCode({ link: waiting, google, busy }: CreditsState): string {
  const isDelete = waiting?.purpose === 'delete';
  return card(
    heading(isDelete ? 'Delete the account' : 'Sign in'),
    waiting?.provider === 'google' ? text('Sign in on the page that opened. It shows a code. Type it here.')
      : text('If a mail could be sent, it arrives in a minute. Look in the spam folder too.') + text('At most 3 mails an hour go to one address.'),
    renderForm('credits-code-form', 'submitCode', { id: 'credits-code', label: 'Enter the 6-digit code', attributes: 'type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="12" style="letter-spacing:.3em"' },
      isDelete ? 'Delete my account' : 'Continue', busy, isDelete ? 'ui-secondary-button is-danger w-full' : 'ui-primary-button'),
    // aiCreditsController.ts fills in the time and shows the button, so that the screen is not drawn again every second.
    `<p id="credits-time-left" class="${TEXT}"></p>`,
    google ? googleLink('credits-reopen', google.href, trHtml('Open the page again'), 'ui-secondary-button w-full', busy)
      : `<button type="button" id="credits-resend" class="ui-secondary-button w-full" onclick="window.aiCredits.sendAgain()" hidden ${busy ? 'disabled' : ''}>${trHtml('Send a new code')}</button>`,
    button('credits-start-over', trHtml('Cancel'), 'startOver()', busy, 'ui-text-button self-center'),
  );
}

/** What happened, and the credits when the words do not say them. */
function describe({ kind, credits, returned, reason }: HistoryLine): [string, string] {
  if (kind === 'food_scan') {
    if (returned) return [tr(reason === 'not_started' ? 'Stopped before the AI started: {0} credits returned' : 'Something went wrong: {0} credits returned', number(returned)), ''];
    if (reason === null) return [tr('Food scan in progress: {0} credits on hold', number(credits)), ''];
    if (reason === 'choices') return [tr('Food scan: choices delivered'), `−${number(credits)}`];
    if (['system', 'not_started', 'stale', 'result_lost'].includes(reason)) return [tr('Food scan stopped. No credits could be returned.'), ''];
    return reason === 'user_cancel' ? [tr('Canceled by you: {0} credits used', number(credits)), ''] : [tr('Food scan'), `−${number(credits)}`];
  }
  if (kind === 'expired') return [tr('Expired: {0} credits', number(credits)), ''];
  return [tr(kind === 'trial' ? 'Trial credits' : kind === 'grant' ? 'Credits added' : 'Corrected by NutriAI'), `+${number(credits)}`];
}
function renderHistory({ history: { lines, next, is }, busy }: CreditsState): string {
  const rows = lines.map(line => {
    const [label, change] = describe(line);
    return `<li class="flex items-start justify-between gap-3 py-3 border-b border-outline-variant/20 last:border-b-0"><span class="min-w-0 break-words text-sm font-semibold text-ui-text">${escapeHtml(label)}<span class="block text-xs font-normal text-ui-muted mt-0.5">${escapeHtml(moment(line.at))}</span></span>${change ? `<span class="shrink-0 text-sm font-bold text-ui-text">${escapeHtml(change)}</span>` : ''}</li>`;
  }).join('');
  return card(
    heading('History', 'credits-history-title'),
    rows ? `<ul class="flex flex-col">${rows}</ul>` : is === 'ready' ? text('Nothing here yet.') : '',
    is === 'loading' ? `<p class="${TEXT}" role="status">${trHtml('Loading…')}</p>` : '',
    is === 'failed' ? `<p class="text-sm font-semibold text-[color:var(--ui-error)]" role="alert">${trHtml('The history cannot be loaded right now.')}</p>` : '',
    // It stays while older lines load, so that it keeps the focus.
    is === 'failed' || next ? button('credits-more', trHtml(is === 'failed' ? 'Try loading credits again' : 'Show older entries'), 'moreHistory()', busy) : '',
  );
}
const renderClosing = (deleteAfter: string, busy: boolean, isSignedIn: boolean) => card(
  `<p class="text-sm font-semibold text-ui-text leading-relaxed">${trHtml('Your account will be deleted on {0}. Sign in before then to keep it.', day(deleteAfter))}</p>`,
  button('credits-keep', trHtml('Keep my account'), 'keep()', busy, 'ui-primary-button'),
  isSignedIn ? '' : button('credits-another', trHtml('Use another account'), 'useAnother()', busy, 'ui-text-button self-center'));

const heldText = ({ wallet }: Overview) => wallet.held > 0 ? text('{0} more credits are set aside for a scan that is running.', number(wallet.held)) : '';
const expiryText = ({ wallet }: Overview) => wallet.nextExpiry ? `<p class="text-sm font-semibold text-ui-text">${trHtml('{0} credits expire on {1}', number(wallet.nextExpiry.credits), day(wallet.nextExpiry.at))}</p>` : '';
function renderBalance(overview: Overview): string {
  return card(
    heading('Balance'),
    `<p class="flex flex-wrap items-baseline gap-x-2 text-ui-text"><span id="credits-balance" class="min-w-0 break-words font-heading font-extrabold text-4xl leading-tight">${number(overview.wallet.total)}</span><span class="text-sm font-semibold text-ui-muted">${trHtml('credits')}</span></p>`,
    heldText(overview), expiryText(overview), text('One AI photo scan uses {0} credits.', number(overview.price)),
  );
}
/** The plate look: the balance, or what a new account gets, on a plate above the sheet. */
function renderPlate({ step, overview, offer }: CreditsState): string {
  if (step === 'account' && overview) {
    const { wallet, price } = overview;
    return renderSubjectPlate(number(wallet.total), tr('credits'), `<h2>${trHtml('Enough for {0} photo(s)', number(Math.floor(wallet.total / price)))}</h2>
      ${text('One AI photo scan uses {0} credits.', number(price))}${expiryText(overview)}${heldText(overview)}`, { id: 'credits-balance' });
  }
  return step === 'start' && offer && offer.trialCredits > 0 ? renderSubjectPlate(number(offer.trialCredits), tr('Trial credits'), `<h2>${trHtml('New accounts get {0} trial credits.', number(offer.trialCredits))}</h2>`) : '';
}

function renderAccount(state: CreditsState): string {
  if (!state.overview) return '';
  const { account } = state.overview, { busy } = state;
  return (account.deleteAfter ? renderClosing(account.deleteAfter, busy, true) : '') + (isPlateLook() ? '' : renderBalance(state.overview)) + renderHistory(state) + card(
    heading('Account'),
    `<p class="text-sm font-semibold text-ui-text break-all">${escapeHtml(account.email)}</p>`,
    text('Ways to sign in: {0}', account.providers.map(way => way === 'google' ? 'Google' : tr('email')).join(', ')),
    button('credits-sign-out', trHtml('Sign out on this device'), 'signOut(false)', busy),
    button('credits-sign-out-all', trHtml('Sign out everywhere'), 'signOut(true)', busy),
    account.deleteAfter ? '' : button('credits-delete', trHtml('Delete account'), 'askDelete()', busy, 'ui-text-button is-danger self-center'),
  ) + card(heading('What the server keeps'), renderKept());
}
function renderDelete({ overview, offer, google, busy }: CreditsState): string {
  if (!overview || !offer) return '';
  const { account, wallet } = overview, byMail = offer.providers.includes('email');
  return card(
    heading('Delete the account', 'credits-delete-title'),
    `<p class="text-sm font-semibold text-ui-text leading-relaxed">${trHtml('What you lose: {0} unused credits, your email and the ways to sign in.', number(wallet.total))}</p>`,
    text('The credit history stays under a random number, without your email.'),
    text('All devices are signed out right away. You have 7 days to change your mind: sign in again to keep the account.'),
    text('This deletes only the account for AI credits. It does not touch the diary and body data on this device. To delete those, use Data & Privacy.'),
    text(google || byMail ? 'Sign in again first, so that nobody else can delete it.' : 'Signing in is not possible right now. Try again later.'),
    google ? googleLink('credits-google', google.href, trHtml('Sign in with Google'), MAIN_LINK, busy) : '',
    byMail ? button('credits-mail-me', trHtml('Send a code to {0}', account.email), 'mailMe()', busy, google ? 'ui-secondary-button w-full' : 'ui-primary-button') : '',
    button('credits-start-over', trHtml('Cancel'), 'retry()', busy, 'ui-text-button self-center'),
  );
}

function renderStep(state: CreditsState): string {
  switch (state.step) {
    case 'loading': return card(`<p class="${TEXT}" role="status">${trHtml('Loading…')}</p>`);
    case 'unavailable': return card(`<p class="text-sm font-semibold text-ui-text leading-relaxed" role="alert">${trHtml(CANNOT_LOAD)}</p>`, button('credits-retry', trHtml('Try loading credits again'), 'retry()', false));
    case 'start': return renderStart(state);
    case 'code': return renderCode(state);
    case 'account': return renderAccount(state);
    case 'delete': return renderDelete(state);
    case 'closing': return state.deleteAfter ? renderClosing(state.deleteAfter, state.busy, false) : '';
  }
}

export function renderAICreditsScreen(): string {
  const state = creditsState();
  return `
    <div class="flex flex-col min-h-screen pb-16 bg-surface dark:bg-dark-surface transition-colors animate-fade-in">
      <header class="sticky top-0 z-40 bg-surface/90 dark:bg-dark-surface/90 backdrop-blur-md px-screen-gutter pt-4 pb-3 flex items-center gap-2 border-b border-outline-variant/20">
        <button type="button" onclick="window.goBackFromProfileSubpage()" aria-label="${trHtml('Back to Profile')}" class="ui-icon-button shrink-0"><span class="material-symbols-outlined" aria-hidden="true">arrow_back</span></button>
        <h1 id="credits-title" tabindex="-1" class="font-heading font-bold text-base text-on-surface dark:text-white">${trHtml('AI credits')}</h1>
      </header>
      ${isPlateLook() ? renderPlate(state) : ''}
      <main class="px-screen-gutter flex flex-col gap-4 pt-4" aria-busy="${state.busy || state.step === 'loading'}">
        ${renderNotice(state.notice)}
        ${renderStep(state)}
      </main>
    </div>
  `;
}
