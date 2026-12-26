/** Scans with credits, from the press to the result: the countdown, cancel, and a result that comes back after a lost connection. */
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { API, BILLING, ME, PIN, TOKEN, announce, bridgeWindow, elements, emit, except, healthy, service, settle, toApp, type Asked } from './support/billing.ts';
import nutrientCatalog from '../src/data/foodAnalysisNutrients.json' with { type: 'json' };
import type { FoodScanItem } from '../src/types/index.ts';

// ------------------------------------------------- a clock, a page, and the scan server

const clock = { now: 1_000_000, id: 0, timers: new Map<number, { at: number; run: () => void }>() };
const born = Date.now() - clock.now;
class FakeElement { id = ''; value = ''; textContent = ''; files: File[] = []; style = { width: '', setProperty() {} }; classList = { toggle() {}, add() {}, remove() {} };
  setAttribute() {} querySelector() { return null; } querySelectorAll() { return []; } replaceChildren() {} scrollIntoView() {} focus() { Object.assign(document, { activeElement: this }); } }
Object.assign(globalThis, { Worker: class {}, caches: {}, HTMLInputElement: FakeElement, HTMLElement: FakeElement, createImageBitmap: async () => ({ width: 800, height: 600, close() {} }),
  setTimeout: (run: () => void, ms = 0) => { clock.timers.set(++clock.id, { at: clock.now + ms, run }); return clock.id; }, clearTimeout: (id: number) => { clock.timers.delete(id); } });
performance.now = () => clock.now; Date.now = () => born + clock.now;
Object.assign(document, { documentElement: Object.assign(document.documentElement, { style: { setProperty() {}, removeProperty() {} }, classList: { toggle() {}, add() {}, remove() {}, contains: () => false } }),
  createElement: () => ({ getContext: () => ({ fillRect() {}, drawImage() {} }), toBlob: (done: (blob: Blob) => void) => done(new Blob(['jpeg-bytes'], { type: 'image/jpeg' })) }) });
const mount = (id: string) => { const element = Object.assign(new FakeElement(), { id }); elements.set(id, element as never); return element; };

const unmount = (id: string) => { if (document.activeElement?.id === id) Object.assign(document, { activeElement: null }); elements.delete(id); };

/** Lets everything happen that happens within this time. */
async function pass(ms: number) {
  const end = clock.now + ms;
  for (;;) {
    await settle(6);
    const next = [...clock.timers].sort((a, b) => a[1].at - b[1].at)[0];
    if (!next || next[1].at > end) break;
    clock.timers.delete(next[0]); clock.now = Math.max(clock.now, next[1].at); next[1].run();
  }
  clock.now = end; await settle(6);
}

interface Sent { id: string; action: string; at: number; payload: Record<string, unknown> & { billing?: { token: string; resumeKey: string }; jobId?: string; libraryOnly?: boolean } }
type Reply = { result: unknown } | { error: string } | 'silence';
const server = { sent: [] as Sent[], cancelled: [] as string[], answer: (_request: Sent): Reply => 'silence' };
const reply = (id: string, answer: Reply) => { if (answer !== 'silence') toApp({ type: 'response', id, ...('error' in answer ? { kind: 'error', code: answer.error } : { kind: 'result', result: structuredClone(answer.result) }) }); };
bridgeWindow.postMessage = message => {
  if (message.type === 'cancel') server.cancelled.push(String(message.id));
  if (message.type !== 'request') return;
  const request = { id: String(message.id), action: String(message.action), payload: message.payload as Sent['payload'], at: clock.now };
  server.sent.push(request); reply(request.id, server.answer(request));
};
/** The photo is with the AI. */
const start = (id: string, charged = 3) => toApp({ type: 'response', id, kind: 'progress', credits: { charged, started: true }, progress: { percent: 15, stage: 'meal', completedBatches: 0, totalBatches: 6 } });
const used = (id: string, creditsUsed: number) => toApp({ type: 'response', id, kind: 'cancelled', creditsUsed });

const profile = Object.fromEntries(Object.entries(nutrientCatalog).map(([category, items]) => [category, items.map((item, index) => ({ ...item, source: 'ai_estimate', note: null, amount: index + 1, confidence: 0.5 }))]));
const MEAL = { foodName: 'Pad kra pao', servingDescription: 'One plate', servingWeightGrams: 350, calories: 612, protein: 31, carbs: 63, fat: 28, overallConfidence: 0.8, ingredients: ['Pork'], warnings: [],
  analysisProvider: 'Maxplus', analysisModel: 'vision-1', cookingFat: { estimatedGrams: 14, rangeMinGrams: 10, rangeMaxGrams: 18, confidence: null, sources: [], assumptions: [] }, micronutrients: profile };
const FOUND = { ...MEAL, analysisProvider: 'NutriAI food library', overallConfidence: null, cacheMatch: { token: 'match-1' } };
const MISS = { kind: 'food_library_miss' };
const choices = (selectionToken: string, more = {}) => ({ kind: 'food_choices', selectionToken, question: 'Which one?', candidates: [1, 2].map(n => ({ id: `option-${n}`, name: `Dish ${n}`, description: 'One plate', confidence: 0.4, reason: 'Basil' })), ...more });

const vault = await import('../src/services/privateStorage.ts');
const app = await import('../src/store/appState.ts');
const { registerFoodEmbedder, FOOD_EMBEDDING_MODEL_ID } = await import('../src/services/foodEmbedding.ts');
const { setLanguage } = await import('../src/i18n/index.ts');
const records = await import('../src/services/paidScanRecords.ts');
const credits = await import('../src/services/scanCredits.ts');
const { isBillingAvailable } = await import('../src/services/streamlitFoodAnalysis.ts');
const scan = await import('../src/screens/foodScanController.ts');
const screens = { scanner: (await import('../src/screens/ScannerScreen.ts')).renderScannerScreen, pill: (await import('../src/components/FoodScan/FoodScanActivity.ts')).renderFoodScanActivity,
  result: (await import('../src/screens/FoodResultScreen.ts')).renderFoodResultScreen,
  dish: (await import('../src/screens/SharedTableScreen.ts')).renderSharedDishSheet, table: (await import('../src/screens/SharedTableScreen.ts')).renderSharedTableScreen, batch: (await import('../src/components/Modals/MealPrepBatchModal.ts')).renderMealPrepBatchModal };
const [{ bindSharedTable }, { bindMealPrep }] = [await import('../src/screens/sharedTableController.ts'), await import('../src/screens/mealPrepController.ts')];
const LIBRARY = { foodLibrary: { enabled: true, embeddingModel: FOOD_EMBEDDING_MODEL_ID } };
const FINGERPRINT = [1, ...Array<number>(383).fill(0)];
let version = 0;
const setUp = (billing: unknown = BILLING, more: object = LIBRARY, session?: string) => announce(billing, { version: (++version).toString(16).padStart(24, '0'), ...more }, session);
const signIn = () => vault.privateStorage.setItem('nutriai_billing_session', JSON.stringify({ api: API, token: TOKEN }));
const wallet = (total: number, held = 0) => except('/v1/me', { body: { ...ME, wallet: { ...ME.wallet, other: total, total, held } } });

setLanguage('en');
/** paid-scan-queue-classic.test.ts runs all of this again in the other look: nobody may pay without seeing the price, whatever the app looks like. */
const LOOK = (globalThis as { testLook?: 'plate' | 'classic' }).testLook ?? 'plate';
let draws = 0;
before(async () => {
  await vault.createPrivateVault(PIN);
  vault.privateStorage.setItem('nutriai_app_data_v2', JSON.stringify({ schemaVersion: 9, onboardingState: { status: 'completed', currentStep: 6 } }));
  Object.assign(window, { openProfileSubpage: (page: string) => app.store.setProfileSubpage(page as 'ai_credits'), closeProfileConfirmModal: () => app.store.closeProfileConfirmModal() });
  scan.bindFoodScanHandlers(); bindSharedTable(); bindMealPrep(); open();
});
after(() => { scan.deactivateFoodScanner(); if (app.store?.getState()) app.disposeStore(); });
/** As main.ts does it after every unlock. */
function open() { app.initializeStore(); app.store.updateUserPreferences({ look: LOOK }); scan.activateFoodScanner(); app.store.subscribe(() => { draws++; scan.syncFoodScanLifecycle(); if (!state().countdown) unmount('scan-countdown-cancel'); }); scan.syncFoodScanLifecycle(); }
async function lock() { emit('nutriai:lock-start'); await vault.lockPrivateStorage(); scan.deactivateFoodScanner(); app.disposeStore(); emit('nutriai:lock-end'); }
async function unlock() { await vault.unlockPrivateVault(PIN); open(); }

beforeEach(async () => {
  app.store.setScreen('dashboard'); server.answer = () => 'silence'; service.answer = healthy;
  window.scanDiscard(); question()?.onConfirm(); await pass(60_000);
  elements.clear(); clock.timers.clear(); clock.now += 60_000;
  Object.assign(document, { hidden: false, activeElement: null }); vault.privateStorage.removeItem('nutriai_paid_scan'); signIn();
  registerFoodEmbedder({ embed: async () => FINGERPRINT });
  setUp(); app.store.updateFoodScan({ notice: null }); await settle();
  server.sent.length = server.cancelled.length = service.asked.length = 0;
});

const state = () => app.store.getState().foodScan;
const items = (): FoodScanItem[] => state().items;
const sent = (action: string) => server.sent.filter(request => request.action === action);
const uploads = () => sent('analyze');
const tokens = () => service.asked.filter(asked => asked.path === '/v1/scan-token');
const notice = () => state().notice?.text.replace('{0}', String(state().notice?.value));
const question = () => app.store.getState().profileConfirmModal;
const statuses = () => items().map(item => item.status).join();
async function addPhotos(count = 1) {
  app.store.openScannerMode('food'); await settle();
  const total = items().length + count, input = new FakeElement();
  input.files = Array.from({ length: count }, (_, i) => new File(['x'], `${i}.jpg`, { type: 'image/jpeg' }));
  window.scanSelectPhoto(input as unknown as HTMLInputElement); await pass(0);
  assert.equal(items().length, total);
  window.scanConsent(true);
}
/** The library's answers one after the other. The AI is silent until a test says something. */
const library = (...answers: Reply[]) => { server.answer = request => request.action === 'lookup_food' ? answers.shift() ?? { result: MISS } : 'silence'; };
/** Clears the queue, whatever it costs. */
const drop = () => { window.scanDiscard(); question()?.onConfirm(); };
/** One photo that is with the AI. Gives its job number. */
async function scanning(photos = 1) {
  library(); await addPhotos(photos); window.scanAnalyzePhoto(); await pass(3000);
  const { id } = uploads()[0]!;
  start(id); await settle();
  return id;
}

// ------------------------------------------------- the countdown

test('nothing leaves before the 3 seconds are over, then exactly one photo', async () => {
  library(); await addPhotos();
  assert.match(screens.scanner(), /Uses 3 credits\. You can cancel for free within 3 seconds after you press Scan\./);
  window.scanAnalyzePhoto(); await pass(2900);
  assert.deepEqual([sent('lookup_food').length, uploads().length, state().countdown?.seconds, app.store.getState().currentScreen, tokens().length], [1, 0, 1, 'scanner', 1]);
  assert.deepEqual(records.paidScans(), []);
  const html = screens.scanner();
  assert.match(html, /Sending your photo to the AI in 3 seconds\. Cancel now and no credits are used\. After it is sent, canceling does not return them\./);
  assert.match(html, /Cancel \(no credits used\)/); assert.doesNotMatch(html, /scan-analyze-photos|scan-stop-analysis/);
  await pass(100);
  const [upload] = uploads(), [record] = records.paidScans();
  assert.deepEqual([uploads().length, state().countdown, app.store.getState().currentScreen], [1, null, 'dashboard']);
  assert.deepEqual(upload!.payload.billing, { token: 'aaa.bbb.ccc', resumeKey: record!.resumeKey }); assert.deepEqual([record!.jobId, record!.price, tokens()[0]!.body], [upload!.id, 3, { jobId: upload!.id }]);
  assert.equal('libraryOnly' in upload!.payload, false);
});

test('a slow library is waited for, and until its answer a cancel is free', async () => {
  library('silence'); await addPhotos(); window.scanAnalyzePhoto(); await pass(5000);
  assert.deepEqual([uploads().length, app.store.getState().currentScreen], [0, 'dashboard']);
  reply(sent('lookup_food')[0]!.id, { result: MISS }); await pass(0);
  assert.equal(uploads().length, 1);

  drop(); used(uploads()[0]!.id, 0); await pass(6000); server.sent.length = 0;
  library('silence'); await addPhotos(); window.scanAnalyzePhoto(); await pass(4000);
  assert.match(screens.pill(), /Cancel now and no credits are used\./); app.store.openScannerMode('food'); assert.match(screens.scanner(), /Cancel now and no credits are used\./);
  window.scanCancelAnalysis(); assert.equal(question(), null); await pass(20_000);
  assert.deepEqual([uploads().length, statuses(), records.paidScans().length, notice()], [0, 'ready', 0, 'Canceled. No credits used.']);
});

test('all photos found: the countdown ends at once and costs nothing, not even a permission', async () => {
  library({ result: FOUND }, { result: FOUND }); await addPhotos(2); window.scanAnalyzePhoto(); await pass(2500);
  assert.deepEqual([statuses(), state().countdown, app.store.getState().currentScreen, state().running], ['review,review', null, 'scanner', false]); await pass(5000);
  assert.deepEqual([uploads().length, tokens().length, app.store.getState().currentScreen], [0, 0, 'scanner']);
});

