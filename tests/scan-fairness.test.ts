import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { setLanguage } from '../src/i18n/index.ts';
import type { FoodScanItem } from '../src/types/index.ts';

setLanguage('en');

// ------------------------------------------------- what the server sends

const PICK_AGAIN = 'Could not finish this dish. Pick it again: no new photo is needed.';
const AI_MEAL = { foodName: 'Pad kra pao', servingDescription: 'One plate', servingWeightGrams: 350, calories: 612, protein: 31, carbs: 63, fat: 28,
  overallConfidence: 0.8, ingredients: ['Pork', 'Basil'], warnings: ['Hidden oil'], analysisProvider: 'Maxplus', analysisModel: 'vision-1',
  cookingFat: { estimatedGrams: 14, rangeMinGrams: 10, rangeMaxGrams: 18, confidence: null, sources: ['Stir-fry oil'], assumptions: [] } };
const CHOICES = { kind: 'food_choices', selectionToken: 'choice-1', question: 'Which one?', candidates: [
  { id: 'option-1', name: 'Pad kra pao', description: 'One plate', confidence: 0.4, reason: 'Basil' },
  { id: 'option-2', name: 'Khao pad', description: 'One plate', confidence: 0.3, reason: 'Rice' }] };
const LIBRARY_CHOICES = { ...CHOICES, source: 'library', question: '', candidates: CHOICES.candidates.map(item => ({ ...item, confidence: null, reason: '' })) };

// ------------------------------------------------- a small browser: virtual clock, page and Streamlit bridge

const clock = { now: 10_000, id: 0, timers: new Map<number, { at: number; run: () => void }>() };
class FakeInput {
  id = ''; value = ''; files: File[] = []; textContent = ''; disabled = false; children: FakeInput[] = [];
  setAttribute() {}
  classList = { toggle() {} };
  querySelector(): unknown { return null; }
  querySelectorAll() { return this.children; }
  replaceChildren() {}
  focus() { focused = this; }
}
let focused: FakeInput | null = null;
const page = new Map<string, FakeInput>();

type Sent = { id: string; action: string; payload: Record<string, unknown>; at: number };
type Reply = { result: unknown } | { error: string } | 'silence';
const bridge = { sent: [] as Sent[], cancelled: [] as string[], open: new Set<string>(), refused: 0,
  answer: (_request: Sent): Reply => 'silence',
  postMessage(message: Record<string, unknown>) {
    const id = String(message.id);
    if (message.type === 'cancel') { this.cancelled.push(id); this.open.delete(id); return; }
    if (message.type !== 'request') return;
    // The real bridge refuses a second request while one is open.
    if (this.open.size) { this.refused++; reply(id, { error: 'service_busy' }); return; }
    const request = { id, action: String(message.action), payload: message.payload as Record<string, unknown>, at: clock.now };
    this.sent.push(request); this.open.add(id);
    reply(id, this.answer(request));
  } };
function reply(id: string, answer: Reply) {
  if (answer === 'silence') return;
  bridge.open.delete(id);
  toApp({ type: 'response', id, ...('error' in answer ? { kind: 'error', code: answer.error } : { kind: 'result', result: structuredClone(answer.result) }) });
}
function toApp(message: Record<string, unknown>) {
  window.dispatchEvent(Object.assign(new Event('message'), { source: bridge, origin: 'https://app.test',
    data: { channel: 'nutriai-food-analysis-v1', frame: 'frame-1', ...message } }));
}
let version = 0;
/** Each call is a new configuration, as when the owner changes the server settings. */
function configure() {
  toApp({ type: 'config', config: { ready: true, provider: 'Maxplus', model: 'vision-1', accessCodeRequired: false,
    notice: { en: 'Notice', th: 'Notice' }, version: (++version).toString(16).padStart(24, '0') } });
}
const ticks = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };
/** Lets work settle first, then jumps to the next timer. */
async function until(done: () => boolean, what: string) {
  for (let i = 0; i < 60; i++) {
    await ticks();
    if (done()) return;
    const next = [...clock.timers].sort((a, b) => a[1].at - b[1].at)[0];
    if (next) { clock.timers.delete(next[0]); clock.now = Math.max(clock.now, next[1].at); next[1].run(); }
  }
  assert.fail(`never happened: ${what}`);
}

let app: typeof import('../src/store/appState.ts');
let scan: typeof import('../src/screens/foodScanController.ts');
let screens: Record<'queue' | 'scanner', () => string>;

