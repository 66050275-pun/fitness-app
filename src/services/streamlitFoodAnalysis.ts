import { getLanguage } from '../i18n/index.ts';
import { registerFoodAnalysisBackend } from './foodAnalysisBackend.ts';
import type { FoodAnalysisRequest, FoodSelectionRequest, PaidUpload, ResumedScan } from './foodAnalysisBackend.ts';
import type { FoodAnalysisProgress } from '../types/index.ts';
import { normalizeFoodScanProgress } from '../utils/foodScanProgress.ts';
import { waitUnlessAborted } from '../utils/foodScanQueue.ts';
import { FOOD_EMBEDDING_MODEL_ID, fingerprintFoodPhoto } from './foodEmbedding.ts';
import { FOOD_LIBRARY_TOKEN, normalizeFoodAnalysisResult, normalizeFoodRecognitionChoices } from './aiFoodAnalysisAdapter.ts';

const CHANNEL = 'nutriai-food-analysis-v1';
/** The server takes one lookup per second. */
const LOOKUP_SPACING_MS = 1200;
/** The server answers a product search from memory. Past this the bridge itself is stuck. */
const SEARCH_TIMEOUT_MS = 8000;
/** The server gives up on its store after 4 s. Past this the bridge itself is stuck, so use the photo path. */
const LOOKUP_TIMEOUT_MS = 8000;
/** How long to wait for what a canceled scan has cost, and for what became of a lost one. */
const CREDITS_ANSWER_MS = 10_000;
interface PublicConfig {
  ready: boolean;
  provider: 'Maxplus';
  model: string | null;
  accessCodeRequired: boolean;
  notice: { en: string; th: string };
  version: string;
  /** Absent unless the server has the shared food library switched on. */
  foodLibrary?: { enabled: true; embeddingModel: string };
  /** Absent unless the server keeps the products an Open Food Facts search finds. */
  offLibrary?: OffLibraryConfig;
  /** Absent unless the owner has switched credits on. */
  billing?: BillingConfig;
}
interface OffLibraryConfig {
  enabled: true;
  /** When the copy that can be searched on the server was made. Absent while there is none. */
  copyDate?: string;
  /** Where people can ask for that data: one email address or one https address. */
  dataContact?: string;
}
export interface BillingConfig {
  /** 'optional': who is signed in pays with credits. 'required': every AI scan does. */
  mode: 'optional' | 'required';
  /** The credits service. The page's security policy allows this address and no other one like it. */
  apiUrl: string;
  protocol: 'credits-v1';
}
type BridgeAction = 'analyze' | 'confirm_food' | 'complete_nutrients' | 'lookup_food' | 'reject_cache_match';
type RequestOptions = Pick<FoodAnalysisRequest, 'language' | 'signal' | 'onProgress'>;
interface PendingRequest {
  action: BridgeAction;
  resolve: (result: unknown) => void;
  reject: (reason: Error) => void;
  signal: AbortSignal;
  abort: () => void;
  onProgress?: (progress: FoodAnalysisProgress) => void;
  lastProgress: number;
  /** Nobody waits any more, and no cancel is sent. */
  lose: () => void;
  /** Set for a scan with credits. */
  paid?: PaidUpload;
}
/** Abort with this reason when the page goes away: a scan with credits is not canceled by that, and everything else is. */
export const SCAN_LOST = new DOMException('Lost', 'AbortError');
/** The answer to a scan with credits, or to a pick of it, will not come this way any more. It can be asked for with resume(). */
export class ScanLostError extends Error { constructor() { super('The answer to this scan was lost.'); this.name = 'ScanLostError'; } }

