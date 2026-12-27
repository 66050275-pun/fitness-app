import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { setLanguage } from '../src/i18n/index.ts';
import { BUILT_IN_FOOD_DEFINITIONS } from '../src/data/foodDefinitions.ts';
import { amountOf, knowsFood, matchParsedItem, parseMealSentence, toMealDraft } from '../src/utils/mealSentence.ts';
import type { FoodDefinition, ParsedMealItem } from '../src/types/index.ts';

setLanguage('th');
const SENTENCE = 'เที่ยง ข้าวมันไก่ แล้วก็ส้มตำนิดหน่อย กับชาเย็น 1 แก้ว';
const builtIn = (id: string) => BUILT_IN_FOOD_DEFINITIONS.find(food => food.id === id)!;
const own = (name: string, over: Partial<FoodDefinition> = {}): FoodDefinition => ({
  id: `own-${name}`, name, source: 'custom', nutritionBasis: { amount: 1, unit: 'serving' },
  nutrition: { calories: 120, protein: 2, carbs: 20, fat: 3, fiber: null, sugar: 18, sodium: null, calorieSource: 'manual' },
  portionOptions: [{ id: 'one', label: '1 แก้ว', unit: 'serving', dimension: 'serving', quantity: 1, equivalentBaseAmount: 1, equivalentBaseUnit: 'serving' }],
  createdAt: '', updatedAt: '', ...over,
});
const item = (text: string, over: Partial<ParsedMealItem> = {}): ParsedMealItem => ({ text, quantity: null, unit: null, vague: null, ...over });
const knows = knowsFood(BUILT_IN_FOOD_DEFINITIONS);
const texts = (sentence: string, known = knows) => parseMealSentence(sentence, known).items.map(part => part.text);

test('a Thai lunch becomes three foods, with and without knowing the foods', () => {
  for (const known of [undefined, knows]) {
    const parsed = parseMealSentence(SENTENCE, known);
    assert.equal(parsed.mealType, 'lunch');
    assert.equal(parsed.dayOffset, 0);
    assert.deepEqual(parsed.items, [item('ข้าวมันไก่'), item('ส้มตำ', { vague: 'นิดหน่อย' }), item('ชาเย็น', { quantity: 1, unit: 'แก้ว' })]);
  }
});

test('an English breakfast', () => {
  const parsed = parseMealSentence('breakfast 2 boiled eggs and a coffee', knows);
  assert.equal(parsed.mealType, 'breakfast');
  assert.deepEqual(parsed.items, [item('boiled eggs', { quantity: 2 }), item('coffee', { quantity: 1 })]);
  assert.deepEqual(parseMealSentence('I had 2 slices of bread, a lot of rice then half a banana for dinner').items,
    [item('bread', { quantity: 2, unit: 'slices' }), item('rice', { vague: 'a lot of' }), item('banana', { quantity: 0.5 })]);
});

test('the name of a dish is not cut', () => {
  assert.deepEqual(texts('ข้าวมันไก่'), ['ข้าวมันไก่']);
  assert.deepEqual(texts('น้ำพริกกับผักต้ม'), ['น้ำพริกกับผักต้ม']);
  assert.deepEqual(texts('กับข้าว 1 ถุง'), ['กับข้าว']);
  assert.deepEqual(texts('mac and cheese and banana', knowsFood([own('Mac and Cheese'), ...BUILT_IN_FOOD_DEFINITIONS])), ['mac and cheese', 'banana']);
  assert.deepEqual(texts('ข้าวหน้าเป็ด กับ หมูแดง', knowsFood([own('ข้าวหน้าเป็ด กับ หมูแดง')])), ['ข้าวหน้าเป็ด กับ หมูแดง']);
  // Without a space it only separates two foods the app has.
  assert.deepEqual(texts('ข้าวมันไก่กับส้มตำ'), ['ข้าวมันไก่', 'ส้มตำ']);
  assert.deepEqual(texts('ข้าวมันไก่กับชาเย็น'), ['ข้าวมันไก่กับชาเย็น']);
  assert.deepEqual(texts('ข้าวมันไก่ กับข้าวสวย'), ['ข้าวมันไก่', 'ข้าวสวย']);
  assert.deepEqual(texts('ข้าวมันไก่ 1 จาน ชาเย็น 1 แก้ว'), ['ข้าวมันไก่', 'ชาเย็น']);
});

