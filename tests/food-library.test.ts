import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import nutrientCatalog from '../src/data/foodAnalysisNutrients.json' with { type: 'json' };
import { adaptFoodAnalysisResultToScannedFood, normalizeFoodAnalysisResult, normalizeFoodRecognitionChoices } from '../src/services/aiFoodAnalysisAdapter.ts';
import { FOOD_EMBEDDING_MODEL_ID, FOOD_RECOGNISER_DOWNLOAD_MB, registerFoodEmbedder } from '../src/services/foodEmbedding.ts';
import { foodScanProgressLabel, normalizeFoodScanProgress } from '../src/utils/foodScanProgress.ts';
import { maxPortionGrams, portionBasis, portionStepGrams, readPortionGrams, scaleLibraryMeal } from '../src/utils/libraryPortion.ts';
import { calculateDailyValuePercent } from '../src/utils/nutrientCalculations.ts';
import { setLanguage } from '../src/i18n/index.ts';
import type { FoodAnalysisBackend, FoodAnalysisRequest } from '../src/services/foodAnalysisBackend.ts';
import type { FoodAnalysisProgress, FoodScanItem, NutrientValue, ScannedFood } from '../src/types/index.ts';

setLanguage('en');

// ------------------------------------------------- what the server sends

const row = (key: string, name: string, unit: string, amount: number | null) => ({ key, name, unit, amount, confidence: null });
const AI_MEAL = { foodName: 'Pad kra pao', servingDescription: 'One plate', servingWeightGrams: 350, calories: 612, protein: 31, carbs: 63, fat: 28,
  overallConfidence: 0.8, ingredients: ['Pork', 'Basil'], warnings: ['Hidden oil'], analysisProvider: 'Maxplus', analysisModel: 'vision-1',
  cookingFat: { estimatedGrams: 14, rangeMinGrams: 10, rangeMaxGrams: 18, confidence: null, sources: ['Stir-fry oil'], assumptions: [] },
  micronutrients: { vitamins: [row('vitamin_c', 'Vitamin C', 'mg', 20), row('vitamin_b12', 'Vitamin B12', 'mcg', 0.03)],
    minerals: [row('sodium', 'Sodium', 'mg', 1200), row('iron', 'Iron', 'mg', 0)] } };
const LIBRARY_MEAL = { ...AI_MEAL, overallConfidence: null, analysisProvider: 'NutriAI food library', cacheMatch: { token: 'match_Token-1' } };
const LIBRARY_CHOICES = { kind: 'food_choices', source: 'library', selectionToken: 'lookup-1', question: '', candidates: [
  { id: 'option-1', name: 'Pad kra pao', description: 'One plate', confidence: null, reason: '' },
  { id: 'option-2', name: 'Khao pad', description: 'One plate', confidence: null, reason: '' }] };
const VECTOR = Array.from({ length: 384 }, (_, i) => i ? 0 : 1);

// ------------------------------------------------- pure parts

const libraryMeal = (over: Record<string, unknown> = {}) => adaptFoodAnalysisResultToScannedFood({ ...LIBRARY_MEAL, ...over }, 'scan-1');
const nutrients = (food: ScannedFood): NutrientValue[] =>
  [...food.micronutrients!.vitamins, ...food.micronutrients!.minerals, ...food.micronutrients!.otherNutrients];

test('the adapter keeps a usable library token and drops anything else without losing the meal', () => {
  assert.deepEqual(libraryMeal().cacheMatch, { token: 'match_Token-1' });
  for (const cacheMatch of [undefined, null, 'x', [], {}, { token: 5 }, { token: '' }, { token: 'a b' }, { token: '<img>' }, { token: 'a'.repeat(81) }]) {
    const result = normalizeFoodAnalysisResult({ ...LIBRARY_MEAL, cacheMatch });
    assert.equal(result.calories, 612);
    assert.equal('cacheMatch' in result, false, JSON.stringify(cacheMatch));
  }
  assert.equal('cacheMatch' in adaptFoodAnalysisResultToScannedFood(AI_MEAL), false);
});

test('library choices are marked; other choices look as before', () => {
  const choices = normalizeFoodRecognitionChoices(LIBRARY_CHOICES)!;
  assert.equal(choices.source, 'library');
  assert.equal(choices.candidates[0]!.confidence, null);
  for (const source of [undefined, 'ai', 7]) assert.equal('source' in normalizeFoodRecognitionChoices({ ...LIBRARY_CHOICES, source })!, false);
});

test('progress stages of the library have their own labels', () => {
  const progress = (stage: string, extra = {}) => normalizeFoodScanProgress({ percent: 12, stage, completedBatches: 0, totalBatches: 6, ...extra });
  assert.equal(foodScanProgressLabel(progress('downloading', { downloadPercent: 45 })!),
    `Downloading the dish recogniser (${FOOD_RECOGNISER_DOWNLOAD_MB} MB, one time) · 45%`);
  assert.equal(foodScanProgressLabel(progress('fingerprint')!), 'Reading the dish on this phone…');
  assert.equal(foodScanProgressLabel(progress('matching')!), 'Checking the NutriAI food library…');
  for (const downloadPercent of [-1, 101, 4.5, '45', null]) assert.equal('downloadPercent' in progress('downloading', { downloadPercent })!, false);
  assert.equal('downloadPercent' in progress('meal', { downloadPercent: 45 })!, false);
  assert.equal(progress('thinking'), null);
});