const ERROR_KEYS: Readonly<Record<string, string>> = {
  service_not_configured: 'AI scanning is not available yet. You can enter nutrition manually.',
  configuration_invalid: 'The AI service needs setup. Please contact the app owner.',
  key_invalid: 'The AI service credentials need attention. Please contact the app owner.',
  key_rejected: 'Maxplus rejected the service credentials. Please contact the app owner.',
  billing_required: 'Maxplus credits or billing need attention. You can enter nutrition manually.',
  model_required: 'The app owner needs to select an image-capable Maxplus model.',
  model_or_image_rejected: 'Maxplus rejected the model or photo. An image-capable model is required.',
  provider_redirect: 'The AI service endpoint needs attention. Please contact the app owner.',
  provider_rate_limit: 'Maxplus is limiting requests. Wait before trying again.',
  provider_unavailable: 'Maxplus is unavailable. Retry later or enter nutrition manually.',
  provider_timeout: 'Maxplus took too long. Retry or enter nutrition manually.',
  response_invalid: 'The AI result could not be validated. Retry or enter nutrition manually.',
  output_incomplete: 'The AI result was incomplete. Retry or enter nutrition manually.',
  food_not_recognized: 'Food is unclear. Add a dish name and retry, or enter nutrition manually.',
  photo_invalid: 'The photo could not be processed. Choose another food photo.',
  access_denied: 'The AI access code is incorrect. Check it and try again.',
  consent_required: 'Confirm photo processing again before analysis.',
  session_rate_limit: 'Too many scan attempts. Wait before trying again.',
  daily_limit_reached: 'Today’s AI scan allowance has been reached. You can enter nutrition manually.',
  service_busy: 'The AI service is busy. Wait before trying again.',
  selection_expired: 'These food choices expired. Add a dish name and analyze the photo again.',
  insufficient_credits: 'Not enough credits for an AI scan. You can still enter it yourself, free.',
  account_required: 'Link an account to scan with AI.',
  billing_unavailable: 'The credit system does not answer, so nothing was sent to the AI and no credits were used.',
  // From the app itself: without a record a lost connection could cost the credits and the result.
  scan_not_saved: 'Nothing can be saved on this device right now, so nothing was sent to the AI and no credits were used.',
};

export class FoodAnalysisServiceError extends Error {
  constructor(readonly code: string) {
    super(ERROR_KEYS[code] ?? 'Food analysis failed. Retry or enter the meal manually.');
    this.name = 'FoodAnalysisServiceError';
  }
}

let config: PublicConfig | null = null;
let frame: string | null = null;
let configurationSignature = '';
let accessCode = '';
let initialized = false;
let bridgeWindow: Window | null = null;
let bridgeOrigin = '';
let lastLookup = -Infinity;
const pending = new Map<string, PendingRequest>();
let search: { id: string; end: (answer: unknown) => void } | null = null;
let resume: { id: string; end: (answer: ResumedScan) => void } | null = null;
/** Canceled scans whose cost the server has not told yet. */
const cancels = new Map<string, (creditsUsed: number | null) => void>();
/** The server's name of this browser session. Another one does not know what the one before was working on. */
let session: string | null = null;

export function isFoodAnalysisAccessCodeRequired(): boolean { return config?.ready === true && config.accessCodeRequired; }
export function setFoodAnalysisAccessCode(value: string): void { accessCode = value.slice(0, 256); }
export function getFoodAnalysisAccessCode(): string { return accessCode; }
export function clearFoodAnalysisAccessCode(): void { accessCode = ''; }

function post(message: Record<string, unknown>): void {
  bridgeWindow?.postMessage({ channel: CHANNEL, frame, ...message }, bridgeOrigin);
}