test('words that only look like a meal, a number or an amount stay in the name', () => {
  for (const [sentence, text] of [['ชาเย็น', 'ชาเย็น'], ['เย็นตาโฟ', 'เย็นตาโฟ'], ['ขนมจีนน้ำยา', 'ขนมจีนน้ำยา'], ['หมูสามชั้น', 'หมูสามชั้น'], ['แก้วมังกร', 'แก้วมังกร'],
    ['น้อยหน่า', 'น้อยหน่า'], ['กาแฟหวานน้อย', 'กาแฟหวานน้อย'], ['ทานตะวันอบ', 'ทานตะวันอบ'], ['นม 2%', 'นม 2%']] as const)
    assert.deepEqual(parseMealSentence(sentence, knows), { mealType: null, dayOffset: 0, items: [item(text)], refused: null }, sentence);
  assert.equal(parseMealSentence('เย็นนี้กินเย็นตาโฟ').mealType, 'dinner');
  assert.deepEqual(parseMealSentence('เย็นนี้กินเย็นตาโฟ').items, [item('เย็นตาโฟ')]);
});

test('numbers in Thai and in fractions, and yesterday', () => {
  const amount = (sentence: string) => { const [first] = parseMealSentence(sentence, knows).items; return [first!.text, first!.quantity, first!.unit]; };
  for (const [sentence, quantity, unit] of [['ส้มตำ ๒ จาน', 2, 'จาน'], ['ส้มตำครึ่งจาน', 0.5, 'จาน'], ['ส้มตำ 1/2 จาน', 0.5, 'จาน'], ['ส้มตำ 1.5 จาน', 1.5, 'จาน'], ['ส้มตำสองจาน', 2, 'จาน'],
    ['ส้มตำจานครึ่ง', 1.5, 'จาน'], ['ส้มตำ 2 จานครึ่ง', 2.5, 'จาน'], ['ส้มตำจานเดียว', 1, 'จาน'], ['ส้มตำครึ่ง', 0.5, null], ['ส้มตำ ๑๕๐ กรัม', 150, 'กรัม'], ['ส้มตำ 150g', 150, 'g']] as const)
    assert.deepEqual(amount(sentence), ['ส้มตำ', quantity, unit], sentence);
  assert.equal(parseMealSentence('ส้มตำครึ่ง ๆ').items[0]!.vague, 'ครึ่ง ๆ');
  const past = parseMealSentence('เมื่อวานตอนเย็นกินส้มตำ');
  assert.deepEqual([past.dayOffset, past.mealType, past.items], [-1, 'dinner', [item('ส้มตำ')]]);
  assert.equal(parseMealSentence('yesterday lunch banana').dayOffset, -1);
});

test('too much text or too many foods are refused, not cut', () => {
  const list = (count: number) => Array.from({ length: count }, (_, i) => `เมนู${'กขคงจฉชซญดตถท'[i]}`).join(', ');
  assert.equal(parseMealSentence(list(12)).items.length, 12);
  assert.deepEqual([parseMealSentence(list(13)).refused, parseMealSentence(list(13)).items.length], ['items', 0]);
  assert.equal(parseMealSentence('a'.repeat(300)).refused, null);
  assert.deepEqual([parseMealSentence('a'.repeat(301)).refused, parseMealSentence('a'.repeat(301)).items.length], ['text', 0]);
});

test('the user\'s own version wins over the dish of the list', () => {
  const same = own('ข้าวมันไก่', { variantOf: 'thai_dish_khao_man_gai' });
  const named = own('ข้าวมันไก่ต้ม (แบบของฉัน)', { variantOf: 'thai_dish_khao_man_gai' });
  for (const mine of [same, named]) {
    const match = matchParsedItem(item('ข้าวมันไก่'), [mine, ...BUILT_IN_FOOD_DEFINITIONS], [mine]);
    assert.equal(match.food, mine);
    assert.equal(match.alternatives[0]!.id, 'thai_dish_khao_man_gai');
  }
  assert.equal(matchParsedItem(item('ข้าวมันไก่'), BUILT_IN_FOOD_DEFINITIONS).food!.id, 'thai_dish_khao_man_gai');
});