test('one of three found: the countdown goes on, and two photos are sent', async () => {
  library({ result: FOUND }); await addPhotos(3);
  assert.match(screens.scanner(), /Up to 9 credits for 3 photos\. Photos found in the food library are free\..*You can cancel for free within 3 seconds/s);
  window.scanAnalyzePhoto(); await pass(1000);
  assert.deepEqual([items()[0]!.status, state().countdown?.items.length], ['review', 2]); await pass(2500);
  assert.equal(uploads().length, 1); start(uploads()[0]!.id); reply(uploads()[0]!.id, { result: MEAL }); await pass(6000);
  assert.deepEqual([uploads().length, new Set(tokens().map(asked => (asked.body as { jobId: string }).jobId)).size], [2, 2]);
  reply(uploads()[1]!.id, { result: MEAL }); await pass(1000); assert.equal(statuses(), 'review,review,review');
});

test('a cancel in the countdown is free, and the photos are ready again', async () => {
  library(); await addPhotos(2); mount('scan-countdown-cancel'); const said = mount('scan-notice'); window.scanAnalyzePhoto(); await pass(2900);
  assert.equal(document.activeElement?.id, 'scan-countdown-cancel');
  window.scanCancelCountdown(); await pass(20_000);
  assert.deepEqual([uploads().length, statuses(), notice(), state().countdown, state().running, document.activeElement], [0, 'ready,ready', 'Canceled. No credits used.', null, false, said]);
  assert.match(screens.scanner(), /role="status" tabindex="-1">Canceled\. No credits used\./); assert.deepEqual(records.paidScans(), []);
  window.scanAnalyzePhoto(); assert.equal(notice(), undefined); await pass(3000); assert.equal(uploads().length, 1);
});

test('an app that is hidden, offline or locked sends nothing, and does not start again by itself', async () => {
  for (const [stop, words] of [[() => { Object.assign(document, { hidden: true }); emit('visibilitychange'); }, /not in front\. Press Scan again/], [() => emit('offline'), /no internet connection/]] as const) {
    library(); await addPhotos(2); window.scanAnalyzePhoto(); await pass(1500); stop(); await settle();
    assert.deepEqual([statuses(), state().countdown], ['ready,ready', null]); assert.match(notice()!, words);
    Object.assign(document, { hidden: false }); emit('visibilitychange'); emit('online'); await pass(20_000);
    assert.deepEqual([uploads().length, statuses()], [0, 'ready,ready']); window.scanDiscard();
  }
  library(); await addPhotos(2); window.scanAnalyzePhoto(); await pass(1500); await lock(); await pass(20_000); await unlock(); await pass(20_000);
  assert.deepEqual([uploads().length, items().length], [0, 0]);
  await addPhotos(); window.scanAnalyzePhoto(); await pass(1500); emit('pagehide'); await pass(20_000); assert.deepEqual([uploads().length, items().length], [0, 0]);
});

test('another screen of the app is no cancel, and the pill shows the countdown there', async () => {
  library(); await addPhotos(); window.scanAnalyzePhoto(); app.store.setScreen('diary'); await pass(1100);
  const pill = screens.pill(); assert.match(pill, /id="scan-activity-percent"[^>]*>2</); assert.match(pill, /scanCancelCountdown\(\)" class="food-scan-activity-cancel" aria-label="Cancel \(no credits used\)"/);
  await pass(1900); assert.deepEqual([uploads().length, app.store.getState().currentScreen], [1, 'diary']);
  start(uploads()[0]!.id); assert.match(screens.pill(), /Your photo is with the AI\. If you cancel now, you lose 3 credits\. If something goes wrong on our side, we return them automatically\./);
});

test('a cancel on the barcode tab says there that it was free, and the open scanner says what a lock does to a paid scan', async () => {
  library(); await addPhotos(); assert.match(screens.scanner(), /a result you paid for can be fetched for 20 minutes/); window.scanAnalyzePhoto(); app.store.openScannerMode('barcode'); assert.match(screens.pill(), /Sending your photo to the AI/);
  window.scanCancelCountdown(); await settle(); assert.match(screens.pill(), /Canceled\. No credits used\./); assert.match(screens.pill(), /scanCloseNotice/); app.store.openScannerMode('food'); assert.equal(screens.pill(), ''); assert.match(screens.scanner(), /Canceled\. No credits used\./);
  app.store.updateFoodScan({ notice: null }); app.store.openScannerMode('barcode'); assert.equal(screens.pill(), '');
});

test('the barcode tab and the review of another result do not hide the countdown', async () => {
  library({ result: FOUND }); await addPhotos(2); window.scanAnalyzePhoto(); await pass(1000); assert.equal(screens.pill(), '');
  app.store.openScannerMode('barcode'); assert.match(screens.pill(), /scanCancelCountdown/); window.scanReviewPhoto(items()[0]!.id); assert.match(screens.pill(), /scanCancelCountdown/);
  await pass(3000); assert.equal(uploads().length, 1); assert.equal(screens.pill(), '');
});

test('without a food library, and without a fingerprint, the photo waits for the 3 seconds too', async () => {
  for (const [more, embed] of [[{}, async () => FINGERPRINT], [LIBRARY, async () => { throw new Error('no model'); }]] as const) {
    registerFoodEmbedder({ embed }); setUp(BILLING, more); await settle(); library(); await addPhotos(5); window.scanAnalyzePhoto(); await pass(2990); assert.equal(uploads().length, 0);
    await pass(10); assert.deepEqual([uploads().length, 'billing' in uploads()[0]!.payload, 'clientVector' in uploads()[0]!.payload], [1, true, false]);
    for (let i = 0; i < 5; i++) { reply(uploads()[i]!.id, { result: MEAL }); await pass(6000); }
    assert.deepEqual([uploads().length, state().countdown, statuses()], [5, null, 'review,review,review,review,review']); assert.ok(uploads().every((upload, i, all) => !i || upload.at - all[i - 1]!.at >= 5500)); window.scanDiscard(); server.sent.length = 0; clock.now += 10_000;
  }
});

test('one countdown for a press, a new one for the next press, and none for a pick or the free run', async () => {
  library(); await addPhotos(2); window.scanAnalyzePhoto(); await pass(3000);
  const first = uploads()[0]!.id; start(first); reply(first, { error: 'provider_timeout' }); await pass(6000);
  assert.equal(items()[0]!.status, 'error'); assert.equal(state().countdown, null);
  const second = uploads()[1]!.id; start(second); reply(second, { result: choices(second) }); await pass(1000); app.store.openScannerMode('food');
  assert.match(screens.scanner(), /Maxplus took too long\. Retry or enter nutrition manually\. Your credits were returned\./);
  server.answer = request => request.action === 'confirm_food' ? { result: { ...MEAL, micronutrients: profile, missingNutrients: { token: 'free-run', batches: 1 } } } : 'silence';
  window.scanChooseFood(items()[1]!.id, 'option-1'); assert.equal(state().countdown ?? null, null); await pass(6000);
  assert.deepEqual([sent('confirm_food').length, 'billing' in sent('confirm_food')[0]!.payload, items()[1]!.status], [1, false, 'review']);
  library(); app.store.openScannerMode('food'); window.scanRetryPhoto(items()[0]!.id); await pass(2900); assert.deepEqual([state().countdown?.seconds, uploads().length, app.store.getState().currentScreen], [1, 2, 'scanner']);
  await pass(3000); assert.equal(uploads().length, 3); assert.equal(app.store.getState().currentScreen, 'scanner');
  reply(uploads()[2]!.id, { result: MEAL }); await pass(1000);
  window.scanReviewPhoto(items()[1]!.id); window.scanCompleteNutrients(); await pass(6000); assert.deepEqual([sent('complete_nutrients').length, state().countdown ?? null], [1, null]);
});

test('a press during a countdown starts it anew for both, so one Cancel is true for all', async () => {
  library(); await addPhotos(2); window.scanAnalyzePhoto(); await pass(3000); reply(uploads()[0]!.id, { error: 'photo_invalid' }); await pass(6000); reply(uploads()[1]!.id, { error: 'photo_invalid' }); await pass(6000);
  assert.equal(statuses(), 'error,error'); server.sent.length = 0; app.store.openScannerMode('food');
  window.scanRetryPhoto(items()[0]!.id); await pass(2000); window.scanRetryPhoto(items()[1]!.id); await pass(0);
  assert.deepEqual([state().countdown?.seconds, state().countdown?.items.length], [3, 2]); await pass(2900); assert.equal(uploads().length, 0);
  window.scanCancelCountdown(); await pass(10_000); assert.deepEqual([uploads().length, statuses()], [0, 'ready,ready']);
});

test('"Not this dish" and the portion check have their own countdown', async () => {
  app.store.updateUserPreferences({ detailedMode: true });
  library({ result: FOUND }); await addPhotos(); window.scanAnalyzePhoto(); await pass(1000); const [item] = items(); window.scanReviewPhoto(item!.id);
  assert.match(screens.result(), /Not this dish.*Uses 3 credits\./s); window.scanRejectLibraryMeal(); await pass(2900);
  assert.deepEqual([uploads().length, state().countdown?.seconds], [0, 1]); window.scanCancelCountdown(); await settle(); assert.equal(statuses(), 'ready');
  window.scanAnalyzePhoto(); await pass(3000); assert.equal(uploads().length, 1); reply(uploads()[0]!.id, { result: MEAL }); await pass(1000); window.scanDiscard(); await pass(6000); server.sent.length = 0;

  library({ result: FOUND }); await addPhotos(); window.scanAnalyzePhoto(); await pass(1000); const { id } = items()[0]!; app.store.openScannerMode('food'); await settle();
  const input = new FakeElement(); input.files = [new File(['x'], 'side.jpg', { type: 'image/jpeg' })]; window.scanSelectSidePhoto(id, input as unknown as HTMLInputElement); await pass(0);
  window.scanReviewPhoto(id); window.scanRecheckPortion(); await pass(1000); assert.equal(state().countdown?.seconds, 2); window.scanCancelCountdown(); await settle();
  assert.deepEqual([items()[0]!.status, items()[0]!.result?.name, uploads().length], ['review', 'Pad kra pao', 0]);
});

// ------------------------------------------------- without credits, or without enough of them

/** What went to the bridge, without the random numbers. */
const messages = () => server.sent.map(({ action, payload }) => ({ action, payload: { ...payload, configVersion: 'v' } }));
async function plainScan() {
  library(); await addPhotos(2); const html = screens.scanner(); window.scanAnalyzePhoto();
  assert.deepEqual([app.store.getState().currentScreen, state().countdown ?? null], ['dashboard', null]); await pass(2000);
  reply(uploads()[0]!.id, { result: choices('choice-1') }); await pass(8000); reply(uploads()[1]!.id, { result: MEAL }); await pass(1000);
  app.store.openScannerMode('food'); window.scanChooseFood(items()[0]!.id, 'option-1'); await pass(6000); window.scanDiscard();
  return { html: html.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'id'), messages: messages(), cancelled: server.cancelled.length };
}
test('with credits off, or signed out while they are optional, a scan is as it always was', async () => {
  setUp(null); await settle(); assert.equal(isBillingAvailable(), false); const off = await plainScan(); vault.privateStorage.removeItem('nutriai_billing_session');
  assert.equal(off.messages.length, 5); assert.equal(off.messages.some(message => 'billing' in message.payload || 'libraryOnly' in message.payload), false); assert.doesNotMatch(off.html, /credit/i);
  server.sent.length = server.cancelled.length = 0; clock.now += 60_000; setUp(); await settle();
  assert.deepEqual(await plainScan(), off); assert.deepEqual([service.asked, records.paidScans()], [[], []]);
});

test('too few credits, no account, or a silent service: only a look into the library, and the reason', async () => {
  const cases = [
    { prepare: () => wallet(2), words: 'Not enough credits for an AI scan. You can still enter it yourself, free.', way: true },
    { prepare: () => { vault.privateStorage.removeItem('nutriai_billing_session'); setUp({ ...BILLING, mode: 'required' }); }, words: 'Link an account to scan with AI.', way: true },
    { prepare: () => { service.answer = () => 'offline'; }, words: 'The credit system does not answer, so nothing was sent to the AI and no credits were used.', way: false },
  ];
  for (const { prepare, words, way } of cases) for (const phoneCan of [true, false]) {
    registerFoodEmbedder({ embed: async () => { if (!phoneCan) throw new Error('no model'); return FINGERPRINT; } });
    signIn(); setUp(); prepare(); await settle();
    server.answer = () => ({ result: MISS }); await addPhotos(2); await settle(); items()[1]!.dishHint = 'Papaya salad';
    window.scanAnalyzePhoto(); await settle(); assert.equal(state().countdown ?? null, null, words); await pass(12_000);
    assert.deepEqual([statuses(), app.store.getState().currentScreen, state().running], ['error,error', 'scanner', false], words);
    assert.deepEqual(uploads().map(({ payload }) => [payload.libraryOnly, payload.billing, payload.dishHint]), phoneCan ? [] : [[true, undefined, ''], [true, undefined, '']]);
    assert.equal(sent('lookup_food').length, phoneCan ? 2 : 0); assert.deepEqual(items().map(item => item.error), [words, words]);
    const html = screens.scanner(); assert.ok(html.includes(`role="alert">${words}</p>`), html); assert.equal(html.includes('scanOpenCredits()'), way); assert.match(html, /Enter manually/);
    assert.equal(tokens().length, 0); assert.deepEqual(records.paidScans(), []);
    service.answer = healthy; window.scanDiscard(); server.sent.length = 0; clock.now += 10_000;
  }
  wallet(2); setUp(); await addPhotos(); server.answer = () => ({ result: FOUND }); window.scanAnalyzePhoto(); await pass(2000); assert.equal(statuses(), 'review', 'the library is free');
});

