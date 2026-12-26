import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { boxNutrition, boxesLeft, isFinished, nextOpenBox, sumIngredients, validateShares } from '../src/utils/mealPrep.ts';
import { sanitizeMealPrepBatches } from '../src/services/mealPrepBatches.ts';
import { calculateDailyNutritionTotals } from '../src/utils/insightCalculations.ts';
import { buildWeeklyStory } from '../src/utils/weeklyStory.ts';
import { setLanguage } from '../src/i18n/index.ts';
import type { MealPrepIngredient, NutritionValues } from '../src/types/index.ts';

setLanguage('en');
const ingredient = (name: string, nutrition: Partial<NutritionValues> = {}): MealPrepIngredient => ({
  id: name, name, amountLabel: '500 g', nutrition: { calories: 700, protein: 70, carbs: 35, fat: 21, ...nutrition },
});
const DISH = { name: 'Chicken basil rice', cookedOn: '2026-12-20', ingredients: [ingredient('Chicken'), ingredient('Rice')], shares: [1, 1, 1, 1] };
const stored = (over: Record<string, unknown> = {}) => ({ id: 'a', ...DISH, loggedMealIds: [null, null, null, null], archived: false, ...over });

test('ingredients add up, and one unknown value leaves that total unknown', () => {
  const total = sumIngredients([ingredient('a'), ingredient('b', { protein: null })]);
  assert.equal(total.calories, 1400);
  assert.equal(total.carbs, 70);
  assert.equal(total.protein, null);
  assert.equal(total.fiber, null);
});

test('equal boxes split evenly and custom sizes split by weight', () => {
  const totalNutrition = sumIngredients(DISH.ingredients);
  assert.equal(boxNutrition({ totalNutrition, shares: [1, 1, 1, 1] }, 2).calories, 350);
  const shares = [1.5, 1, 1];
  const boxes = shares.map((_, i) => boxNutrition({ totalNutrition, shares }, i));
  assert.deepEqual(boxes.map(box => box.calories), [600, 400, 400]);
  assert.equal(boxes[0]!.protein, 60);
  for (const key of ['calories', 'protein', 'carbs', 'fat'] as const) {
    assert.ok(Math.abs(boxes.reduce((sum, box) => sum + box[key]!, 0) - totalNutrition[key]!) < 0.05, key);
  }
  assert.equal(boxNutrition({ totalNutrition: { ...totalNutrition, fat: null }, shares }, 0).fat, null);
});

test('box counts and sizes are limited', () => {
  assert.equal(validateShares([1.5, 1, 1]), null);
  for (const shares of [[], Array(13).fill(1), [1, 0], [1, -1], [1, 11], [Number.NaN]]) assert.ok(validateShares(shares), String(shares));
});

test('bad saved batches are dropped or cleaned', () => {
  const clean = sanitizeMealPrepBatches([
    stored({ name: '  Curry\u0007 ', loggedMealIds: ['meal-1', 5], totalNutrition: { calories: 1 } }),
    stored({ id: 'blank', name: '   ' }),
    stored({ id: 'date', cookedOn: '2026-02-30' }),
    stored({ id: 'shares', shares: [1, 0] }),
    stored({ id: 'negative', ingredients: [ingredient('x', { calories: -5 })], loggedMealIds: ['a', 'b', 'c', 'd', 'e'] }),
  ]);
  assert.deepEqual(clean.map(batch => batch.id), ['a', 'negative']);
  assert.equal(clean[0]!.name, 'Curry');
  assert.deepEqual(clean[0]!.loggedMealIds, ['meal-1', null, null, null]);
  assert.equal(clean[0]!.totalNutrition.calories, 1400, 'the total is recomputed from the ingredients');
  assert.equal(clean[1]!.totalNutrition.calories, null);
  assert.equal(clean[1]!.loggedMealIds.length, 4);
  assert.equal(sanitizeMealPrepBatches(Array.from({ length: 35 }, (_, i) => stored({ id: `b${i}` }))).length, 30);
  assert.deepEqual(sanitizeMealPrepBatches(undefined), []);
});

// ------------------------------------------------- the real store and vault

const PIN = '135792';
const APP_DATA = 'nutriai_app_data_v2';
let app: typeof import('../src/store/appState.ts');
let vault: typeof import('../src/services/privateStorage.ts');

before(async () => {
  const plaintext = new Map<string, string>();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (name: string) => plaintext.get(name) ?? null,
    setItem: (name: string, value: string) => plaintext.set(name, value),
    removeItem: (name: string) => plaintext.delete(name),
  } });
  vault = await import('../src/services/privateStorage.ts');
  app = await import('../src/store/appState.ts');
  await vault.createPrivateVault(PIN);
});
after(() => { if (app?.store?.getState()) app.disposeStore(); });

function openApp(saved: Record<string, unknown> = {}) {
  if (app.store?.getState()) app.disposeStore();
  vault.privateStorage.setItem(APP_DATA, JSON.stringify({ schemaVersion: 9, onboardingState: { status: 'completed', currentStep: 6 }, ...saved }));
  app.initializeStore();
  return app.store;
}
const batchOf = (id: string) => app.store.getState().mealPrepBatches.find(batch => batch.id === id)!;

