import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { applyLook } from '../src/utils/look.ts';
import { foodFromCopy, foodFromProduct } from '../src/services/thaiFoodService.ts';
import { setLanguage } from '../src/i18n/index.ts';
import type { FoodDefinition } from '../src/types/index.ts';

const read = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const ANSWER = read('off-search-answer.json') as { builtAt: string; fixtures: string[]; products: Record<string, unknown>[] };
const fixtures = read('off-products.json') as { name: string; product: unknown }[];
const PRODUCT = ANSWER.products[0]!;
/** Three products, as the server answers a search. */
const FOUND = { kind: 'off_products', builtAt: ANSWER.builtAt, products: [{ ...PRODUCT, packageSize: 55 }, { ...PRODUCT, packageSize: 55, barcode: '8850123456796', name: 'Mama Pork', searchAliases: ['มาม่า หมูสับ'] },
  { ...PRODUCT, barcode: '88501234', name: 'Mama Sauce', searchAliases: undefined }] };

// ------------------------------------------------- a page around the app, with a bridge that a test answers

const listeners = new Map<string, ((event: unknown) => void)[]>();
const listen = (type: string, listener: (event: unknown) => void) => listeners.set(type, [...(listeners.get(type) ?? []), listener]);
const emit = (type: string, event: unknown) => { for (const listener of listeners.get(type) ?? []) listener(event); };
class FakeElement {
  id: string; innerHTML = ''; hidden = false; textContent = ''; dataset = {}; attributes: Record<string, string> = {};
  constructor(id: string) { this.id = id; }
  get nextElementSibling() { return order[order.indexOf(this) + 1] ?? null; }
  after(element: FakeElement) { move(element, order.indexOf(this) + 1); }
  before(element: FakeElement) { move(element, order.indexOf(this)); }
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  contains() { return false; }
  querySelector() { return null; }
}
let order: FakeElement[] = [];
const move = (element: FakeElement, _index: number) => {
  const target = order[_index]; order = order.filter(item => item !== element);
  order.splice(target ? order.indexOf(target) : order.length, 0, element);
};
const messages: { type: string; id: string; action: string; payload: Record<string, unknown> }[] = [];
const bridgeWindow = { postMessage: (message: never) => { messages.push(message); } };
const parent = { location: { href: 'https://app.example/' }, document: { querySelector: () => ({ contentWindow: bridgeWindow, src: 'https://bridge.example/' }) } };
Object.assign(globalThis, {
  indexedDB,
  window: Object.assign(globalThis, { parent, addEventListener: listen }),
  document: { activeElement: null, documentElement: { classList: { add() {}, remove() {}, toggle() {} }, style: { setProperty() {} } }, body: { classList: { add() {}, remove() {}, toggle() {} } },
    addEventListener: listen, dispatchEvent: (event: Event) => emit(event.type, event), querySelector: () => null, querySelectorAll: () => [],
    getElementById: (id: string) => order.find(element => element.id === id) ?? null }
});
const stored = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); },
  removeItem: (key: string) => { stored.delete(key); }, key: () => null, length: 0, clear: () => stored.clear() } });
setLanguage('en');

const bridge = await import('../src/services/streamlitFoodAnalysis.ts');
const { PackagedProductSearch } = await import('../src/services/packagedProductSearch.ts');
bridge.initializeStreamlitFoodAnalysis();
const say = (data: object) => emit('message', { source: bridgeWindow, origin: 'https://bridge.example', data: { channel: 'nutriai-food-analysis-v1', frame: 'frame-1', ...data } });
const announce = (offLibrary?: object) => say({ type: 'config', config: { ready: true, provider: 'Maxplus', model: 'vision-1', accessCodeRequired: false,
  notice: { en: 'a', th: 'b' }, version: 'a'.repeat(24), ...(offLibrary ? { offLibrary } : {}) } });
const COPY = { enabled: true, copyDate: ANSWER.builtAt };
const searches = () => messages.filter(message => message.action === 'search_products');
const answer = (result: object | string, id = searches().at(-1)!.id) => say({ type: 'response', id, ...(typeof result === 'string' ? { kind: 'error', code: result } : { kind: 'result', result }) });
const settle = () => new Promise(resolve => setImmediate(resolve));

beforeEach(() => { messages.length = 0; announce(COPY); });
after(() => { emit('pagehide', {}); });

// ------------------------------------------------- products

test('a product from our copy is the same as from Open Food Facts itself', () => {
  assert.ok(ANSWER.products.length >= 7);
  ANSWER.products.forEach((raw, index) => {
    const name = ANSWER.fixtures[index]!;
    const original = foodFromProduct(fixtures.find(fixture => fixture.name === name)!.product, ANSWER.builtAt)!;
    // The index rounds to two places.
    const nutrition = Object.fromEntries(Object.entries(original.nutrition).map(([key, value]) => [key, typeof value === 'number' ? Math.round(value * 100) / 100 : value]));
    assert.deepEqual(foodFromCopy(raw), { ...original, nutrition }, name);
  });
});

