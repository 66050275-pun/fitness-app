import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { setLanguage } from '../src/i18n/index.ts';
import { findRepeatableSets, toRepeatDraft } from '../src/utils/repeatMeals.ts';
import { addDays, formatLocalDateKey, getTodayKey, getYesterdayKey, parseLocalDateKey } from '../src/utils/dateUtils.ts';
import type { MealItem, MealType } from '../src/types/index.ts';

setLanguage('th');
const TARGET = '2026-12-20';
const day = (back: number, from = TARGET) => formatLocalDateKey(addDays(parseLocalDateKey(from), -back));
let seq = 0;
const meal = (name: string, date: string, mealType: MealType = 'breakfast', over: Partial<MealItem> = {}): MealItem => {
  seq += 1;
  return {
    id: `m${seq}`, date, time: '08:00', mealType, foodId: `food-${name}`, foodName: name, name, category: '1 serving', icon: 'restaurant',
    portion: { foodId: `food-${name}`, quantity: 1, unit: 'serving', baseAmount: 1, baseUnit: 'serving', servingDescription: '1 serving' },
    nutritionSnapshot: { calories: 200, protein: 10, carbs: 20, fat: 5, fiber: null, sugar: null, sodium: null },
    calories: 200, protein: 10, carbs: 20, fat: 5, foodSource: 'built_in', loggedAt: `${date}T01:00:${String(seq % 60).padStart(2, '0')}Z`, ...over,
  };
};

test('only the asked meal of earlier days, with its totals', () => {
  const meals = [meal('rice', day(1), 'lunch'), meal('egg', day(1)), meal('soup', day(1), 'breakfast', { loggedAt: '2026-12-19T00:00:00Z' })];
  const sets = findRepeatableSets(meals, TARGET, 'breakfast');
  assert.equal(sets.length, 1);
  assert.deepEqual(sets[0]!.items.map(item => item.name), ['soup', 'egg']);
  assert.deepEqual(sets[0]!.totals, { calories: 400, protein: 20 });
  assert.deepEqual([sets[0]!.key, sets[0]!.sourceDate, sets[0]!.count], [`${day(1)}:breakfast`, day(1), 1]);
  assert.deepEqual(findRepeatableSets(meals, TARGET, 'dinner'), []);
});

test('the same foods are one set, five sets at most, and only the seven days before', () => {
  const same = [1, 2, 3].flatMap(back => [meal('a', day(back)), meal('b', day(back))]);
  const [set, ...rest] = findRepeatableSets(same, TARGET, 'breakfast');
  assert.deepEqual([rest.length, set!.count, set!.sourceDate], [0, 3, day(1)]);
  const different = [1, 2, 3, 4, 5, 6].map(back => meal(`n${back}`, day(back)));
  assert.equal(findRepeatableSets(different, TARGET, 'breakfast').length, 5);
  assert.deepEqual(findRepeatableSets([meal('now', TARGET), meal('old', day(8)), meal('later', day(-1))], TARGET, 'breakfast'), []);
  assert.equal(findRepeatableSets([meal('edge', day(7))], TARGET, 'breakfast').length, 1);
  // Without a food id the name decides, whatever its capitals.
  assert.equal(findRepeatableSets([meal('x', day(1), 'breakfast', { foodId: undefined, name: 'Toast' }), meal('y', day(2), 'breakfast', { foodId: undefined, name: 'toast' })], TARGET, 'breakfast').length, 1);
});

test('demo meals are left out and unknown numbers stay unknown', () => {
  const unknown = meal('mystery', day(1), 'breakfast', { protein: 0, nutritionSnapshot: { calories: 100, protein: null, carbs: null, fat: null, fiber: null, sugar: null, sodium: null } });
  const sets = findRepeatableSets([unknown, meal('rice', day(1)), meal('demo', day(2), 'breakfast', { foodSource: 'demo' })], TARGET, 'breakfast');
  assert.equal(sets.length, 1);
  assert.deepEqual(sets[0]!.totals, { calories: 300, protein: null });
  assert.equal(sets[0]!.items.find(item => item.name === 'mystery')!.nutritionSnapshot.sodium, null);
});