before(async () => {
  const plaintext = new Map<string, string>();
  const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  define('indexedDB', indexedDB);
  define('localStorage', { getItem: (name: string) => plaintext.get(name) ?? null, setItem: (name: string, value: string) => plaintext.set(name, value),
    removeItem: (name: string) => plaintext.delete(name) });
  const vault = await import('../src/services/privateStorage.ts');
  app = await import('../src/store/appState.ts');
  await vault.createPrivateVault('135792');
  vault.privateStorage.setItem('nutriai_app_data_v2', JSON.stringify({ schemaVersion: 9, onboardingState: { status: 'completed', currentStep: 6 } }));
  app.initializeStore();

  define('HTMLInputElement', FakeInput);
  define('createImageBitmap', async () => ({ width: 800, height: 600, close() {} }));
  performance.now = () => clock.now;
  const classList = { toggle() {}, contains: () => false, add() {}, remove() {} };
  define('document', Object.assign(new EventTarget(), { documentElement: { lang: '', classList, style: { setProperty() {}, removeProperty() {} } },
    getElementById: (id: string) => page.get(id) ?? null, querySelector: () => null, querySelectorAll: () => [],
    createElement: () => ({ getContext: () => ({ fillRect() {}, drawImage() {} }),
      toBlob: (done: (blob: Blob) => void) => done(new Blob(['jpeg-bytes'], { type: 'image/jpeg' })) }) }));
  Object.defineProperty(document, 'activeElement', { get: () => focused });
  define('window', Object.assign(new EventTarget(), { setInterval: () => 0, clearInterval() {}, scrollTo() {},
    setTimeout: (run: () => void, ms = 0) => { clock.timers.set(++clock.id, { at: clock.now + ms, run }); return clock.id; },
    clearTimeout: (id: number) => { clock.timers.delete(id); },
    parent: { location: { href: 'https://app.test/' },
      document: { querySelector: () => ({ contentWindow: bridge, src: 'https://app.test/component/nutriai_food_bridge/index.html' }) } } }));

  scan = await import('../src/screens/foodScanController.ts');
  screens = { queue: (await import('../src/components/FoodScan/FoodScanQueue.ts')).renderFoodScanQueue,
    scanner: (await import('../src/screens/ScannerScreen.ts')).renderScannerScreen };
  (await import('../src/services/streamlitFoodAnalysis.ts')).initializeStreamlitFoodAnalysis();
  scan.bindFoodScanHandlers(); scan.activateFoodScanner();
});
after(() => { scan?.deactivateFoodScanner(); if (app?.store?.getState()) app.disposeStore(); });

beforeEach(() => {
  if (!scan) return;
  window.scanDiscard?.();
  Object.assign(bridge, { sent: [], cancelled: [], open: new Set(), refused: 0, answer: () => 'silence' });
  page.clear(); clock.timers.clear(); clock.now += 60_000; focused = null;
  app.store.updateUserPreferences({ detailedMode: true });
  configure();
});

const actions = () => bridge.sent.map(request => request.action);
const sent = (action: string) => bridge.sent.filter(request => request.action === action);
const state = () => app.store.getState();
const items = (): FoodScanItem[] => state().foodScan.items;
async function addPhotos(count = 1) {
  app.store.openScannerMode('food');
  const total = items().length + count, input = new FakeInput();
  input.files = Array.from({ length: count }, (_, i) => new File(['x'], `${i}.jpg`, { type: 'image/jpeg' }));
  window.scanSelectPhoto(input as unknown as HTMLInputElement);
  await until(() => items().length === total && state().foodScan.status === 'ready', 'photos are prepared');
  window.scanConsent(true);
}

// ------------------------------------------------- the choice stays until its result is out

/** One photo with choices, and the answers to the picks that follow. */
async function choose(picks: (request: Sent) => Reply, choices: unknown = CHOICES) {
  bridge.answer = request => request.action === 'analyze' ? { result: choices } : picks(request);
  await addPhotos(); window.scanAnalyzePhoto();
  await until(() => items()[0]!.status === 'needs_choice' && !state().foodScan.running, 'choices arrive');
  app.store.openScannerMode('food');
  return items()[0]!;
}

test('a failed confirmation keeps the choices, and the same photo is not sent again', async () => {
  const failures: Reply[] = [{ error: 'service_error' }, { error: 'provider_error' }, { error: 'session_rate_limit' }, { error: 'service_busy' },
    { result: { ...AI_MEAL, calories: -1 } }, { result: CHOICES }, 'silence'];
  for (const failure of failures) {
    bridge.sent.length = 0; bridge.cancelled.length = 0;
    window.scanDiscard();
    let picks = 0;
    const item = await choose(() => picks++ ? { result: AI_MEAL } : failure);
    const { choices } = item;
    bridge.cancelled.length = 0;
    window.scanChooseFood(item.id, 'option-1');
    await until(() => sent('confirm_food').length === 1 && item.status !== 'analyzing' && !state().foodScan.running, 'the first pick ends');
    assert.deepEqual([item.status, item.choices, item.selectedCandidateId, item.error, item.progress?.percent], ['needs_choice', choices, null, PICK_AGAIN, 30], JSON.stringify(failure));
    assert.equal(bridge.cancelled.includes('choice-1'), false, 'the server keeps the choice');
    const html = screens.queue();
    assert.match(html, /role="alert">Could not finish this dish\. Pick it again: no new photo is needed\.</);
    assert.match(html, /scan-choice-[^"]+-option-1[\s\S]*scan-choice-[^"]+-option-2/);

    window.scanChooseFood(item.id, 'option-2');
    assert.equal(item.error, null);
    await until(() => item.status === 'review', 'the second pick brings the meal');
    assert.deepEqual(actions(), ['analyze', 'confirm_food', 'confirm_food']);
    const [first, second] = sent('confirm_food');
    assert.deepEqual([first!.payload.selectionToken, first!.payload.candidateId, second!.payload.selectionToken, second!.payload.candidateId],
      ['choice-1', 'option-1', 'choice-1', 'option-2']);
    assert.ok(second!.at - first!.at > 5000, 'the server wants five seconds between two runs');
    assert.deepEqual([item.choices, item.error], [null, null]);
  }
});