test('who presses before the balance is there waits a moment, and presses once', async () => {
  credits.forgetScanCredits(); let answer!: (reply: { body: unknown }) => void; except('/v1/me', () => new Promise(resolve => { answer = resolve; }));
  library(); await addPhotos(); window.scanAnalyzePhoto(); await settle(); window.scanAnalyzePhoto(); await settle();
  assert.deepEqual([state().checkingCredits, statuses(), server.sent.length], [true, 'ready', 0]); assert.match(screens.scanner(), /Checking your credits…/);
  service.answer = healthy; answer({ body: ME }); await pass(0); assert.deepEqual([state().checkingCredits, state().countdown?.seconds], [false, 3]); await pass(3000); assert.equal(uploads().length, 1);
});

test('credits that are used up in the middle: the rest is only looked up', async () => {
  const id = await scanning(3); wallet(1); reply(id, { result: MEAL }); await pass(8000);
  assert.deepEqual([statuses(), uploads().length, tokens().length], ['review,error,error', 1, 1]); assert.match(items()[2]!.error!, /Not enough credits/); assert.equal(sent('lookup_food').length, 3);
});

test('the server refuses because of the credits: nothing was used, and the rest is only looked up', async () => {
  for (const [code, words] of [['insufficient_credits', /Not enough credits/], ['account_required', /Link an account/], ['billing_unavailable', /does not answer/]] as const) {
    library(); await addPhotos(2); window.scanAnalyzePhoto(); await pass(3000); reply(uploads()[0]!.id, { error: code }); await pass(10_000);
    assert.deepEqual([statuses(), uploads().length], ['error,error', 1], code); for (const item of items()) assert.match(item.error!, words);
    assert.deepEqual(records.paidScans(), []); window.scanDiscard(); server.sent.length = 0; clock.now += 10_000;
  }
});

test('a permission that is refused ends the countdown at once, and another price stops the press', async () => {
  except('/v1/scan-token', { status: 402, body: { code: 'insufficient_credits', balance: 1 } }); library(); await addPhotos(); window.scanAnalyzePhoto(); await pass(1000);
  assert.deepEqual([state().countdown, statuses(), uploads().length], [null, 'error', 0]); assert.match(items()[0]!.error!, /Not enough credits/); window.scanDiscard();
  except('/v1/scan-token', { body: { token: 'aaa.bbb.ccc', price: 5, expiresAt: '2026-12-25T09:05:00Z' } }); await addPhotos(2); window.scanAnalyzePhoto(); await pass(20_000);
  assert.deepEqual([uploads().length, statuses(), notice()], [0, 'ready,ready', 'The price has changed. Check it before you press Scan again.']); assert.deepEqual(records.paidScans(), []);
});

test('when the countdown ends without a scan, the keyboard goes on at the reason', async () => {
  except('/v1/scan-token', 'offline'); library(); await addPhotos(); mount('scan-countdown-cancel'); const title = mount(`scan-item-${items()[0]!.id}-title`); window.scanAnalyzePhoto(); assert.equal(document.activeElement?.id, 'scan-countdown-cancel');
  await pass(2000); assert.deepEqual([statuses(), document.activeElement], ['error', title]);
});

test('before a press the screen says what it costs, or why it cannot be done, and nothing else', async () => {
  await addPhotos(2); let html = screens.scanner(); assert.match(html, /aria-describedby="scan-price scan-analysis-explanation"/); assert.match(html, /Scan photos \(2\)/); assert.match(html, /Photos found in the food library are free/);
  setUp(BILLING, {}); await settle(); html = screens.scanner(); assert.match(html, /Up to 6 credits for 2 photos\.</); assert.doesNotMatch(html, /are free/); setUp(); service.answer = () => 'offline'; app.store.setScreen('dashboard'); app.store.openScannerMode('food'); await settle();
  html = screens.scanner(); assert.match(html, /The credit system does not answer right now, so the AI cannot scan\./); assert.doesNotMatch(html, /nothing was sent/);
});