test('only known fields in range are taken from an answer', () => {
  assert.equal(PRODUCT.portionOptions, undefined, 'the rule for portions is only in the app');
  assert.equal(foodFromCopy({ ...PRODUCT, id: 'evil', extra: 1 })!.id, `off_${PRODUCT.barcode}`);
  for (const broken of [null, 'x', [], {}, { ...PRODUCT, barcode: '../x' }, { ...PRODUCT, name: ' ' }, { ...PRODUCT, nutritionBasis: { unit: 'kg' } },
    { ...PRODUCT, nutrition: null }, { ...PRODUCT, dataProvenance: { retrievedAt: 'yesterday' } }]) assert.equal(foodFromCopy(broken), null, JSON.stringify(broken));
  const food = foodFromCopy({ ...PRODUCT, previewImageUrl: 'https://evil.example/x.jpg', nutrition: { calories: 5000, protein: -1, fat: '3', carbs: {} },
    dataProvenance: { ...(PRODUCT.dataProvenance as object), url: 'javascript:alert(1)' } })!;
  assert.equal(food.previewImageUrl, undefined);
  assert.deepEqual([food.nutrition.calories, food.nutrition.protein, food.nutrition.fat, food.nutrition.carbs], [null, null, 3, null]);
  assert.equal(food.dataProvenance!.url, `https://world.openfoodfacts.org/product/${PRODUCT.barcode}`);
});

// ------------------------------------------------- one piece

const portions = (changes: object, nutrition: object = { calories: 450, sodium: 1500 }) =>
  foodFromCopy({ ...PRODUCT, nutrition, packageSize: null, servingSize: null, ...changes })!.portionOptions.map(option => option.label);

test('what is eaten in one go is one piece, and 100 g stays', () => {
  assert.deepEqual(portions({ packageSize: 55 }), ['1 piece (55 g)', '100 g']);
  assert.deepEqual(portions({ packageSize: 60, servingSize: 30 }), ['1 piece (60 g)', '1 serving (30 g)', '100 g']);
  assert.deepEqual(portions({ packageSize: 325, nutritionBasis: { unit: 'ml' } }, { calories: 42 }), ['1 piece (325 ml)', '100 ml']);
  assert.deepEqual(portions({ packageSize: 55, servingSize: 55 }), ['1 piece (55 g)', '100 g']);
  // Its size alone, its calories, its salt or its many servings say that it is not: water, oil, fish sauce, a jar of coffee.
  assert.deepEqual(portions({ packageSize: 1500, servingSize: 200 }, { calories: 0 }), ['1 serving (200 g)', '1 piece (1500 g)', '100 g']);
  assert.deepEqual(portions({ packageSize: 250, servingSize: 15 }, { calories: 867 }), ['1 serving (15 g)', '1 piece (250 g)', '100 g']);
  assert.deepEqual(portions({ packageSize: 200 }, { calories: 35, sodium: 8000 }), ['100 g', '1 piece (200 g)']);
  assert.deepEqual(portions({ packageSize: 100, servingSize: 2 }, { calories: 350, sodium: 10 }), ['1 serving (2 g)', '1 piece (100 g)', '100 g']);
  assert.deepEqual(portions({ servingSize: 30 }), ['1 serving (30 g)', '100 g']);
  // A serving that does not fit in its package: small packs of a bigger one, or a wrong entry.
  assert.deepEqual(portions({ packageSize: 17, servingSize: 34 }), ['1 serving (34 g)', '1 piece (17 g)', '100 g']);
  assert.deepEqual(portions({ packageSize: 180, servingSize: 200 }, { calories: 60 }), ['1 piece (180 g)', '1 serving (200 g)', '100 g']);
  assert.deepEqual(portions({}), ['100 g']);
  assert.deepEqual(portions({ packageSize: 623.6895, servingSize: 0.04 }, { calories: 1 }), ['1 piece (623.7 g)', '100 g']);
  for (const packageSize of [0, -5, 'x', {}, 1e9]) assert.deepEqual(portions({ packageSize }), ['100 g'], JSON.stringify(packageSize));
});

// ------------------------------------------------- settings from the server