test('a guess is offered and never logged by itself', () => {
  const match = (text: string) => matchParsedItem(item(text), BUILT_IN_FOOD_DEFINITIONS);
  assert.deepEqual([match('ชาเย็น').food, match('ชาเย็น').alternatives], [null, []]);
  for (const text of ['ไข่ดาว', 'ข้าว', 'boiled eggs', 'ข้าวมันไก่กับชาเย็น']) assert.equal(match(text).food, null, text);
  assert.ok(match('boiled eggs').alternatives.some(food => food.id === 'food-eggs-large'));
  assert.ok(match('ข้าว').alternatives.length <= 3);
  assert.equal(match('tea').alternatives.length, 0); // "Steamed"
});

test('the amount is asked for when it is vague or the food has no such unit', () => {
  const needs = (over: Partial<ParsedMealItem>, id = 'thai_dish_som_tum_thai') => matchParsedItem({ ...item(builtIn(id).name), ...over }, BUILT_IN_FOOD_DEFINITIONS).needsAmount;
  assert.equal(needs({}), false);
  assert.equal(needs({ vague: 'นิดหน่อย' }), true);
  assert.equal(needs({ quantity: 1, unit: 'แก้ว' }), true);
  assert.equal(needs({ quantity: 1, unit: 'จาน' }), false);
  const amount = (id: string, quantity: number, unit: string | null) => amountOf(item('', { quantity, unit }), builtIn(id));
  assert.deepEqual(amount('thai_dish_som_tum_thai', 1.5, 'จาน'), { quantity: 300, unit: 'g' });
  assert.deepEqual(amount('food-eggs-large', 2, null), { quantity: 2, unit: 'piece' });
  assert.deepEqual(amount('food-eggs-large', 3, 'ฟอง'), { quantity: 3, unit: 'piece' });
  assert.deepEqual(amount('food-whole-milk', 2, 'แก้ว'), { quantity: 500, unit: 'ml' });
  assert.equal(amount('thai_dish_som_tum_thai', 1, 'ml'), null);
});

test('what a food does not know stays unknown', () => {
  const draft = toMealDraft(own('ชาเย็น'), { quantity: 2, unit: 'serving' })!;
  assert.deepEqual([draft.nutrition.calories, draft.nutrition.sodium, draft.nutrition.fiber, draft.nutrition.calorieSource], [240, null, null, 'manual']);
  assert.equal(toMealDraft(own('x'), { quantity: 1, unit: 'g' }), null);
});

// --- with the store ---

const plainStorage = new Map<string, string>();
const globals = ['localStorage', 'indexedDB', 'window'] as const;
const originals = globals.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
let app: typeof import('../src/store/appState.ts');
let vault: typeof import('../src/services/privateStorage.ts');
before(async () => {
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (name: string) => plainStorage.get(name) ?? null, setItem: (name: string, value: string) => plainStorage.set(name, value), removeItem: (name: string) => plainStorage.delete(name) } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: globalThis });
  vault = await import('../src/services/privateStorage.ts');
  app = await import('../src/store/appState.ts');
  await vault.createPrivateVault('246810');
  app.initializeStore();
  setLanguage('th');
});
after(() => {
  app.disposeStore();
  for (const [name, descriptor] of originals) if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete (globalThis as Record<string, unknown>)[name];
});

test('a double press logs once, with the source of each food', () => {
  const { store } = app;
  const tea = own('ชาเย็น');
  const items = [{ food: tea, amount: { quantity: 1, unit: 'serving' as const } }, { food: builtIn('thai_dish_som_tum_thai'), amount: { quantity: 200, unit: 'g' as const } }];
  const before = store.getState().meals.length;
  assert.deepEqual([store.logSentenceItems(items, 'lunch', '2026-12-20'), store.logSentenceItems(items, 'lunch', '2026-12-20')].map(result => result.logged), [2, 0]);
  const meals = store.getState().meals.slice(0, store.getState().meals.length - before);
  assert.deepEqual(meals.map(meal => [meal.name, meal.mealType, meal.date, meal.foodSource]).reverse(), [['ชาเย็น', 'lunch', '2026-12-20', 'custom'], ['Som Tum Thai', 'lunch', '2026-12-20', 'built_in']]);
  assert.equal(meals[1]!.nutritionSnapshot.sodium, null);
  assert.equal(meals[1]!.nutritionSnapshot.calorieSource, 'manual');
});