function locateBridge(): boolean {
  try {
    const element = window.parent.document.querySelector<HTMLIFrameElement>('iframe[title*="nutriai_food_bridge"]');
    if (!element?.contentWindow || !element.src) return false;
    const url = new URL(element.src, window.parent.location.href);
    if (!['https:', 'http:'].includes(url.protocol)) return false;
    bridgeWindow = element.contentWindow; bridgeOrigin = url.origin;
    return true;
  } catch { return false; }
}
function release(id: string, item: PendingRequest): void {
  pending.delete(id); item.signal.removeEventListener('abort', item.abort);
}
/** An unusable library entry only switches the library off; photo analysis stays available. */
function normalizeFoodLibrary(value: unknown): PublicConfig['foodLibrary'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  return raw.enabled === true && typeof raw.embeddingModel === 'string' && /^[A-Za-z0-9@._:/-]{1,160}$/.test(raw.embeddingModel)
    ? { enabled: true, embeddingModel: raw.embeddingModel } : undefined;
}
function normalizeOffLibrary(value: unknown): OffLibraryConfig | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { enabled, copyDate, dataContact } = value as Record<string, unknown>;
  if (enabled !== true) return undefined;
  return { enabled,
    ...(typeof copyDate === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(copyDate) && !Number.isNaN(Date.parse(copyDate)) ? { copyDate } : {}),
    ...(typeof dataContact === 'string' && dataContact.length <= 254 && /^(?:[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+|https:\/\/[^\s"'<>\\]+)$/.test(dataContact)
      ? { dataContact } : {}) };
}
function normalizeBilling(value: unknown): BillingConfig | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { mode, apiUrl, protocol } = value as Record<string, unknown>;
  if ((mode !== 'optional' && mode !== 'required') || protocol !== 'credits-v1' || typeof apiUrl !== 'string') return undefined;
  try {
    // An origin and nothing after it.
    const { protocol: scheme, origin } = new URL(apiUrl);
    return scheme === 'https:' && origin === apiUrl ? { mode, apiUrl, protocol } : undefined;
  } catch { return undefined; }
}
function normalizeConfig(value: unknown): PublicConfig | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const notice = raw.notice as Record<string, unknown> | undefined;
  if (typeof raw.ready !== 'boolean' || raw.provider !== 'Maxplus' || typeof raw.accessCodeRequired !== 'boolean'
    || typeof raw.version !== 'string' || !/^[a-f0-9]{24}$/.test(raw.version)
    || !notice || typeof notice.en !== 'string' || typeof notice.th !== 'string'
    || notice.en.length > 5000 || notice.th.length > 5000
    || (raw.ready && (typeof raw.model !== 'string' || !/^[A-Za-z0-9._:/-]{1,100}$/.test(raw.model)))) return null;
  const foodLibrary = normalizeFoodLibrary(raw.foodLibrary);
  const offLibrary = normalizeOffLibrary(raw.offLibrary);
  const billing = normalizeBilling(raw.billing);
  return { ready: raw.ready, provider: 'Maxplus', model: typeof raw.model === 'string' ? raw.model : null,
    accessCodeRequired: raw.accessCodeRequired, notice: { en: notice.en, th: notice.th }, version: raw.version,
    ...(foodLibrary ? { foodLibrary } : {}), ...(offLibrary ? { offLibrary } : {}), ...(billing ? { billing } : {}) };
}

function requestAnalysis(action: BridgeAction, payload: Record<string, unknown>,
  { language, signal, onProgress }: RequestOptions, selectedConfig = config, selectedFrame = frame, paid?: PaidUpload): Promise<unknown> {
  if (!selectedConfig?.ready || !selectedFrame) return Promise.reject(new FoodAnalysisServiceError('service_not_configured'));
  if (signal.aborted || frame !== selectedFrame || config?.version !== selectedConfig.version)
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  const id = paid?.jobId ?? crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const lose = () => { release(id, item); reject(new ScanLostError()); };
    const item: PendingRequest = { action, resolve, reject, signal, onProgress, lastProgress: 0, lose, paid, abort: () => {
      if (paid && signal.reason === SCAN_LOST) { lose(); return; }
      release(id, item); post({ type: 'cancel', id }); reject(new DOMException('Aborted', 'AbortError'));
    } };
    signal.addEventListener('abort', item.abort, { once: true }); pending.set(id, item);
    post({ type: 'request', id, action, payload: {
      ...payload, language, consent: true, configVersion: selectedConfig.version,
      accessCode: selectedConfig.accessCodeRequired ? accessCode : '',
      ...(paid ? { billing: { token: paid.token, resumeKey: paid.resumeKey } } : {})
    } });
    paid?.onSent();
  });
}