test('a copy date or contact that is not one is ignored', () => {
  for (const [offLibrary, date, contact] of [
    [COPY, COPY.copyDate, null], [{ ...COPY, dataContact: 'owner@example.com' }, COPY.copyDate, 'owner@example.com'],
    [{ ...COPY, dataContact: 'https://example.com/ask?x=1' }, COPY.copyDate, 'https://example.com/ask?x=1'],
    [{ ...COPY, dataContact: 'javascript:alert(1)' }, COPY.copyDate, null], [{ ...COPY, dataContact: 'https://x"onclick=' }, COPY.copyDate, null],
    [{ enabled: true, copyDate: 'soon' }, null, null], [{ enabled: true, copyDate: '2026-99-99T00:00:00Z' }, null, null], [{ copyDate: COPY.copyDate }, null, null], [undefined, null, null]
  ] as const) {
    announce(offLibrary);
    assert.deepEqual([bridge.offCopyDate(), bridge.offDataContact()], [date, contact]);
  }
});

test('the app hears of a new copy once, and a running scan does not notice', () => {
  let changes = 0; let scans = 0;
  listen('nutriai:off-library-change', () => { changes++; }); listen('nutriai:food-backend-change', () => { scans++; });
  announce(COPY); announce({ ...COPY, copyDate: '2026-12-26T00:00:00.000Z' }); announce({ ...COPY, copyDate: '2026-12-26T00:00:00.000Z' }); announce(undefined);
  assert.deepEqual([changes, scans], [2, 0]);
});

// ------------------------------------------------- searching while typing

function typing(t: test.TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 10_000; t.mock.method(performance, 'now', () => now);
  let changed = 0;
  const search = new PackagedProductSearch(() => { changed++; });
  const wait = async (ms: number) => { now += ms; t.mock.timers.tick(ms); await settle(); };
  return { search, wait, changes: () => changed };
}

test('a pause in typing sends one search, and its answer is shown', async t => {
  const { search, wait, changes } = typing(t);
  search.update('ม'); assert.equal(search.status, 'idle');
  search.update('มา'); await wait(100); search.update('มาม่า'); await wait(249);
  assert.deepEqual([searches().length, search.status], [0, 'loading']);
  await wait(1);
  assert.deepEqual(searches().map(message => message.payload), [{ query: 'มาม่า' }]);
  answer(FOUND); await settle();
  assert.equal(search.status, 'loaded'); assert.equal(changes(), 1);
  assert.deepEqual(search.foods.map(food => food.id), FOUND.products.map(food => `off_${food.barcode}`));
  assert.equal(search.find(search.foods[0]!.id)?.name, search.foods[0]!.name);
  // The same text again, or a space after it, asks nothing.
  search.update('มาม่า '); await wait(5000); assert.equal(searches().length, 1);
  search.update('x'); assert.deepEqual([search.status, search.foods], ['idle', []]);
});

test('searches keep a second between them and late answers are dropped', async t => {
  const { search, wait, changes } = typing(t);
  search.update('mama'); await wait(250);
  const first = searches()[0]!.id;
  search.update('milk'); await wait(1099); assert.equal(searches().length, 1);
  answer(FOUND, first); await settle(); assert.deepEqual([changes(), search.status], [0, 'loading']);
  await wait(1); assert.equal(searches().at(-1)!.payload.query, 'milk');
  answer({ kind: 'off_products', products: [] }); await settle();
  assert.deepEqual([search.status, search.foods.length, changes()], ['loaded', 0, 1]);
});

test('while the next answer is on its way the last one is narrowed down', async t => {
  const { search, wait } = typing(t);
  search.update('ma'); await wait(250); answer(FOUND); await settle();
  const all = search.foods.length;
  search.update('tom yum'); assert.equal(search.status, 'loading');
  assert.ok(search.foods.length > 0 && search.foods.length < all && search.foods.every(food => /tom yum/i.test(food.name)));
});

test('a server that wants a moment is asked again, and one that fails switches the list off', async t => {
  const { search, wait } = typing(t);
  search.update('mama'); await wait(250); answer('session_rate_limit'); await settle();
  assert.equal(search.status, 'loading'); await wait(1100); assert.equal(searches().length, 2);
  answer(FOUND); await settle(); assert.equal(search.status, 'loaded');
  for (const trouble of ['service_error', { kind: 'other' }, { kind: 'off_products', products: 'x' }] as const) {
    search.update(`mama ${JSON.stringify(trouble)}`); await wait(1100); answer(trouble); await settle();
    assert.deepEqual([search.status, search.foods], ['off', []]);
    // The next search is tried, and the list stays away until it is answered, so nothing jumps meanwhile.
    search.update(`again ${JSON.stringify(trouble)}`); assert.equal(search.status, 'off');
    await wait(1100); answer(FOUND); await settle(); assert.equal(search.status, 'loaded');
  }
  search.update('mama last'); await wait(1100); assert.equal(search.status, 'loading');
  await wait(8000); assert.equal(search.status, 'off', 'no answer at all');
});