test('choices that expired are dropped, as before', async () => {
  const item = await choose(() => ({ error: 'selection_expired' }));
  window.scanChooseFood(item.id, 'option-1');
  await until(() => item.status === 'error', 'the pick is refused');
  assert.deepEqual([item.choices, item.selectedCandidateId, item.progress, item.error],
    [null, null, null, 'These food choices expired. Add a dish name and analyze the photo again.']);
  assert.ok(bridge.cancelled.includes('choice-1'));
});

test('stopping the queue during a confirmation goes back to the choices', async () => {
  const item = await choose(() => 'silence');
  window.scanChooseFood(item.id, 'option-1');
  await until(() => actions().includes('confirm_food'), 'the pick is sent');
  const running = sent('confirm_food')[0]!;
  window.scanCancelAnalysis();
  assert.deepEqual([item.status, item.choices?.selectionToken, item.selectedCandidateId, item.error], ['needs_choice', 'choice-1', null, PICK_AGAIN]);
  await ticks();
  assert.deepEqual([bridge.cancelled, state().foodScan.running, item.status], [[running.id], false, 'needs_choice']);
  bridge.answer = () => ({ result: AI_MEAL });
  window.scanChooseFood(item.id, 'option-1');
  await until(() => item.status === 'review', 'the second pick brings the meal');
  assert.ok(sent('confirm_food')[1]!.at - running.at > 5000);
});

test('a first pick is not held up, and a library choice never waits', async () => {
  const start = async (choices: unknown) => {
    bridge.sent.length = 0; window.scanDiscard();
    let picks = 0;
    const item = await choose(() => picks++ ? { result: AI_MEAL } : { error: 'service_busy' }, choices);
    for (let pick = 1; pick <= 2; pick++) {
      const pressed = clock.now;
      window.scanChooseFood(item.id, 'option-1');
      await until(() => sent('confirm_food').length === pick && !state().foodScan.running, 'the pick ends');
      waits.push(sent('confirm_food')[pick - 1]!.at - pressed);
    }
  };
  const waits: number[] = [];
  await start(CHOICES);
  await start(LIBRARY_CHOICES);
  assert.deepEqual(waits, [750, 5500, 750, 750]);
});

test('a problem with the service is still named, and the photos behind it wait', async () => {
  const item = await choose(() => ({ error: 'access_denied' }));
  await addPhotos(1);
  items()[1]!.status = 'queued';
  window.scanChooseFood(item.id, 'option-1');
  await until(() => sent('confirm_food').length === 1 && !state().foodScan.running, 'the pick is refused');
  assert.deepEqual([item.status, item.error, items()[1]!.status], ['needs_choice', PICK_AGAIN, 'ready']);
  assert.match(screens.scanner(), /id="scan-queue-error"[^>]*>The AI access code is incorrect\. Check it and try again\.</);
  // The next try starts without the old message.
  bridge.answer = () => ({ result: AI_MEAL });
  window.scanChooseFood(item.id, 'option-1');
  await until(() => item.status === 'review', 'the second pick brings the meal');
  assert.equal(state().foodScan.error, null);
});

test('the clue follows the last pick, and a clue of the user stays', async () => {
  const item = await choose(() => ({ error: 'service_error' }));
  for (const [option, name] of [['option-1', 'Pad kra pao'], ['option-2', 'Khao pad']] as const) {
    window.scanChooseFood(item.id, option);
    assert.equal(item.dishHint, name);
    await until(() => item.status === 'needs_choice' && !state().foodScan.running, 'the pick fails');
  }
  window.scanDishHint(item.id, 'my own words');
  window.scanChooseFood(item.id, 'option-1');
  assert.equal(item.dishHint, 'my own words');
});

test('a new configuration ends the choices without a leftover message', async () => {
  const item = await choose(() => 'silence');
  window.scanChooseFood(item.id, 'option-1');
  await until(() => actions().includes('confirm_food'), 'the pick is sent');
  configure();
  assert.deepEqual([item.status, item.choices, item.error], ['ready', null, null]);
});
