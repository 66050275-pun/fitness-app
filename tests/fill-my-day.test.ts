import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { roomLeft, suggestFill, type FillInput } from '../src/utils/fillMyDay.ts';
import { sanitizeUserPreferences } from '../src/services/storagePersistence.ts';
import { formatLocalDateKey } from '../src/utils/dateUtils.ts';
import { setLanguage, trIn } from '../src/i18n/index.ts';
import type { FoodDefinition, MealItem, MealPrepBatch, NutritionValues, RecentFoodEntry } from '../src/types/index.ts';

setLanguage('en');
const NOW = new Date(2026, 11, 25, 12, 0);
const TODAY = formatLocalDateKey(NOW);

/** A food per serving, so a multiplier scales the numbers below directly. */
const food = (id: string, nutrition: Partial<NutritionValues> = {}, source: FoodDefinition['source'] = 'custom'): FoodDefinition => ({
  id, name: id, source, nutritionBasis: { amount: 1, unit: 'serving' },
  nutrition: { calories: 200, protein: 10, carbs: 10, fat: 5, ...nutrition },
  portionOptions: [{ id: 's', label: '1 serving', unit: 'serving', dimension: 'serving', quantity: 1, equivalentBaseAmount: 1, equivalentBaseUnit: 'serving' }],
  createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
});
const recent = (foodId: string, useCount = 1, daysAgo = 1): RecentFoodEntry => ({
  foodId, useCount, lastMealType: 'lunch', lastUsedAt: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(),
  lastPortion: { foodId, quantity: 1, unit: 'serving', baseAmount: 1, baseUnit: 'serving', servingDescription: '1' },
});
const batch = (id: string, nutrition: Partial<NutritionValues> = {}, logged: (string | null)[] = [null]): MealPrepBatch => ({
  id, name: id, cookedOn: TODAY, ingredients: [], shares: logged.map(() => 1), loggedMealIds: logged, archived: false,
  totalNutrition: { calories: 200 * logged.length, protein: 10 * logged.length, carbs: 10, fat: 5, ...nutrition },
  createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
});
const meal = (foodId = 'x', date = TODAY): MealItem => ({ id: `m-${Math.random()}`, date, foodId, name: foodId } as MealItem);
const input = (over: Partial<FillInput> & { list?: FoodDefinition[] } = {}): FillInput => ({
  room: { kcal: 600, protein: 40, fat: null }, foods: over.list ?? [], recentFoods: (over.list ?? []).map(item => recent(item.id)),
  mealPrepBatches: [], meals: [meal()], dateKey: TODAY, now: NOW, limit: 3, ...over,
});

test('room adds burned kcal and keeps unknown as null', () => {
  const goals = { calorieTarget: 2000, proteinTarget: 100, fatTarget: 60 };
  assert.deepEqual(roomLeft(goals, { calories: 1500, protein: 62, fat: 40 }, 100), { kcal: 600, protein: 38, fat: 20 });
  assert.deepEqual(roomLeft(goals, { calories: 1500, protein: null, fat: null }, 0), { kcal: 500, protein: null, fat: null });
  assert.equal(roomLeft({ ...goals, fatTarget: null }, { calories: 0, protein: 0, fat: 0 }, 0).fat, null);
});

test('nothing under 150 kcal, for another date or before the first meal', () => {
  const list = [food('a', { calories: 100 })];
  assert.equal(suggestFill(input({ list })).length, 1);
  assert.deepEqual(suggestFill(input({ list, room: { kcal: 149, protein: 40, fat: null } })), []);
  assert.deepEqual(suggestFill(input({ list, dateKey: '2026-12-24', meals: [meal('x', '2026-12-24')] })), []);
  assert.deepEqual(suggestFill(input({ list, meals: [] })), []);
  assert.deepEqual(suggestFill(input({ list, meals: [meal('x', '2026-12-24')] })), []);
});

test('a box wins a tie against a recent food, and a finished batch never shows', () => {
  // Only the whole portion fits 200 kcal of room well enough to score like the box.
  const result = suggestFill(input({ list: [food('a')], recentFoods: [recent('a', 9)], room: { kcal: 200, protein: 40, fat: null },
    mealPrepBatches: [batch('box', {}, ['eaten', null]), batch('done', {}, ['eaten'])] }));
  assert.deepEqual(result.map(item => item.key), ['prep:box', 'food:a']);
  assert.equal(result[0]!.boxIndex, 1);
  assert.equal(result[0]!.reasonKey, 'Uses a box you already cooked');
});

test('the best portion is picked inside the limits', () => {
  const only = (nutrition: Partial<NutritionValues>, kcal = 600) =>
    suggestFill(input({ list: [food('a', nutrition)], room: { kcal, protein: 40, fat: null } }))[0];
  assert.equal(only({ calories: 300, protein: 20 })!.multiplier, 2);
  assert.equal(only({ calories: 400, protein: 20 })!.multiplier, 1.5); // 2x is over 105%
  assert.deepEqual(only({ calories: 400, protein: 20 })!.after, { kcal: 0, protein: 10 });
  assert.equal(only({ calories: 100 }, 150)!.nutrition.calories, 150);
  assert.equal(only({ calories: 30 }), undefined); // every portion is under 80 kcal
  const fatty = [food('a', { calories: 200, fat: 40 })];
  assert.equal(suggestFill(input({ list: fatty })).length, 1);
  assert.deepEqual(suggestFill(input({ list: fatty, room: { kcal: 600, protein: 40, fat: 5 } })), []);
});