test('during the countdown nothing says that the AI is already at work', async () => {
  library('silence'); await addPhotos(); window.scanAnalyzePhoto(); await pass(2000); const html = screens.scanner(); assert.doesNotMatch(html, /Analyzing|Identifying|food-scan-queue-progress/); assert.match(html, /data-status="queued"/); assert.match(html, /scan-queue-label" (?:class="font-bold text-sm" )?>Sending your photo to the AI</);
  await pass(2000); app.store.openScannerMode('food'); assert.match(screens.scanner(), /data-status="analyzing"/);
});

test('who has signed in meanwhile, or got credits, can scan the same photo again', async () => {
  for (const lacks of [() => { vault.privateStorage.removeItem('nutriai_billing_session'); setUp({ ...BILLING, mode: 'required' }); }, () => { wallet(1); setUp(); }]) {
    lacks(); library(); await addPhotos(); await settle(); window.scanAnalyzePhoto(); await pass(3000); assert.equal(statuses(), 'error'); window.scanOpenCredits(); await settle(); assert.equal(app.store.getState().profileSubpage, 'ai_credits');
    service.answer = healthy; signIn(); app.store.openScannerMode('food'); await settle(); assert.deepEqual([statuses(), items()[0]!.error, items()[0]!.creditsProblem], ['ready', null, undefined]); assert.match(screens.scanner(), /Uses 3 credits/); drop(); server.sent.length = 0; clock.now += 10_000;
  }
});

test('a photo that waits long for its turn gets a new permission', async () => {
  const id = await scanning(2); await pass(200_000); assert.equal(tokens().length, 1, 'nothing is asked for in advance: it would be too old by now'); reply(id, { result: MEAL }); await pass(8000);
  assert.equal(uploads().length, 2); assert.notEqual(uploads()[1]!.id, id); assert.equal((tokens().at(-1)!.body as { jobId: string }).jobId, uploads()[1]!.id);
});

test('what cannot be saved is not sent', async () => {
  const { IDBObjectStore } = await import('fake-indexeddb'), { put } = IDBObjectStore.prototype;
  library(); await addPhotos(); window.scanAnalyzePhoto(); await pass(1000); IDBObjectStore.prototype.put = () => { throw new DOMException('full', 'QuotaExceededError'); };
  try { await pass(5000); } finally { IDBObjectStore.prototype.put = put; }
  assert.deepEqual([uploads().length, statuses()], [0, 'error']); assert.match(items()[0]!.error!, /Nothing can be saved on this device right now, so nothing was sent to the AI/); await vault.retryPrivateStorage();
});

// ------------------------------------------------- cancel

test('the question comes only while the AI works on that photo, and "Keep scanning" changes nothing', async () => {
  const id = await scanning(3); const [first, second] = items();
  window.scanSkipPhoto(second!.id); assert.deepEqual([question(), second!.status], [null, 'skipped'], 'a photo that waits is free');
  for (const cancel of [() => window.scanCancelAnalysis(), () => window.scanSkipPhoto(first!.id), () => window.scanDiscard()]) {
    cancel(); const asked = question()!;
    assert.deepEqual([asked.title, asked.message, asked.cancelLabel, asked.confirmLabel], ['Cancel this scan?', 'The AI has already started. You will lose 3 credits and get no result.', 'Keep scanning', 'Cancel and lose 3 credits']);
    app.store.closeProfileConfirmModal(); await settle(); assert.deepEqual([server.cancelled.includes(id), first!.status], [false, 'analyzing']);
  }
  window.scanCancelAnalysis(); question()!.onConfirm(); await settle();
  assert.deepEqual([question(), server.cancelled.filter(item => item === id).length, notice(), statuses()], [null, 1, 'Canceling…', 'ready,skipped,ready']); assert.deepEqual(records.paidScans(), []);
  used(id, 3); await settle(); assert.equal(notice(), 'Canceled. 3 credits used.'); app.store.setScreen('dashboard'); await settle();
});

test('the server says what a cancel has cost, also when it is less, or when it says nothing', async () => {
  for (const [answer, words] of [[0, 'Canceled. No credits used.'], [null, 'Canceled. See AI credits for what was used.']] as const) {
    const id = await scanning(); window.scanSkipPhoto(items()[0]!.id); question()!.onConfirm(); await settle();
    if (answer === null) { await pass(9000); assert.equal(notice(), 'Canceling…'); await pass(2000); } else used(id, answer);
    await settle(); assert.deepEqual([notice(), items().length], [words, 0]); assert.match(screens.scanner(), new RegExp(words)); server.sent.length = 0; clock.now += 10_000; service.answer = healthy;
  }
  // On its way, and perhaps with the AI already: the server has not said so yet.
  library(); await addPhotos(); window.scanAnalyzePhoto(); await pass(3000); const { id } = uploads()[0]!; assert.match(screens.pill(), /Your photo is with the AI/); window.scanCancelAnalysis(); question()!.onConfirm(); await settle(); used(id, 3); await settle(); assert.equal(notice(), 'Canceled. 3 credits used.');
  assert.match(screens.pill(), /Canceled\. 3 credits used\./);
});

test('a result during the question closes it and wins', async () => {
  const id = await scanning(); window.scanCancelAnalysis(); const asked = question()!; reply(id, { result: MEAL }); await pass(1000);
  assert.deepEqual([question(), statuses(), server.cancelled], [null, 'review', []]); asked.onConfirm(); await settle(); assert.deepEqual([statuses(), server.cancelled], ['review', []]);
});

test('an error of the system says that the credits are back, and the balance is read again after every scan', async () => {
  const id = await scanning(); service.asked.length = 0; reply(id, { error: 'provider_unavailable' }); await pass(1000);
  assert.ok(service.asked.some(asked => asked.path === '/v1/me')); app.store.openScannerMode('food'); assert.match(screens.scanner(), /Maxplus is unavailable\. Retry later or enter nutrition manually\. Your credits were returned\./); assert.deepEqual(records.paidScans(), []);
  library(); window.scanRetryPhoto(items()[0]!.id); await pass(6000); reply(uploads()[1]!.id, { error: 'service_busy' }); await pass(1000); assert.match(screens.scanner(), /The AI service is busy\. Wait before trying again\. No credits were used\./);
});

// ------------------------------------------------- after a lost connection

/** Answers every question about a lost scan with the next of these. */
const resumes = (...answers: Reply[]) => { server.answer = request => request.action === 'resume_scan' ? answers.shift() ?? 'silence' : request.action === 'lookup_food' ? { result: MISS } : 'silence'; };
const RUNNING: Reply = { result: { kind: 'scan_running' } };

test('a lock in the middle is no cancel, and the result is there after the unlock, without a second charge', async () => {
  const id = await scanning(2); const { resumeKey } = records.findPaidScan(id)!; await lock();
  assert.deepEqual(server.cancelled, []); resumes(RUNNING, RUNNING, { result: MEAL }); await unlock(); await settle();
  assert.deepEqual([items().length, items()[0]!.photoUrl, sent('resume_scan')[0]!.payload], [1, null, { jobId: id, resumeKey }]); assert.match(screens.pill(), /Getting your result back…/);
  await pass(3000); assert.equal(sent('resume_scan').length, 2); await pass(3000);
  assert.equal(statuses(), 'review'); assert.match(screens.pill(), /Your last scan is ready/); assert.equal(sent('scan_received').length, 0); assert.equal(records.paidScans().length, 1);
  window.scanReviewPhoto(items()[0]!.id); assert.deepEqual([app.store.getState().currentScreen, sent('scan_received')[0]!.payload, records.paidScans()], ['foodResult', { jobId: id }, []]); assert.match(screens.result(), /Pad kra pao/); assert.equal(uploads().length, 1);
});

test('choices come back too, and count as delivered only with the dish', async () => {
  const id = await scanning(); emit('pagehide'); await settle(); assert.deepEqual([server.cancelled, items().length], [[], 0]);
  resumes({ result: choices(id) }); app.store.setScreen('dashboard'); app.store.openScannerMode('food'); await pass(1000); const [item] = items();
  assert.deepEqual([item!.status, records.paidScans().length], ['needs_choice', 1]); const html = screens.scanner(); assert.match(html, /Your last scan/); assert.match(html, /Agree to photo analysis above/); assert.match(html, /None of these\? Enter nutrition manually\./); assert.equal(html.match(/Agree to photo analysis above/g)!.length, 2, 'also next to the choices'); assert.doesNotMatch(html, /scanRetryPhoto|scan-hint-/);
  window.scanConsent(true); server.answer = request => request.action === 'confirm_food' ? { result: MEAL } : 'silence'; window.scanChooseFood(item!.id, 'option-2'); await pass(6000);
  assert.deepEqual([statuses(), records.paidScans().length, server.cancelled.includes(id)], ['review', 1, false]); window.scanReviewPhoto(item!.id); assert.deepEqual(records.paidScans(), []);
});

test('a new session of the server, new settings and no answer for 4 minutes are lost connections, not cancels', async () => {
  const cases: [string, (id: string) => void | Promise<void>][] = [
    ['session', () => { setUp(BILLING, { ...LIBRARY, version: 'f'.repeat(24) }, 'session-2'); }],
    ['timeout', () => pass(240_000)],
    ['resume first', id => reply(id, { error: 'resume_first' })],
    ['settings', () => setUp()],
  ];
  for (const [name, lose] of cases) {
    if (name === 'session') { setUp(BILLING, { ...LIBRARY, version: 'f'.repeat(24) }, 'session-1'); await settle(); }
    const id = await scanning(); resumes(RUNNING, { result: MEAL }); await lose(id); await pass(4000);
    assert.deepEqual([statuses(), items().length, server.cancelled, uploads().length, sent('resume_scan').length], ['review', 1, [], 1, 2], name); assert.ok(items()[0]!.photoUrl, name);
    window.scanDiscard(); server.sent.length = server.cancelled.length = 0; clock.now += 10_000;
  }
});

test('a pick that the new session does not know is made again after the choices are back', async () => {
  const id = await scanning(); reply(id, { result: choices(id) }); await pass(1000); app.store.openScannerMode('food');
  let picks = 0; server.answer = request => request.action === 'confirm_food' ? picks++ ? { result: MEAL } : { error: 'selection_expired' } : request.action === 'resume_scan' ? { result: choices(id) } : 'silence';
  window.scanChooseFood(items()[0]!.id, 'option-2'); await pass(15_000);
  assert.deepEqual([picks, statuses(), sent('confirm_food').map(({ payload }) => payload.candidateId), server.cancelled], [2, 'review', ['option-2', 'option-2'], []]);
});

test('new settings bring paid choices back instead of throwing them away', async () => {
  const id = await scanning(); reply(id, { result: choices(id) }); await pass(1000); resumes({ result: choices(id) }); setUp(); await pass(1000);
  assert.deepEqual([statuses(), server.cancelled, sent('resume_scan').length], ['needs_choice', [], 1]);
});

test('a lost scan that failed, or that nobody knows', async () => {
  for (const [answer, charged, words] of [[{ kind: 'scan_failed', code: 'provider_timeout' }, true, /Maxplus took too long\. .*Your credits were returned\./], [{ kind: 'scan_failed', code: 'provider_timeout' }, false, /Maxplus took too long\. .*No credits were used\./],
    [{ kind: 'scan_gone', creditsReturned: 3 }, true, /The result of this scan is no longer there\. Your credits were returned\./], [{ kind: 'scan_gone', creditsReturned: 0 }, true, /no longer there\. See AI credits for what was used\./]] as const) {
    library(); await addPhotos(); window.scanAnalyzePhoto(); await pass(3000); if (charged) start(uploads()[0]!.id); await lock(); resumes({ result: answer }); await unlock(); await pass(1000); app.store.openScannerMode('food');
    assert.equal(statuses(), 'error'); assert.match(screens.scanner(), words); assert.match(screens.scanner(), /Enter manually/); assert.doesNotMatch(screens.scanner(), /scanRetryPhoto/); assert.deepEqual(records.paidScans(), []);
    window.scanDiscard(); server.sent.length = 0; clock.now += 10_000;
  }
});

test('no answer about a lost scan: the user can ask again, and scan other photos', async () => {
  const id = await scanning(); await lock(); resumes({ error: 'billing_unavailable' }, { error: 'session_rate_limit' }, { error: 'billing_unavailable' }, { error: 'billing_unavailable' }, { error: 'billing_unavailable' }); await unlock(); await pass(15_000); app.store.openScannerMode('food');
  assert.deepEqual([statuses(), state().running, records.paidScans().length, sent('resume_scan').length], ['error', false, 1, 5]); assert.match(screens.scanner(), /could not be fetched yet\. It waits for 20 minutes\. Try again\..*scanFetchResult/s);
  resumes({ result: MEAL }); window.scanFetchResult(items()[0]!.id); await pass(1000); assert.deepEqual([statuses(), sent('resume_scan').at(-1)!.payload.jobId], ['review', id]);
});

test('a cancel while the result is fetched asks first, and a record too old is not asked about', async () => {
  const id = await scanning(); await lock(); resumes(RUNNING, RUNNING); await unlock(); await pass(1000);
  window.scanCancelAnalysis(); question()!.onConfirm(); await settle(); assert.deepEqual([server.cancelled, records.paidScans(), items().length], [[id], [], 0]); used(id, 3); await settle(); assert.equal(notice(), 'Canceled. 3 credits used.'); assert.match(screens.pill(), /Canceled\. 3 credits used\..*scanCloseNotice/s);
  window.scanCloseNotice(); assert.equal(screens.pill(), '');
  server.sent.length = 0; clock.now += 10_000; await scanning(); await lock(); clock.now += 26 * 60_000; await unlock(); await pass(5000); assert.deepEqual([items().length, sent('resume_scan').length], [0, 0]);
});

// ------------------------------------------------- one thing in the middle of another

const NO_ANSWERS = (): Reply[] => Array.from({ length: 5 }, () => ({ error: 'billing_unavailable' }));
const forgetPrice = () => emit('nutriai:billing-change');

test('a lost scan that waits behind another one is not dropped without a word', async () => {
  const first = await scanning(2); reply(first, { result: MEAL }); await pass(8000); const second = uploads()[1]!.id; start(second); await settle();
  await lock(); resumes(RUNNING, RUNNING, RUNNING); await unlock(); await pass(1000); app.store.openScannerMode('food'); await settle();
  window.scanSkipPhoto(items()[1]!.id); await settle();
  assert.ok(question() || server.cancelled.includes(second), 'neither a question nor a cancel');
});
test('giving up a scan that could not be fetched asks first, and stops it', async () => {
  for (const giveUp of [(item: string) => window.scanManualReview(item), (item: string) => window.scanSkipPhoto(item), () => window.scanDiscard()]) {
    const id = await scanning(); await lock(); resumes(...NO_ANSWERS()); await unlock(); await pass(15_000); app.store.openScannerMode('food'); await settle();
    assert.match(items()[0]!.error!, /waits for 20 minutes/); giveUp(items()[0]!.id); assert.equal(question()!.confirmLabel, 'Cancel and lose 3 credits'); assert.equal(records.paidScans().length, 1);
    question()!.onConfirm(); await settle(); assert.deepEqual([server.cancelled.includes(id), sent('scan_received').length, records.paidScans().length], [true, 0, 0]); used(id, 3); await settle(); assert.equal(notice(), 'Canceled. 3 credits used.');
    app.store.openScannerMode('food'); window.scanDiscard(); server.sent.length = server.cancelled.length = 0; clock.now += 10_000;
  }
});
test('"Enter nutrition manually" takes another item, and Clear names what all lost scans cost', async () => {
  const first = await scanning(2); reply(first, { result: MEAL }); await pass(8000); start(uploads()[1]!.id); await settle(); await lock(); resumes(...NO_ANSWERS(), ...NO_ANSWERS()); await unlock(); await pass(40_000); app.store.openScannerMode('food'); await settle();
  assert.deepEqual([statuses(), records.paidScans().length], ['error,error', 2]); window.scanManualReview(); await settle(); assert.deepEqual([statuses(), records.paidScans().length, question()], ['error,error,review', 2, null]);
  app.store.openScannerMode('food'); window.scanDiscard(); assert.equal(question()!.confirmLabel, 'Cancel and lose 6 credits'); question()!.onConfirm(); await settle(); assert.deepEqual([records.paidScans().length, server.cancelled.length], [0, 2]);
  used(server.cancelled[0]!, 3); await settle(); assert.equal(notice(), 'Canceling…'); used(server.cancelled[1]!, 3); await settle(); assert.equal(notice(), 'Canceled. 6 credits used.');
});
test('no countdown starts while the app is hidden', async () => {
  forgetPrice(); let answer!: (reply: { body: unknown }) => void; except('/v1/me', () => new Promise(resolve => { answer = resolve; }));
  library(); await addPhotos(); window.scanAnalyzePhoto(); await settle(); assert.equal(state().checkingCredits, true);
  Object.assign(document, { hidden: true }); emit('visibilitychange'); await pass(1000);
  service.answer = healthy; answer({ body: ME }); await pass(4000); assert.equal(uploads().length, 0);
});
test('a lookup without an answer is not a miss', async () => {
  for (const answer of ['silence', { error: 'session_rate_limit' }] as Reply[]) {
    library(answer); await addPhotos(); window.scanAnalyzePhoto(); await pass(12_000);
    assert.equal('clientVector' in uploads()[0]!.payload, false, 'the server looks only when there is no clientVector');
    drop(); await pass(10_000); server.sent.length = 0;
  }
});
test('the paid answer of a portion check can still be fetched', async () => {
  app.store.updateUserPreferences({ detailedMode: true });
  library({ result: FOUND }); await addPhotos(); window.scanAnalyzePhoto(); await pass(1000); const { id } = items()[0]!; app.store.openScannerMode('food'); await settle();
  const input = new FakeElement(); input.files = [new File(['x'], 'side.jpg', { type: 'image/jpeg' })]; window.scanSelectSidePhoto(id, input as unknown as HTMLInputElement); await pass(0);
  window.scanReviewPhoto(id); window.scanRecheckPortion(); await pass(4000); const job = uploads()[0]!.id; start(job); await settle();
  resumes(...NO_ANSWERS()); reply(job, { error: 'resume_first' }); await pass(16_000); app.store.openScannerMode('food'); await settle();
  const html = screens.scanner(); assert.match(html, /could not be fetched yet\. It waits for 20 minutes\. Try again\./);
  const way = /scanFetchResult/.test(html); window.scanFetchResult(id); await settle(); const asked = sent('resume_scan').length; window.scanReviewPhoto(id); await settle();
  app.store.updateUserPreferences({ detailedMode: false });
  assert.deepEqual([way, asked, records.paidScans().length], [true, 6, 1]);
});
test('paid choices survive a second lost session', async () => {
  const id = await scanning(); reply(id, { result: choices(id) }); await pass(1000); app.store.openScannerMode('food');
  const picks: Reply[] = [{ error: 'selection_expired' }, { error: 'provider_timeout' }, { error: 'selection_expired' }];
  server.answer = request => request.action === 'confirm_food' ? picks.shift() ?? { result: MEAL } : request.action === 'resume_scan' ? { result: choices(id) } : 'silence';
  window.scanChooseFood(items()[0]!.id, 'option-2'); await pass(20_000); assert.equal(statuses(), 'needs_choice');
  window.scanChooseFood(items()[0]!.id, 'option-2'); await pass(20_000);
  assert.deepEqual([statuses(), records.paidScans().length, server.cancelled.includes(id)], ['review', 1, false]);
});
test('"Not this dish" stays with the dish on which it was pressed', async () => {
  library({ result: FOUND }, { result: { ...FOUND, foodName: 'Som tam', cacheMatch: { token: 'match-2' } } }); await addPhotos(2); window.scanAnalyzePhoto(); await pass(4000);
  const [a, b] = items(); window.scanReviewPhoto(a!.id); forgetPrice();
  const waiting: ((reply: { body: unknown }) => void)[] = []; except('/v1/me', () => new Promise(resolve => { waiting.push(resolve); }));
  window.scanRejectLibraryMeal(); await settle(); app.store.openScannerMode('food'); window.scanReviewPhoto(b!.id); await settle();
  service.answer = healthy; for (const answer of waiting) answer({ body: ME }); await pass(20_000);
  assert.deepEqual([b!.status, b!.result?.name, uploads().length, sent('reject_cache_match').map(r => r.payload.cacheToken)], ['review', 'Som tam', 0, []]);
});
test('nobody pays a price that was never on the screen', async () => {
  forgetPrice(); except('/v1/me', () => 'offline'); library(); app.store.openScannerMode('food'); await settle(); await addPhotos(); await settle();
  assert.doesNotMatch(screens.scanner(), /\d credits/); service.answer = healthy;
  window.scanAnalyzePhoto(); await pass(500); assert.equal(state().countdown?.seconds, 3); assert.match(screens.scanner(), /3 credits/);
});
test('"returned" only for credits that were taken', async () => {
  library(); await addPhotos(); window.scanAnalyzePhoto(); await pass(3000); await lock();
  resumes(RUNNING, { result: { kind: 'scan_failed', code: 'insufficient_credits' } }); await unlock(); await pass(4000);
  assert.equal(items()[0]!.creditsNote, 'No credits were used.');
});
test('after "The price has changed" the new price is on the screen', async () => {
  library(); await addPhotos(); window.scanAnalyzePhoto(); await pass(3000); reply(uploads()[0]!.id, { error: 'photo_invalid' }); await pass(8000); app.store.openScannerMode('food'); await pass(1000);
  service.answer = asked => asked.path === '/v1/scan-token' ? { body: { token: 'aaa.bbb.ccc', price: 5, expiresAt: '2026-12-25T09:05:00Z' } } : asked.path === '/v1/me' ? { body: { ...ME, price: { foodScan: 5 } } } : healthy(asked);
  window.scanRetryPhoto(items()[0]!.id); await pass(20_000); assert.match(notice()!, /price has changed\. Check it/); assert.match(screens.scanner(), /Uses 5 credits/);
});
test('a lock before the photo is out leaves no record', async () => {
  const real = Blob.prototype.arrayBuffer; let go = () => {}; Blob.prototype.arrayBuffer = async function () { await new Promise<void>(r => { go = r; }); return real.call(this); };
  library(); await addPhotos(); window.scanAnalyzePhoto(); await pass(3500); assert.deepEqual([records.paidScans().length, uploads().length], [1, 0]);
  const locking = lock(); await locking; go(); Blob.prototype.arrayBuffer = real; server.answer = () => 'silence'; await unlock(); await settle(3);
  assert.deepEqual([uploads().length, records.paidScans().length, items().length, /you lose 3 credits/.test(screens.pill())], [0, 0, 0, false]);
});
test('what a cancel has cost is not the headline of another scan', async () => {
  const id = await scanning(); app.store.openScannerMode('food'); window.scanCancelAnalysis(); question()!.onConfirm(); await settle();
  window.scanAnalyzePhoto(); await pass(6000); const next = uploads()[1]!.id; used(id, 3); await settle();
  start(next); reply(next, { result: MEAL }); await pass(1000); assert.match(screens.pill(), /id="scan-activity-label" role="status">Results ready: 1</);
});
test('signing out in the countdown: nobody is charged', async () => {
  for (const [mode, outcome] of [['optional', [1, false, 'analyzing', undefined]], ['required', [0, false, 'error', 'Link an account to scan with AI.']]] as const) for (const when of [0, 1500]) {
    signIn(); setUp({ ...BILLING, mode }); library(); await addPhotos(); await settle(); window.scanAnalyzePhoto(); if (!when) except('/v1/scan-token', { status: 401, body: { code: 'signed_out' } });
    await pass(when); if (when) vault.privateStorage.removeItem('nutriai_billing_session'); await pass(9000);
    assert.deepEqual([uploads().length, 'billing' in (uploads()[0]?.payload ?? {}), items()[0]!.status, items()[0]!.error ?? undefined], outcome, `${mode} ${when}`); assert.deepEqual(records.paidScans(), []);
    service.answer = healthy; window.scanDiscard(); server.sent.length = 0; clock.now += 10_000;
  }
});
test('who leaves the scanner while the balance is asked for sees the countdown in the pill', async () => {
  forgetPrice(); let answer!: (reply: { body: unknown }) => void; except('/v1/me', () => new Promise(resolve => { answer = resolve; }));
  library(); await addPhotos(); window.scanAnalyzePhoto(); await settle(); app.store.setScreen('diary'); await settle(); service.answer = healthy; answer({ body: ME }); await settle();
  assert.match(screens.pill(), /scanCancelCountdown/); await pass(3000); assert.deepEqual([uploads().length, app.store.getState().currentScreen], [1, 'diary']);
});

// ------------------------------------------------- what the user sees of the countdown

const CREDITS_LOST = /Your photo is with the AI\. If you cancel now, you lose 3 credits\./;
/** Both photos have failed once, so each can be sent again by itself. */
async function twoFailed() {
  library(); await addPhotos(2); window.scanAnalyzePhoto(); await pass(3000);
  for (const n of [0, 1]) { reply(uploads()[n]!.id, { error: 'photo_invalid' }); await pass(6000); }
  assert.equal(statuses(), 'error,error'); server.sent.length = server.cancelled.length = 0; app.store.openScannerMode('food'); await settle();
}
const paths = (path: string) => service.asked.filter(asked => asked.path === path).length;

test('the number runs on the page itself, on the scanner and in the pill', async () => {
  library(); await addPhotos(); const seen: string[] = [], big = mount('scan-countdown-number'), small = mount('scan-activity-percent'); window.scanAnalyzePhoto();
  for (let second = 0; second < 3; second++) { seen.push(`${big.textContent} ${small.textContent}`); await pass(1000); } assert.deepEqual(seen, ['3 3', '2 2', '1 1']);
});

test('a bar fills up in the 3 seconds, on the scanner and in the pill, and a bar that is drawn late goes on from there', async () => {
  const { refreshFoodScanActivity } = await import('../src/components/FoodScan/FoodScanActivity.ts'), before = document.querySelectorAll, bars: { dataset: Record<string, string>; part: string; style: Record<string, unknown> }[] = [];
  const draw = () => { const bar = { dataset: {}, part: '', style: { setProperty: (_name: string, value: string) => { bar.part = value; } } as Record<string, unknown> }; bars.push(bar); };
  Object.assign(document, { querySelectorAll: (selector: string) => selector === '.countdown-bar > span' ? bars : [] });
  try {
    library(); await addPhotos(); draw(); assert.doesNotMatch(screens.scanner(), /countdown-bar/); window.scanAnalyzePhoto(); assert.match(screens.scanner(), /class="countdown-bar" aria-hidden="true"/);
    await pass(1500); app.store.setScreen('diary'); assert.match(screens.pill(), /class="countdown-bar" aria-hidden="true"/); draw(); refreshFoodScanActivity(); await pass(1000); refreshFoodScanActivity();
    assert.deepEqual(bars.map(bar => [bar.style.animationDelay, Number(bar.part).toFixed(2)]), [['0ms', '0.67'], ['-1500ms', '0.67']]);
    app.store.openScannerMode('food'); window.scanCancelCountdown(); await settle(); assert.doesNotMatch(screens.scanner(), /countdown-bar/); clock.now += 60_000;
    window.scanAnalyzePhoto(); assert.deepEqual(bars.map(bar => bar.style.animationDelay), ['0ms', '0ms'], 'another countdown begins at the left');
  } finally { Object.assign(document, { querySelectorAll: before }); }
});

test('what a cancel costs is on the open scanner as soon as the photo has left, then with the price of the server', async () => {
  library(); await addPhotos(); window.scanAnalyzePhoto(); app.store.setScreen('diary'); app.store.openScannerMode('food'); await pass(2900); assert.doesNotMatch(screens.scanner(), /you lose/); await pass(100); app.store.openScannerMode('food'); await settle(); assert.match(screens.scanner(), CREDITS_LOST);
  const before = draws; start(uploads()[0]!.id, 5); assert.ok(draws > before, 'the open scanner is drawn again'); assert.match(screens.scanner(), /If you cancel now, you lose 5 credits\./);
});

test('Retry in the countdown of Scan: only the new one is seen, and it goes Home as the first one would have', async () => {
  library(); await addPhotos(); window.scanAnalyzePhoto(); await pass(3000); reply(uploads()[0]!.id, { error: 'photo_invalid' }); await pass(6000); await addPhotos();
  window.scanAnalyzePhoto(); await pass(2000); window.scanRetryPhoto(items()[0]!.id); await pass(1000);
  assert.deepEqual([state().countdown?.seconds, state().countdown?.items.length, app.store.getState().currentScreen], [2, 2, 'scanner'], 'the end of the first one is not seen'); await pass(2000); assert.equal(app.store.getState().currentScreen, 'dashboard');
});

test('a press that can only look into the library leaves the countdown of another photo alone', async () => {
  await twoFailed(); const [first, second] = items(); window.scanRetryPhoto(first!.id); await pass(1500);
  service.answer = () => 'offline'; app.store.setScreen('diary'); app.store.openScannerMode('food'); await settle(); window.scanRetryPhoto(second!.id); await settle();
  assert.deepEqual(state().countdown?.items, [first!.id]); await pass(1500); assert.equal(uploads().length, 1); reply(uploads()[0]!.id, { result: MEAL }); await pass(8000);
  assert.deepEqual([statuses(), uploads().length], ['review,error', 1]); assert.match(second!.error!, /does not answer/);
});

test('a refusal after a second press has joined tells both photos the real reason', async () => {
  await twoFailed(); const [first, second] = items(); except('/v1/scan-token', () => new Promise(resolve => { window.setTimeout(() => resolve({ status: 402, body: { code: 'insufficient_credits', balance: 1 } }), 2000); }));
  window.scanRetryPhoto(first!.id); await pass(1500); window.scanRetryPhoto(second!.id); await pass(20_000); assert.deepEqual([uploads().length, items().map(item => item.creditsProblem)], [0, ['no_credits', 'no_credits']]);
});

test('a problem of the service ends the countdown of the photos that wait', async () => {
  await twoFailed(); const [first, second] = items(); window.scanRetryPhoto(second!.id); await pass(3000); window.scanRetryPhoto(first!.id); await pass(1000); assert.deepEqual(state().countdown?.items, [first!.id]);
  reply(uploads()[0]!.id, { error: 'service_busy' }); await settle(); assert.deepEqual([state().countdown, statuses()], [null, 'ready,error']); await pass(10_000); assert.equal(uploads().length, 1);
});

test('while a result is reviewed, the countdown of the other photo is seen and can be stopped', async () => {
  library({ result: FOUND }); await addPhotos(2); window.scanAnalyzePhoto(); await pass(1000); window.scanReviewPhoto(items()[0]!.id);
  assert.equal(app.store.getState().currentScreen, 'foodResult'); assert.match(screens.pill(), /scanCancelCountdown\(\)/); window.scanCancelCountdown(); assert.equal(screens.pill(), '');
});

test('a cancel in the countdown stops the search in the library too, so the next press need not wait for it', async () => {
  library('silence'); await addPhotos(); window.scanAnalyzePhoto(); await pass(1000); window.scanCancelCountdown(); await settle();
  assert.deepEqual([state().running, server.cancelled], [false, [sent('lookup_food')[0]!.id]]); library(); window.scanAnalyzePhoto(); await pass(3000); assert.equal(uploads().length, 1);
});

test('Clear, Stop and new settings leave no countdown behind', async () => {
  for (const [stop, left] of [[() => window.scanDiscard(), ''], [() => { emit('pagehide'); }, ''], [() => setUp(), 'ready,ready']] as const) {
    library(); await addPhotos(2); window.scanAnalyzePhoto(); await pass(1000); assert.equal(state().countdown?.seconds, 2); stop(); await settle();
    assert.deepEqual([state().countdown, statuses()], [null, left]); assert.doesNotMatch(screens.scanner(), /scan-countdown/); await pass(6000); assert.equal(uploads().length, 0); window.scanDiscard(); server.sent.length = 0; clock.now += 10_000;
  }
  await twoFailed(); window.scanRetryPhoto(items()[1]!.id); await pass(3000); start(uploads()[0]!.id); window.scanRetryPhoto(items()[0]!.id); await pass(1000); window.scanCancelAnalysis(); question()!.onConfirm(); await settle(); assert.deepEqual([state().countdown, statuses()], [null, 'ready,ready']);
});

test('the keyboard goes on where the countdown was: after a cancel in the pill, and when a Retry goes out', async () => {
  library(); await addPhotos(); window.scanAnalyzePhoto(); app.store.setScreen('diary'); mount('scan-activity-stop').focus(); const pill = mount('scan-activity-open'); await pass(1000); window.scanCancelCountdown(); assert.equal(document.activeElement, pill);
  window.scanDiscard(); clock.now += 10_000; await twoFailed(); const [item] = items(), title = mount(`scan-item-${item!.id}-title`); mount('scan-countdown-cancel'); window.scanRetryPhoto(item!.id); assert.equal(document.activeElement?.id, 'scan-countdown-cancel'); await pass(3000); assert.equal(document.activeElement, title);
});

test('who cancels the countdown and signs out scans without credits, as before', async () => {
  library(); await addPhotos(2); window.scanAnalyzePhoto(); await pass(1000); window.scanCancelCountdown(); await settle(); vault.privateStorage.removeItem('nutriai_billing_session');
  window.scanAnalyzePhoto(); await pass(2000); reply(uploads()[0]!.id, { result: MEAL }); await pass(8000); reply(uploads()[1]!.id, { result: MEAL }); await pass(1000);
  assert.equal(statuses(), 'review,review'); assert.equal(uploads().some(({ payload }) => 'billing' in payload || 'libraryOnly' in payload), false);
});

// ------------------------------------------------- the check before a press

test('Clear calls the check of the balance off: its late answer starts nothing', async () => {
  credits.forgetScanCredits(); let answer!: (reply: { body: unknown }) => void; except('/v1/me', () => new Promise(resolve => { answer = resolve; }));
  library(); await addPhotos(); window.scanAnalyzePhoto(); await settle(); assert.match(screens.scanner(), /id="scan-analyze-photos"[^>]* disabled>/);
  const before = paths('/v1/me'); window.scanAnalyzePhoto(); await settle(); assert.equal(paths('/v1/me'), before, 'it is asked once');
  window.scanDiscard(); assert.equal(state().checkingCredits, false); await addPhotos(); answer({ body: ME }); await pass(6000);
  assert.deepEqual([statuses(), state().countdown ?? null, server.sent.length], ['ready', null, 0], 'nobody has pressed Scan for this photo');
});

test('too few credits, and only the server can look: one photo after the other, also when it refuses the fingerprint', async () => {
  wallet(2); registerFoodEmbedder({ embed: async () => { throw new Error('no model'); } }); server.answer = () => ({ result: MISS }); await addPhotos(2); await settle(); assert.match(screens.scanner(), /id="scan-price"[^>]*>Not enough credits.*Open AI credits/, 'known before the press'); window.scanAnalyzePhoto(); await pass(15_000);
  assert.equal(uploads().length, 2); assert.ok(uploads()[1]!.at - uploads()[0]!.at >= 5500, 'the server refuses photos that come closer together'); window.scanDiscard(); await pass(6000); server.sent.length = 0;
  registerFoodEmbedder({ embed: async () => FINGERPRINT }); server.answer = request => (request.action === 'lookup_food' ? { error: 'request_invalid' } : { result: FOUND }); await addPhotos(); window.scanAnalyzePhoto(); await pass(3000);
  assert.deepEqual([statuses(), uploads().map(({ payload }) => payload.libraryOnly)], ['review', [true]]);
});

test('the price comes as soon as the server offers credits, and an old one goes with a lock or other settings', async () => {
  setUp(null); await addPhotos(); assert.doesNotMatch(screens.scanner(), /credits/); setUp(); await settle(); assert.match(screens.scanner(), /Uses 3 credits\./); assert.match(screens.scanner(), /a result you paid for can be fetched for 20 minutes/);
  except('/v1/me', 'silence'); setUp(null); setUp(); await settle(); assert.equal(credits.scanPrice(), null); assert.doesNotMatch(screens.scanner(), /Uses 3 credits\./);
  service.answer = healthy; await credits.readScanCredits(); assert.equal(credits.scanPrice(), 3); await lock(); await unlock(); assert.equal(credits.scanPrice(), null);
});

test('a lower price is another price too', async () => {
  except('/v1/scan-token', { body: { token: 'aaa.bbb.ccc', price: 2, expiresAt: '2026-12-25T09:05:00Z' } }); library(); await addPhotos(); window.scanAnalyzePhoto(); await pass(5000);
  assert.deepEqual([uploads().length, statuses(), notice()], [0, 'ready', 'The price has changed. Check it before you press Scan again.']);
});

test('the price is under every button that sends a photo, and not while there are too few credits', async () => {
  await twoFailed(); assert.equal(screens.scanner().match(/Uses 3 credits\./g)?.length, 2); wallet(2); app.store.setScreen('diary'); app.store.openScannerMode('food'); await settle(); assert.doesNotMatch(screens.scanner(), /Uses 3 credits\./);
  window.scanOpenCredits(); const { currentScreen, profileSubpage } = app.store.getState(); assert.deepEqual([currentScreen, profileSubpage], ['profile', 'ai_credits']);
});

test('a photo that is ready again has no old reason under it', async () => {
  wallet(2); library(); await addPhotos(2); window.scanAnalyzePhoto(); await pass(6000); assert.equal(screens.scanner().match(/Open AI credits/g)?.length, 2);
  service.answer = healthy; app.store.setScreen('diary'); app.store.openScannerMode('food'); await settle(); for (const { id } of items()) window.scanRetryPhoto(id); await pass(1000); window.scanCancelCountdown(); await settle();
  assert.equal(statuses(), 'ready,ready'); assert.doesNotMatch(screens.scanner(), /Open AI credits/);
});

test('photos keep their distance also when the permission of the first one was slow', async () => {
  let isSlow = true; except('/v1/scan-token', asked => { const body = { token: 'aaa.bbb.ccc', price: 3, expiresAt: '2026-12-25T09:05:00Z' }; if (!isSlow) return { body }; isSlow = false; return new Promise(resolve => { window.setTimeout(() => resolve({ body }), 6000); }); });
  library(); await addPhotos(2); window.scanAnalyzePhoto(); await pass(7000); reply(uploads()[0]!.id, { error: 'photo_invalid' }); await pass(8000); assert.equal(uploads().length, 2); assert.ok(uploads()[1]!.at - uploads()[0]!.at >= 5500);
});

// ------------------------------------------------- the last moment before a photo goes out

/** Does this while the vault saves the record of the scan: the countdown is over, and nothing has gone out. */
async function whileSaving(stop: () => void) {
  const { IDBObjectStore } = await import('fake-indexeddb'), { put } = IDBObjectStore.prototype; let isDone = false;
  IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...given: Parameters<typeof put>) { if (!isDone && records.paidScans().length) { isDone = true; stop(); } return put.apply(this, given); };
  try { library(); await addPhotos(); window.scanAnalyzePhoto(); await pass(3500); } finally { IDBObjectStore.prototype.put = put; }
  assert.equal(isDone, true);
}
test('a stop in the moment the record is saved is free, is not asked about at the server, and leaves no record', async () => {
  const stops: [string, () => void, string | undefined, string][] = [['cancel', () => window.scanCancelAnalysis(), 'Canceled. No credits used.', 'ready'], ['clear', () => window.scanDiscard(), 'Canceled. No credits used.', ''],
    ['page gone', () => emit('pagehide'), undefined, ''], ['settings', () => setUp(), undefined, 'ready']];
  for (const [name, stop, words, left] of stops) {
    await whileSaving(stop); assert.deepEqual([uploads().length, records.paidScans(), statuses(), notice()], [0, [], left, words], name);
    app.store.setScreen('diary'); app.store.openScannerMode('food'); await pass(12_000); assert.deepEqual([server.cancelled, sent('resume_scan').length, statuses()], [[], 0, left], name);
    window.scanDiscard(); server.sent.length = 0; clock.now += 10_000;
  }
});

