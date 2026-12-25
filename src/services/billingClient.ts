/**
 * The way to the credits service (billing_api/app_api.py says what it answers). It asks nothing by itself: only the screen about credits
 * and, from prompt 6 on, a scan that costs credits. The sign-in stays in the vault, and nothing in here keeps a copy of it.
 */
import { getLanguage } from '../i18n/index.ts';
import { fromBase64, isVaultUnlocked, privateStorage, toBase64 } from './privateStorage.ts';
import { getBillingConfig } from './streamlitFoodAnalysis.ts';

const SESSION_KEY = 'nutriai_billing_session';
const LINK_KEY = 'nutriai_billing_link';
const TIMEOUT_MS = 8000;
/** A code works for 10 minutes. With Google they begin when its page shows the code, and up to 10 minutes may go by before that. */
export const LINK_LIFETIME_MS = { google: 20 * 60_000, email: 10 * 60_000 } as const;
const PROVIDERS = ['google', 'email'] as const;
const PURPOSES = ['sign_in', 'delete'] as const;
const HISTORY_KINDS = ['food_scan', 'trial', 'grant', 'adjustment', 'expired'] as const;
const HISTORY_LINES = 30;
/** 32 random bytes, as the service writes them. */
const SECRET = /^[A-Za-z0-9_-]{43}$/;

export type BillingProvider = typeof PROVIDERS[number];
/** A code that is meant for deleting the account signs nobody in, and the other way round. */
export type LinkPurpose = typeof PURPOSES[number];
export interface BillingPublic { providers: BillingProvider[]; price: number; trialCredits: number }
export interface BillingAccount { email: string; providers: BillingProvider[]; createdAt: string; deleteAfter: string | null }
export interface BillingWallet { monthly: number; other: number; total: number; held: number; nextExpiry: { credits: number; at: string } | null }
export interface BillingOverview { account: BillingAccount; wallet: BillingWallet; price: number }
export interface HistoryLine { at: string; kind: typeof HISTORY_KINDS[number]; credits: number; returned: number; reason: string | null }
export interface PendingLink {
  provider: BillingProvider; purpose: LinkPurpose; expiresAt: number;
  /** Whether that is the end of the code itself. Not with Google (see above), and not after a second mail: over its limit the service
   * sends none and does not say so, and then the code before it ends when it did. */
  isExact: boolean;
}
/** `aside`: the user has gone back to the start. The secret still belongs to the last mail, in case there is no other one. */
interface KeptLink { api: string; secret: string; provider: BillingProvider; purpose: LinkPurpose; expiresAt: number; again?: boolean; aside?: boolean }

/** What the service refuses, by its own names. Everything else that goes wrong is 'unavailable'. */
const REFUSALS = ['code_wrong', 'link_expired', 'too_many_tries', 'use_first_method', 'email_invalid', 'provider_off', 'other_account', 'open_hold',
  'insufficient_credits', 'account_closing'] as const;
/** 'signed_out': the session is over. 'stopped': the vault was locked meanwhile. */
export type BillingErrorCode = typeof REFUSALS[number] | 'unavailable' | 'signed_out' | 'stopped';
export class BillingError extends Error {
  readonly code: BillingErrorCode;
  /** With 'code_wrong': how many tries are left. */
  readonly left?: number;
  /** With 'use_first_method': how the account was made. */
  readonly provider?: BillingProvider;
  /** With 'insufficient_credits'. */
  readonly balance?: number;
  /** With 'signed_out': the user had asked for the account to be deleted and got no answer. Deleting ends every session. */
  readonly deletionAsked?: boolean;
  constructor(code: BillingErrorCode, more: { left?: number; provider?: BillingProvider; balance?: number; deletionAsked?: boolean } = {}) {
    super(code); this.name = 'BillingError'; this.code = code; Object.assign(this, more);
  }
}

// ------------------------------------------------- reading answers: what does not fit is an error, not a guess