test('when one cannot be saved it stops, says what was saved, and the rest can be tried again', () => {
  const { store } = app;
  const items = ['หนึ่ง', 'สอง', 'สาม'].map(name => ({ food: own(name), amount: { quantity: 1, unit: 'serving' as const } }));
  const original = store.logMeal;
  const before = store.getState().meals.length;
  store.logMeal = function (meal) { const saved = original.call(store, meal); return meal.name === 'สอง' ? false : saved; };
  const first = store.logSentenceItems(items, 'dinner', '2026-12-20');
  store.logMeal = original;
  assert.deepEqual(first, { logged: 1, saved: ['หนึ่ง'], failed: 'สอง' });
  assert.equal(store.getState().meals.length, before + 1);
  assert.equal(store.getState().recentFoods.some(entry => entry.foodId === 'own-สอง'), false);
  assert.deepEqual(store.logSentenceItems(items, 'dinner', '2026-12-20'), { logged: 2, saved: ['สอง', 'สาม'], failed: null });
});

test('the page: three rows, an amount for the vague one, then one save', async () => {
  const { store } = app;
  const { typeMealView, renderTypeMealScreen } = await import('../src/screens/TypeMealScreen.ts');
  store.getState().customFoods.unshift(own('ชาเย็น'));
  store.selectDate('2026-12-21');
  store.openTypeMeal();
  store.setTypeMealText(SENTENCE); store.readTypeMeal();
  let view = typeMealView()!;
  assert.deepEqual(view.rows.map(row => row.food?.id), ['thai_dish_khao_man_gai', 'thai_dish_som_tum_thai', 'own-ชาเย็น']);
  assert.deepEqual([view.mealType, view.date, !!view.reason], ['lunch', '2026-12-21', true]);
  assert.match(renderTypeMealScreen(), /id="type-meal-save"[^>]*disabled/);
  assert.equal(store.saveTypeMeal(), null);
  store.chooseTypeMeal(view.rows[1]!.row.key, { amount: { quantity: 100, unit: 'g' } });
  // Typing on keeps what was chosen.
  store.setTypeMealText(`${SENTENCE} กับ <b>x</b>`); store.readTypeMeal();
  view = typeMealView()!;
  assert.deepEqual([view.rows.length, view.rows[1]!.row.amount], [4, { quantity: 100, unit: 'g' }]);
  assert.doesNotMatch(renderTypeMealScreen(), /<b>x/);
  store.removeTypeMealRow(view.rows[3]!.row.key);
  view = typeMealView()!;
  assert.equal(view.reason, null);
  const before = store.getState().meals.length;
  assert.equal(store.saveTypeMeal()!.logged, 3);
  assert.equal(store.saveTypeMeal(), null);
  assert.equal(store.getState().meals.length, before + 3);
  const sum = store.getState().meals.slice(0, 3).reduce((total, meal) => total + meal.calories, 0);
  assert.ok(Math.abs(sum - view.calories) < 0.01);
  assert.deepEqual([store.getState().currentScreen, store.getState().typeMealDraft, store.getState().selectedDate], ['diary', null, '2026-12-21']);
});

test('a food logged on another page leaves the list, and going back keeps the text', () => {
  const { store } = app;
  store.setScreen('dashboard');
  store.selectDate('2026-12-21');
  store.openTypeMeal();
  store.setTypeMealText('เมื่อวาน ผัดไทย กับ บัวลอย'); store.readTypeMeal();
  const lost = store.getState().typeMealDraft!.rows[1]!;
  assert.equal(lost.foodId, null);
  store.handOverTypeMealRow(lost.key, 'quickLog');
  assert.deepEqual([store.getState().currentScreen, store.getState().selectedDate, store.getTypeMealHandOver()?.name], ['quickLog', '2026-12-20', 'บัวลอย']);
  assert.equal(store.getFoodReturnScreen(), 'typeMeal');
  store.setScreen(store.getFoodReturnScreen());
  assert.equal(store.getState().typeMealDraft!.rows.length, 2);
  store.handOverTypeMealRow(lost.key, 'quickLog');
  store.showLoggedMeal();
  assert.deepEqual([store.getState().currentScreen, store.getState().typeMealDraft!.rows.map(row => row.item.text)], ['typeMeal', ['ผัดไทย']]);
  assert.equal(store.getFoodReturnScreen(), 'dashboard');
});