// ------------------------------------------------- after the photo has gone out

test('the balance is read again after a cancel and a fetched result, and once more while credits are held', async () => {
  let told = 0; document.addEventListener('nutriai:credits-used', () => { told++; });
  const id = await scanning(); wallet(9, 3); told = service.asked.length = 0; reply(id, { error: 'provider_timeout' }); await settle(); assert.deepEqual([paths('/v1/me'), told], [1, 1]);
  service.answer = healthy; await pass(3000); assert.deepEqual([paths('/v1/me'), told], [2, 2]); await pass(20_000); assert.equal(told, 2); window.scanDiscard(); server.sent.length = 0;
  const other = await scanning(); told = 0; window.scanCancelAnalysis(); question()!.onConfirm(); await settle(); assert.equal(told, 0); used(other, 3); await settle(); assert.equal(told, 1); window.scanDiscard(); await pass(6000); server.sent.length = 0;
  await scanning(); await lock(); resumes({ result: MEAL }); told = 0; await unlock(); await settle(); assert.deepEqual([statuses(), told], ['review', 1]);
});

test('a result that the app cannot read claims nothing about the credits', async () => {
  const id = await scanning(); reply(id, { result: { ...MEAL, calories: 'many' } }); await pass(1000); app.store.openScannerMode('food');
  assert.match(screens.scanner(), /incomplete or invalid data\. Retry or enter the meal manually\. See AI credits for what was used\./); assert.deepEqual(records.paidScans(), []); window.scanDiscard(); server.sent.length = 0; clock.now += 10_000;
  await scanning(); await lock(); resumes({ result: { ...MEAL, calories: 'many' } }); await unlock(); await pass(1000); app.store.openScannerMode('food');
  assert.match(screens.scanner(), /incomplete or invalid data\. Retry or enter the meal manually\. See AI credits for what was used\./); assert.deepEqual(records.paidScans(), []);
});