const unfit = () => new BillingError('unavailable');
function read<T>(value: unknown, fits: (value: any) => boolean): T { if (!fits(value)) throw unfit(); return value as T; }
const record = (value: unknown) => read<Record<string, unknown>>(value, item => !!item && typeof item === 'object' && !Array.isArray(item));
const count = (value: unknown, least = 0) => read<number>(value, item => Number.isSafeInteger(item) && item >= least && item <= 1_000_000_000);
const flag = (value: unknown) => read<boolean>(value, item => typeof item === 'boolean');
const text = (value: unknown, pattern: RegExp) => read<string>(value, item => typeof item === 'string' && pattern.test(item));
const time = (value: unknown) => read<string>(value, item => typeof item === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(item) && !Number.isNaN(Date.parse(item)));
const timeOrNull = (value: unknown) => value === null ? null : time(value);
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]) => read<T>(value, item => allowed.includes(item));
const list = (value: unknown, most: number) => read<unknown[]>(value, item => Array.isArray(item) && item.length <= most);
function providers(value: unknown): BillingProvider[] {
  const found = list(value, PROVIDERS.length).map(item => oneOf(item, PROVIDERS));
  if (new Set(found).size !== found.length) throw unfit();
  return found;
}
const price = (value: unknown) => count(record(value).foodScan, 1);
function readAccount(value: unknown): BillingAccount {
  const account = record(value), ways = providers(account.providers);
  if (!ways.length) throw unfit();
  return { email: text(account.email, /^(?=.{3,254}$)[^\s@]+@[^\s@]+$/), providers: ways, createdAt: time(account.createdAt), deleteAfter: timeOrNull(account.deleteAfter) };
}
function readWallet(value: unknown): BillingWallet {
  const wallet = record(value), next = wallet.nextExpiry === null ? null : record(wallet.nextExpiry);
  const monthly = count(wallet.monthly), other = count(wallet.other), total = count(wallet.total);
  if (total !== monthly + other) throw unfit();
  return { monthly, other, total, held: count(wallet.held), nextExpiry: next && { credits: count(next.credits, 1), at: time(next.at) } };
}
function readLine(value: unknown): HistoryLine {
  const line = record(value), credits = count(line.credits), returned = count(line.returned);
  if (returned > credits) throw unfit();
  return { at: time(line.at), kind: oneOf(line.kind, HISTORY_KINDS), credits, returned, reason: line.reason === null ? null : text(line.reason, /^[a-z_]{1,40}$/) };
}

// ------------------------------------------------- what the vault keeps

function kept(key: string): Record<string, unknown> {
  try { return record(JSON.parse(privateStorage.getItem(key) ?? '')); } catch { return {}; }
}
/** The token, when it belongs to the service that is announced now. */
function readSession(): string | null {
  if (!isVaultUnlocked()) return null;
  const { api, token } = kept(SESSION_KEY);
  return api === getBillingConfig()?.apiUrl && typeof token === 'string' && SECRET.test(token) ? token : null;
}
/** Not even its age is checked. */
function keptLink(): KeptLink | null {
  if (!isVaultUnlocked()) return null;
  const { api, secret, provider, purpose, expiresAt, again, aside } = kept(LINK_KEY);
  return api === getBillingConfig()?.apiUrl && typeof api === 'string' && typeof secret === 'string' && SECRET.test(secret) && PROVIDERS.includes(provider as BillingProvider)
    && PURPOSES.includes(purpose as LinkPurpose) && typeof expiresAt === 'number'
    ? { api, secret, provider: provider as BillingProvider, purpose: purpose as LinkPurpose, expiresAt, again: again === true, aside: aside === true } : null;
}
function readLink(): KeptLink | null {
  const link = keptLink(), now = Date.now();
  if (link && link.expiresAt > now && link.expiresAt <= now + LINK_LIFETIME_MS[link.provider]) return link;
  if (isVaultUnlocked()) privateStorage.forgetItem(LINK_KEY);
  return null;
}
function keepLink(link: Omit<KeptLink, 'api' | 'expiresAt'>): void {
  privateStorage.setItem(LINK_KEY, JSON.stringify({ api: getBillingConfig()?.apiUrl, ...link, expiresAt: Date.now() + LINK_LIFETIME_MS[link.provider] }));
}
export function hasBillingSession(): boolean { return readSession() !== null; }
/** Whether a deletion was asked for whose answer never came. */
export function isDeletionUncertain(): boolean { return hasBillingSession() && kept(SESSION_KEY).deletionAsked === true; }
function markDeletion(asked: boolean): void {
  const { api, token } = kept(SESSION_KEY);
  privateStorage.setItem(SESSION_KEY, JSON.stringify({ api, token, ...(asked ? { deletionAsked: true } : {}) }));
}
/** The sign-in that waits for its code, without its secret. */
export function pendingLink(): PendingLink | null {
  const link = readLink();
  return link && !link.aside ? { provider: link.provider, purpose: link.purpose, expiresAt: link.expiresAt, isExact: link.provider === 'email' && !link.again } : null;
}
/** Whether a sign-in has run out in the last hour while nobody looked. Forgets it. */
export function hasLinkJustEnded(): boolean {
  const link = keptLink(), over = link ? Date.now() - link.expiresAt : -1;
  if (over < 0) return false;
  privateStorage.forgetItem(LINK_KEY);
  return !link!.aside && over < 60 * 60_000;
}
export function dropLink(): void { privateStorage.removeItem(LINK_KEY); }
/** Back to the start. The next mail belongs to the same sign-in again. */
export function setLinkAside(): void {
  const link = readLink();
  if (link?.provider === 'email') privateStorage.setItem(LINK_KEY, JSON.stringify({ ...link, aside: true })); else dropLink();
}