/** The matching meal or choices, or null for a miss. A failed lookup is a miss: only a cancelled or refused scan throws. */
async function findInLibrary(vector: number[], { language, signal, onProgress }: RequestOptions,
  selectedConfig: PublicConfig, selectedFrame: string): Promise<{ found: unknown; hasFailed?: boolean; vectorRefused?: boolean }> {
  await waitUnlessAborted(LOOKUP_SPACING_MS - (performance.now() - lastLookup), signal);
  lastLookup = performance.now();
  const lookup = new AbortController();
  const stop = () => lookup.abort();
  signal.addEventListener('abort', stop, { once: true });
  const timer = window.setTimeout(stop, LOOKUP_TIMEOUT_MS);
  try {
    const found = await requestAnalysis('lookup_food', { vector, embeddingModel: FOOD_EMBEDDING_MODEL_ID },
      { language, signal: lookup.signal, onProgress }, selectedConfig, selectedFrame) as { kind?: unknown } | null;
    if (found?.kind === 'food_library_miss') return { found: null };
    // A stored meal the app cannot read is a library problem, so it must not end the scan either.
    if (!normalizeFoodRecognitionChoices(found)) normalizeFoodAnalysisResult(found);
    return { found };
  } catch (error) {
    const timedOut = lookup.signal.aborted && !signal.aborted;
    if (!timedOut && error instanceof DOMException && error.name === 'AbortError') throw error;
    // The server would refuse the photo for the same reason, so it stays on the phone and the user sees why.
    if (error instanceof FoodAnalysisServiceError && ['access_denied', 'consent_required'].includes(error.code)) throw error;
    // The cancelled lookup must leave the server's single job slot before the photo is sent.
    if (timedOut) await waitUnlessAborted(750, signal);
    return { found: null, hasFailed: true, vectorRefused: error instanceof FoodAnalysisServiceError && error.code === 'request_invalid' };
  } finally {
    window.clearTimeout(timer); signal.removeEventListener('abort', stop);
  }
}

async function analyze(request: FoodAnalysisRequest): Promise<unknown> {
  const { photo, signal, onProgress } = request;
  const selectedConfig = config;
  const selectedFrame = frame;
  if (!selectedConfig?.ready || !selectedFrame) throw new FoodAnalysisServiceError('service_not_configured');
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  for (const image of [photo, request.sidePhoto])
    if (image && (image.type !== 'image/jpeg' || image.size > 4 * 1024 * 1024)) throw new FoodAnalysisServiceError('photo_invalid');
  const library = selectedConfig.foodLibrary;
  if (!library) return uploadPhoto(request, {}, selectedConfig, selectedFrame, false);
  // A hint tells the AI something the library cannot know. Without the AI the library is still worth a look.
  if (request.skipLibrary || (request.dishHint?.trim() && !request.libraryOnly)) return uploadPhoto(request, { skipCache: true }, selectedConfig, selectedFrame, false);

  const report = (percent: number, stage: FoodAnalysisProgress['stage'], downloadPercent?: number) => {
    try {
      onProgress?.({ percent, stage, completedBatches: 0, totalBatches: 6, ...(downloadPercent === undefined ? {} : { downloadPercent }) });
    } catch { /* A view callback cannot fail the analysis request. */ }
  };
  let reading = true;
  const vector = library.embeddingModel !== FOOD_EMBEDDING_MODEL_ID ? null
    : await fingerprintFoodPhoto(photo, { enabled: request.recogniseOnDevice !== false, signal, onProgress: progress => {
      // A slow download goes on in the background; it no longer describes this scan.
      if (!reading) return;
      if (progress.phase === 'downloading') report(10, 'downloading', Math.max(0, Math.min(100, Math.round(progress.percent))));
      else report(11, 'fingerprint');
    } });
  reading = false;
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  report(12, 'matching');
  // Without a fingerprint the server makes one from the photo and looks it up before any AI work.
  if (!vector) return uploadPhoto(request, {}, selectedConfig, selectedFrame, true);
  const { found, hasFailed, vectorRefused } = await findInLibrary(vector, request, selectedConfig, selectedFrame);
  if (found) return found;
  report(14, 'meal');
  // With a fingerprint the server does not look in the library again.
  const serverLooks = vectorRefused || (hasFailed && request.costsCredits === true);
  return uploadPhoto(request, serverLooks ? {} : { clientVector: vector, embeddingModel: FOOD_EMBEDDING_MODEL_ID }, selectedConfig, selectedFrame, !!serverLooks);
}

