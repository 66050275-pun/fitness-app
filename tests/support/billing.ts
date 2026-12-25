/** A page around the app with a real vault, a scan server that announces credits, and a credits service that a test scripts. Test-only. */
import { indexedDB } from 'fake-indexeddb';
import './app-modules.ts';

export const API = 'https://billing.example';
export const TOKEN = 'S'.repeat(43);
export const PIN = '135792';
export const EMAIL = 'synthetic@example.test';

const listeners = new Map<string, ((event: unknown) => void)[]>();
const listen = (type: string, listener: (event: unknown) => void) => listeners.set(type, [...(listeners.get(type) ?? []), listener]);
export const emit = (type: string, event: unknown = {}) => { for (const listener of listeners.get(type) ?? []) listener(event); };

/** What a screen looks up by id: only what a test puts here. */
export const elements = new Map<string, Record<string, unknown>>();
const classList = { add() {}, remove() {}, toggle() {} };
/** The frame between the app and the scan server. A test can listen to it. */
export const bridgeWindow = { postMessage(_message: Record<string, unknown>) {} };
const parent = { location: { href: 'https://app.example/' }, document: { querySelector: () => ({ contentWindow: bridgeWindow, src: 'https://bridge.example/' }) } };
export const plain = new Map<string, string>();
/** Where the page was scrolled to. */
export const scrolled: number[] = [];
Object.assign(globalThis, {
  indexedDB,
  window: Object.assign(globalThis, { parent, addEventListener: listen, removeEventListener() {}, scrollTo: ({ top }: { top: number }) => { scrolled.push(top); }, matchMedia: () => ({ matches: false, addEventListener() {} }) }),
  document: { activeElement: null, hidden: false, documentElement: { classList, style: { setProperty() {} } }, body: { classList }, addEventListener: listen, removeEventListener() {},
    dispatchEvent: (event: Event) => emit(event.type, event), querySelector: () => null, querySelectorAll: () => [], getElementById: (id: string) => elements.get(id) ?? null },
});
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => plain.get(key) ?? null, setItem: (key: string, value: string) => { plain.set(key, value); },
  removeItem: (key: string) => { plain.delete(key); }, key: () => null, length: 0, clear: () => plain.clear() } });

const bridge = await import('../../src/services/streamlitFoodAnalysis.ts');
bridge.initializeStreamlitFoodAnalysis();
export const CONFIG = { ready: true, provider: 'Maxplus', model: 'vision-1', accessCodeRequired: false, notice: { en: 'a', th: 'b' }, version: 'a'.repeat(24) };
export const BILLING = { mode: 'optional', apiUrl: API, protocol: 'credits-v1' };
export const toApp = (message: object) => emit('message', { source: bridgeWindow, origin: 'https://bridge.example', data: { channel: 'nutriai-food-analysis-v1', frame: 'frame-1', ...message } });
/** The scan server's public settings, as the bridge passes them on. */
export const announce = (billing?: unknown, more: object = {}, session?: string) => toApp({ type: 'config', ...(session ? { session } : {}),
  config: { ...CONFIG, ...more, ...(billing === undefined ? {} : { billing }) } });
// Without an answer the app asks for a minute, and Node waits for that.
announce();

export interface Asked { path: string; method: string; body: Record<string, unknown> | null; options: RequestInit & { headers: Record<string, string> } }
type Reply = { status?: number; body?: unknown } | 'silence' | 'offline' | Promise<{ status?: number; body?: unknown }>;
export const service = { asked: [] as Asked[], aborted: 0, answer: (_request: Asked): Reply => 'offline' };
Object.defineProperty(globalThis, 'fetch', { configurable: true, value: async (address: string, options: Asked['options']) => {
  const url = new URL(address);
  if (url.origin !== API) throw new Error(`A request went to ${url.origin}`);
  const asked = { path: url.pathname + url.search, method: options.method ?? 'GET', body: options.body ? JSON.parse(String(options.body)) : null, options };
  service.asked.push(asked);
  const signal = options.signal!;
  const stopped = new Promise<never>((_, reject) => {
    const stop = () => { service.aborted++; reject(new DOMException('Aborted', 'AbortError')); };
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
  });
  stopped.catch(() => {});
  const reply = service.answer(asked);
  if (reply === 'offline') throw new TypeError('Failed to fetch');
  if (reply === 'silence') return stopped;
  const { status = 200, body = {} } = await Promise.race([reply, stopped]);
  return new Response(status === 204 ? null : typeof body === 'string' ? body : JSON.stringify(body), { status });
} });