// ------------------------------------------------- asking

const running = new Set<AbortController>();
const STOPPED = new BillingError('stopped');
/** Nobody knows what the service has done. */
const NO_ANSWER: BillingErrorCode[] = ['unavailable', 'stopped'];
/** For a lock, and for "Delete all local data". */
export function stopBillingRequests(): void { for (const request of running) request.abort(STOPPED); }

/** The JSON of an answer. With a session it is sent along, and forgotten when the service says that it is over. */
async function ask(path: string, { body, session }: { body?: object; session?: string } = {}): Promise<unknown> {
  const apiUrl = getBillingConfig()?.apiUrl;
  if (!isVaultUnlocked()) throw STOPPED;
  if (!apiUrl) throw unfit();
  const request = new AbortController();
  const timer = setTimeout(() => request.abort(), TIMEOUT_MS);
  running.add(request);
  let status: number, answer: unknown;
  try {
    const response = await fetch(`${apiUrl}/v1${path}`, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: request.signal,
      headers: { ...(session ? { Authorization: `Bearer ${session}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error',
    });
    status = response.status;
    answer = status === 204 ? null : await response.json();
  } catch { throw request.signal.reason === STOPPED ? STOPPED : unfit(); }
  finally { clearTimeout(timer); running.delete(request); }
  if (request.signal.reason === STOPPED) throw STOPPED;
  if (status >= 200 && status < 300) return answer;
  if (status === 401 && session) {
    const { token, deletionAsked } = kept(SESSION_KEY);
    // Only that one: somebody may have signed in again since.
    if (token === session) privateStorage.forgetItem(SESSION_KEY);
    // Without a session there is nothing that its code could delete.
    if (keptLink()?.purpose === 'delete') privateStorage.forgetItem(LINK_KEY);
    throw new BillingError('signed_out', { deletionAsked: token === session && deletionAsked === true });
  }
  const refusal = record(answer), code = oneOf(refusal.code, REFUSALS);
  throw new BillingError(code, { ...(code === 'code_wrong' ? { left: count(refusal.left) } : {}),
    ...(code === 'use_first_method' ? { provider: oneOf(refusal.provider, PROVIDERS) } : {}),
    ...(code === 'insufficient_credits' ? { balance: count(refusal.balance) } : {}) });
}
function askSignedIn(path: string, body?: object): Promise<unknown> {
  const session = readSession();
  if (session) return ask(path, { session, body });
  return Promise.reject(!isVaultUnlocked() ? STOPPED : getBillingConfig() ? new BillingError('signed_out') : unfit());
}

/** What the service offers to everybody. */
export async function getPublic(): Promise<BillingPublic> {
  const answer = record(await ask('/public'));
  return { providers: providers(answer.providers), price: price(answer.price), trialCredits: count(answer.trialCredits) };
}

// ------------------------------------------------- signing in

const urlSafe = (bytes: Uint8Array) => toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const newSecret = () => urlSafe(crypto.getRandomValues(new Uint8Array(32)));
/** What everybody may see of a secret. The service gives the session only to whoever has the secret itself. */
async function hashOf(secret: string): Promise<string> {
  const bytes = fromBase64(secret.replace(/-/g, '+').replace(/_/g, '/'));
  return urlSafe(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

/** `href` is for a real link and `opened` for its click: Safari opens a new tab only inside the click, so all the rest is done before. */
export interface GoogleLink { href: string; opened(): void }
async function googleLink(secret: string, purpose: LinkPurpose): Promise<GoogleLink> {
  const apiUrl = getBillingConfig()?.apiUrl;
  if (!apiUrl) throw unfit();
  return { href: `${apiUrl}/signin/google?link=${await hashOf(secret)}&lang=${getLanguage()}`, opened: () => keepLink({ secret, provider: 'google', purpose }) };
}
export function startGoogleLink(purpose: LinkPurpose = 'sign_in'): Promise<GoogleLink> { return googleLink(newSecret(), purpose); }
/** The page of the sign-in that waits for its code, once more. */
export async function reopenGoogleLink(): Promise<GoogleLink | null> {
  const link = readLink();
  return link?.provider === 'google' ? googleLink(link.secret, link.purpose) : null;
}
/** Has a code sent. A second one belongs to the same sign-in: when the service sends no more mails, it does not say so, and then the
 * code of the mail before it still works. */
export async function startEmailLink(email: string, purpose: LinkPurpose = 'sign_in'): Promise<void> {
  const link = readLink(), again = link?.provider === 'email' && link.purpose === purpose, secret = again ? link.secret : newSecret();
  const hash = await hashOf(secret);
  // Before asking: the mail may arrive although the answer does not.
  keepLink({ secret, provider: 'email', purpose, again });
  try { await ask('/links/email', { body: { link: hash, email: email.trim(), language: getLanguage() } }); }
  catch (error) {
    if (error instanceof BillingError && !NO_ANSWER.includes(error.code) && readLink()?.secret === secret) dropLink();
    throw error;
  }
}

/** Sends the code. Only after a wrong one, or without any answer, it is worth trying the same sign-in again. */
async function finishLink(purpose: LinkPurpose, code: string, send: (body: { secret: string; code: string }, api: string) => Promise<unknown>): Promise<Record<string, unknown>> {
  if (!isVaultUnlocked()) throw STOPPED;
  const link = readLink();
  if (link?.purpose !== purpose || link.aside) throw new BillingError('link_expired');
  try { return record(await send({ secret: link.secret, code }, link.api)); }
  catch (problem) {
    // The last try was wrong: what the service says to every further one is true already.
    const error = problem instanceof BillingError && problem.code === 'code_wrong' && problem.left === 0 ? new BillingError('too_many_tries') : problem;
    if (error instanceof BillingError && error.code !== 'code_wrong' && !NO_ANSWER.includes(error.code)) dropLink();
    throw error;
  }
}
/** Signs in. That also stops a deletion on its way. */
export async function completeLink(code: string): Promise<{ deletionStopped: boolean }> {
  let api = '';
  const answer = await finishLink('sign_in', code, (body, from) => { api = from; return ask('/links/complete', { body }); });
  const token = text(answer.session, SECRET);
  readAccount(answer.account); flag(answer.isNew); flag(answer.trialGranted);
  const deletionStopped = answer.deletionStopped === undefined ? false : flag(answer.deletionStopped);
  privateStorage.setItem(SESSION_KEY, JSON.stringify({ api, token }));
  dropLink();
  return { deletionStopped };
}

// ------------------------------------------------- signed in

export async function getAccount(): Promise<BillingOverview> {
  const answer = record(await askSignedIn('/me'));
  const overview = { account: readAccount(answer.account), wallet: readWallet(answer.wallet), price: price(answer.price) };
  // A deletion would have ended this session.
  if (isDeletionUncertain()) markDeletion(false);
  return overview;
}
/** `before` is the `next` of the page before. */
export async function getHistory(before?: string): Promise<{ lines: HistoryLine[]; next: string | null }> {
  const answer = record(await askSignedIn(`/history${before === undefined ? '' : `?before=${encodeURIComponent(before)}`}`));
  return { lines: list(answer.entries, HISTORY_LINES).map(readLine), next: answer.next === null ? null : text(answer.next, /^[!-~]{1,200}$/) };
}
/** Lets the scan server charge one scan. `jobId` is the number of the scan's request to it. */
export async function getScanToken(jobId: string): Promise<{ token: string; price: number; expiresAt: string }> {
  const answer = record(await askSignedIn('/scan-token', { jobId }));
  return { token: text(answer.token, /^[A-Za-z0-9._-]{1,1000}$/), price: count(answer.price, 1), expiresAt: time(answer.expiresAt) };
}
export async function signOut(everywhere: boolean): Promise<void> {
  if (everywhere) { await askSignedIn('/signout', { everywhere }); privateStorage.removeItem(SESSION_KEY); return; }
  const session = readSession();
  privateStorage.removeItem(SESSION_KEY);
  // Here it is over already. The service hears of it when it can.
  if (session) void ask('/signout', { session, body: { everywhere } }).catch(() => {});
}
/** Needs a new sign-in. Ends every session, this one too. Returns the day of the deletion. */
export async function requestDeletion(code: string): Promise<string> {
  const wasUncertain = isDeletionUncertain();
  const answer = await finishLink('delete', code, async body => {
    // Before asking: without an answer the user has to hear later that the account may go, also after a lock.
    if (hasBillingSession()) markDeletion(true);
    try { return await askSignedIn('/account/delete', body); }
    catch (error) {
      if (!(error instanceof BillingError) || NO_ANSWER.includes(error.code)) throw error;
      // Signed out: by an earlier try, or for another reason. This one has done nothing.
      if (error.code === 'signed_out') throw new BillingError('signed_out', { deletionAsked: wasUncertain });
      markDeletion(false);
      throw error;
    }
  });
  const deleteAfter = time(answer.deleteAfter);
  privateStorage.removeItem(SESSION_KEY); dropLink();
  return deleteAfter;
}
/** Whether there was a deletion to stop. */
export async function keepAccount(): Promise<boolean> { return flag(record(await askSignedIn('/account/keep', {})).deletionStopped); }
