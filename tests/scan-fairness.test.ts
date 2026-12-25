import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import nutrientCatalog from '../src/data/foodAnalysisNutrients.json' with { type: 'json' };
import { adaptFoodAnalysisResultToScannedFood, normalizeCompletedNutrients, normalizeFoodAnalysisResult, withCompletedNutrients } from '../src/services/aiFoodAnalysisAdapter.ts';
import { setLanguage } from '../src/i18n/index.ts';
import type { FoodScanItem, MicronutrientProfile, ScannedFood } from '../src/types/index.ts';

setLanguage('en');

// ------------------------------------------------- what the server sends

const MISSING_NOTICE = 'Some detailed nutrient batches could not be analyzed. Unavailable values remain unknown; review the meal totals before saving.';
const PICK_AGAIN = 'Could not finish this dish. Pick it again: no new photo is needed.';
const TRY_AGAIN = 'That did not work. You can try again.';
/** All 40 rows, as the server sends them. Only the first batch of minerals is unknown when `complete` is false. */
const profile = (complete: boolean) => Object.fromEntries(Object.entries(nutrientCatalog).map(([category, items]) => [category,
  items.map((item, index) => ({ ...item, source: 'ai_estimate', note: null,
    ...(!complete && category === 'minerals' && index < 8 ? { amount: null, confidence: null } : { amount: index + 1, confidence: 0.5 }) }))]));
const AI_MEAL = { foodName: 'Pad kra pao', servingDescription: 'One plate', servingWeightGrams: 350, calories: 612, protein: 31, carbs: 63, fat: 28,
  overallConfidence: 0.8, ingredients: ['Pork', 'Basil'], warnings: ['Hidden oil'], analysisProvider: 'Maxplus', analysisModel: 'vision-1',
  cookingFat: { estimatedGrams: 14, rangeMinGrams: 10, rangeMaxGrams: 18, confidence: null, sources: ['Stir-fry oil'], assumptions: [] },
  micronutrients: profile(true) };
const TOKEN = '0b3f7c1e-missing';
const PARTIAL_MEAL = { ...AI_MEAL, warnings: ['Hidden oil', MISSING_NOTICE], micronutrients: profile(false),
  missingNutrients: { token: TOKEN, batches: 1 } };
const COMPLETED = { kind: 'nutrients_completed', micronutrients: profile(true), missing: 0 };
const CHOICES = { kind: 'food_choices', selectionToken: 'choice-1', question: 'Which one?', candidates: [
  { id: 'option-1', name: 'Pad kra pao', description: 'One plate', confidence: 0.4, reason: 'Basil' },
  { id: 'option-2', name: 'Khao pad', description: 'One plate', confidence: 0.3, reason: 'Rice' }] };
const LIBRARY_CHOICES = { ...CHOICES, source: 'library', question: '', candidates: CHOICES.candidates.map(item => ({ ...item, confidence: null, reason: '' })) };

const known = (micronutrients: MicronutrientProfile | undefined) =>
  [...micronutrients!.vitamins, ...micronutrients!.minerals, ...micronutrients!.otherNutrients].filter(row => row.amount !== null).length;

test('a bad missingNutrients field does not break the meal', () => {
  assert.deepEqual(normalizeFoodAnalysisResult(PARTIAL_MEAL).missingNutrients, { token: TOKEN, batches: 1 });
  assert.deepEqual(adaptFoodAnalysisResultToScannedFood(PARTIAL_MEAL).missingNutrients, { token: TOKEN, batches: 1 });
  for (const batches of [1, 6]) assert.equal(normalizeFoodAnalysisResult({ ...PARTIAL_MEAL, missingNutrients: { token: TOKEN, batches } }).missingNutrients!.batches, batches);
  for (const missingNutrients of [undefined, null, 'x', 5, [], {}, { token: TOKEN }, { batches: 2 }, { token: '', batches: 2 }, { token: 'a b', batches: 2 },
    { token: 'a_b', batches: 2 }, { token: '<img>', batches: 2 }, { token: 'a'.repeat(81), batches: 2 }, { token: 5, batches: 2 },
    ...[0, -1, 7, 1.5, '2', null, NaN, Infinity].map(batches => ({ token: TOKEN, batches }))]) {
    const result = normalizeFoodAnalysisResult({ ...PARTIAL_MEAL, missingNutrients });
    assert.equal('missingNutrients' in result, false, JSON.stringify(missingNutrients));
    assert.deepEqual([result.calories, known(result.micronutrients)], [612, 32]);
  }
  assert.equal('missingNutrients' in adaptFoodAnalysisResultToScannedFood(AI_MEAL), false);
});