export const ACCOUNT = { email: EMAIL, providers: ['google'], createdAt: '2026-12-01T08:00:00Z', deleteAfter: null as string | null };
export const ME = { account: ACCOUNT, wallet: { monthly: 0, other: 12, total: 12, held: 0, nextExpiry: null as { credits: number; at: string } | null }, price: { foodScan: 3 }, trialCredits: 15 };
export const PUBLIC = { providers: ['google', 'email'], price: { foodScan: 3 }, trialCredits: 15 };
export const LINES = [
  { at: '2026-12-25T09:00:00Z', kind: 'food_scan', credits: 3, returned: 0, reason: 'result' },
  { at: '2026-12-25T08:00:00Z', kind: 'food_scan', credits: 3, returned: 0, reason: 'user_cancel' },
  { at: '2026-12-25T07:00:00Z', kind: 'food_scan', credits: 3, returned: 3, reason: 'system' },
  { at: '2026-12-25T06:00:00Z', kind: 'trial', credits: 15, returned: 0, reason: null },
];
export const DONE = { session: TOKEN, account: ACCOUNT, isNew: true, trialGranted: true };
/** Everything the service says while nothing is wrong. */
export const healthy = (asked: Asked): Reply => {
  const route = `${asked.method} ${asked.path.split('?')[0]}`;
  const body = ({ 'GET /v1/public': PUBLIC, 'GET /v1/me': ME, 'GET /v1/history': { entries: LINES, next: null }, 'POST /v1/links/email': {}, 'POST /v1/links/complete': DONE,
    'POST /v1/scan-token': { token: 'aaa.bbb.ccc', price: 3, expiresAt: '2026-12-25T09:05:00Z' }, 'POST /v1/account/delete': { deleteAfter: '2027-01-01T09:00:00Z' },
    'POST /v1/account/keep': { deletionStopped: true } } as Record<string, unknown>)[route];
  if (route === 'POST /v1/signout') return { status: 204 };
  return body === undefined ? { status: 404, body: { code: 'not_found' } } : { status: route === 'POST /v1/links/email' ? 202 : 200, body };
};
/** Answers one route differently and the rest as usual. */
export const except = (path: string, reply: Reply | ((asked: Asked) => Reply)) => {
  service.answer = asked => (asked.path.split('?')[0] === path ? (typeof reply === 'function' ? reply(asked) : reply) : healthy(asked));
};
// Hashing and encryption run on threads of their own, so with a busy computer they can take longer than any number of turns.
let working = 0;
for (const name of ['digest', 'encrypt', 'decrypt'] as const) {
  const work = (crypto.subtle[name] as (...given: unknown[]) => Promise<ArrayBuffer>).bind(crypto.subtle);
  Object.assign(crypto.subtle, { [name]: async (...given: unknown[]) => { working++; try { return await work(...given); } finally { working--; } } });
}
/** Until everything that can go on by itself has done so. */
export const settle = async (turns = 12) => { for (let quiet = 0; quiet < turns; quiet = working ? 0 : quiet + 1) await new Promise(resolve => setImmediate(resolve)); };
export const removeVault = async (name: string) => new Promise<void>((resolve, reject) => {
  const request = indexedDB.deleteDatabase(name); request.onsuccess = () => resolve(); request.onerror = () => reject(request.error);
});