test('without a copy nothing is asked', async t => {
  const { search, wait } = typing(t);
  search.update('mama'); await wait(250); answer(FOUND); await settle();
  for (const offLibrary of [{ enabled: true }, undefined]) {
    announce(offLibrary); messages.length = 0;
    search.update('milk'); await wait(5000);
    assert.deepEqual([search.status, search.foods, messages.length], ['off', [], 0]);
    announce(COPY); search.update('milk'); await wait(1100); assert.equal(searches().length, 1); answer(FOUND); await settle();
  }
});

test('locking the app forgets the search', async t => {
  const { search, wait, changes } = typing(t);
  search.update('mama'); await wait(250); search.reset(); emit('nutriai:lock-start', {}); await settle();
  assert.deepEqual([search.status, search.foods, changes()], ['off', [], 0]);
});

// ------------------------------------------------- screens

const app = await import('../src/store/appState.ts');
const { renderFoodSearchScreen, updateFoodSearchContent } = await import('../src/screens/FoodSearchScreen.ts');
const { renderMealDetailModal } = await import('../src/components/Modals/MealDetailModal.ts');
const { renderFoodInfoDialog } = await import('../src/components/Food/FoodSourceNote.ts');
const { mealDescription } = await import('../src/i18n/foodLabels.ts');
const { renderProfileScreen } = await import('../src/screens/ProfileScreen.ts') as { renderProfileScreen(): string };

const ODBL = 'https://opendatacommons.org/licenses/odbl/1-0/';
const PHOTO_CREDIT = 'https://creativecommons.org/licenses/by-sa/3.0/';
const TITLE = 'Packaged products in Thailand';

async function typed(t: test.TestContext, text: string, result: object | string = FOUND) {
  let now = 100_000; t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] }); t.mock.method(performance, 'now', () => now += 5000);
  app.initializeStore(); applyLook('classic'); t.after(() => app.disposeStore());
  app.store.setScreen('foodSearch'); app.store.setFoodSearchQuery(text);
  t.mock.timers.tick(5000); await settle();
  if (searches().length) { answer(result); await settle(); }
}

test('the list stands between the local foods and the online search, with one line of credit', async t => {
  await typed(t, 'mama');
  const html = renderFoodSearchScreen();
  const places = ['id="food-search-content-area"', TITLE, 'id="food-info-list"', 'Mama Tom Yum Shrimp', 'id="packaged-food-credit"', 'id="online-food-search-area"', 'id="food-online-submit"'].map(text => html.indexOf(text));
  assert.deepEqual(places, [...places].sort((a, b) => a - b)); assert.ok(places.every(place => place > 0), places.join());
  // The licences ask for a credit in sight, so one short line stays. The rest is behind the signs.
  const credit = html.slice(html.indexOf('id="packaged-food-credit"'), html.indexOf('</p>', html.indexOf('id="packaged-food-credit"')));
  for (const text of ['Data and photos', 'https://world.openfoodfacts.org"', ODBL, PHOTO_CREDIT]) assert.ok(credit.includes(text), text);
  const list = html.slice(html.indexOf('id="packaged-food-list"'), html.indexOf('id="packaged-food-credit"'));
  assert.ok(!list.includes(ODBL) && !html.slice(0, html.indexOf('id="online-food-search-area"')).includes('does not save it'));
  assert.equal(list.split('class="food-info-button"').length - 1, FOUND.products.length, 'one sign on every card');
  const online = html.slice(html.indexOf('id="online-food-search-area"'));
  for (const text of ['Contains data from', ODBL, 'Product photos: Open Food Facts contributors', PHOTO_CREDIT]) assert.ok(online.includes(text), text);
  // What was true before our server searched as well is not claimed any more.
  assert.ok(!html.includes('Your search text is not sent there.'));
  assert.ok(html.includes('มาม่า รสต้มยำกุ้ง'), 'both names');
  assert.match(html, /aria-label="Configure portion for Mama Pork, มาม่า หมูสับ, Mama, 260 kcal"/);
  assert.ok(html.includes('https://images.openfoodfacts.org/images/products/885/012/345/6789/front_th.12.200.jpg'));
});

test('a sign opens where a product comes from, or the list as a whole', async t => {
  await typed(t, 'mama');
  const dialog = () => renderFoodInfoDialog(app.store.getState().foodInfo);
  assert.equal(dialog(), '');
  app.store.openFoodInfo(`off_${PRODUCT.barcode}`);
  for (const text of ['Mama Tom Yum Shrimp', `https://world.openfoodfacts.org/product/${PRODUCT.barcode}"`, 'Contains data from', ODBL, 'Product photos: Open Food Facts contributors', PHOTO_CREDIT, 'Check the values on the label'])
    assert.ok(dialog().includes(text), text);
  assert.ok(!dialog().includes('Edited locally'));
  app.store.openFoodInfo('');
  assert.ok(dialog().includes(TITLE) && dialog().includes('does not save it') && dialog().includes('can see the displayed products') && !dialog().includes('/product/'));
  app.store.closeFoodInfo(); assert.equal(dialog(), '');
  // Leaving the screen closes it, and other foods have no sign.
  app.store.openFoodInfo(''); app.store.setScreen('profile'); assert.equal(dialog(), '');
  app.store.setScreen('foodSearch'); app.store.setFoodSearchQuery('ข้าว');
  assert.ok(!renderFoodSearchScreen().slice(0, renderFoodSearchScreen().indexOf('id="packaged-food-area"')).includes('class="food-info-button"'));
});