test('logging a box adds one diary meal, and a second tap on the same box does nothing', () => {
  const store = openApp();
  const id = store.createMealPrepBatch(DISH)!;
  assert.equal(store.logMealPrepBox(id, 0, 'lunch', '2026-12-22'), true);
  assert.equal(store.logMealPrepBox(id, 0, 'lunch', '2026-12-22'), false);
  assert.equal(store.logMealPrepBox(id, 9, 'lunch', '2026-12-22'), false);
  assert.equal(store.logMealPrepBox(id, 1, 'dinner', '2026-12-22'), true);
  const meals = store.getState().meals;
  assert.equal(meals.length, 2);
  const first = meals.find(meal => meal.mealPrepRef?.boxIndex === 0)!;
  assert.equal(first.foodSource, 'meal_prep');
  assert.equal(first.name, 'Chicken basil rice · box 1 of 4');
  assert.deepEqual([first.calories, first.protein, first.carbs, first.fat], [350, 35, 17.5, 10.5]);
  assert.equal(boxesLeft(batchOf(id)), 2);
  assert.equal(nextOpenBox(batchOf(id)), 2);
  assert.equal(isFinished(batchOf(id)), false);
});

test('an unknown nutrient stays unknown on the logged meal', () => {
  const store = openApp();
  const id = store.createMealPrepBatch({ ...DISH, ingredients: [ingredient('x', { protein: null })] })!;
  store.logMealPrepBox(id, 0, 'lunch');
  assert.equal(store.getState().meals[0]!.nutritionSnapshot.protein, null);
});

test('deleting the diary meal frees the box; deleting the batch keeps the meals', () => {
  const store = openApp();
  const id = store.createMealPrepBatch(DISH)!;
  store.logMealPrepBox(id, 0, 'lunch');
  store.logMealPrepBox(id, 1, 'lunch');
  store.deleteMeal(batchOf(id).loggedMealIds[0]!);
  assert.equal(batchOf(id).loggedMealIds[0], null);
  assert.equal(boxesLeft(batchOf(id)), 3);
  store.deleteMealPrepBatch(id);
  assert.equal(store.getState().mealPrepBatches.length, 0);
  assert.equal(store.getState().meals.length, 1);
});

test('box sizes are fixed once a box is logged; cooking again starts full', () => {
  const store = openApp();
  const id = store.createMealPrepBatch(DISH)!;
  assert.equal(store.updateMealPrepBatch(id, { shares: [2, 1] }), true);
  store.logMealPrepBox(id, 0, 'lunch');
  assert.equal(store.updateMealPrepBatch(id, { shares: [1, 1] }), false);
  assert.equal(store.updateMealPrepBatch(id, { name: 'Basil rice' }), true);
  const again = store.cookMealPrepBatchAgain(id)!;
  assert.notEqual(again, id);
  assert.deepEqual(batchOf(again).shares, [2, 1]);
  assert.deepEqual(batchOf(again).loggedMealIds, [null, null]);
  store.archiveMealPrepBatch(again);
  assert.equal(store.logMealPrepBox(again, 0, 'lunch'), false);
});

test('batches and box marks survive locking and reopening; old data loads without them', async () => {
  assert.deepEqual(openApp().getState().mealPrepBatches, []);
  const id = app.store.createMealPrepBatch(DISH)!;
  app.store.logMealPrepBox(id, 0, 'lunch');
  const before = structuredClone(app.store.getState().mealPrepBatches);
  app.disposeStore();
  await vault.lockPrivateStorage();
  await vault.unlockPrivateVault(PIN);
  app.initializeStore();
  assert.deepEqual(structuredClone(app.store.getState().mealPrepBatches), before);
  assert.deepEqual(app.store.getState().meals[0]!.mealPrepRef, { batchId: id, boxIndex: 0 });
});

test('deleting meals or all data clears the batches', () => {
  for (const target of ['meals', 'all'] as const) {
    const store = openApp();
    store.createMealPrepBatch(DISH);
    store.deleteSelectedLocalData(target);
    assert.deepEqual(store.getState().mealPrepBatches, []);
  }
});

test('Insights totals and Weekly Story count a logged box like any other meal', () => {
  const store = openApp();
  const id = store.createMealPrepBatch(DISH)!;
  store.logMealPrepBox(id, 0, 'lunch', '2026-12-21');
  const { meals } = store.getState();
  const [day] = calculateDailyNutritionTotals(meals, ['2026-12-21']);
  assert.equal(day!.calories, 350);
  assert.equal(day!.protein, 35);
  const story = buildWeeklyStory({ meals, waterByDate: {}, workoutHistory: [], dayContextByDate: {},
    goalsForDate: () => ({ calorieTarget: 2000, proteinTarget: 100, carbsTarget: 250, fatTarget: 60, waterTarget: 2000 }),
    dateKeys: ['2026-12-21'] });
  assert.equal(story.daysWithLogs, 1);
});

test('New batch is on the screen once, with boxes in the fridge and without, in both looks', async () => {
  const { renderMealPrepScreen } = await import('../src/screens/MealPrepScreen.ts');
  const { applyLook } = await import('../src/utils/look.ts');
  const store = openApp({ mealPrepBatches: [] });
  try {
    for (const look of ['plate', 'classic'] as const) {
      applyLook(look); assert.equal(renderMealPrepScreen().split('openMealPrepEditor()').length - 1, 1, `${look}, empty`);
    }
    store.createMealPrepBatch(DISH);
    for (const look of ['plate', 'classic'] as const) {
      applyLook(look); assert.equal(renderMealPrepScreen().split('openMealPrepEditor()').length - 1, 1, `${look}, with boxes`);
    }
  } finally { applyLook(null); }
});