async function encodePhoto(photo: Blob, signal: AbortSignal): Promise<string> {
  const bytes = new Uint8Array(await photo.arrayBuffer());
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 32768)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  return btoa(binary);
}

/** `libraryIsOpen`: the server can still find this photo in the library, because the phone could not ask with a fingerprint. */
async function uploadPhoto({ photo, sidePhoto, maySendSidePhoto, language, signal, onProgress, dishHint, beforePhotoUpload, libraryOnly }: FoodAnalysisRequest,
  libraryFields: Record<string, unknown>, selectedConfig: PublicConfig, selectedFrame: string, libraryIsOpen: boolean): Promise<unknown> {
  if (libraryOnly && !libraryIsOpen) return { kind: 'food_library_miss' };
  const pass = await beforePhotoUpload?.(libraryIsOpen);
  const paid = pass && 'jobId' in pass ? pass : undefined, onlyLooks = libraryOnly || (pass && 'libraryOnly' in pass);
  if (onlyLooks && !libraryIsOpen) return { kind: 'food_library_miss' };
  const encoded = await encodePhoto(photo, signal);
  const side = sidePhoto && maySendSidePhoto?.() !== false ? { sidePhoto: await encodePhoto(sidePhoto, signal) } : {};
  if (signal.aborted || frame !== selectedFrame || config?.version !== selectedConfig.version)
    throw new DOMException('Aborted', 'AbortError');
  if (onlyLooks) return requestAnalysis('analyze', { photo: encoded, dishHint: '', libraryOnly: true }, { language, signal, onProgress }, selectedConfig, selectedFrame);
  return requestAnalysis('analyze', { photo: encoded, ...side, dishHint: (dishHint ?? '').slice(0, 160), ...libraryFields },
    { language, signal, onProgress }, selectedConfig, selectedFrame, paid);
}

function confirmSelection(request: FoodSelectionRequest): Promise<unknown> {
  return requestAnalysis('confirm_food', { selectionToken: request.selectionToken, candidateId: request.candidateId }, request);
}

function completeNutrients(token: string, options: RequestOptions): Promise<unknown> {
  return requestAnalysis('complete_nutrients', { resultToken: token }, options);
}

async function rejectMatch(token: string, options: RequestOptions): Promise<void> {
  if (FOOD_LIBRARY_TOKEN.test(token)) await requestAnalysis('reject_cache_match', { cacheToken: token }, options);
}

/** Whether there are credits at all: the one question that screens ask. Never without a scan server, as in the Android app. */
export function isBillingAvailable(): boolean { return !!config?.billing; }
export function getBillingConfig(): BillingConfig | null { return config?.billing ?? null; }

// ------------------------------------------------- scans with credits

const isScanId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(value);
const isCredits = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= 1_000_000_000;