test('cards and the diary count in pieces, in both languages', async t => {
  await typed(t, 'mama');
  t.after(() => setLanguage('en'));
  assert.match(renderFoodSearchScreen(), /1 piece \(55 g\)[\s\S]*?260\s+kcal/);
  setLanguage('th'); assert.match(renderFoodSearchScreen(), /1 ชิ้น \(55 กรัม\)/); setLanguage('en');
  const food = app.store.getFoodDefinitionById(`off_${PRODUCT.barcode}`)!;
  app.store.openSetPortion(food);
  assert.deepEqual([app.store.getState().activePortionQuantity, app.store.getState().activePortionUnit], [1, 'piece']);
  app.store.setPortionQuantity(2);
  const meal = app.store.addSelectedFoodToDiary()!;
  assert.deepEqual([meal.calories, meal.portion.baseAmount, meal.portion.servingDescription], [520.3, 110, '2 piece (110 g)']);
  assert.equal(mealDescription(meal), 'Mama • 2 piece (110 g)');
  setLanguage('th'); assert.equal(mealDescription(meal), 'Mama • 2 ชิ้น (110 กรัม)');
});

test('a product saved without its package size gets it from the next search, unless the user edited it', async t => {
  await typed(t, 'xx', { kind: 'off_products', products: [] });
  const old = (id: string, source: string) => ({ ...foodFromCopy({ ...PRODUCT, packageSize: null })!, id, source }) as FoodDefinition;
  const [first, second] = FOUND.products.map(food => `off_${food.barcode}`);
  app.store.getState().customFoods.push(old(first!, 'database'), old(second!, 'custom'));
  app.store.setFoodSearchQuery('mama'); t.mock.timers.tick(5000); await settle(); answer(FOUND); await settle();
  assert.deepEqual(app.store.getState().customFoods.map(food => food.portionOptions[0]!.id), ['piece', '100g']);
});

test('a product that could only be logged as 100 g opens as one piece now, but a chosen amount stays', async t => {
  await typed(t, 'xx', { kind: 'off_products', products: [] });
  const ids = FOUND.products.slice(0, 2).map(food => `off_${food.barcode}`);
  for (const [index, quantity] of [100, 55].entries()) {
    const food = { ...foodFromCopy({ ...FOUND.products[index]!, packageSize: null, servingSize: null })!, id: ids[index]! };
    app.store.openSetPortion(food, { quantity, unit: 'g' }); app.store.addSelectedFoodToDiary();
  }
  app.store.setScreen('foodSearch'); app.store.setFoodSearchQuery('mama'); t.mock.timers.tick(5000); await settle(); answer(FOUND); await settle();
  const opened = ids.map(id => { app.store.openSetPortion(app.store.getFoodDefinitionById(id)!); const { activePortionQuantity, activePortionUnit } = app.store.getState(); return `${activePortionQuantity} ${activePortionUnit}`; });
  assert.deepEqual(opened, ['1 piece', '55 g']);
  assert.equal(app.store.getState().recentFoods.find(entry => entry.foodId === ids[0])!.lastPortion.servingDescription, '1 piece (55 g)');
});

test('the address of one picture is looked up by barcode, and never in the way of a search', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let clock = 1e6; t.mock.method(performance, 'now', () => clock);
  const search = new PackagedProductSearch(() => {});
  const id = `off_${PRODUCT.barcode}`;
  const found = search.lookUpPicture(id);
  assert.deepEqual(searches().at(-1)!.payload, { query: PRODUCT.barcode });
  // A second one right away is not sent: the server takes one a second.
  assert.equal(await search.lookUpPicture(id), undefined); assert.equal(searches().length, 1);
  answer({ ...FOUND, products: [{ ...PRODUCT, barcode: '8850000000000' }, PRODUCT] });
  assert.equal(await found, foodFromCopy(PRODUCT)!.previewImageUrl);
  assert.ok(await found); assert.deepEqual(search.foods, []);
  clock += 5000; search.update('mama');
  assert.equal(await search.lookUpPicture(id), undefined); assert.equal(searches().length, 1);
  search.reset(); clock += 5000; announce({ enabled: true });
  assert.equal(await search.lookUpPicture(id), undefined); assert.equal(searches().length, 1);
});