test('the end of a scan leaves a question about something else open, and a fetched result closes its own', async () => {
  const id = await scanning(); window.scanCancelAnalysis(); app.store.closeProfileConfirmModal(); const other = { title: 'Delete this meal?', message: '', cancelLabel: 'Keep', confirmLabel: 'Delete', onConfirm() {} }; app.store.openProfileConfirmModal(other);
  reply(id, { result: MEAL }); await settle(); assert.deepEqual([statuses(), question()], ['review', other]); app.store.closeProfileConfirmModal(); window.scanDiscard(); server.sent.length = 0; clock.now += 10_000;
  await scanning(); await lock(); resumes(RUNNING, { result: MEAL }); await unlock(); await settle(); window.scanCancelAnalysis(); assert.equal(question()?.title, 'Cancel this scan?'); await pass(3000); assert.deepEqual([question(), statuses()], [null, 'review']);
});

test('what the server finds in its library was never paid for, and nothing waits there', async () => {
  registerFoodEmbedder({ embed: async () => { throw new Error('no model'); } });
  for (const [found, status] of [[FOUND, 'review'], [choices('library-1', { source: 'library' }), 'needs_choice']] as const) {
    library(); await addPhotos(); window.scanAnalyzePhoto(); await pass(3000); assert.equal(records.paidScans().length, 1); reply(uploads()[0]!.id, { result: found }); await settle();
    assert.deepEqual([statuses(), records.paidScans(), items()[0]!.paid], [status, [], undefined]); window.scanDiscard(); server.sent.length = 0; clock.now += 10_000;
  }
});

test('the scanner says what a cancel has cost also while the next photo is scanned', async () => {
  const id = await scanning(2); window.scanSkipPhoto(items()[0]!.id); question()!.onConfirm(); used(id, 3); await pass(2000); assert.equal(state().running, true); app.store.openScannerMode('food'); assert.match(screens.scanner(), /Canceled\. 3 credits used\./);
});

// ------------------------------------------------- choices are paid for already

/** Choices that are paid for, and with `pick` one of them that the AI works on. */
async function paidChoices(pick = false) {
  const id = await scanning(); reply(id, { result: choices(id) }); await pass(1000); app.store.openScannerMode('food'); await settle();
  if (pick) { window.scanChooseFood(items()[0]!.id, 'option-1'); await pass(6000); assert.equal(sent('confirm_food').length, 1); start(sent('confirm_food')[0]!.id); await settle(); }
  service.asked.length = 0; return id;
}
test('to stop, skip or clear a pick costs nothing more, so nothing is asked and nothing is said about it', async () => {
  for (const [stop, left, kept] of [[() => window.scanCancelAnalysis(), 'needs_choice', 1], [() => window.scanSkipPhoto(items()[0]!.id), '', 0], [() => window.scanDiscard(), '', 0]] as const) {
    await paidChoices(true); stop(); assert.equal(question(), null); await settle(); assert.deepEqual([statuses(), notice(), records.paidScans().length], [left, undefined, kept]);
    await pass(12_000); assert.equal(notice(), undefined); window.scanDiscard(); server.sent.length = 0; clock.now += 10_000;
  }
});

test('a lock while the choices are open: they are paid for, so they come back', async () => {
  for (const pick of [false, true]) {
    const id = await paidChoices(pick); server.cancelled.length = 0; await lock(); assert.equal(server.cancelled.includes(id), false, 'the server must not forget them'); resumes({ result: choices(id) }); await unlock(); await pass(1000);
    assert.deepEqual([statuses(), sent('resume_scan').at(-1)!.payload.jobId], ['needs_choice', id]); assert.match(screens.pill(), /Your last scan is ready/); window.scanDiscard(); server.sent.length = 0; clock.now += 10_000;
  }
});

test('a pick that the server never knows is fetched once, not for ever', async () => {
  const id = await paidChoices(); server.answer = request => (request.action === 'confirm_food' ? { error: 'selection_expired' } : request.action === 'resume_scan' ? { result: choices(id) } : 'silence');
  window.scanChooseFood(items()[0]!.id, 'option-1'); await pass(60_000); assert.deepEqual([sent('confirm_food').length, sent('resume_scan').length, statuses(), state().running, records.paidScans().length], [2, 1, 'needs_choice', false, 1], 'and it stays, because it is paid for');
  server.answer = request => (request.action === 'confirm_food' ? { error: 'selection_expired' } : request.action === 'resume_scan' ? { result: { kind: 'scan_gone', creditsReturned: 0 } } : 'silence');
  window.scanChooseFood(items()[0]!.id, 'option-1'); await pass(60_000); assert.deepEqual([statuses(), items()[0]!.error, items()[0]!.creditsNote, records.paidScans().length], ['error', 'The result of this scan is no longer there.', 'See AI credits for what was used.', 0]);
});

test('Retry instead of a pick is a new scan, and the old one does not come back beside it', async () => {
  const id = await paidChoices(); library(); window.scanRetryPhoto(items()[0]!.id); await pass(6000); assert.equal(uploads().length, 2); assert.deepEqual(records.paidScans().map(({ jobId }) => jobId), [uploads()[1]!.id]); assert.notEqual(uploads()[1]!.id, id);
  app.store.setScreen('diary'); app.store.openScannerMode('food'); await pass(1000); assert.deepEqual([items().length, sent('resume_scan').length], [1, 0]);
});

// ------------------------------------------------- lost connections once more

test('a new session of the server ends a pick at once, but not a search in the library, and nothing while credits are off', async () => {
  const same = { ...LIBRARY, version: 'e'.repeat(24) }, session = (name: string, billing: unknown = BILLING) => setUp(billing, same, name);
  session('one'); await settle(); await paidChoices(true); session('two'); await settle(); assert.deepEqual([statuses(), state().running], ['needs_choice', false]); assert.match(items()[0]!.error!, /Pick it again/); window.scanDiscard(); server.sent.length = 0; clock.now += 10_000;
  library('silence'); await addPhotos(); window.scanAnalyzePhoto(); await pass(1000); session('three'); await settle(); assert.equal(statuses(), 'analyzing'); reply(sent('lookup_food')[0]!.id, { result: MISS }); await pass(3000); assert.equal(uploads().length, 1); window.scanDiscard(); question()?.onConfirm(); server.sent.length = 0; clock.now += 10_000;
  session('one', null); await settle(); library(); await addPhotos(); window.scanAnalyzePhoto(); await pass(2000); reply(uploads()[0]!.id, { result: choices('free-1') }); await pass(1000); app.store.openScannerMode('food');
  window.scanChooseFood(items()[0]!.id, 'option-1'); await pass(6000); session('two', null); await settle(); reply(sent('confirm_food')[0]!.id, { result: MEAL }); await settle(); assert.equal(statuses(), 'review');
});

/** A meal without all its nutrients: the free run for them is still open. */
const PARTLY = (token: string) => ({ ...MEAL, missingNutrients: { token, batches: 1 } });
test('the free run of a paid result outlives new settings, and a new session gives its button back at once', async () => {
  const same = { ...LIBRARY, version: 'e'.repeat(24) }; setUp(BILLING, same, 'one'); await settle();
  const id = await scanning(); reply(id, { result: PARTLY('run-1') }); await pass(1000); resumes({ result: PARTLY('run-2') }); setUp(BILLING, { ...same, version: 'd'.repeat(24) }, 'one'); await pass(1000);
  assert.deepEqual([sent('resume_scan').length, statuses(), items()[0]!.result?.missingNutrients?.token, items()[0]!.nutrientsError], [1, 'review', 'run-2', undefined]);
  app.store.openScannerMode('food'); window.scanConsent(true); window.scanReviewPhoto(items()[0]!.id); window.scanCompleteNutrients(); await pass(6000); assert.deepEqual([sent('complete_nutrients').length, items()[0]!.completingNutrients], [1, true]);
  setUp(BILLING, { ...same, version: 'd'.repeat(24) }, 'two'); await settle(); assert.deepEqual([items()[0]!.completingNutrients, items()[0]!.nutrientsError], [undefined, 'That did not work. You can try again.']);
});

test('credits are switched off in the middle: the result can be asked for later, and after a lock nothing is asked', async () => {
  await scanning(); setUp(null); await pass(20_000); assert.deepEqual([statuses(), state().running, records.paidScans().length, sent('resume_scan').length], ['error', false, 1, 0]); assert.match(items()[0]!.error!, /could not be fetched yet/);
  await lock(); await unlock(); await pass(20_000); assert.deepEqual([items().length, sent('resume_scan').length], [0, 0]);
});

test('a server that is silent about a lost scan: the app gives up after a while, and asks again after new settings', async () => {
  await scanning(); await lock(); resumes(); await unlock(); await pass(55_000); assert.deepEqual([sent('resume_scan').length, state().running], [5, true]); app.store.openScannerMode('food'); await settle(); assert.match(screens.scanner(), /Getting your result back…<\/p>/);
  await pass(10_000); assert.deepEqual([statuses(), state().running, records.paidScans().length], ['error', false, 1]); assert.match(items()[0]!.error!, /could not be fetched yet/);
  resumes({ result: MEAL }); setUp(); await pass(1000); assert.deepEqual([sent('resume_scan').length, statuses()], [6, 'review']);
});