function readResumed(message: Record<string, unknown>): ResumedScan {
  if (message.kind !== 'result' || !message.result || typeof message.result !== 'object') return { kind: 'unknown' };
  const { kind, code, creditsReturned } = message.result as Record<string, unknown>;
  if (kind === 'scan_running') return { kind };
  if (kind === 'scan_failed') return { kind, code: typeof code === 'string' ? code : 'service_error' };
  if (kind === 'scan_gone') return isCredits(creditsReturned) ? { kind, creditsReturned } : { kind: 'unknown' };
  return { kind: 'answer', result: message.result };
}
function endResume(answer: ResumedScan): void { const ended = resume; resume = null; ended?.end(answer); }
function resumeScan(jobId: string, resumeKey: string): Promise<ResumedScan> {
  endResume({ kind: 'unknown' });
  if (!config?.billing || !frame) return Promise.resolve({ kind: 'unknown' });
  const id = crypto.randomUUID();
  return new Promise(resolve => {
    const timer = window.setTimeout(() => { if (resume?.id === id) endResume({ kind: 'unknown' }); }, CREDITS_ANSWER_MS);
    resume = { id, end: answer => { window.clearTimeout(timer); resolve(answer); } };
    post({ type: 'request', id, action: 'resume_scan', payload: { jobId, resumeKey } });
  });
}
function scanReceived(jobId: string): void {
  if (config?.billing && frame) post({ type: 'request', id: crypto.randomUUID(), action: 'scan_received', payload: { jobId } });
}
function cancelScan(jobId: string): Promise<number | null> {
  return new Promise(resolve => {
    const timer = window.setTimeout(() => cancels.get(jobId)?.(null), CREDITS_ANSWER_MS);
    cancels.set(jobId, creditsUsed => { cancels.delete(jobId); window.clearTimeout(timer); resolve(creditsUsed); });
    const item = pending.get(jobId);
    if (item) item.abort(); else post({ type: 'cancel', id: jobId });
  });
}
/** The page goes on, but not with these answers. Only a scan with credits can be asked for again. */
function losePending(): void { for (const item of pending.values()) if (item.paid) item.lose(); else item.abort(); }
/** The bridge has given up on these three as well (streamlit_component/index.html). */
function loseSession(): void {
  for (const item of pending.values()) if (item.paid) item.lose(); else if (item.action === 'confirm_food' || item.action === 'complete_nutrients') item.abort();
}
/** Everything ends here, for example with a lock. A scan with credits goes on at the server. */
function endAll(): void {
  accessCode = ''; endSearch(null); endResume({ kind: 'unknown' });
  for (const end of cancels.values()) end(null);
  losePending();
}

export function isOffLibraryOn(): boolean { return !!config?.offLibrary; }
/** When our copy of Open Food Facts was made, or null while the server has none to search. */
export function offCopyDate(): string | null { return config?.offLibrary?.copyDate ?? null; }
export function offDataContact(): string | null { return config?.offLibrary?.dataContact ?? null; }

function endSearch(answer: unknown): void {
  const ended = search; search = null; ended?.end(answer);
}

/** Searches our own copy of Open Food Facts. Runs next to a scan, and a new search ends the one before it.
 * Gives the server's answer, 'busy' when it wants a moment first, or null when there is none. */
export function searchOffCopy(query: string): Promise<unknown> {
  endSearch(null);
  if (!offCopyDate() || !frame || query.length < 2) return Promise.resolve(null);
  const id = crypto.randomUUID();
  return new Promise(resolve => {
    const timer = window.setTimeout(() => { if (search?.id === id) endSearch(null); }, SEARCH_TIMEOUT_MS);
    search = { id, end: answer => { window.clearTimeout(timer); resolve(answer); } };
    post({ type: 'request', id, action: 'search_products', payload: { query: query.slice(0, 120) } });
  });
}

/** Tells the server which products a search found, by barcode only. No answer is awaited; if a scan is using the
 * bridge this is dropped, and the next search sends again. */
export function rememberOffProducts(barcodes: readonly string[]): void {
  const valid = [...new Set(barcodes)].filter(code => /^(?:\d{8}|\d{12,14})$/.test(code)).slice(0, 15);
  if (!valid.length || !config?.offLibrary || !frame || pending.size) return;
  post({ type: 'request', id: crypto.randomUUID(), action: 'remember_off_products', payload: { barcodes: valid } });
}

function discardSelection(token: string): void {
  if (/^[a-zA-Z0-9-]{1,80}$/.test(token)) post({ type: 'cancel', id: token });
}