test('My Foods keeps the sign of a product without quick portions, and a product in two lists has two', async t => {
  await typed(t, 'mama');
  const product = foodFromCopy(PRODUCT)!;
  app.store.getState().externalFoodResults = [product];
  Object.assign(app.store.getState(), { externalFoodSearchState: 'loaded', externalFoodSearchQuery: 'mama' });
  const ids = [...renderFoodSearchScreen().matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length); assert.ok(ids.includes(`food-info-online-${product.id}`) && ids.includes(`food-info-packaged-${product.id}`));
  app.store.getState().customFoods.push({ ...product, source: 'custom', portionOptions: [], dataProvenance: { ...product.dataProvenance!, modifiedLocally: true } });
  app.store.setFoodSearchQuery(''); app.store.setFoodSearchTab('myFoods');
  const html = renderFoodSearchScreen();
  assert.ok(html.includes(`id="food-info-mine-${product.id}"`)); assert.ok(!html.includes('Portions:'));
});

test('without a copy the screen is the one of v1.10.0', async t => {
  announce({ enabled: true });
  await typed(t, 'mama');
  const html = renderFoodSearchScreen();
  assert.ok(!html.includes(TITLE) && html.includes('Your search text is not sent there.'));
  assert.ok(html.indexOf('id="online-food-search-area"') < html.indexOf('id="food-search-content-area"'));
  assert.match(html, /<div id="packaged-food-area" hidden><\/div>/);
  assert.equal(searches().length, 0);
});

test('a search that fails also gives the screen of v1.10.0, but says where the text went', async t => {
  await typed(t, 'mama', 'service_error');
  const html = renderFoodSearchScreen();
  assert.ok(!html.includes(TITLE) && !html.includes('Your search text is not sent there.'));
  assert.ok(html.indexOf('id="online-food-search-area"') < html.indexOf('id="food-search-content-area"'));
});

test('updating the results moves the online search and leaves an unchanged list alone', async t => {
  await typed(t, 'mama');
  const make = (...ids: string[]) => ids.map(id => new FakeElement(id));
  order = make('online-food-search-area', 'food-search-announcement', 'food-search-content-area', 'packaged-food-area'); t.after(() => { order = []; });
  const list = order[3]!;
  updateFoodSearchContent();
  assert.deepEqual(order.map(element => element.id), ['food-search-announcement', 'food-search-content-area', 'packaged-food-area', 'online-food-search-area']);
  assert.ok(list.innerHTML.includes(TITLE) && !list.hidden);
  list.innerHTML = 'untouched'; updateFoodSearchContent(); assert.equal(list.innerHTML, 'untouched');
  app.store.setFoodSearchQuery('m'); updateFoodSearchContent(); assert.ok(list.hidden && list.innerHTML === '');
  const online = order[3]!;
  online.querySelector = () => ({ open: true }) as never;
  announce(undefined); app.store.refreshOffCopy(); updateFoodSearchContent();
  assert.equal(order[3], online, 'not moved while it is open');
  online.querySelector = () => null; updateFoodSearchContent();
  assert.deepEqual(order.map(element => element.id), ['online-food-search-area', 'food-search-announcement', 'food-search-content-area', 'packaged-food-area']);
});

test('a product is logged like any other, and the meal says where its nutrition comes from', async t => {
  await typed(t, 'mama');
  const id = `off_${PRODUCT.barcode}`;
  const food = app.store.getFoodDefinitionById(id) as FoodDefinition;
  app.store.openSetPortion(food);
  const meal = app.store.addSelectedFoodToDiary()!;
  assert.deepEqual([meal.foodId, meal.foodSource], [id, 'database']);
  // The product is kept for next time, so leaving the search does not lose it.
  assert.equal(app.store.getState().customFoods[0]?.id, id);
  app.store.openMealDetail(meal.id);
  const html = renderMealDetailModal();
  assert.ok(html.includes('id="meal-off-source"') && !html.includes(ODBL));
  const source = () => { app.store.openMealInfo(meal.id); return renderFoodInfoDialog(app.store.getState().foodInfo); };
  const before = source();
  assert.ok(before.includes(`https://world.openfoodfacts.org/product/${PRODUCT.barcode}"`) && before.includes(ODBL) && !before.includes('Edited locally'));
  // The meal alone decides: what happened to the food in My Foods since does not matter.
  const saved = app.store.getState().customFoods[0]!;
  Object.assign(saved, { source: 'custom', dataProvenance: { ...saved.dataProvenance!, modifiedLocally: true } });
  assert.equal(source(), before);
  app.store.getState().customFoods.length = 0;
  assert.equal(source(), before);
  // A meal of the edited food has the user's own numbers, and says so.
  meal.foodSource = 'custom';
  assert.match(source(), /Edited locally from Open Food Facts\./);
  app.store.closeFoodInfo();
  // Searching again shows it once: in the local list, where it is now.
  app.store.getState().customFoods.push(food);
  app.store.setScreen('foodSearch'); app.store.setFoodSearchQuery('mama tom yum shrimp');
  t.mock.timers.tick(5000); await settle(); answer({ ...FOUND, products: [PRODUCT] }); await settle();
  assert.equal(renderFoodSearchScreen().split(`openSetPortion(&quot;${id}&quot;)`).length + renderFoodSearchScreen().split(`openSetPortion('${id}')`).length - 2, 1);
});