test('unknown and demo foods are skipped, as are old ones and a third helping', () => {
  const list = [food('nokcal', { calories: null }), food('noprotein', { protein: null }), food('demo', {}, 'demo')];
  assert.deepEqual(suggestFill(input({ list })), []);
  assert.deepEqual(suggestFill(input({ list: [food('a')], recentFoods: [recent('a', 1, 31)] })), []);
  assert.deepEqual(suggestFill(input({ list: [food('a')], meals: [meal('a'), meal('a'), meal('a')] })), []);
  assert.equal(suggestFill(input({ list: [food('a')], meals: [meal('a'), meal('a')] })).length, 1);
});

test('the catalog only fills the places left, without duplicates, and the answer is stable', () => {
  const mine = [food('a'), food('b'), food('c')];
  const thai = food('thai', { calories: 300, protein: 30 }, 'built_in');
  const full = input({ foods: [...mine, thai], recentFoods: mine.map(item => recent(item.id)) });
  assert.deepEqual(suggestFill(full).map(item => item.source), ['recent', 'recent', 'recent']);
  const short = input({ foods: [mine[0]!, thai], recentFoods: [recent('a')] });
  const result = suggestFill(short);
  assert.deepEqual(result.map(item => item.key), ['food:a', 'food:thai']);
  assert.equal(result[1]!.source, 'catalog');
  assert.equal(suggestFill({ ...full, limit: 2 }).length, 2);
  assert.deepEqual(suggestFill(short), result);
});

test('reason lines are neutral in both languages', () => {
  for (const reason of ['Uses a box you already cooked', 'You eat this often', 'High in protein for what is left',
    'You logged this recently', 'Fits what is left today']) {
    for (const language of ['en', 'th'] as const) assert.doesNotMatch(trIn(language, reason), /should|must|ควร|ต้อง|เกิน/i);
    assert.notEqual(trIn('th', reason), reason);
  }
});

test('the setting is on for old and new users', () => {
  assert.equal(sanitizeUserPreferences(null).fillMyDaySuggestions, true);
  assert.equal(sanitizeUserPreferences({}).fillMyDaySuggestions, true);
  assert.equal(sanitizeUserPreferences({ fillMyDaySuggestions: false }).fillMyDaySuggestions, false);
});

// ------------------------------------------------- the real store and vault

const PIN = '135792';
const APP_DATA = 'nutriai_app_data_v2';
let app: typeof import('../src/store/appState.ts');
let vault: typeof import('../src/services/privateStorage.ts');
let persistence: typeof import('../src/services/storagePersistence.ts');

before(async () => {
  const plaintext = new Map<string, string>();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (name: string) => plaintext.get(name) ?? null,
    setItem: (name: string, value: string) => plaintext.set(name, value),
    removeItem: (name: string) => plaintext.delete(name),
  } });
  vault = await import('../src/services/privateStorage.ts');
  persistence = await import('../src/services/storagePersistence.ts');
  app = await import('../src/store/appState.ts');
  await vault.createPrivateVault(PIN);
});
after(() => { if (app?.store?.getState()) app.disposeStore(); });

test('"Not today" survives a reload, and a bad saved value is dropped', async () => {
  app.initializeStore();
  app.store.dismissFillMyDay('2026-12-25');
  await vault.flushPrivateStorage();
  assert.equal(persistence.loadPersistedAppData().fillMyDayDismissedOn, '2026-12-25');
  const saved = JSON.parse(vault.privateStorage.getItem(APP_DATA)!);
  vault.privateStorage.setItem(APP_DATA, JSON.stringify({ ...saved, fillMyDayDismissedOn: '2026-02-30' }));
  assert.equal(persistence.loadPersistedAppData().fillMyDayDismissedOn, null);
});

test('the row, the sheet and logging go through the portion sheet without changing goals', async () => {
  const { renderFillMyDayRow } = await import('../src/components/Dashboard/FillMyDayRow.ts');
  const { bindFillMyDay } = await import('../src/screens/fillMyDayController.ts');
  const { renderFillMyDaySheet } = await import('../src/components/BottomSheets/FillMyDaySheet.ts');
  const calls: unknown[][] = [];
  Object.defineProperty(globalThis, 'window', { configurable: true, value: globalThis });
  Object.assign(globalThis, { openSetPortion: (...args: unknown[]) => calls.push(args) });
  bindFillMyDay();
  app.initializeStore();
  const store = app.store;
  const today = formatLocalDateKey(new Date());
  assert.equal(renderFillMyDayRow(today), '', 'nothing before the first meal');
  store.logMeal({ name: 'Breakfast', mealType: 'breakfast', calories: 400, protein: 20, carbs: 40, fat: 10 });
  store.getState().fillMyDayDismissedOn = null;

  const items = store.getFillSuggestions();
  assert.ok(items.length > 0 && items.length <= 3);
  assert.match(renderFillMyDayRow(today), /See what fits/);
  const goals = JSON.stringify(store.getState().nutritionGoals);
  const meals = store.getState().meals.length;
  window.openFillMyDay();
  assert.match(renderFillMyDaySheet(), /Log this/);
  window.logFillSuggestion(items[0]!.key);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]![0], items[0]!.foodId);
  assert.deepEqual(calls[0]![1], { quantity: items[0]!.quantity, unit: items[0]!.unit });
  assert.equal(calls[0]![3], today);
  assert.equal(store.getState().fillMyDayOpen, false);
  assert.equal(store.getState().meals.length, meals, 'nothing is logged without the confirm');
  assert.equal(JSON.stringify(store.getState().nutritionGoals), goals);

  store.updateUserPreferences({ fillMyDaySuggestions: false });
  assert.equal(renderFillMyDayRow(today), '');
  store.updateUserPreferences({ fillMyDaySuggestions: true });
  window.dismissFillMyDay(today);
  assert.equal(renderFillMyDayRow(today), '');
});