/** The small Streamlit wrapper handshakes and forwards only this RPC; ordinary catalog requests remain untouched. */
export function initializeStreamlitFoodAnalysis(): void {
  if (initialized || window.parent === window) return;
  initialized = true;
  window.addEventListener('message', event => {
    if (event.source !== bridgeWindow || event.origin !== bridgeOrigin || !event.data || typeof event.data !== 'object') return;
    const message = event.data as Record<string, unknown>;
    if (message.channel !== CHANNEL || typeof message.frame !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(message.frame)) return;
    if (message.type === 'config') {
      const next = normalizeConfig(message.config);
      if (!next) return;
      // A new session at the server, after a lost connection for example, knows nothing of what was asked before.
      const before = session;
      session = isScanId(message.session) ? message.session : null;
      if (before && session && session !== before && next.billing && message.frame === frame) loseSession();
      // The Open Food Facts library has nothing to do with scans: a change of it must not end one, or its consent.
      const signature = `${message.frame}:${JSON.stringify({ ...next, offLibrary: undefined })}`;
      const offLibraryChanged = JSON.stringify(next.offLibrary) !== JSON.stringify(config?.offLibrary);
      if (signature === configurationSignature) {
        config = next;
        if (offLibraryChanged) document.dispatchEvent(new Event('nutriai:off-library-change'));
        return;
      }
      losePending();
      endSearch(null); endResume({ kind: 'unknown' });
      const billingChanged = JSON.stringify(next.billing) !== JSON.stringify(config?.billing);
      config = next; frame = message.frame; configurationSignature = signature; accessCode = '';
      registerFoodAnalysisBackend(next.ready ? { label: next.model ? `Maxplus · ${next.model}` : 'Maxplus',
        photoProcessingNotice: next.notice, analyze, confirmSelection, discardSelection, completeNutrients,
        ...(next.foodLibrary ? { library: { rejectMatch } } : {}),
        ...(next.billing ? { paid: { resume: resumeScan, received: scanReceived, cancel: cancelScan, lose: (jobId: string) => pending.get(jobId)?.lose() } } : {}) } : null);
      document.dispatchEvent(new Event('nutriai:food-backend-change'));
      if (billingChanged) document.dispatchEvent(new Event('nutriai:billing-change'));
      if (offLibraryChanged) document.dispatchEvent(new Event('nutriai:off-library-change'));
      return;
    }
    if (message.frame !== frame || message.type !== 'response' || typeof message.id !== 'string') return;
    if (message.id === search?.id) {
      endSearch(message.kind === 'result' ? message.result : message.code === 'session_rate_limit' ? 'busy' : null);
      return;
    }
    if (message.id === resume?.id) { endResume(readResumed(message)); return; }
    if (message.kind === 'cancelled') { cancels.get(message.id)?.(isCredits(message.creditsUsed) ? message.creditsUsed : null); return; }
    const item = pending.get(message.id); if (!item) return;
    if (message.kind === 'progress') {
      const credits = message.credits as { charged?: unknown; started?: unknown } | undefined;
      if (item.paid && credits?.started === true && isCredits(credits.charged)) item.paid.onCharged(credits.charged);
      const progress = normalizeFoodScanProgress(message.progress);
      if (progress && !item.signal.aborted && progress.percent >= item.lastProgress) {
        item.lastProgress = progress.percent;
        try { item.onProgress?.(progress); } catch { /* A view callback cannot fail the analysis request. */ }
      }
      return;
    }
    release(message.id, item);
    if (message.kind === 'result') item.resolve(message.result);
    else item.reject(new FoodAnalysisServiceError(typeof message.code === 'string' ? message.code : 'service_error'));
  });
  document.addEventListener('nutriai:lock-start', endAll);
  window.addEventListener('pagehide', endAll);
  // The backend sidecar is mounted alongside the original st.iframe. Only its public handshake is retried.
  // The app itself never moves to a component asset origin, so existing encrypted IndexedDB stays accessible.
  let attempts = 0;
  const hello = () => { if (locateBridge()) post({ type: 'hello', language: getLanguage() }); };
  hello();
  const handshake = window.setInterval(() => {
    if (config || ++attempts >= 120) { window.clearInterval(handshake); return; }
    hello();
  }, 500);
}