test('a portion scales every value in proportion, recalculates daily values and keeps unknowns unknown', () => {
  const meal = libraryMeal({ protein: null, cookingFat: { ...LIBRARY_MEAL.cookingFat, rangeMaxGrams: null } });
  const untouched = structuredClone(meal);
  for (const grams of [175, 525, 700, 1, 123.45]) {
    const scaled = scaleLibraryMeal(meal, grams)!;
    const ratio = grams / 350;
    const near = (value: number | null | undefined, original: number, label: string, within = 0.0051) =>
      assert.ok(typeof value === 'number' && Math.abs(value - original * ratio) <= within, `${label} at ${grams} g: ${value}`);
    near(scaled.calories, 612, 'calories'); near(scaled.carbs, 63, 'carbs'); near(scaled.fat, 28, 'fat');
    near(scaled.cookingFat!.estimatedGrams, 14, 'cooking fat'); near(scaled.cookingFat!.rangeMinGrams, 10, 'range');
    assert.equal(scaled.protein, null);
    assert.equal(scaled.cookingFat!.rangeMaxGrams, null);
    assert.equal(scaled.servingWeightGrams, grams);
    nutrients(scaled).forEach((nutrient, index) => {
      const original = nutrients(meal)[index]!;
      if (original.amount === null) assert.deepEqual([nutrient.amount, nutrient.dailyValuePercent], [null, null], nutrient.key);
      else {
        near(nutrient.amount, original.amount, nutrient.key, original.amount * ratio * 1e-5);
        assert.equal(nutrient.dailyValuePercent, calculateDailyValuePercent(nutrient.amount, nutrient.unit, nutrient.key), nutrient.key);
      }
    });
  }
  assert.equal(nutrients(meal).length, Object.values(nutrientCatalog).flat().length);
  assert.ok(nutrients(scaleLibraryMeal(meal, 1)!).find(n => n.key === 'vitamin_b12')!.amount! > 0, 'a trace amount does not round away');
  assert.deepEqual(meal, untouched, 'the library meal itself never changes');
  assert.equal(scaleLibraryMeal(meal, 350), meal);
  assert.equal(scaleLibraryMeal(meal, 525)!.subtitle, '525 g (1.5× of One plate)');
  assert.equal(scaleLibraryMeal(meal, 5)!.subtitle, '5 g (0.014× of One plate)', 'never "0×"');
});

test('portions stay inside the limits of the review form', () => {
  assert.equal(maxPortionGrams(libraryMeal()), 10_000);
  const rich = libraryMeal({ calories: 3000 });
  assert.equal(maxPortionGrams(rich), 2333);
  assert.ok(scaleLibraryMeal(rich, 2333)!.calories! <= 20_000);
  assert.equal(scaleLibraryMeal(rich, 2334), null);
  assert.equal(portionStepGrams(libraryMeal({ servingWeightGrams: 6000 }), 2), null);
  assert.equal(portionStepGrams(libraryMeal({ servingWeightGrams: 333.3 }), 1.5), 499.95);
  const meal = libraryMeal();
  for (const [text, grams] of [['200', 200], [' 1 ', 1], ['12.', 12], ['12.345', 12.35], ['10000', 10_000]] as const) assert.equal(readPortionGrams(meal, text), grams);
  for (const text of ['', '0', '0.4', '10001', '-5', '1e3', '12,5', 'abc', '.']) assert.equal(readPortionGrams(meal, text), null, text);
  assert.equal(portionBasis(libraryMeal({ servingWeightGrams: null })), null);
  assert.equal(portionBasis(adaptFoodAnalysisResultToScannedFood(AI_MEAL)), null, 'AI results are not scaled');
  assert.equal(scaleLibraryMeal(adaptFoodAnalysisResultToScannedFood(AI_MEAL), 100), null);
});

// ------------------------------------------------- a small browser: virtual clock, page and Streamlit bridge

const clock = { now: 10_000, id: 0, timers: new Map<number, { at: number; run: () => void }>() };
const page = new Map<string, FakeInput>();
class FakeInput {
  value = ''; files: File[] = []; attributes = new Map<string, string>(); textContent = '';
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  querySelectorAll() { return []; }
  replaceChildren() {}
  focus() { focused = this; }
}
let focused: FakeInput | null = null;

type Sent = { id: string; action: string; payload: Record<string, unknown>; at: number };
type Reply = { result: unknown } | { error: string } | 'silence';
const FRAME = 'frame-1';
const bridge = { sent: [] as Sent[], raw: [] as Record<string, unknown>[], cancelled: [] as string[], open: new Set<string>(),
  answer: (_request: Sent, _progress: (value: unknown) => void): Reply => 'silence',
  postMessage(message: Record<string, unknown>) {
    if (message.type === 'cancel') { this.cancelled.push(String(message.id)); this.open.delete(String(message.id)); return; }
    if (message.type !== 'request') return;
    this.raw.push(message);
    const id = String(message.id);
    // The real bridge refuses a second request while one is open.
    if (this.open.size) { toApp({ type: 'response', id, kind: 'error', code: 'service_busy' }); return; }
    const request = { id, action: String(message.action), payload: message.payload as Record<string, unknown>, at: clock.now };
    this.sent.push(request); this.open.add(id);
    const reply = this.answer(request, progress => toApp({ type: 'response', id, kind: 'progress', progress }));
    if (reply === 'silence') return;
    this.open.delete(id);
    toApp({ type: 'response', id, ...('error' in reply ? { kind: 'error', code: reply.error } : { kind: 'result', result: reply.result }) });
  } };
function toApp(message: Record<string, unknown>) {
  window.dispatchEvent(Object.assign(new Event('message'), { source: bridge, origin: 'https://app.test',
    data: { channel: 'nutriai-food-analysis-v1', frame: FRAME, ...message } }));
}