test('new settings or a lock in the middle of the question: it is asked again at once', async () => {
  for (const interrupt of [() => setUp(), async () => { await lock(); await unlock(); }]) {
    await scanning(); await lock(); resumes('silence', { result: MEAL }); await unlock(); await pass(1000); assert.deepEqual([sent('resume_scan').length, statuses()], [1, 'analyzing']);
    await interrupt(); await pass(1000); assert.deepEqual([sent('resume_scan').length, statuses()], [2, 'review']); window.scanDiscard(); server.sent.length = 0; clock.now += 10_000;
  }
});

test('only silence without a pause ends the questions about a lost scan', async () => {
  const FAILS: Reply[] = Array<Reply>(4).fill({ error: 'session_rate_limit' });
  library(); await addPhotos(); window.scanAnalyzePhoto(); await pass(3000); await lock(); resumes(...FAILS, RUNNING, ...FAILS, { result: { kind: 'scan_failed', code: 'provider_timeout' } }); await unlock(); await pass(40_000); app.store.openScannerMode('food');
  assert.equal(sent('resume_scan').length, 10); assert.match(screens.scanner(), /Maxplus took too long\./);
});

test('a cancel while the server is asked is final: its late answer brings nothing back', async () => {
  const id = await scanning(); resumes('silence'); reply(id, { error: 'resume_first' }); await pass(1000); assert.deepEqual([statuses(), sent('resume_scan').length], ['analyzing', 1]);
  window.scanCancelAnalysis(); question()!.onConfirm(); await settle(); assert.deepEqual([statuses(), server.cancelled], ['ready', [id]]); reply(sent('resume_scan')[0]!.id, { result: MEAL }); await pass(3000); assert.deepEqual([statuses(), items()[0]!.result, state().running], ['ready', null, false]);
});

test('Stop ends the scan that runs, and the result that waits is fetched all the same', async () => {
  const lost = await scanning(); await lock(); resumes(...Array<Reply>(5).fill({ error: 'billing_unavailable' })); await unlock(); await pass(15_000); assert.equal(statuses(), 'error'); server.sent.length = 0; clock.now += 10_000;
  library(); await addPhotos(); window.scanAnalyzePhoto(); await pass(3000); const [upload] = uploads(); start(upload!.id); app.store.openScannerMode('food'); window.scanFetchResult(items()[0]!.id); await pass(1000); assert.equal(statuses(), 'queued,analyzing');
  resumes({ result: MEAL }); window.scanCancelAnalysis(); question()!.onConfirm(); await pass(1000); assert.deepEqual([statuses(), sent('resume_scan').map(({ payload }) => payload.jobId), server.cancelled], ['review,ready', [lost], [upload!.id]]);
});

test('a lost scan comes before a photo that waits: the server does one at a time', async () => {
  const same = { ...LIBRARY, version: 'e'.repeat(24) }; setUp(BILLING, same, 'one'); await settle(); await twoFailed(); const [first, second] = items();
  window.scanRetryPhoto(second!.id); await pass(3000); start(uploads()[0]!.id); window.scanRetryPhoto(first!.id); await settle(); resumes(RUNNING, RUNNING, { result: MEAL }); setUp(BILLING, same, 'two'); await pass(5500);
  assert.deepEqual([sent('resume_scan').length, uploads().length], [2, 1]); await pass(3000); assert.equal(second!.status, 'review'); await pass(3000); assert.equal(uploads().length, 2);
});

test('a scan from before a lock takes no place: five new photos fit beside it', async () => {
  await scanning(); await lock(); resumes({ result: MEAL }); await unlock(); await pass(1000); await addPhotos(5); assert.deepEqual([items().length, state().error], [6, null]); assert.match(screens.scanner(), /5 \/ 5 photos/);
});

test('a lock forgets a cancel whose cost nobody has told yet', async () => {
  await scanning(); window.scanCancelAnalysis(); question()!.onConfirm(); await settle(); assert.equal(notice(), 'Canceling…'); await lock(); await unlock(); await pass(12_000); assert.equal(notice(), undefined);
});

test('a result that has waited too long is not asked about, and says so', async () => {
  await scanning(); await lock(); resumes(...Array<Reply>(5).fill({ error: 'billing_unavailable' })); await unlock(); await pass(15_000); app.store.openScannerMode('food'); await settle(); assert.equal(statuses(), 'error');
  clock.now += 26 * 60_000; server.sent.length = 0; window.scanFetchResult(items()[0]!.id); await pass(1000); assert.deepEqual([statuses(), sent('resume_scan').length], ['error', 0]); assert.match(screens.scanner(), /no longer there\. See AI credits for what was used\./);
});

test('who stops the fetching while the server is silent can scan again at once', async () => {
  const id = await scanning(); await lock(); resumes(); await unlock(); await pass(1000); app.store.openScannerMode('food'); await settle(); window.scanCancelAnalysis(); question()!.onConfirm(); await settle(); assert.deepEqual([server.cancelled, state().running], [[id], false]);
  server.sent.length = 0; library(); clock.now += 10_000; await addPhotos(); window.scanAnalyzePhoto(); await pass(3000); assert.equal(uploads().length, 1);
});

// ------------------------------------------------- what the second review found

/** The AI was not sure: choices that are paid for, on the open scanner. */
async function paidFor() { const id = await scanning(); reply(id, { result: choices(id) }); await pass(1000); app.store.openScannerMode('food'); await settle(); library(); return id; }
const kept = () => [statuses(), !!items()[0]?.choices, records.paidScans().length, sent('scan_received').length];

test('Retry on paid choices, then Cancel in the countdown: the choices are still there', async () => {
  await paidFor(); window.scanRetryPhoto(items()[0]!.id); await pass(1000); window.scanCancelCountdown(); await pass(5000);
  assert.equal(notice(), 'Canceled. No credits used.'); assert.deepEqual(kept(), ['needs_choice', true, 1, 0]);
});
test('Retry on paid choices without credits for another scan: the choices are still there', async () => {
  const id = await scanning(); wallet(0); reply(id, { result: choices(id) }); await pass(1000); app.store.openScannerMode('food'); await settle();
  assert.doesNotMatch(screens.scanner(), /Not enough credits/, 'nothing says so before the press'); library(); window.scanRetryPhoto(items()[0]!.id); await pass(8000);
  assert.match(items()[0]!.error!, /Not enough credits/); assert.deepEqual(kept(), ['needs_choice', true, 1, 0]);
});
test('Retry on paid choices while the credit system is silent: the choices are still there', async () => {
  await paidFor(); except('/v1/scan-token', 'offline'); window.scanRetryPhoto(items()[0]!.id); await pass(8000); assert.deepEqual(kept(), ['needs_choice', true, 1, 0]);
});
test('nobody loses more than the question has named', async () => {
  library(); await addPhotos(2); window.scanAnalyzePhoto(); await pass(3000); reply(uploads()[0]!.id, { error: 'photo_invalid' }); await pass(6000); const lost = uploads()[1]!.id; start(lost); await settle();
  resumes(...NO_ANSWERS()); reply(lost, { error: 'resume_first' }); await pass(16_000); app.store.openScannerMode('food'); await settle(); assert.equal(statuses(), 'error,error');
  library(); window.scanRetryPhoto(items()[0]!.id); await pass(1500); window.scanDiscard(); assert.equal(question()!.confirmLabel, 'Cancel and lose 3 credits'); await pass(3000); start(uploads()[2]!.id); await settle();
  question()!.onConfirm(); await settle(); for (const id of [...server.cancelled]) used(id, 3); await settle(); assert.notEqual(notice(), 'Canceled. 6 credits used.');
});
test('to skip one photo does not say "Canceled" while the others count down, or beside one that is with the AI', async () => {
  library(); await addPhotos(3); window.scanAnalyzePhoto(); await pass(1000); window.scanSkipPhoto(items()[2]!.id); await settle();
  assert.equal(state().countdown?.items.length, 2); assert.equal(notice(), undefined, 'in the countdown of two others'); drop(); await pass(6000); server.sent.length = 0;
  await scanning(2); app.store.openScannerMode('food'); await settle(); window.scanSkipPhoto(items()[1]!.id); await settle();
  assert.match(screens.scanner(), /you lose 3 credits/); assert.doesNotMatch(screens.scanner(), /Canceled\. No credits used\./);
});
test('the balance changes on the open credits screen, also when its history did not load or is still loading', async () => {
  const screen = await import('../src/screens/profile/aiCreditsController.ts'); screen.bindAICreditsHandlers(() => {}); const total = () => screen.creditsState().overview?.wallet.total;
  const nine = { body: { ...ME, wallet: { ...ME.wallet, other: 9, total: 9 } } };
  for (const isSlow of [false, true]) {
    const id = await scanning(), waiting: ((page: { body: unknown }) => void)[] = [];
    except('/v1/history', () => isSlow ? new Promise(resolve => { waiting.push(resolve); }) : 'offline'); app.store.setScreen('profile'); screen.syncAICredits(true); await settle(); assert.equal(total(), 12);
    service.answer = asked => asked.path === '/v1/me' ? nine : asked.path.startsWith('/v1/history') && !isSlow ? 'offline' : healthy(asked); reply(id, { result: MEAL }); await pass(500);
    for (const answer of waiting) answer({ body: { entries: [], next: null } }); await pass(20_000); const shown = total(); screen.syncAICredits(false); window.scanDiscard(); await pass(6000); server.sent.length = 0; service.answer = healthy;
    assert.equal(shown, 9, isSlow ? 'loading' : 'failed');
  }
});
test('"No credits used" is not said while a cancel that costs something has no answer yet', async () => {
  const id = await scanning(); app.store.openScannerMode('food'); await settle(); window.scanCancelAnalysis(); question()!.onConfirm(); await settle(); window.scanAnalyzePhoto(); await pass(1000); window.scanCancelCountdown(); await settle();
  const first = notice(); used(id, 3); await settle(); assert.deepEqual([first, notice()], ['Canceling…', 'Canceled. 3 credits used.']);
});
test('paid choices survive two new sessions within one pick', async () => {
  const id = await paidFor(); let picks = 0; server.answer = request => request.action === 'confirm_food' ? picks++ < 2 ? { error: 'selection_expired' } : { result: MEAL } : request.action === 'resume_scan' ? { result: choices(id) } : 'silence';
  window.scanChooseFood(items()[0]!.id, 'option-2'); await pass(20_000); assert.deepEqual([statuses(), records.paidScans().length, server.cancelled.includes(id)], ['needs_choice', 1, false]);
});
test('a photo that was added after the press does not go with it', async () => {
  credits.forgetScanCredits(); let answer!: (reply: { body: unknown }) => void; except('/v1/me', () => new Promise(resolve => { answer = resolve; })); library(); await addPhotos(); window.scanAnalyzePhoto(); await settle();
  await addPhotos(); service.answer = healthy; answer({ body: ME }); await pass(100); assert.notEqual(state().countdown?.items.length, 2);
});
test('to close the page while the app is locked throws nothing, with credits off', async () => {
  setUp(null); await settle(); await lock(); let error = ''; try { emit('pagehide'); } catch (problem) { error = String(problem); } await unlock(); assert.equal(error, '');
});
test('credits that are on their way back are not "Not enough credits"', async () => {
  library(); wallet(3); await addPhotos(2); await settle(); window.scanAnalyzePhoto(); await pass(3000); const id = uploads()[0]!.id; start(id);
  // The hold is given back 4 seconds after the error.
  const back = clock.now + 1000 + 4000; service.answer = asked => { const isBack = clock.now >= back, total = isBack ? 3 : 0; return asked.path === '/v1/me' ? { body: { ...ME, wallet: { ...ME.wallet, other: total, total, held: isBack ? 0 : 3 } } } : asked.path === '/v1/scan-token' && !isBack ? { status: 402, body: { code: 'insufficient_credits', balance: 0 } } : healthy(asked); };
  await pass(1000); reply(id, { error: 'provider_timeout' }); await pass(12_000);
  assert.deepEqual([items()[1]!.error, uploads().length], [null, 2]);
});
test('what a cancel has cost can be closed in the pill also while a photo is left', async () => {
  const id = await scanning(); window.scanCancelAnalysis(); question()!.onConfirm(); used(id, 3); await pass(60 * 60_000); assert.match(screens.pill(), /Canceled\. 3 credits used\./); assert.match(screens.pill(), /scanCloseNotice/);
});
test('a new scan of paid choices that fails before it goes out: nothing was used for it, and the choices are back', async () => {
  await paidFor(); library('silence'); window.scanRetryPhoto(items()[0]!.id); await pass(4000); assert.match(screens.scanner(), /Cancel now and no credits are used\./); reply(sent('lookup_food').at(-1)!.id, { error: 'access_denied' }); await pass(1000);
  assert.deepEqual([kept(), items()[0]!.creditsNote], [['needs_choice', true, 1, 0], 'No credits were used.']); assert.match(screens.scanner(), /The AI access code is incorrect/);
});

test('the credits are at the top of the profile, and nowhere while they are off', async () => {
  const { renderProfileScreen } = await import('../src/screens/ProfileScreen.ts'), html = renderProfileScreen(), at = (id: string) => html.indexOf(`id="${id}"`);
  assert.equal(html.match(/id="profile-row-ai-credits"/g)?.length, 1); assert.ok(at('profile-photo-input') < at('profile-row-ai-credits') && at('profile-row-ai-credits') < at('section-your-profile'));
  setUp(null); await settle(); assert.doesNotMatch(renderProfileScreen(), /section-ai-credits|profile-row-ai-credits/);
});