test('another meal has no such line', async t => {
  await typed(t, 'mama');
  const html = () => renderMealDetailModal();
  for (const meal of [{ foodId: 'thai_1', foodSource: 'built_in' }, { foodId: undefined, foodSource: 'quick_log' }, { foodId: 'off_12', foodSource: 'custom' }, { foodId: undefined, offProductIds: ['off_12', 'x'] }]) {
    const known = app.store.getState().meals;
    known.unshift({ ...known[0], id: `m-${meal.foodId}`, name: 'Rice', time: '12:00', date: app.store.getState().selectedDate, mealType: 'lunch', calories: 1, protein: 1, carbs: 1, fat: 1, category: '', ...meal } as never);
    app.store.openMealDetail(`m-${meal.foodId}`);
    assert.ok(html().includes('meal-modal-title') && !html().includes('meal-off-source'), JSON.stringify(meal));
  }
});

test('a shared dish and a meal prep box keep the credit of the products in them', async t => {
  await typed(t, 'mama');
  const { migrateLegacyMealItem } = await import('../src/services/storagePersistence.ts');
  const detail = (id: string) => {
    app.store.openMealDetail(id); assert.ok(renderMealDetailModal().includes('id="meal-off-source"'));
    app.store.openMealInfo(id); return renderFoodInfoDialog(app.store.getState().foodInfo);
  };
  const [first, second] = FOUND.products.map(food => `off_${food.barcode}`);
  const base = { foodId: undefined, foodName: 'Soup', name: 'Soup', time: '12:00', date: app.store.getState().selectedDate, mealType: 'lunch', calories: 1, protein: 1, carbs: 1, fat: 1, category: '' };
  const meals = [{ ...base, id: 'share', foodSource: 'shared_table', offProductIds: [first] }, { ...base, id: 'box', foodSource: 'meal_prep', offProductIds: [first, second, first, 'thai_1'] }];
  // As after saving and loading.
  app.store.getState().meals.unshift(...meals.map(meal => migrateLegacyMealItem(structuredClone(meal))!));
  assert.ok(detail('share').includes(`/product/${PRODUCT.barcode}"`));
  for (const food of FOUND.products.slice(0, 2)) assert.ok(detail('box').includes(`/product/${food.barcode}"`));
  assert.deepEqual(app.store.getState().meals[1]!.offProductIds, [first, second]);
});

test('a product that was renamed in My Foods is shown as it would be logged', async t => {
  await typed(t, 'mama');
  const food = structuredClone(app.store.getFoodDefinitionById(`off_${PRODUCT.barcode}`)!);
  app.store.getState().customFoods.push({ ...food, source: 'custom', name: 'My noodles', searchAliases: undefined, brand: undefined, nutrition: { ...food.nutrition, calories: 123 } });
  const html = renderFoodSearchScreen();
  const list = html.slice(html.indexOf('id="packaged-food-list"'), html.indexOf('id="online-food-search-area"'));
  assert.ok(list.includes('My noodles') && list.includes('123') && !list.includes('Mama Tom Yum Shrimp'));
});

test('nothing found is announced as such', async t => {
  await typed(t, 'mama', { kind: 'off_products', products: [] });
  order = ['food-search-announcement', 'food-search-content-area', 'packaged-food-area', 'online-food-search-area', 'all-foods-counter', 'packaged-food-none', 'packaged-food-title'].map(id => new FakeElement(id));
  t.after(() => { order = []; });
  order[4]!.textContent = 'Local food matches (0)'; order[5]!.textContent = 'No packaged products found.'; order[6]!.textContent = 'Packaged products in Thailand';
  updateFoodSearchContent();
  assert.equal(order.find(element => element.id === 'food-search-announcement')!.textContent, 'Local food matches (0). No packaged products found.');
});