let version = 0;
const ON = { enabled: true, embeddingModel: FOOD_EMBEDDING_MODEL_ID };
/** Each call is a new configuration, as when the owner changes the server settings. */
function configure(foodLibrary?: unknown): string {
  const id = (++version).toString(16).padStart(24, '0');
  toApp({ type: 'config', config: { ready: true, provider: 'Maxplus', model: 'vision-1', accessCodeRequired: false,
    notice: { en: 'Notice', th: 'Notice' }, version: id, ...(foodLibrary === undefined ? {} : { foodLibrary }) } });
  return id;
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

const PIN = '135792';
let app: typeof import('../src/store/appState.ts');
let vault: typeof import('../src/services/privateStorage.ts');
let scan: typeof import('../src/screens/foodScanController.ts');
let registry: typeof import('../src/services/foodAnalysisBackend.ts');
let screens: Record<'result' | 'queue' | 'scanner' | 'privacy' | 'nutrients', () => string>;
let embedded = 0;

before(async () => {
  const plaintext = new Map<string, string>();
  const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  define('indexedDB', indexedDB);
  define('localStorage', { getItem: (name: string) => plaintext.get(name) ?? null, setItem: (name: string, value: string) => plaintext.set(name, value),
    removeItem: (name: string) => plaintext.delete(name) });
  vault = await import('../src/services/privateStorage.ts');
  app = await import('../src/store/appState.ts');
  await vault.createPrivateVault(PIN);
  vault.privateStorage.setItem('nutriai_app_data_v2', JSON.stringify({ schemaVersion: 9, onboardingState: { status: 'completed', currentStep: 6 } }));
  app.initializeStore();

  define('HTMLInputElement', FakeInput);
  define('Worker', class {}); define('caches', {});
  define('createImageBitmap', async () => ({ width: 800, height: 600, close() {} }));
  performance.now = () => clock.now;
  const classList = { toggle() {}, contains: () => false, add() {}, remove() {} };
  define('document', Object.assign(new EventTarget(), { documentElement: { lang: '', classList, style: { setProperty() {}, removeProperty() {} } },
    getElementById: (id: string) => page.get(id) ?? null, querySelector: () => null, activeElement: null,
    querySelectorAll: (selector: string) => selector === '[data-scan-portion]'
      ? [...page].filter(([id]) => id.startsWith('scan-portion-step-')).map(([id, element]) => Object.assign(element, { dataset: { scanPortion: String(Number(id.split('-').at(-1)) / 10) } })) : [],
    createElement: () => ({ getContext: () => ({ fillRect() {}, drawImage() {} }),
      toBlob: (done: (blob: Blob) => void) => done(new Blob(['jpeg-bytes'], { type: 'image/jpeg' })) }) }));
  define('window', Object.assign(new EventTarget(), { setInterval: () => 0, clearInterval() {}, scrollTo() {},
    setTimeout: (run: () => void, ms = 0) => { clock.timers.set(++clock.id, { at: clock.now + ms, run }); return clock.id; },
    clearTimeout: (id: number) => { clock.timers.delete(id); },
    parent: { location: { href: 'https://app.test/' },
      document: { querySelector: () => ({ contentWindow: bridge, src: 'https://app.test/component/nutriai_food_bridge/index.html' }) } } }));

  registry = await import('../src/services/foodAnalysisBackend.ts');
  scan = await import('../src/screens/foodScanController.ts');
  screens = { result: (await import('../src/screens/FoodResultScreen.ts')).renderFoodResultScreen,
    queue: (await import('../src/components/FoodScan/FoodScanQueue.ts')).renderFoodScanQueue,
    scanner: (await import('../src/screens/ScannerScreen.ts')).renderScannerScreen,
    privacy: (await import('../src/screens/profile/DataPrivacyScreen.ts')).renderDataPrivacyScreen,
    nutrients: (await import('../src/components/Modals/NutrientDetailModal.ts')).renderNutrientDetailModal };
  (await import('../src/services/streamlitFoodAnalysis.ts')).initializeStreamlitFoodAnalysis();
  scan.bindFoodScanHandlers(); scan.activateFoodScanner();
});
after(() => { scan?.deactivateFoodScanner(); if (app?.store?.getState()) app.disposeStore(); });

beforeEach(() => {
  if (!scan) return;
  window.scanDiscard?.();
  Object.assign(bridge, { sent: [], raw: [], cancelled: [], open: new Set(), answer: () => 'silence' });
  page.clear(); clock.timers.clear(); clock.now += 60_000; focused = null; embedded = 0;
  app.store.updateUserPreferences({ onDeviceFoodRecognition: true });
  registerFoodEmbedder({ embed: async (_photo, { onProgress }) => {
    embedded++; onProgress?.({ phase: 'downloading', percent: 45.4 }); onProgress?.({ phase: 'fingerprint' }); return VECTOR;
  } });
});

const actions = () => bridge.sent.map(request => request.action);
const backend = (): FoodAnalysisBackend => registry.getFoodAnalysisBackend()!;
const request = (over: Partial<FoodAnalysisRequest> = {}): FoodAnalysisRequest => ({ photo: new Blob(['jpeg-bytes'], { type: 'image/jpeg' }),
  dishHint: '', language: 'en', signal: new AbortController().signal, ...over });
/** Runs one transport request to the end while the virtual clock moves. */
async function run(over: Partial<FoodAnalysisRequest> = {}): Promise<unknown> {
  let outcome: { value: unknown } | { error: unknown } | null = null;
  backend().analyze(request(over)).then(value => { outcome = { value }; }, error => { outcome = { error }; });
  await until(() => outcome !== null, 'the analysis ends');
  if ('error' in outcome!) throw (outcome as { error: unknown }).error;
  return (outcome! as { value: unknown }).value;
}
const PHOTO = btoa('jpeg-bytes');
const common = (configVersion: string) => ({ language: 'en', consent: true, configVersion, accessCode: '' });

// ------------------------------------------------- transport

test('library off: the message is exactly the old one and no fingerprint is made', async () => {
  const configVersion = configure();
  assert.equal('library' in backend(), false);
  bridge.answer = () => ({ result: AI_MEAL });
  assert.deepEqual(await run({ dishHint: 'basil', skipLibrary: true }), AI_MEAL);
  assert.equal(bridge.raw.length, 1);
  assert.deepEqual(bridge.raw[0], { channel: 'nutriai-food-analysis-v1', frame: FRAME, type: 'request', id: bridge.sent[0]!.id, action: 'analyze',
    payload: { photo: PHOTO, dishHint: 'basil', ...common(configVersion) } });
  assert.equal(embedded, 0);
});

test('a broken library entry in the config only switches the library off', async () => {
  for (const foodLibrary of [null, [], 'yes', { enabled: false, embeddingModel: FOOD_EMBEDDING_MODEL_ID }, { enabled: true }, { enabled: true, embeddingModel: '<b>' }]) {
    configure(foodLibrary);
    assert.equal('library' in backend(), false, JSON.stringify(foodLibrary));
  }
  configure(ON);
  assert.equal(typeof backend().library?.rejectMatch, 'function');
});

test('a match returns the stored meal and the photo never leaves the phone', async () => {
  const configVersion = configure(ON);
  const seen: FoodAnalysisProgress[] = [];
  bridge.answer = (_request, progress) => { progress({ percent: 12, stage: 'matching', completedBatches: 0, totalBatches: 6 }); return { result: LIBRARY_MEAL }; };
  assert.deepEqual(await run({ onProgress: progress => seen.push(progress) }), LIBRARY_MEAL);
  assert.deepEqual(actions(), ['lookup_food']);
  assert.deepEqual(bridge.sent[0]!.payload, { vector: VECTOR, embeddingModel: FOOD_EMBEDDING_MODEL_ID, ...common(configVersion) });
  assert.deepEqual(seen.map(({ percent, stage, downloadPercent }) => [percent, stage, downloadPercent]),
    [[10, 'downloading', 45], [11, 'fingerprint', undefined], [12, 'matching', undefined], [12, 'matching', undefined]]);
});

test('library choices are returned as they are', async () => {
  configure(ON);
  bridge.answer = () => ({ result: LIBRARY_CHOICES });
  assert.deepEqual(await run(), LIBRARY_CHOICES);
  assert.deepEqual(actions(), ['lookup_food']);
});

test('a miss sends the photo with the fingerprint, after the pacing step', async () => {
  const configVersion = configure(ON);
  const order: string[] = [], percents: number[] = [];
  bridge.answer = ({ action }) => { order.push(action); return { result: action === 'lookup_food' ? { kind: 'food_library_miss' } : AI_MEAL }; };
  assert.deepEqual(await run({ beforePhotoUpload: async () => { order.push('wait'); }, onProgress: progress => percents.push(progress.percent) }), AI_MEAL);
  assert.deepEqual(order, ['lookup_food', 'wait', 'analyze']);
  assert.deepEqual(bridge.sent[1]!.payload, { photo: PHOTO, dishHint: '', clientVector: VECTOR, embeddingModel: FOOD_EMBEDDING_MODEL_ID, ...common(configVersion) });
  assert.deepEqual(percents, [10, 11, 12, 14]);
});

test('without a usable fingerprint only the photo is sent', async () => {
  const configVersion = configure(ON);
  bridge.answer = () => ({ result: AI_MEAL });
  const plain = { photo: PHOTO, dishHint: '', ...common(configVersion) };
  await run({ recogniseOnDevice: false });
  registerFoodEmbedder({ embed: async () => { throw new Error('no model'); } });
  await run();
  registerFoodEmbedder(null);
  await run();
  assert.deepEqual(actions(), ['analyze', 'analyze', 'analyze']);
  for (const sent of bridge.sent) assert.deepEqual(sent.payload, plain);
});

test('a hint or a turned-down match goes straight to the AI', async () => {
  const configVersion = configure(ON);
  bridge.answer = () => ({ result: AI_MEAL });
  await run({ dishHint: 'papaya salad' });
  await run({ skipLibrary: true });
  assert.deepEqual(bridge.sent.map(sent => sent.payload), [
    { photo: PHOTO, dishHint: 'papaya salad', skipCache: true, ...common(configVersion) },
    { photo: PHOTO, dishHint: '', skipCache: true, ...common(configVersion) }]);
  assert.equal(embedded, 0);
});

test('a server on another model never gets a fingerprint from this phone', async () => {
  const configVersion = configure({ enabled: true, embeddingModel: 'another-model@1' });
  bridge.answer = () => ({ result: AI_MEAL });
  await run();
  assert.deepEqual(bridge.sent.map(sent => [sent.action, sent.payload]), [['analyze', { photo: PHOTO, dishHint: '', ...common(configVersion) }]]);
  assert.equal(embedded, 0);
});

test('a failed, unreadable or stuck lookup counts as a miss', async () => {
  configure(ON);
  const lookups: Reply[] = [{ error: 'service_error' }, { error: 'session_rate_limit' }, { error: 'request_invalid' }, { result: null },
    { result: { ...LIBRARY_MEAL, calories: -1 } }, { result: { ...LIBRARY_CHOICES, candidates: [] } }, 'silence'];
  for (const lookup of lookups) {
    Object.assign(bridge, { sent: [], cancelled: [] });
    bridge.answer = ({ action }) => action === 'lookup_food' ? lookup : { result: AI_MEAL };
    assert.deepEqual(await run(), AI_MEAL, JSON.stringify(lookup));
    assert.deepEqual(actions(), ['lookup_food', 'analyze']);
    // A refused fingerprint would make the server refuse the photo as well.
    assert.equal('clientVector' in bridge.sent[1]!.payload, lookup === 'silence' || !('error' in lookup) || lookup.error !== 'request_invalid');
    assert.deepEqual(bridge.cancelled, lookup === 'silence' ? [bridge.sent[0]!.id] : []);
  }
});

test('a wrong access code or an outdated consent ends the scan at the lookup, and the photo is not uploaded', async () => {
  for (const [code, message] of [['access_denied', 'The AI access code is incorrect. Check it and try again.'],
    ['consent_required', 'Confirm photo processing again before analysis.']] as const) {
    configure(ON);
    bridge.sent.length = 0;
    bridge.answer = () => ({ error: code });
    await assert.rejects(run(), { name: 'FoodAnalysisServiceError', code });
    assert.deepEqual(actions(), ['lookup_food'], code);

    bridge.sent.length = 0;
    await addPhotos(2); window.scanAnalyzePhoto();
    await until(() => items()[0]!.status === 'error' && !app.store.getState().foodScan.running, 'the scan ends');
    assert.deepEqual(items().map(item => [item.status, item.error]), [['error', message], ['ready', null]]);
    assert.deepEqual(actions(), ['lookup_food'], code);
    assert.equal(bridge.raw.some(sent => 'photo' in (sent.payload as object)), false);
  }
});

test('lookups for a queue of photos keep the one-per-second limit', async () => {
  configure(ON);
  bridge.answer = () => ({ result: LIBRARY_MEAL });
  await run(); await run(); await run();
  const gaps = bridge.sent.slice(1).map((sent, index) => sent.at - bridge.sent[index]!.at);
  assert.ok(gaps.every(gap => gap > 1000 && gap < 2000), String(gaps));
});

test('cancelling during the fingerprint, the lookup or the upload stops there', async () => {
  configure(ON);
  const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';
  const reading = new AbortController();
  registerFoodEmbedder({ embed: () => { reading.abort(); return new Promise(() => {}); } });
  await assert.rejects(run({ signal: reading.signal }), isAbort);
  assert.deepEqual(actions(), []);

  registerFoodEmbedder({ embed: async () => VECTOR });
  const looking = new AbortController();
  bridge.answer = () => { setImmediate(() => looking.abort()); return 'silence'; };
  await assert.rejects(run({ signal: looking.signal }), isAbort);
  assert.deepEqual(actions(), ['lookup_food']);
  assert.deepEqual(bridge.cancelled, [bridge.sent[0]!.id]);

  const uploading = new AbortController();
  bridge.answer = ({ action }) => { if (action !== 'analyze') return { result: { kind: 'food_library_miss' } }; setImmediate(() => uploading.abort()); return 'silence'; };
  await assert.rejects(run({ signal: uploading.signal }), isAbort);
  assert.deepEqual(bridge.open.size, 0);
});

// ------------------------------------------------- the queue and the review screen

const items = (): FoodScanItem[] => app.store.getState().foodScan.items;
async function addPhotos(count = 1, consent = true) {
  window.scanDiscard();
  app.store.openScannerMode('food');
  const input = new FakeInput();
  input.files = Array.from({ length: count }, (_, i) => new File(['x'], `${i}.jpg`, { type: 'image/jpeg' }));
  window.scanSelectPhoto(input as unknown as HTMLInputElement);
  await until(() => items().length === count && app.store.getState().foodScan.status === 'ready', 'photos are prepared');
  if (consent) window.scanConsent(true);
}
async function review(reply: unknown = LIBRARY_MEAL) {
  configure(ON);
  bridge.answer = () => ({ result: reply });
  await addPhotos(); window.scanAnalyzePhoto();
  await until(() => items()[0]!.status === 'review', 'the result arrives');
  window.scanReviewPhoto(items()[0]!.id);
  assert.equal(app.store.getState().currentScreen, 'foodResult');
}
const draft = () => app.store.getState().foodScan.review!;
/** Mounts the fields that the review screen renders. */
function mount() {
  const html = screens.result();
  for (const [, id] of html.matchAll(/id="(scan-[\w-]+)"/g)) page.set(id!, new FakeInput());
  for (const [, id, value] of html.matchAll(/<input id="(scan-[\w-]+)"[^>]*?value="([^"]*)"/gs)) page.get(id!)!.value = value!;
  return html;
}

test('without the library, photos are spaced exactly as before', async () => {
  configure();
  bridge.answer = () => ({ result: AI_MEAL });
  await addPhotos(2);
  const start = clock.now;
  window.scanAnalyzePhoto();
  await until(() => items().every(item => item.status === 'review'), 'both photos are done');
  assert.deepEqual(bridge.sent.map(sent => sent.at - start), [750, 6250]);
  assert.deepEqual(actions(), ['analyze', 'analyze']);
});

test('library matches do not wait for the image spacing, uploads after them do', async () => {
  configure(ON);
  let lookups = 0;
  bridge.answer = ({ action }) => ({ result: action === 'analyze' ? AI_MEAL : [0, 3].includes(lookups++) ? { kind: 'food_library_miss' } : LIBRARY_MEAL });
  await addPhotos(4); window.scanAnalyzePhoto();
  await until(() => items().every(item => item.status === 'review'), 'the queue is done');
  assert.deepEqual(actions(), ['lookup_food', 'analyze', 'lookup_food', 'lookup_food', 'lookup_food', 'analyze']);
  const at = bridge.sent.map(sent => sent.at);
  assert.ok(at[4]! - at[1]! < 5000, 'three lookups fit inside one image pause');
  assert.ok(at[5]! - at[1]! >= 5500, 'the second upload still waits');
});

test('turning off recognition on this phone sends the photo and never makes a fingerprint', async () => {
  configure(ON);
  bridge.answer = () => ({ result: LIBRARY_MEAL });
  app.store.updateUserPreferences({ onDeviceFoodRecognition: false });
  await addPhotos(); window.scanAnalyzePhoto();
  await until(() => items()[0]!.status === 'review', 'the server answers from the photo');
  assert.deepEqual(actions(), ['analyze']);
  assert.equal('clientVector' in bridge.sent[0]!.payload, false);
  assert.equal(embedded, 0);
});

test('the library result shows its badge, portion chips and "Not this dish"; an AI result does not', async () => {
  await review();
  const html = screens.result();
  assert.match(html, /From the NutriAI food library/);
  assert.equal([...html.matchAll(/class="ui-chip"/g)].length, 4);
  assert.match(html, /data-scan-portion="1"\s+aria-pressed="true"/);
  assert.match(html, /id="scan-reject-library" class="ui-secondary-button"/);
  assert.doesNotMatch(html, /match_Token-1/);
  await review({ ...LIBRARY_MEAL, servingWeightGrams: null });
  assert.match(screens.result(), /Not this dish/);
  assert.doesNotMatch(screens.result(), /scan-portion-grams/, 'no portion tools without a known weight');
  await review(AI_MEAL);
  assert.doesNotMatch(screens.result(), /food library|Not this dish|scan-portion-grams/);
});

test('changing the portion updates the open form in place and always starts from the library meal', async () => {
  await review();
  mount();
  let redraws = 0;
  const stop = app.store.subscribe(() => { redraws++; });
  const grams = page.get('scan-portion-grams')!;
  window.scanReviewInput('name', 'My basil pork'); window.scanReviewMeal('dinner');
  for (const step of [2, 1.5, 0.5, 2, 1.5]) window.scanPortionStep(step);
  assert.equal(draft().calories, '918');
  assert.equal(page.get('scan-review-calories')!.value, '918');
  assert.equal(draft().cookingFatInput, '21');
  assert.equal(grams.value, '525');
  assert.equal(page.get('scan-portion-step-15')!.attributes.get('aria-pressed'), 'true');
  assert.equal(page.get('scan-portion-step-10')!.attributes.get('aria-pressed'), 'false');
  assert.equal(page.get('scan-cooking-range')!.textContent, 'Estimated range: 15–27 g');
  assert.deepEqual([draft().name, draft().mealType, draft().servingDescription], ['My basil pork', 'dinner', '525 g (1.5× of One plate)']);
  assert.equal(app.store.getState().lastScannedFood, items()[0]!.result);
  assert.equal(items()[0]!.result!.micronutrients!.vitamins.find(n => n.key === 'vitamin_c')!.amount, 30);

  for (const text of ['7', '70', '700']) { grams.value = text; window.scanPortionGrams(text); }
  assert.equal(grams.value, '700', 'the text being typed is left alone');
  assert.equal(draft().calories, '1224');
  grams.value = ''; window.scanPortionGrams('');
  assert.equal(draft().calories, '1224', 'an empty field keeps the last portion');
  assert.equal(page.get('scan-portion-error')!.textContent, 'Enter a portion from 1 to 10,000 g.');
  window.scanSaveReviewedMeal();
  assert.equal(focused, grams, 'an unusable portion cannot be saved');
  assert.equal(items()[0]!.status, 'review');

  window.scanReviewInput('servingDescription', 'My bowl');
  window.scanPortionStep(1);
  assert.deepEqual([draft().calories, draft().servingDescription, draft().name], ['612', 'My bowl', 'My basil pork']);
  assert.equal(page.get('scan-portion-error')!.textContent, '');
  assert.equal(items()[0]!.result, items()[0]!.libraryMeal, '1x is the library meal itself');
  assert.equal(redraws, 0, 'nothing replaced the form');
  stop();
});

test('numbers the user corrected follow the portion instead of going back to the library values', async () => {
  await review(); mount();
  const type = (field: 'calories' | 'protein' | 'carbs', value: string) => {
    page.get(`scan-review-${field}`)!.value = value; window.scanReviewInput(field, value);
  };
  const numbers = () => [draft().calories, draft().protein, draft().carbs, draft().fat];
  type('calories', '700'); type('protein', '40'); type('carbs', '');
  window.scanPortionStep(1.5);
  assert.deepEqual(numbers(), ['1050', '60', '', '42'], 'an emptied field stays unknown; an untouched one follows the library');
  assert.equal(page.get('scan-review-protein')!.value, '60');
  // Every digit is a portion of its own; the small ones must not wear the correction down.
  for (const text of ['3', '35', '350']) window.scanPortionGrams(text);
  assert.deepEqual(numbers(), ['700', '40', '', '28']);
  type('protein', '12,5'); window.scanPortionGrams('350');
  assert.equal(draft().protein, '12,5', 'the same weight changes nothing');
  window.scanPortionStep(2);
  assert.equal(draft().protein, '12,5', 'text that is not a number is left for the user to fix');
  type('protein', '62'); type('calories', '1300');
  window.scanPortionStep(0.5);
  assert.deepEqual(numbers(), ['325', '15.5', '', '14'], 'a new correction at 2x counts, and typing the library number ends one');

  for (const field of ['name', 'servingDescription', 'calories', 'protein', 'carbs', 'fat'] as const) page.get(`scan-review-${field}`)!.value = draft()[field];
  window.scanReviewInput('name', 'Corrected basil pork'); page.get('scan-review-name')!.value = 'Corrected basil pork';
  window.scanSaveReviewedMeal();
  const saved = app.store.getState().meals.find(meal => meal.name === 'Corrected basil pork')!;
  const { calories, protein, carbs, fat } = saved.nutritionSnapshot!;
  assert.deepEqual([calories, protein, carbs, fat], [325, 15.5, null, 14]);
  assert.deepEqual(saved.scanAnalysis!.editedFields, ['name', 'calories', 'carbs']);
  assert.equal(saved.scanAnalysis!.originalNutrition.calories, 306);
});

test('a cooking-fat correction follows the portion, with the fat and energy it added', async t => {
  t.mock.method(app.store, 'isSpecialProgramUnlocked', () => true);
  await review(); mount();
  const numbers = () => [draft().calories, draft().fat, draft().cookingFatGrams, draft().cookingFatInput, page.get('scan-review-cookingFatGrams')!.value];
  window.scanCookingPreset('more');
  assert.deepEqual(numbers(), ['648', '32', '18', '18', '18']);
  window.scanPortionStep(1.5);
  assert.deepEqual(numbers(), ['972', '48', '27', '27', '27']);
  window.scanCookingPreset('regular');
  assert.deepEqual(numbers(), ['918', '42', '21', '21', '21']);
  page.get('scan-review-cookingFatGrams')!.value = '30'; window.scanCookingDraft('30');
  window.scanPortionStep(1);
  assert.deepEqual(numbers(), ['612', '28', '14', '20', '20'], 'typing that was not applied yet is kept too');
});

test('the diary gets the scaled meal, and never the library token', async () => {
  await review();
  mount();
  window.scanReviewInput('name', 'My basil pork'); window.scanPortionStep(0.5);
  for (const field of ['name', 'servingDescription', 'calories', 'protein', 'carbs', 'fat'] as const) page.get(`scan-review-${field}`)!.value = draft()[field];
  window.scanSaveReviewedMeal();
  assert.equal(items()[0]?.status ?? 'saved', 'saved');
  const meal = app.store.getState().meals.find(entry => entry.name === 'My basil pork')!;
  assert.deepEqual([meal.calories, meal.protein, meal.carbs, meal.fat], [306, 15.5, 31.5, 14]);
  assert.equal(meal.micronutrients!.minerals.find(n => n.key === 'sodium')!.amount, 600);
  assert.equal(meal.micronutrients!.minerals.find(n => n.key === 'calcium')!.amount, null);
  assert.deepEqual(meal.scanAnalysis!.editedFields, ['name']);
  assert.equal(meal.scanAnalysis!.originalServingWeightGrams, 175);
  assert.equal(meal.scanAnalysis!.originalCookingFat!.estimatedGrams, 7);
  assert.equal(meal.scanAnalysis!.analysisProvider, 'NutriAI food library');
  assert.equal(meal.portion.servingDescription, '175 g (0.5× of One plate)');
  const saved = vault.privateStorage.getItem('nutriai_app_data_v2')!;
  assert.match(saved, /My basil pork/);
  assert.doesNotMatch(saved, /cacheMatch|match_Token-1/);
});

test('the nutrient table does not call rescaled library values the original portion', async () => {
  const original = /estimates for the original analyzed portion/, scaled = /Nutrient values follow the portion you choose/;
  await review(); mount(); window.scanPortionStep(1.5);
  app.store.openNutrientModal({ type: 'scanned' });
  assert.match(screens.nutrients(), scaled); assert.doesNotMatch(screens.nutrients(), original);
  const saved = app.store.getState().meals.find(meal => meal.scanAnalysis?.analysisProvider === 'NutriAI food library')!;
  app.store.openNutrientModal({ type: 'meal', mealId: saved.id });
  assert.match(screens.nutrients(), scaled); assert.doesNotMatch(screens.nutrients(), original);
  await review(AI_MEAL); app.store.openNutrientModal({ type: 'scanned' });
  assert.match(screens.nutrients(), original); assert.doesNotMatch(screens.nutrients(), scaled);
  app.store.closeNutrientModal();
});

test('the scanner and the privacy page say where photos go, with and without the library', () => {
  configure(ON); app.store.openScannerMode('food');
  assert.match(screens.scanner(), /Only photos that need AI go to Maxplus · vision-1\./);
  assert.doesNotMatch(screens.scanner(), /Your photos will be processed by/);
  assert.match(screens.privacy(), /Notice Reviewed nutrition stays in your encrypted browser vault/);
  assert.doesNotMatch(screens.privacy(), /When you approve AI analysis/);
  configure();
  assert.match(screens.scanner(), /Your photos will be processed by Maxplus · vision-1\./);
  assert.match(screens.privacy(), /When you approve AI analysis, the selected food photo passes through/);
  assert.doesNotMatch(screens.privacy() + screens.scanner(), /Notice Reviewed|food library first/);
});

test('"Not this dish" reports the match, then analyzes the same photo with AI', async () => {
  for (const reported of [{ result: { kind: 'cache_match_rejected' } }, { error: 'selection_expired' }, 'silence'] as Reply[]) {
    await review();
    mount(); window.scanReviewInput('calories', '999'); window.scanPortionStep(2);
    const { id } = items()[0]!;
    bridge.sent.length = 0;
    bridge.answer = ({ action }) => action === 'reject_cache_match' ? reported : { result: AI_MEAL };
    window.scanRejectLibraryMeal();
    const state = app.store.getState();
    assert.deepEqual([state.currentScreen, state.lastScannedFood, state.foodScan.review, state.foodScan.reviewItemId], ['scanner', null, null, null]);
    await until(() => items()[0]!.status === 'review', 'the AI result arrives');
    assert.deepEqual(actions(), ['reject_cache_match', 'analyze'], JSON.stringify(reported));
    assert.equal(bridge.sent[0]!.payload.cacheToken, 'match_Token-1');
    assert.deepEqual([bridge.sent[1]!.payload.skipCache, bridge.sent[1]!.payload.dishHint, bridge.sent[1]!.payload.photo], [true, '', PHOTO]);
    assert.equal('clientVector' in bridge.sent[1]!.payload, false);
    const item = items()[0]!;
    assert.deepEqual([item.id, item.result!.calories, item.review!.calories, item.libraryMeal, item.portionInput], [id, 612, '612', undefined, undefined]);
  }
});

test('"Not this dish" waits for a running photo and for a missing consent', async () => {
  configure(ON);
  let lookups = 0;
  bridge.answer = ({ action }) => action === 'lookup_food' && lookups++ === 0 ? { result: LIBRARY_MEAL } : 'silence';
  await addPhotos(2); window.scanAnalyzePhoto();
  await until(() => items()[0]!.status === 'review' && bridge.sent.length === 2, 'the second photo is being looked up');
  window.scanReviewPhoto(items()[0]!.id); window.scanRejectLibraryMeal();
  await ticks();
  assert.deepEqual(actions(), ['lookup_food', 'lookup_food'], 'nothing is sent beside the open request');
  assert.equal(items()[0]!.status, 'queued');
  bridge.answer = () => ({ result: AI_MEAL });
  await until(() => items().every(item => item.status === 'review'), 'both photos are done');
  assert.deepEqual(actions(), ['lookup_food', 'lookup_food', 'analyze', 'reject_cache_match', 'analyze']);

  await review();
  app.store.updateFoodScan({ consent: false });
  bridge.sent.length = 0;
  window.scanRejectLibraryMeal(); await ticks();
  assert.deepEqual([items()[0]!.status, items()[0]!.skipLibrary, app.store.getState().foodScan.error],
    ['ready', true, 'Confirm photo processing before analysis.']);
  assert.deepEqual(actions(), []);
  bridge.answer = () => ({ result: AI_MEAL });
  window.scanConsent(true); window.scanAnalyzePhoto();
  await until(() => items()[0]!.status === 'review', 'the AI result arrives');
  assert.deepEqual(actions(), ['reject_cache_match', 'analyze']);
});

test('library choices: picking one needs no hint, and "None of these" goes to the AI', async () => {
  configure(ON);
  bridge.answer = () => ({ result: LIBRARY_CHOICES });
  await addPhotos(); window.scanAnalyzePhoto();
  await until(() => items()[0]!.status === 'needs_choice', 'choices arrive');
  app.store.openScannerMode('food');
  const html = screens.queue();
  assert.match(html, /Similar dishes in the NutriAI food library/);
  assert.match(html, /None of these, analyze with AI/);
  assert.doesNotMatch(html, /Which food is in this photo\?|Retry this photo/);
  bridge.answer = () => ({ result: LIBRARY_MEAL });
  window.scanChooseFood(items()[0]!.id, 'option-1');
  await until(() => items()[0]!.status === 'review', 'the stored meal arrives');
  assert.deepEqual(actions(), ['lookup_food', 'confirm_food']);
  assert.equal(items()[0]!.dishHint, '');

  bridge.sent.length = 0;
  bridge.answer = ({ action }) => ({ result: action === 'lookup_food' ? LIBRARY_CHOICES : AI_MEAL });
  await addPhotos(); window.scanAnalyzePhoto();
  await until(() => items()[0]!.status === 'needs_choice', 'choices arrive');
  app.store.openScannerMode('food');
  window.scanAnalyzeWithAI(items()[0]!.id);
  await until(() => items()[0]!.status === 'review', 'the AI result arrives');
  assert.deepEqual(actions(), ['lookup_food', 'analyze']);
  assert.deepEqual([bridge.sent[1]!.payload.skipCache, bridge.sent[1]!.payload.dishHint], [true, '']);
  assert.ok(bridge.cancelled.includes('lookup-1'), 'the unused choices are released');
});

test('an AI choice still becomes the hint, as before', async () => {
  configure();
  bridge.answer = ({ action }) => ({ result: action === 'analyze' ? { ...LIBRARY_CHOICES, source: undefined } : AI_MEAL });
  await addPhotos(); window.scanAnalyzePhoto();
  await until(() => items()[0]!.status === 'needs_choice', 'choices arrive');
  app.store.openScannerMode('food');
  assert.match(screens.queue(), /Which food is in this photo\?[\s\S]*Retry this photo/);
  window.scanChooseFood(items()[0]!.id, 'option-1');
  assert.equal(items()[0]!.dishHint, 'Pad kra pao');
  await until(() => items()[0]!.status === 'review', 'the result arrives');
});