// ------------------------------------------------- the photo of New batch and Add a dish

type Form = 'sharedDish' | 'mealPrep';
const sheet = () => app.store.getState().sharedDishSheet!, batch = () => app.store.getState().mealPrepDraft!;
const manual = (form: Form) => Object.values(form === 'sharedDish' ? sheet().manual : batch().manual).join('|');
const pickPhoto = async (form: Form) => { await app.store.choosePhotoDraft(form, new File(['x'], 'dish.jpg', { type: 'image/jpeg' })); await pass(0); };
/** An open form with a photo that may be sent. */
async function openForm(form: Form, agree = true) {
  if (form === 'sharedDish') { app.store.setScreen('dashboard'); app.store.openSharedTable('2026-12-26'); window.openSharedDishSheet(); } else { app.store.setScreen('mealPrep'); window.openMealPrepEditor(); }
  await pickPhoto(form); if (agree) window.scanFormConsent(form, true); await settle();
}
/** The photo of the form is with the AI. */
async function scanningForm(form: Form) {
  library(); await openForm(form); window.scanFormPhoto(form); await pass(3000);
  const { id } = uploads().at(-1)!; start(id); await settle(); return id;
}
const closeForms = () => { window.closeSharedDishSheet(); app.store.closeMealPrepEditor(); };

test('a photo in a form sends nothing by itself, and says what a scan costs', async () => {
  for (const form of ['sharedDish', 'mealPrep'] as const) {
    library(); await openForm(form, false); const html = () => screens[form === 'sharedDish' ? 'dish' : 'batch']();
    assert.match(html(), /Uses 3 credits\. You can cancel for free within 3 seconds after you press Scan\./); assert.match(html(), /id="form-scan-start"[^>]* disabled/);
    window.scanFormPhoto(form); await pass(8000); assert.deepEqual([server.sent.length, items().length, tokens().length], [0, 0, 0]);
    window.scanFormConsent(form, true); assert.doesNotMatch(html(), /id="form-scan-start"[^>]* disabled/);
    if (form === 'sharedDish') { Object.assign(sheet().manual, { name: 'Soup' }); window.saveSharedDish(); } else { batch().name = 'Soup'; closeForms(); }
    await pass(8000); assert.deepEqual([server.sent.length, records.paidScans().length], [0, 0]);
  }
  assert.ok(app.store.getState().sharedTableDraft!.dishes.at(-1)!.photoId, 'the photo is kept without a scan');
});

test('one scan fills in what is empty in a shared dish, for 3 credits, and keeps all nutrients', async () => {
  const id = await scanningForm('sharedDish'); assert.deepEqual([uploads().length, tokens().length, screens.pill()], [1, 1, '']);
  assert.match(screens.dish(), /If you cancel now, you lose 3 credits/); assert.match(screens.dish(), /meal-photo-sharedDish-remove"[^>]*aria-disabled="true"/);
  window.setSharedManual('name', 'Our basil pork'); window.saveSharedDish(); assert.match(sheet().error!, /not finished/);
  const photo = app.store.photoDrafts.get('sharedDish').photoId; await pickPhoto('sharedDish'); app.store.removePhotoDraft('sharedDish'); assert.equal(app.store.photoDrafts.get('sharedDish').photoId, photo);
  reply(id, { result: MEAL }); await pass(1000);
  assert.equal(manual('sharedDish'), 'Our basil pork|One plate|612|31|63|28'); assert.match(screens.dish(), /AI estimate/);
  assert.deepEqual([items().length, state().started, records.paidScans().length, sent('result_received').length + sent('scan_received').length <= 1], [0, false, 0, true]);
  assert.equal(window.saveSharedDish(), undefined); const dish = app.store.getState().sharedTableDraft!.dishes.at(-1)!;
  const amount = (key: string) => (Object.values(profile).flat() as { key: string; amount: number }[]).find(item => item.key === key)?.amount;
  assert.deepEqual([dish.name, dish.totalNutrition.calories, dish.totalNutrition.sodium, dish.totalNutrition.calorieSource, !!dish.photoId], ['Our basil pork', 612, amount('sodium'), 'ai_estimate', true]);
  assert.ok(dish.micronutrients); assert.match(screens.table(), /AI estimate/); await pass(8000); assert.equal(uploads().length, 1);
});

test('a number the user changes is the user’s, and the AI’s other nutrients do not belong to it', async () => {
  const id = await scanningForm('sharedDish'); reply(id, { result: { ...MEAL, carbs: null } }); await pass(1000); assert.deepEqual([sheet().manual.name, sheet().manual.carbs], ['Pad kra pao', '']);
  window.setSharedManual('calories', '500'); assert.doesNotMatch(screens.dish(), /form-scan-badge/); window.saveSharedDish();
  const dish = app.store.getState().sharedTableDraft!.dishes.at(-1)!; assert.deepEqual([dish.totalNutrition.calories, dish.totalNutrition.carbs, dish.totalNutrition.calorieSource, dish.micronutrients], [500, null, undefined, undefined]);
});

test('the scan of a finished dish is the batch, and next to other ingredients it is added by hand', async () => {
  reply(await scanningForm('mealPrep'), { result: MEAL }); await pass(1000); assert.deepEqual([batch().name, manual('mealPrep'), batch().ingredients.length], ['Pad kra pao', 'Pad kra pao|612|31|63|28', 0]);
  window.saveMealPrepBatch(); const [saved] = app.store.getState().mealPrepBatches; assert.deepEqual([saved!.name, saved!.ingredients.length, saved!.totalNutrition.calories, saved!.ingredients[0]!.nutrition.calorieSource, saved!.ingredients[0]!.amountLabel], ['Pad kra pao', 1, 612, 'ai_estimate', 'One plate']);
  clock.now += 10_000; const id = await scanningForm('mealPrep'); batch().ingredients.push({ id: 'rice', name: 'Rice', amountLabel: '', nutrition: { calories: 200, protein: 4, carbs: 45, fat: 0 } });
  reply(id, { result: MEAL }); await pass(1000); assert.match(screens.batch(), /Press “Add ingredient” to count it in this batch\./); window.addManualMealPrepIngredient();
  assert.deepEqual([batch().ingredients.length, manual('mealPrep')], [2, '||||']); assert.match(screens.batch(), /AI estimate/); closeForms();
});

test('a cancel in the 3 seconds is free in a form too, and one after them is asked about first', async () => {
  library(); await openForm('mealPrep'); mount('scan-countdown-cancel'); const title = mount('form-scan-title'); window.scanFormPhoto('mealPrep'); await pass(2900);
  assert.equal(document.activeElement?.id, 'scan-countdown-cancel'); assert.match(screens.batch(), /Sending your photo to the AI in 3 seconds/); assert.match(screens.batch(), /Cancel \(no credits used\)/);
  window.scanCancelCountdown(); await pass(20_000); assert.deepEqual([uploads().length, items().length, notice(), document.activeElement, records.paidScans().length], [0, 0, 'Canceled. No credits used.', title, 0]);
  assert.match(screens.batch(), /Canceled\. No credits used\..*/s); assert.match(screens.batch(), /form-scan-start/); assert.ok(app.store.photoDrafts.get('mealPrep').photoId);
  window.scanFormPhoto('mealPrep'); await pass(3000); const { id } = uploads()[0]!; start(id); await settle();
  window.scanSkipPhoto(items()[0]!.id); assert.match(question()!.message, /lose 3 credits/); assert.equal(server.cancelled.length, 0); question()!.onConfirm(); used(id, 3); await pass(1000);
  assert.deepEqual([server.cancelled.includes(id), items().length, notice(), manual('mealPrep')], [true, 0, 'Canceled. 3 credits used.', '||||']); closeForms(); assert.equal(notice(), undefined);
});

test('a choice of dishes in a form costs nothing more, and the library asks for nothing', async () => {
  const id = await scanningForm('sharedDish'); reply(id, { result: choices(id) }); await pass(1000); assert.match(screens.dish(), /Which food is in this photo\?.*Dish 1.*Dish 2/s); window.saveSharedDish(); assert.match(sheet().error!, /not finished/);
  server.answer = request => request.action === 'confirm_food' ? { result: MEAL } : 'silence'; window.scanChooseFood(items()[0]!.id, 'option-1'); await pass(6000);
  assert.deepEqual([manual('sharedDish'), uploads().length, tokens().length, items().length, records.paidScans().length], ['Pad kra pao|One plate|612|31|63|28', 1, 1, 0, 0]); closeForms();

  server.sent.length = service.asked.length = 0; clock.now += 10_000; library({ result: FOUND }); await openForm('sharedDish'); window.scanFormPhoto('sharedDish'); await pass(8000);
  assert.deepEqual([manual('sharedDish'), uploads().length, tokens().length, state().countdown], ['Pad kra pao|One plate|612|31|63|28', 0, 0, null]); assert.match(screens.dish(), /Found in the food library, so it was free\.[\s\S]*Uses 3 credits\./);
  window.setSharedManual('protein', '40'); library(); window.scanFormWithAI('sharedDish'); await pass(2900); assert.equal(uploads().length, 0); 
  // The library hears first that it was wrong, for 4 seconds at most.
  await pass(4000); assert.equal(uploads().length, 1);
  reply(uploads()[0]!.id, { result: { ...MEAL, foodName: 'Green curry', protein: 22, calories: 480 } }); await pass(1000); assert.equal(manual('sharedDish'), 'Green curry|One plate|480|40|63|28', 'what the user typed stays'); closeForms();
});

test('an error in a form gives the credits back and says so, and the photo can be sent again', async () => {
  const id = await scanningForm('mealPrep'); reply(id, { error: 'provider_timeout' }); await pass(6000); assert.match(screens.batch(), /Your credits were returned\./); assert.match(screens.batch(), /form-scan-start/);
  window.scanFormPhoto('mealPrep'); await pass(3000); assert.deepEqual([uploads().length, items().length], [2, 1]); reply(uploads()[1]!.id, { result: MEAL }); await pass(1000); assert.equal(batch().name, 'Pad kra pao'); closeForms();
});

test('closing a form: what was not sent never goes out, and what is paid for waits in the queue', async () => {
  library(); await openForm('sharedDish'); window.scanFormPhoto('sharedDish'); await pass(1500); closeForms(); await pass(20_000);
  assert.deepEqual([uploads().length, items().length, state().countdown, notice(), records.paidScans().length], [0, 0, null, 'Canceled. No credits used.', 0]);
  for (const answer of [MEAL, 'choices'] as const) {
    clock.now += 10_000; server.sent.length = 0; const id = await scanningForm('sharedDish'); closeForms(); await pass(1000);
    assert.deepEqual([items().length, server.cancelled.length, records.paidScans().length], [1, 0, 1]); assert.match(screens.pill(), /food-scan-activity/);
    reply(id, { result: answer === MEAL ? MEAL : choices(id) }); await pass(1000); assert.equal(statuses(), answer === MEAL ? 'review' : 'needs_choice'); assert.match(screens.pill(), answer === MEAL ? /Results ready: 1/ : /Photos to identify: 1/);
    app.store.openScannerMode('food'); await settle();
    if (answer !== MEAL) { server.answer = request => request.action === 'confirm_food' ? { result: MEAL } : 'silence'; window.scanConsent(true); window.scanChooseFood(items()[0]!.id, 'option-2'); await pass(6000); assert.equal(statuses(), 'review'); }
    window.scanReviewPhoto(items()[0]!.id); assert.equal(records.paidScans().length, 0); drop(); await settle();
  }
  clock.now += 10_000; server.sent.length = 0; const id = await scanningForm('sharedDish'); closeForms(); await openForm('sharedDish'); reply(id, { result: MEAL }); await pass(1000);
  assert.deepEqual([manual('sharedDish'), statuses()], ['|||||', 'review'], 'the result of the form before stays out of this one'); closeForms();
});

test('without credits or an account a form says why, and without the AI it has no scan', async () => {
  wallet(2); credits.forgetScanCredits(); server.answer = () => ({ result: MISS }); await openForm('sharedDish'); await pass(1000); assert.match(screens.dish(), /Not enough credits for an AI scan\./); assert.doesNotMatch(screens.dish(), /scanOpenCredits/);
  window.scanFormPhoto('sharedDish'); await pass(12_000); assert.deepEqual([uploads().length, tokens().length, statuses()], [0, 0, 'error']); assert.equal(screens.dish().match(/Not enough credits/g)!.length, 1);
  window.setSharedManual('name', 'Soup'); window.setSharedManual('calories', '90'); window.saveSharedDish(); await settle(); assert.deepEqual([app.store.getState().sharedTableDraft!.dishes.at(-1)!.totalNutrition.calories, items().length], [90, 0]);
  setUp(null, { ready: false }); await settle(); for (const form of ['sharedDish', 'mealPrep'] as const) { await openForm(form, false); assert.doesNotMatch(screens[form === 'sharedDish' ? 'dish' : 'batch'](), /form-scan|With a photo/); window.scanFormPhoto(form); closeForms(); } assert.equal(items().length, 0);
});

test('a lock or another service in the middle of a form’s scan loses no paid result', async () => {
  const id = await scanningForm('mealPrep'); await lock(); await unlock(); await pass(1000); assert.deepEqual([statuses(), items()[0]?.form, records.paidScans()[0]?.jobId], ['analyzing', undefined, id]); drop(); await settle();
  clock.now += 10_000; server.sent.length = 0; library(); await openForm('mealPrep'); window.scanFormPhoto('mealPrep'); await pass(1000); setUp(BILLING, LIBRARY); await pass(20_000);
  assert.deepEqual([uploads().length, items().length, state().formConsent], [0, 0, null], 'the consent was for the service before'); closeForms();
});