test('the answer of the free run is checked before it is used', () => {
  const answer = normalizeCompletedNutrients({ ...COMPLETED, missing: 2, calories: 5, foodName: 'Something else' });
  assert.deepEqual([Object.keys(answer), known(answer.micronutrients), answer.missing], [['micronutrients', 'missing'], 40, 2]);
  for (const bad of [null, 'x', {}, AI_MEAL, { ...COMPLETED, kind: 'food_choices' }, { ...COMPLETED, missing: 7 }, { ...COMPLETED, missing: -1 }, { ...COMPLETED, missing: '0' }, { ...COMPLETED, missing: 0.5 },
    { kind: 'nutrients_completed', missing: 0 }, { ...COMPLETED, micronutrients: null }, { ...COMPLETED, micronutrients: { vitamins: 'x' } },
    { ...COMPLETED, micronutrients: { vitamins: [{ key: 'vitamin_c', name: 'Vitamin C', unit: 'mg', amount: -1 }] } }])
    assert.throws(() => normalizeCompletedNutrients(bad), /Invalid food analysis response/, JSON.stringify(bad)?.slice(0, 80));
});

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
const mount = (id: string, children: FakeInput[] = []) => { const element = Object.assign(new FakeInput(), { id, children }); page.set(id, element); return element; };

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
let screens: Record<'result' | 'queue' | 'scanner', () => string>;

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
  screens = { result: (await import('../src/screens/FoodResultScreen.ts')).renderFoodResultScreen,
    queue: (await import('../src/components/FoodScan/FoodScanQueue.ts')).renderFoodScanQueue,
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
    assert.deepEqual([item.status, item.choices, item.selectedCandidateId, item.progress?.percent], ['needs_choice', choices, null, 30], JSON.stringify(failure));
    assert.equal(bridge.cancelled.includes('choice-1'), false, 'the server keeps the choice');
    const html = screens.queue();
    assert.match(html, /role="alert">[^<]*Could not finish this dish\. Pick it again: no new photo is needed\.</);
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
  assert.deepEqual([item.status, items()[1]!.status], ['needs_choice', 'ready']);
  const named = /role="alert">The AI access code is incorrect\. Check it and try again\. Could not finish this dish\. Pick it again: no new photo is needed\.</;
  assert.match(screens.queue(), named);
  assert.equal(state().foodScan.error, null, 'and only at its photo');
  // The next try starts without the old message, and so does another way to go on.
  bridge.answer = () => 'silence';
  window.scanChooseFood(item.id, 'option-1');
  assert.doesNotMatch(screens.queue(), /access code|Could not finish/);
  window.scanCancelAnalysis(); await ticks();
  window.scanManualReview(item.id);
  assert.doesNotMatch(screens.queue(), /access code|Could not finish/);
});

test('skipping a photo during its confirmation skips it for good', async () => {
  const item = await choose(() => 'silence');
  window.scanChooseFood(item.id, 'option-1');
  await until(() => actions().includes('confirm_food'), 'the pick is sent');
  window.scanSkipPhoto(item.id); await ticks();
  assert.deepEqual([item.status, item.choices, item.error], ['skipped', null, null]);
  assert.ok(bridge.cancelled.includes('choice-1'));
});