test('a copy is a new meal that takes nothing from the old one', () => {
  const scanned = meal('scan', day(1), 'breakfast', { foodSource: 'ai_estimate', photoId: 'p1', imageUrl: 'data:x', confidence: 0.8,
    editedAfterLogging: ['name'], scanAnalysis: { source: 'ai_estimate' } as MealItem['scanAnalysis'], mealPrepRef: { batchId: 'b', boxIndex: 0 }, sharedTableRef: { tableId: 't', fraction: 0.5 } });
  const copy = toRepeatDraft(scanned, TARGET, 'lunch', new Date(2026, 11, 20, 12, 30));
  for (const key of ['id', 'photoId', 'imageUrl', 'confidence', 'scanAnalysis', 'mealPrepRef', 'sharedTableRef', 'editedAfterLogging', 'loggedAt']) assert.equal(key in copy, false, key);
  assert.deepEqual([copy.date, copy.mealType, copy.time, copy.foodSource], [TARGET, 'lunch', '12:30', 'ai_estimate']);
  assert.deepEqual(copy.nutritionSnapshot, scanned.nutritionSnapshot);
  assert.notEqual(copy.nutritionSnapshot, scanned.nutritionSnapshot);
  for (const foodSource of ['meal_prep', 'shared_table'] as const) assert.equal(toRepeatDraft(meal('box', day(1), 'breakfast', { foodSource }), TARGET, 'lunch', new Date()).foodSource, 'quick_log');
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

const seed = (...meals: MealItem[]) => { app.store.getState().meals = meals; };

test('two presses log once, and the old meals stay as they were', () => {
  const { store } = app;
  const old = [meal('a', day(1)), meal('b', day(1))];
  seed(...old);
  const copy = structuredClone(old);
  store.openRepeatSheet('breakfast', TARGET);
  const key = `${day(1)}:breakfast`, ids = old.map(item => item.id);
  assert.deepEqual(store.logRepeatSet(key, ids, 'breakfast', TARGET), { logged: 2, saved: ['a', 'b'], failed: null });
  assert.deepEqual(store.logRepeatSet(key, ids, 'breakfast', TARGET), { logged: 0, saved: [], failed: null });
  assert.equal(store.getMealsForDate(TARGET).length, 2);
  assert.deepEqual(store.getState().meals.slice(2), copy);
  assert.equal(store.getState().recentFoods.find(entry => entry.foodId === 'food-a')!.useCount, 1);
  // Opening the sheet again is a new wish.
  store.openRepeatSheet('breakfast', TARGET);
  assert.equal(store.logRepeatSet(key, ids, 'breakfast', TARGET).logged, 2);
});

test('the one that cannot be saved is rolled back, and the first is reported as saved', () => {
  const { store } = app;
  seed(meal('a', day(1)), meal('b', day(1)));
  store.getState().recentFoods = [];
  const ids = store.getState().meals.map(item => item.id);
  store.openRepeatSheet('breakfast', TARGET);
  const original = store.logMeal;
  store.logMeal = function (value) { const saved = original.call(store, value); return value.name === 'b' ? false : saved; };
  const result = store.logRepeatSet(`${day(1)}:breakfast`, ids, 'breakfast', TARGET);
  store.logMeal = original;
  assert.deepEqual(result, { logged: 1, saved: ['a'], failed: 'b' });
  assert.equal(store.getMealsForDate(TARGET).length, 1);
  assert.equal(store.getState().recentFoods.some(entry => entry.foodId === 'food-b'), false);
  assert.deepEqual(store.logRepeatSet(`${day(1)}:breakfast`, ids, 'breakfast', TARGET), { logged: 1, saved: ['b'], failed: null });
});

test('repeating a box meal leaves the box in the fridge', () => {
  const { store } = app;
  const boxed = meal('box', day(1), 'breakfast', { foodSource: 'meal_prep', mealPrepRef: { batchId: 'b1', boxIndex: 0 } });
  seed(boxed);
  store.getState().mealPrepBatches = [{ id: 'b1', loggedMealIds: [boxed.id, null] } as never];
  const batches = structuredClone(store.getState().mealPrepBatches);
  store.openRepeatSheet('breakfast', TARGET);
  store.logRepeatSet(`${day(1)}:breakfast`, [boxed.id], 'breakfast', TARGET);
  assert.deepEqual(store.getState().mealPrepBatches, batches);
  assert.equal(store.getState().meals[0]!.mealPrepRef, undefined);
  store.getState().mealPrepBatches = [];
});

test('the sheet: a row unticked, the rest saved, then the Diary with a toast', async () => {
  const { store } = app;
  const { renderRepeatMealSheet, renderRepeatDiaryButton, renderRepeatHomeChip } = await import('../src/components/Food/RepeatMealSheet.ts');
  const today = getTodayKey(), yesterday = getYesterdayKey();
  seed(meal('<b>x</b>', yesterday), meal('egg', yesterday, 'breakfast', { photoId: 'old-photo' }), meal('toast', yesterday, 'breakfast', { foodSource: 'meal_prep' }));
  store.selectDate(today);
  assert.match(renderRepeatDiaryButton('breakfast', today), /id="diary-repeat-breakfast"/);
  assert.equal(renderRepeatDiaryButton('dinner', today), '');
  const morning = new Date(); morning.setHours(8, 0);
  assert.match(renderRepeatHomeChip(today, morning), /600/);
  assert.equal(renderRepeatHomeChip(yesterday, morning), '');
  store.openRepeatSheet('breakfast', today);
  assert.match(renderRepeatMealSheet(), /id="repeat-save"[^>]*disabled/);
  store.toggleRepeatSet(`${yesterday}:breakfast`);
  const html = renderRepeatMealSheet();
  assert.doesNotMatch(html, /<b>x/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /ไม่หักกล่องในตู้เย็น/);
  const egg = store.getState().meals.find(item => item.name === 'egg')!;
  store.toggleRepeatItem(egg.id);
  assert.match(renderRepeatMealSheet(), /บันทึก 2 รายการ/);
  assert.equal(store.saveRepeatMeal()!.logged, 2);
  assert.equal(store.saveRepeatMeal(), null);
  const state = store.getState();
  assert.deepEqual([state.currentScreen, state.selectedDate, state.repeatSheet, state.sharedTableToast?.count], ['diary', today, null, 2]);
  assert.equal(store.getMealsForDate(today).length, 2);
  assert.equal(renderRepeatHomeChip(today, morning), '');
  const copy = store.getMealsForDate(today)[0]!;
  store.deleteMeal(copy.id);
  assert.equal(store.getState().meals.find(item => item.id === egg.id)!.photoId, 'old-photo');
});

test('the chip on Home can be closed for one meal of today', async () => {
  const { store } = app;
  const { renderRepeatHomeChip } = await import('../src/components/Food/RepeatMealSheet.ts');
  const today = getTodayKey();
  seed(meal('a', day(2, today), 'lunch'));
  const noon = new Date(); noon.setHours(12, 0);
  assert.match(renderRepeatHomeChip(today, noon), /home-repeat-open/);
  store.hideRepeatChip('lunch');
  assert.equal(renderRepeatHomeChip(today, noon), '');
});
