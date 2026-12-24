import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { foodFromCopy, foodFromProduct } from '../src/services/thaiFoodService.ts';
import { setLanguage } from '../src/i18n/index.ts';
import type { FoodDefinition } from '../src/types/index.ts';

const read = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const ANSWER = read('off-search-answer.json') as { builtAt: string; fixtures: string[]; products: Record<string, unknown>[] };
const fixtures = read('off-products.json') as { name: string; product: unknown }[];
const PRODUCT = ANSWER.products[0]!;
/** Three products, as the server answers a search. */
const FOUND = { kind: 'off_products', builtAt: ANSWER.builtAt, products: [PRODUCT, { ...PRODUCT, barcode: '8850123456796', name: 'Mama Pork', searchAliases: ['มาม่า หมูสับ'] },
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
    // The server sends this very shape, so nothing gets lost on the way in.
    assert.deepEqual(foodFromCopy(raw), raw, name);
  });
});

test('only known fields in range are taken from an answer', () => {
  assert.equal(foodFromCopy({ ...PRODUCT, id: 'evil', extra: 1 })!.id, `off_${PRODUCT.barcode}`);
  for (const broken of [null, 'x', [], {}, { ...PRODUCT, barcode: '../x' }, { ...PRODUCT, name: ' ' }, { ...PRODUCT, nutritionBasis: { unit: 'kg' } },
    { ...PRODUCT, nutrition: null }, { ...PRODUCT, dataProvenance: { retrievedAt: 'yesterday' } }]) assert.equal(foodFromCopy(broken), null, JSON.stringify(broken));
  const food = foodFromCopy({ ...PRODUCT, previewImageUrl: 'https://evil.example/x.jpg', nutrition: { calories: 5000, protein: -1, fat: '3', carbs: {} },
    dataProvenance: { ...(PRODUCT.dataProvenance as object), url: 'javascript:alert(1)' } })!;
  assert.equal(food.previewImageUrl, undefined);
  assert.deepEqual([food.nutrition.calories, food.nutrition.protein, food.nutrition.fat, food.nutrition.carbs], [null, null, 3, null]);
  assert.equal(food.dataProvenance!.url, `https://world.openfoodfacts.org/product/${PRODUCT.barcode}`);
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
const { renderProfileScreen } = await import('../src/screens/ProfileScreen.ts') as { renderProfileScreen(): string };

const ODBL = 'https://opendatacommons.org/licenses/odbl/1-0/';
const PHOTO_CREDIT = 'https://creativecommons.org/licenses/by-sa/3.0/';
const TITLE = 'Packaged products in Thailand';

async function typed(t: test.TestContext, text: string, result: object | string = FOUND) {
  let now = 100_000; t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] }); t.mock.method(performance, 'now', () => now += 5000);
  app.initializeStore(); t.after(() => app.disposeStore());
  app.store.setScreen('foodSearch'); app.store.setFoodSearchQuery(text);
  t.mock.timers.tick(5000); await settle();
  if (searches().length) { answer(result); await settle(); }
}

test('the list stands between the local foods and the online search, with both credits', async t => {
  await typed(t, 'mama');
  const html = renderFoodSearchScreen();
  const places = ['id="food-search-content-area"', TITLE, 'Mama Tom Yum Shrimp', 'Contains data from', PHOTO_CREDIT, 'does not save it', 'id="online-food-search-area"', 'id="food-online-submit"'].map((text, index, all) =>
    html.indexOf(text, index > 1 && index < 6 ? html.indexOf(all[1]!) : 0));
  assert.deepEqual(places, [...places].sort((a, b) => a - b)); assert.ok(places.every(place => place > 0), places.join());
  for (const part of [html.slice(html.indexOf('Contains data from'), html.indexOf('id="online-food-search-area"')), html.slice(html.indexOf('id="online-food-search-area"'))])
    for (const text of ['Contains data from', 'https://world.openfoodfacts.org"', ODBL, 'Product photos: Open Food Facts contributors', PHOTO_CREDIT]) assert.ok(part.includes(text), text);
  // What was true before our server searched as well is not claimed any more.
  assert.ok(!html.includes('Your search text is not sent there.'));
  assert.ok(html.includes('มาม่า รสต้มยำกุ้ง'), 'both names');
  assert.match(html, /aria-label="Configure portion for Mama Pork, มาม่า หมูสับ, Mama, 473 kcal"/);
  assert.ok(html.includes('https://images.openfoodfacts.org/images/products/885/012/345/6789/front_th.12.200.jpg'));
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
  assert.equal(app.store.getFoodDefinitionById(id)?.previewImageUrl, undefined);
  app.store.openMealDetail(meal.id);
  const html = renderMealDetailModal();
  assert.match(html, new RegExp(`<a href="https://world\\.openfoodfacts\\.org/product/${PRODUCT.barcode}"[^>]*>Nutrition from Open Food Facts</a>`));
  assert.ok(html.slice(html.indexOf('meal-off-source')).includes(ODBL));
  // The meal alone decides: what happened to the food in My Foods since does not matter.
  const saved = app.store.getState().customFoods[0]!;
  Object.assign(saved, { source: 'custom', dataProvenance: { ...saved.dataProvenance!, modifiedLocally: true } });
  assert.equal(renderMealDetailModal(), html);
  app.store.getState().customFoods.length = 0;
  assert.equal(renderMealDetailModal(), html);
  // A meal of the edited food has the user's own numbers, and says so.
  meal.foodSource = 'custom';
  assert.match(renderMealDetailModal(), /Nutrition from Open Food Facts[\s\S]*Edited locally from Open Food Facts\./);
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
  const detail = (id: string) => { app.store.openMealDetail(id); return renderMealDetailModal(); };
  const [first, second] = FOUND.products.map(food => `off_${food.barcode}`);
  const base = { foodId: undefined, foodName: 'Soup', name: 'Soup', time: '12:00', date: app.store.getState().selectedDate, mealType: 'lunch', calories: 1, protein: 1, carbs: 1, fat: 1, category: '' };
  const meals = [{ ...base, id: 'share', foodSource: 'shared_table', offProductIds: [first] }, { ...base, id: 'box', foodSource: 'meal_prep', offProductIds: [first, second, first, 'thai_1'] }];
  // As after saving and loading.
  app.store.getState().meals.unshift(...meals.map(meal => migrateLegacyMealItem(structuredClone(meal))!));
  assert.match(detail('share'), new RegExp(`href="https://world\\.openfoodfacts\\.org/product/${PRODUCT.barcode}"[^>]*>Nutrition from`));
  assert.match(detail('box'), /href="https:\/\/world\.openfoodfacts\.org"[^>]*>Nutrition from/);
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