test('a pick that waits behind another photo shows no old error', async () => {
  const item = await choose(() => ({ error: 'service_error' }));
  window.scanChooseFood(item.id, 'option-1');
  await until(() => item.error === PICK_AGAIN && !state().foodScan.running, 'the pick fails');
  await addPhotos(1);
  bridge.answer = () => 'silence';
  window.scanAnalyzePhoto();
  await until(() => items()[1]!.status === 'analyzing', 'the other photo is on its way');
  app.store.openScannerMode('food');
  window.scanChooseFood(item.id, 'option-1');
  assert.deepEqual([item.status, item.error], ['queued', null]);
});

test('a crash of the queue itself keeps the choices, too', async () => {
  const item = await choose(() => 'silence');
  let crashes = 1;
  const stop = app.store.subscribe(() => { if (item.status === 'analyzing' && crashes--> 0) throw new Error('drawing failed'); });
  try { window.scanChooseFood(item.id, 'option-1'); await ticks(); } finally { stop(); }
  assert.deepEqual([item.status, item.choices?.selectionToken, state().foodScan.running], ['needs_choice', 'choice-1', false]);
});

test('the clue follows the last pick, and a clue of the user stays', async () => {
  const item = await choose(() => ({ error: 'service_error' }));
  for (const [option, name] of [['option-1', 'Pad kra pao'], ['option-2', 'Khao pad']] as const) {
    window.scanChooseFood(item.id, option);
    assert.equal(item.dishHint, name);
    await until(() => item.status === 'needs_choice' && !state().foodScan.running, 'the pick fails');
  }
  // Also when a new scan of the photo offers other dishes.
  const long = 'x'.repeat(190);
  bridge.answer = ({ action }) => action === 'analyze' ? { result: { ...CHOICES, candidates: [{ ...CHOICES.candidates[0], name: long }] } } : { error: 'service_error' };
  window.scanRetryPhoto(item.id);
  await until(() => item.status === 'needs_choice' && !state().foodScan.running, 'new choices arrive');
  assert.equal(sent('analyze').at(-1)!.payload.dishHint, 'Khao pad');
  window.scanChooseFood(item.id, 'option-1');
  assert.equal(item.dishHint, long.slice(0, 160));
  await until(() => item.status === 'needs_choice' && !state().foodScan.running, 'the pick fails');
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

// ------------------------------------------------- one run for the missing nutrients

async function review(meal: unknown = PARTIAL_MEAL) {
  bridge.answer = () => ({ result: meal });
  await addPhotos(); window.scanAnalyzePhoto();
  await until(() => items().at(-1)!.status === 'review' && !state().foodScan.running, 'the result arrives');
  window.scanReviewPhoto(items().at(-1)!.id);
  assert.equal(state().currentScreen, 'foodResult');
  bridge.sent.length = 0;
  return items().at(-1)!;
}
const SECTION = /Some nutrients are missing/;
const button = () => screens.result().match(/<button[^>]*id="scan-complete-nutrients"[^>]*>[^<]*/)?.[0] ?? '';
const macros = (food: ScannedFood) => { const { micronutrients: _, missingNutrients: __, warnings: ___, ...rest } = food; return structuredClone(rest); };

test('the review offers the run only when nutrients are missing', async () => {
  for (const detailedMode of [true, false]) {
    app.store.updateUserPreferences({ detailedMode });
    await review(AI_MEAL);
    assert.doesNotMatch(screens.result(), SECTION);
    window.scanDiscard();
    await review();
    assert.match(screens.result(), SECTION);
    assert.match(button(), /class="ui-secondary-button"[^>]*>Analyze the missing part \(free, once\)$/);
    assert.doesNotMatch(button(), /disabled/);
    assert.match(button(), /onclick="window\.scanCompleteNutrients\(\)"/);
    // Where the focus goes after the press, and after the answer.
    for (const id of ['scan-missing-title', 'scan-food-title']) assert.match(screens.result(), new RegExp(`<h2 id="${id}" tabindex="-1"`));
    window.scanDiscard();
  }
  setLanguage('th');
  try {
    await review();
    assert.match(screens.result(), /สารอาหารบางส่วนยังไม่ครบ[\s\S]*วิเคราะห์ส่วนที่ขาด \(ฟรี 1 ครั้ง\)/);
  } finally { setLanguage('en'); }
});

test('the run adds nutrients and changes no typed value', async () => {
  const item = await review();
  const typed = { name: 'My basil pork', calories: '700', protein: '', carbs: '55.5', fat: '3x' };
  for (const [field, value] of Object.entries(typed)) window.scanReviewInput(field as 'name', value);
  window.scanReviewMeal('dinner');
  const before = { meal: macros(item.result!), review: { ...item.review! } };
  bridge.answer = () => 'silence';
  const pressed = clock.now;
  let drawn = '';
  const stop = app.store.subscribe(() => { drawn = button(); });
  window.scanCompleteNutrients(); stop();
  assert.match(drawn, /disabled[^>]*>Analyzing the missing part…$/);
  await until(() => bridge.sent.length === 1, 'the run is sent');
  const request = bridge.sent[0]!;
  assert.equal(request.at - pressed, 750, 'the server needs a moment to end the job before');
  assert.deepEqual([request.action, request.payload], ['complete_nutrients', { resultToken: TOKEN, language: 'en', consent: true,
    configVersion: version.toString(16).padStart(24, '0'), accessCode: '' }]);
  // Typing goes on while the AI works. A second press sends nothing.
  window.scanReviewInput('servingDescription', 'Two plates'); window.scanCompleteNutrients();
  reply(request.id, { result: { ...COMPLETED, calories: 1, foodName: 'Other', servingWeightGrams: 9 } });
  await until(() => !state().foodScan.running, 'the run ends');
  assert.deepEqual(macros(item.result!), before.meal);
  assert.deepEqual(item.review, { ...before.review, servingDescription: 'Two plates' });
  assert.equal(state().foodScan.review, item.review);
  assert.equal(state().lastScannedFood, item.result);
  assert.deepEqual([known(item.result!.micronutrients), item.result!.missingNutrients, item.completingNutrients], [40, undefined, undefined]);
  // Nothing is missing now, so the notice that said so is gone. The other warning stays.
  assert.deepEqual(item.result!.warnings, ['Hidden oil']);
  const html = screens.result();
  assert.doesNotMatch(html, SECTION);
  assert.match(html, /40 of 40 nutrients estimated/);
  assert.match(html, /value="My basil pork"[\s\S]*value="Two plates"[\s\S]*value="700"/);
  window.scanCompleteNutrients(); await ticks();
  assert.deepEqual([bridge.sent.length, bridge.refused, bridge.cancelled], [1, 0, []]);
});

test('the notice of the server is the one the app knows', () => {
  const python = readFileSync(new URL('../backend/food_scan_pipeline.py', import.meta.url), 'utf8');
  const adapter = readFileSync(new URL('../src/services/aiFoodAnalysisAdapter.ts', import.meta.url), 'utf8');
  const notices = [...python.match(/MISSING_NUTRIENTS_WARNING = \{([\s\S]*?)\n\}/)![1]!.matchAll(/: "(.+)",/g)].map(match => match[1]!);
  assert.deepEqual([notices.length, notices[0]], [2, MISSING_NOTICE]);
  for (const notice of notices) {
    assert.ok(adapter.includes(`'${notice}'`), notice);
    const meal = adaptFoodAnalysisResultToScannedFood({ ...PARTIAL_MEAL, warnings: ['Hidden oil', notice] });
    assert.deepEqual(withCompletedNutrients(meal, normalizeCompletedNutrients(COMPLETED)).warnings, ['Hidden oil']);
  }
});

test('a run that finds only a part is used up, and the notice stays', async () => {
  const item = await review();
  bridge.answer = () => ({ result: { ...COMPLETED, micronutrients: profile(false), missing: 1 } });
  window.scanCompleteNutrients();
  await until(() => !state().foodScan.running && bridge.sent.length === 1, 'the run ends');
  assert.deepEqual(item.result!.warnings, ['Hidden oil', MISSING_NOTICE]);
  assert.doesNotMatch(screens.result(), SECTION);
});

test('after a failure the button stays and works again', async () => {
  for (const failure of [{ error: 'provider_error' }, { error: 'service_busy' }, { result: { kind: 'nutrients_completed', missing: 0 } }, 'silence'] as Reply[]) {
    window.scanDiscard();
    const item = await review();
    const before = structuredClone(item.result);
    bridge.answer = () => failure;
    window.scanCompleteNutrients();
    await until(() => !state().foodScan.running && bridge.sent.length === 1, 'the run ends');
    if (failure === 'silence') assert.ok(clock.now - bridge.sent[0]!.at > 165_000, 'the server may take that long');
    assert.deepEqual(item.result, before, JSON.stringify(failure));
    assert.match(screens.result(), /role="alert">That did not work\. You can try again\.</);
    assert.match(button(), /Analyze the missing part/); assert.doesNotMatch(button(), /disabled/);
    assert.equal(item.nutrientsError, TRY_AGAIN);
    if (failure === 'silence') assert.deepEqual(bridge.cancelled.at(-1), bridge.sent[0]!.id, 'a run that takes too long is stopped');
    bridge.answer = () => ({ result: COMPLETED });
    window.scanCompleteNutrients();
    assert.doesNotMatch(screens.result(), /That did not work/);
    await until(() => !state().foodScan.running, 'the second run ends');
    assert.ok(bridge.sent[1]!.at - bridge.sent[0]!.at > 5000, 'the server wants five seconds between two runs');
    assert.deepEqual([known(item.result!.micronutrients), item.nutrientsError], [40, undefined]);
  }
});

test('a run that expired says so instead of offering another try', async () => {
  const item = await review();
  bridge.answer = () => ({ error: 'selection_expired' });
  window.scanCompleteNutrients();
  await until(() => !state().foodScan.running && bridge.sent.length === 1, 'the run is refused');
  const expired = /Some nutrients are missing[\s\S]*role="alert">The free analysis of the missing part has expired\.</;
  assert.match(screens.result(), expired);
  assert.equal(button(), '');
  assert.equal(known(item.result!.micronutrients), 32);
  window.scanCancelAnalysis();
  assert.match(screens.result(), expired);
  // The server refuses its results when the settings change, for every meal in the queue.
  window.scanDiscard();
  const first = await review(), second = await review();
  bridge.cancelled.length = 0;
  configure();
  assert.deepEqual(bridge.cancelled, [TOKEN, TOKEN], 'and it need not keep them');
  assert.match(screens.result(), expired);
  assert.equal(button(), '');
  assert.deepEqual([first.result!.missingNutrients, second.result!.missingNutrients], [undefined, undefined]);
});

test('a late answer after saving or skipping changes nothing', async () => {
  for (const finish of ['save', 'skip'] as const) {
    window.scanDiscard();
    await review(AI_MEAL);
    const item = await review();
    bridge.answer = () => 'silence';
    window.scanCompleteNutrients();
    await until(() => bridge.sent.length === 1, 'the run is sent');
    const meals = state().meals.length, run = bridge.sent[0]!;
    if (finish === 'save') window.scanSaveReviewedMeal(); else window.scanSkipPhoto(item.id);
    assert.equal(state().meals.length, meals + (finish === 'save' ? 1 : 0));
    const saved = structuredClone(state().meals);
    toApp({ type: 'response', id: run.id, kind: 'result', result: COMPLETED });
    await until(() => !state().foodScan.running, 'the queue is free again');
    assert.deepEqual(state().meals, saved);
    assert.deepEqual([item.result, item.review, item.status, item.nutrientsError], [null, null, finish === 'save' ? 'saved' : 'skipped', undefined]);
    assert.deepEqual(bridge.cancelled, [run.id, TOKEN], 'the server stops, too, and forgets the meal');
    bridge.cancelled.length = 0;
    if (finish === 'save') {
      assert.equal(known(saved.find(meal => meal.scanAnalysis?.scanId === item.id)!.micronutrients), 32);
      assert.doesNotMatch(JSON.stringify(saved), /missingNutrients|0b3f7c1e/);
    }
    // The bridge is free for the next photo.
    assert.equal(items().filter(entry => entry.status === 'review').length, 1);
  }
});

test('the run waits for a running photo and never cancels one', async () => {
  const item = await review();
  bridge.answer = () => 'silence';
  await addPhotos(2); window.scanAnalyzePhoto();
  await until(() => bridge.sent.length === 1, 'a photo is on its way');
  window.scanReviewPhoto(item.id);
  let drawn = '';
  const stop = app.store.subscribe(() => { drawn = button(); });
  window.scanCompleteNutrients(); await ticks(); stop();
  assert.match(drawn, /disabled[^>]*>Analyzing the missing part…$/);
  assert.deepEqual([actions(), bridge.refused, bridge.cancelled], [['analyze'], 0, []]);
  bridge.answer = ({ action }) => ({ result: action === 'complete_nutrients' ? COMPLETED : AI_MEAL });
  reply(bridge.sent[0]!.id, { result: AI_MEAL });
  await until(() => items().every(entry => entry.status === 'review') && !state().foodScan.running, 'everything is done');
  assert.deepEqual([actions(), bridge.refused, bridge.cancelled], [['analyze', 'complete_nutrients', 'analyze'], 0, []]);
  assert.equal(known(item.result!.micronutrients), 40);
});

test('a photo added while the run works waits for it', async () => {
  const item = await review();
  await addPhotos(1);
  bridge.answer = () => 'silence';
  window.scanReviewPhoto(item.id); window.scanCompleteNutrients();
  await until(() => bridge.sent.length === 1, 'the run is sent');
  app.store.openScannerMode('food'); window.scanAnalyzePhoto(); await ticks();
  assert.deepEqual(actions(), ['complete_nutrients']);
  bridge.answer = () => ({ result: AI_MEAL });
  reply(bridge.sent[0]!.id, { result: COMPLETED });
  await until(() => items().every(entry => entry.status === 'review'), 'the photo follows');
  assert.deepEqual([actions(), bridge.refused, known(item.result!.micronutrients)], [['complete_nutrients', 'analyze'], 0, 40]);
});

test('photos behind a run that fails are analyzed all the same', async () => {
  const item = await review();
  await addPhotos(1);
  bridge.answer = ({ action }) => action === 'analyze' ? { result: AI_MEAL } : 'silence';
  window.scanReviewPhoto(item.id); window.scanCompleteNutrients();
  await until(() => bridge.sent.length === 1, 'the run is sent');
  app.store.openScannerMode('food'); window.scanAnalyzePhoto();
  reply(bridge.sent[0]!.id, { error: 'billing_required' });
  await until(() => !state().foodScan.running, 'everything is done');
  assert.deepEqual([actions(), items()[1]!.status, item.nutrientsError], [['complete_nutrients', 'analyze'], 'review', TRY_AGAIN]);
});

test('a finished run has nothing to do with the photo after it', async () => {
  const item = await review();
  await addPhotos(1);
  bridge.answer = ({ action }) => action === 'complete_nutrients' ? { result: COMPLETED } : 'silence';
  window.scanReviewPhoto(item.id); window.scanCompleteNutrients();
  app.store.openScannerMode('food'); window.scanAnalyzePhoto();
  await until(() => bridge.sent.length === 2, 'the photo follows the run');
  window.scanReviewPhoto(item.id); window.scanSaveReviewedMeal(); await ticks();
  assert.deepEqual([item.status, bridge.cancelled, items()[1]!.status], ['saved', [], 'analyzing']);
});

test('the answer for one meal leaves another meal alone', async () => {
  const first = await review(), second = await review(AI_MEAL);
  bridge.answer = () => 'silence';
  window.scanReviewPhoto(first.id); window.scanCompleteNutrients();
  await until(() => bridge.sent.length === 1, 'the run is sent');
  window.scanReviewPhoto(second.id); window.scanReviewInput('calories', '650');
  reply(bridge.sent[0]!.id, { result: COMPLETED });
  await until(() => !state().foodScan.running, 'the run ends');
  assert.deepEqual([state().foodScan.reviewItemId, state().foodScan.review, state().lastScannedFood], [second.id, second.review, second.result]);
  assert.equal(second.review!.calories, '650');
  assert.equal(known(first.result!.micronutrients), 40);
});

test('saving another meal does not stop the run', async () => {
  const first = await review(), second = await review(AI_MEAL);
  bridge.answer = () => 'silence';
  window.scanReviewPhoto(first.id); window.scanCompleteNutrients();
  await until(() => bridge.sent.length === 1, 'the run is sent');
  window.scanReviewPhoto(second.id); window.scanSaveReviewedMeal(); await ticks();
  assert.deepEqual([second.status, bridge.cancelled, first.completingNutrients], ['saved', [], true]);
  reply(bridge.sent[0]!.id, { result: COMPLETED });
  await until(() => !state().foodScan.running, 'the run ends');
  assert.equal(known(first.result!.micronutrients), 40);
});

test('two meals can wait for their runs behind one photo', async () => {
  const first = await review(), second = await review({ ...PARTIAL_MEAL, missingNutrients: { token: 'second-meal', batches: 1 } });
  bridge.answer = () => 'silence';
  await addPhotos(1); window.scanAnalyzePhoto();
  await until(() => bridge.sent.length === 1, 'a photo is on its way');
  for (const item of [first, second]) { window.scanReviewPhoto(item.id); window.scanCompleteNutrients(); }
  bridge.answer = () => ({ result: COMPLETED });
  reply(bridge.sent[0]!.id, { result: AI_MEAL });
  await until(() => !state().foodScan.running, 'everything is done');
  assert.deepEqual(sent('complete_nutrients').map(request => request.payload.resultToken), [TOKEN, 'second-meal']);
  for (const item of [first, second]) assert.deepEqual([known(item.result!.micronutrients), item.completingNutrients], [40, undefined]);
});

test('a run that waits is shown as running once it starts, also after the photo before it was refused', async () => {
  const item = await review();
  bridge.answer = () => 'silence';
  await addPhotos(1); window.scanAnalyzePhoto();
  await until(() => bridge.sent.length === 1, 'a photo is on its way');
  window.scanReviewPhoto(item.id); window.scanCompleteNutrients();
  app.store.openScannerMode('food');
  let drawn = '';
  const stop = app.store.subscribe(() => { drawn = screens.scanner(); });
  try {
    reply(bridge.sent[0]!.id, { error: 'access_denied' });
    await until(() => actions().includes('complete_nutrients'), 'the run follows');
    assert.match(drawn, /id="scan-stop-analysis"/);
    assert.match(drawn, /id="scan-choose-photos"[^>]*disabled/);
    assert.match(drawn, /role="alert">The AI access code is incorrect\./);
  } finally { stop(); }
});

test('stopping the queue gives the button back', async () => {
  const item = await review();
  bridge.answer = () => 'silence';
  window.scanCompleteNutrients();
  await until(() => bridge.sent.length === 1, 'the run is sent');
  window.scanCancelAnalysis(); await ticks();
  assert.deepEqual([bridge.cancelled, item.completingNutrients, item.status, state().foodScan.running], [[bridge.sent[0]!.id], undefined, 'review', false]);
  assert.match(button(), /Analyze the missing part/); assert.doesNotMatch(button(), /disabled/);
  assert.equal(item.nutrientsError, undefined, 'the user knows why it ended');
  bridge.answer = () => ({ result: COMPLETED });
  window.scanCompleteNutrients();
  await until(() => !state().foodScan.running, 'the second run ends');
  assert.equal(known(item.result!.micronutrients), 40);
});

test('a run that is stopped or cleared while it waits never starts', async () => {
  for (const end of ['stop', 'clear'] as const) {
    window.scanDiscard(); bridge.sent.length = 0;
    const item = await review();
    bridge.answer = () => 'silence';
    await addPhotos(1); window.scanAnalyzePhoto();
    await until(() => bridge.sent.length === 1, 'a photo is on its way');
    window.scanReviewPhoto(item.id); window.scanCompleteNutrients();
    if (end === 'stop') window.scanCancelAnalysis(); else window.scanDiscard();
    await until(() => ![...clock.timers].some(([, timer]) => timer.at < clock.now + 10_000), 'ten seconds pass');
    assert.deepEqual([actions(), state().foodScan.running], [['analyze'], false], end);
    if (end === 'stop') assert.equal(item.completingNutrients, undefined);
    else assert.deepEqual([state().foodScan.started, items().length], [false, 0]);
  }
});

test('without a current consent nothing is sent, and the review says what to do', async () => {
  const item = await review();
  // Adding a photo clears the box.
  app.store.updateFoodScan({ consent: false });
  window.scanCompleteNutrients(); await ticks();
  assert.deepEqual([bridge.sent.length, item.completingNutrients], [0, undefined]);
  assert.match(screens.result(), /role="alert">Confirm photo processing before analysis\.</);
  assert.match(button(), /Analyze the missing part/);
  app.store.openScannerMode('food'); window.scanConsent(true); window.scanReviewPhoto(item.id);
  assert.doesNotMatch(screens.result(), /Confirm photo processing/);
  bridge.answer = () => ({ result: COMPLETED });
  window.scanCompleteNutrients();
  await until(() => !state().foodScan.running && bridge.sent.length === 1, 'the run ends');
  assert.equal(known(item.result!.micronutrients), 40);
});

test('the button stays off while it works, whatever is typed, and the focus is not lost', async () => {
  await review();
  const run = Object.assign(new FakeInput(), { id: 'scan-complete-nutrients' }), save = Object.assign(new FakeInput(), { id: 'scan-save-meal' });
  mount('scan-review-form', [run, save]); mount('scan-missing-title'); mount('scan-food-title');
  bridge.answer = () => 'silence';
  window.scanCompleteNutrients();
  assert.equal(focused?.id, 'scan-missing-title');
  await until(() => bridge.sent.length === 1, 'the run is sent');
  window.scanReviewInput('calories', '650');
  assert.deepEqual([run.disabled, save.disabled], [true, false]);
  page.delete('scan-missing-title');  // As the redraw after the answer does.
  reply(bridge.sent[0]!.id, { result: COMPLETED });
  await until(() => !state().foodScan.running, 'the run ends');
  window.scanReviewInput('calories', '651');
  assert.deepEqual([run.disabled, focused?.id], [false, 'scan-food-title']);
});

test('the answer does not take the focus from a field', async () => {
  await review();
  mount('scan-missing-title'); mount('scan-food-title');
  bridge.answer = () => 'silence';
  window.scanCompleteNutrients();
  await until(() => bridge.sent.length === 1, 'the run is sent');
  mount('scan-review-calories').focus(); page.delete('scan-missing-title');
  reply(bridge.sent[0]!.id, { result: COMPLETED });
  await until(() => !state().foodScan.running, 'the run ends');
  assert.equal(focused?.id, 'scan-review-calories');
});

test('clearing the queue ends the run, and the server forgets the meal', async () => {
  await review();
  bridge.answer = () => 'silence';
  window.scanCompleteNutrients();
  await until(() => bridge.sent.length === 1, 'the run is sent');
  window.scanDiscard(); await ticks();
  assert.deepEqual([bridge.cancelled, items().length, state().foodScan.running], [[bridge.sent[0]!.id, TOKEN], 0, false]);
  // Also without a run, as when the app is locked. After a run there is nothing left to forget.
  await review(); bridge.cancelled.length = 0;
  document.dispatchEvent(new Event('nutriai:lock-start')); document.dispatchEvent(new Event('nutriai:lock-end'));
  assert.deepEqual([bridge.cancelled, items().length], [[TOKEN], 0]);
  await review(); bridge.cancelled.length = 0;
  bridge.answer = () => ({ result: COMPLETED });
  window.scanCompleteNutrients();
  await until(() => !state().foodScan.running, 'the run ends');
  window.scanDiscard();
  assert.deepEqual(bridge.cancelled, []);
  // The next queue starts clean.
  await review(AI_MEAL);
  assert.equal(items().length, 1);
});