test('Profile names every licence, the date of the copy and how to ask for it', async t => {
  await typed(t, 'mama');
  app.store.setScreen('profile');
  const section = () => { const html = renderProfileScreen(); return html.slice(html.indexOf('id="profile-data-sources"'), html.indexOf('</section>', html.indexOf('id="profile-data-sources"'))); };
  for (const text of ['Data sources', 'https://world.openfoodfacts.org', ODBL, 'https://opendatacommons.org/licenses/dbcl/1-0/', PHOTO_CREDIT, '2026']) assert.ok(section().includes(text), text);
  assert.ok(section().includes('Ask the app owner for a copy of this product data (ODbL)') && !section().includes('mailto:'));
  announce({ ...COPY, dataContact: 'owner@example.com' });
  assert.match(section(), /You can ask for a copy of this product data under the ODbL: <a href="mailto:owner@example\.com"/);
  announce({ ...COPY, dataContact: 'https://example.com/ask?a=1&b=2' });
  assert.match(section(), /<a href="https:\/\/example\.com\/ask\?a=1&amp;b=2"[^>]*>example\.com<\/a>/);
  // Without the library we hold no copy, so there is none to ask for. The credit stays.
  announce(undefined);
  assert.ok(!section().includes('profile-off-data-request') && !section().includes('profile-off-copy-date') && section().includes(ODBL));
});

// ------------------------------------------------- the search in New batch and Add a dish

test('both forms find packaged products while the user types, with the calories per 100 g and one credit', async t => {
  const { renderFoodPicker } = await import('../src/components/Food/FoodPicker.ts');
  const { bindFoodPicker, paintFoodPicker, searchFormFood } = await import('../src/screens/foodPickerController.ts');
  let now = 200_000; t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] }); t.mock.method(performance, 'now', () => now += 5000);
  app.initializeStore(); t.after(() => { app.disposeStore(); order = []; }); bindFoodPicker(); app.store.subscribeFoodPicker(paintFoodPicker);
  for (const [form, open, close] of [
    ['mealPrep', () => { app.store.setScreen('mealPrep'); app.store.openMealPrepEditor(); app.store.updateMealPrepDraft({ query: 'mama' }, false); }, () => app.store.closeMealPrepEditor()],
    ['sharedDish', () => { app.store.openSharedTable('2026-12-26'); app.store.openSharedDishSheet(); app.store.updateSharedDishSheet({ query: 'mama' }); }, () => app.store.closeSharedDishSheet()],
  ] as const) {
    open(); messages.length = 0; const area = new FakeElement(form === 'mealPrep' ? 'meal-prep-results' : 'shared-results'); order = [area];
    searchFormFood('mama'); assert.match(area.innerHTML, /Searching packaged products…/); t.mock.timers.tick(5000); await settle(); assert.equal(searches().length, 1); answer(FOUND); await settle();
    assert.match(area.innerHTML, /Packaged products[\s\S]*Mama Tom Yum Shrimp[\s\S]*kcal per 100 g[\s\S]*Data and photos/); assert.doesNotMatch(area.innerHTML, /id="picker-online"/);
    const id = `off_${PRODUCT.barcode}`; assert.ok(area.innerHTML.includes(`-result-${id}"`));
    app.store.openSetPortion(app.store.getFoodDefinitionById(id)!); app.store.setPortionDraftQuantity?.(1);
    if (form === 'mealPrep') { app.store.addSelectedFoodToMealPrepDraft(); assert.equal(app.store.getState().mealPrepDraft!.ingredients.length, 1); assert.ok(app.store.getState().mealPrepDraft!.ingredients[0]!.nutrition.calories! > 0); }
    else { app.store.addSelectedFoodToSharedTable(); assert.ok(app.store.getState().sharedTableDraft!.dishes[0]!.totalNutrition.calories! > 0); }
    close(); assert.deepEqual(app.store.foodPicker.foods, []);
  }
  // Our copy has nothing, or is off: Open Food Facts itself, after a press that says where the text goes.
  announce(undefined); app.store.openMealPrepEditor(); app.store.updateMealPrepDraft({ query: 'mama' }, false); messages.length = 0; searchFormFood('mama'); t.mock.timers.tick(5000); await settle(); assert.equal(searches().length, 0);
  assert.match(renderFoodPicker('mama', 'mealPrep'), /id="picker-online"[\s\S]*Your search text is sent to Open Food Facts\./);
  const asked: string[] = []; t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => { asked.push(String(url)); return Response.json({ products: fixtures.map(fixture => fixture.product) }); });
  assert.equal(asked.length, 0); window.searchPickerOnline(); assert.match(renderFoodPicker('mama', 'mealPrep'), /Searching online/); for (let i = 0; i < 8; i++) await settle();
  assert.ok(asked.length > 0); assert.match(renderFoodPicker('mama', 'mealPrep'), /Packaged products/);
  app.store.closeMealPrepEditor(); assert.equal(app.store.foodPicker.online.status, 'idle');
});
