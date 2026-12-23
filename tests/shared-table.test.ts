import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { myShare, shareFraction, shareLabel, tableSummary, validateDraft } from '../src/utils/sharedTable.ts';
import { sanitizeSharedTableDraft } from '../src/services/sharedTableDraft.ts';
import { calculateDailyNutritionTotals } from '../src/utils/insightCalculations.ts';
import { buildWeeklyStory } from '../src/utils/weeklyStory.ts';
import { setLanguage } from '../src/i18n/index.ts';
import type { ShareChoice, SharedDish, SharedTableDraft } from '../src/types/index.ts';

setLanguage('en');
const dish = (id: string, choice: ShareChoice = { kind: 'equal' }, over: Partial<SharedDish> = {}): SharedDish => ({
  id, name: id, amountLabel: '1 pot', choice,
  totalNutrition: { calories: 800, protein: 40, carbs: 60, fat: 20, fiber: 8, sugar: 4, sodium: 1200 }, ...over,
});
const draft = (dishes: SharedDish[], over: Partial<SharedTableDraft> = {}): SharedTableDraft => ({
  id: 't', people: 4, mealType: 'lunch', date: '2026-12-23', dishes, updatedAt: new Date().toISOString(), ...over,
});

test('a share is equal, a fixed fraction, a percent or nothing', () => {
  for (const people of [2, 3, 4]) assert.equal(shareFraction({ kind: 'equal' }, people), 1 / people);
  assert.equal(shareFraction({ kind: 'fraction', value: 0.3333 }, 4), 1 / 3);
  assert.equal(shareFraction({ kind: 'fraction', value: 0.25 }, 9), 0.25);
  assert.equal(shareFraction({ kind: 'fraction', value: 1 }, 9), 1);
  assert.equal(shareFraction({ kind: 'percent', value: 30 }, 4), 0.3);
  assert.equal(shareFraction({ kind: 'none' }, 4), 0);
  assert.equal(shareFraction({ kind: 'equal' }, 0), 0);
  assert.equal(shareFraction({ kind: 'percent', value: Number.NaN }, 4), 0);
  assert.equal(shareFraction({ kind: 'oops' } as unknown as ShareChoice, 4), 0);
  assert.equal(shareLabel({ kind: 'equal' }, 4, 'en'), 'Equal share (1/4)');
  assert.equal(shareLabel({ kind: 'equal' }, 4, 'th'), 'แบ่งเท่ากัน (1/4)');
  assert.equal(shareLabel({ kind: 'fraction', value: 0.5 }, 4, 'th'), 'ครึ่ง');
  assert.equal(shareLabel({ kind: 'percent', value: 30 }, 4, 'en'), '30%');
});

test('my share scales every nutrient and keeps unknown as unknown', () => {
  const share = myShare(dish('soup', { kind: 'equal' }, {
    totalNutrition: { calories: 800, protein: null, carbs: 60, fat: 20, fiber: 8, sugar: null, sodium: 1200 },
    micronutrients: { vitamins: [{ key: 'vitamin_c', name: 'Vitamin C', amount: 40, unit: 'mg' }], minerals: [], otherNutrients: [] },
  }), 4);
  assert.deepEqual([share.calories, share.protein, share.carbs, share.fat, share.fiber, share.sugar, share.sodium],
    [200, null, 15, 5, 2, null, 300]);
  assert.equal(share.micronutrients!.vitamins[0]!.amount, 10);
});

test('the total counts eaten dishes only, and one unknown leaves that nutrient unknown', () => {
  const unknown = dish('b', { kind: 'fraction', value: 0.5 }, { totalNutrition: { calories: 100, protein: null, carbs: 1, fat: 1 } });
  const skipped = dish('c', { kind: 'none' }, { totalNutrition: { calories: null, protein: null, carbs: null, fat: null } });
  const summary = tableSummary(draft([dish('a'), unknown, skipped]));
  assert.equal(summary.eatenDishes, 2);
  assert.equal(summary.myTotal.calories, 250);
  assert.equal(summary.myTotal.protein, null);
  assert.deepEqual(summary.unknownNutrients, ['protein']);
});

test('a table needs a dish that was eaten, 2-20 people and at most 12 dishes', () => {
  assert.equal(validateDraft(draft([dish('a')])), null);
  assert.ok(validateDraft(draft([])));
  assert.ok(validateDraft(draft([dish('a', { kind: 'none' })])));
  assert.ok(validateDraft(draft([dish('a')], { people: 1 })));
  assert.ok(validateDraft(draft([dish('a')], { people: 21 })));
  assert.ok(validateDraft(draft(Array.from({ length: 13 }, (_, i) => dish(`d${i}`)))));
});

test('a saved table is cleaned, and an old or empty one is dropped', () => {
  const clean = sanitizeSharedTableDraft({
    ...draft([
      dish('a', { kind: 'percent', value: 33 }, { name: `  Tom\u0007 yum ${'x'.repeat(80)}`, amountLabel: 'y'.repeat(50),
        totalNutrition: { calories: -1, protein: Number.NaN, carbs: 3, fat: null } }),
      dish('blank', { kind: 'equal' }, { name: '   ' }),
      dish('b', { kind: 'weird' } as unknown as ShareChoice),
      ...Array.from({ length: 14 }, (_, i) => dish(`d${i}`)),
    ]),
    people: 99, mealType: 'brunch', date: '2026-02-30',
  })!;
  assert.equal(clean.people, 20);
  assert.equal(clean.mealType, 'lunch');
  assert.match(clean.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(clean.date, '2026-02-30');
  assert.equal(clean.dishes.length, 12);
  assert.ok(!clean.dishes.some(item => item.id === 'blank'));
  assert.ok(clean.dishes[0]!.name.startsWith('Tom yum'));
  assert.equal([...clean.dishes[0]!.name].length, 60);
  assert.equal(clean.dishes[0]!.amountLabel.length, 30);
  assert.deepEqual(clean.dishes[0]!.choice, { kind: 'percent', value: 35 });
  assert.deepEqual([clean.dishes[0]!.totalNutrition.calories, clean.dishes[0]!.totalNutrition.protein, clean.dishes[0]!.totalNutrition.carbs], [null, null, 3]);
  assert.deepEqual(clean.dishes[1]!.choice, { kind: 'equal' });
  assert.equal(sanitizeSharedTableDraft(draft([dish('a')], { people: 1 }))!.people, 2);
  assert.equal(sanitizeSharedTableDraft(draft([dish('a')], { updatedAt: new Date(Date.now() - 3 * 86_400_000).toISOString() })), null);
  assert.equal(sanitizeSharedTableDraft(draft([])), null);
  assert.equal(sanitizeSharedTableDraft(undefined), null);
});

// ------------------------------------------------- the real store and vault

const PIN = '135792';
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
after(() => { app.disposeStore(); vault.lockPrivateStorage(); });

function openApp() {
  vault.privateStorage.removeItem('nutriai_app_data_v2');
  app.initializeStore();
  return app.store;
}

function setTable() {
  const store = openApp();
  store.startSharedTable('lunch', '2026-12-21');
  store.updateSharedTable({ people: 4 });
  store.addSharedDish(dish('Tom yum'));
  store.addSharedDish(dish('Omelette', { kind: 'fraction', value: 0.5 }));
  store.addSharedDish(dish('Larb', { kind: 'none' }));
  return store;
}

test('logging adds one meal per eaten dish, once', () => {
  const store = setTable();
  const tableId = store.getState().sharedTableDraft!.id;
  assert.equal(store.logSharedTable(), 2);
  assert.equal(store.logSharedTable(), 0);
  const { meals, sharedTableDraft, recentFoods } = store.getState();
  assert.equal(sharedTableDraft, null);
  assert.equal(recentFoods.length, 0);
  assert.equal(meals.length, 2);
  const byName = [...meals].sort((a, b) => a.name.localeCompare(b.name));
  assert.deepEqual(byName.map(meal => [meal.name, meal.calories, meal.protein, meal.foodSource]), [
    ['Omelette · my share (1/2)', 400, 20, 'shared_table'],
    ['Tom yum · my share (1/4)', 200, 10, 'shared_table'],
  ]);
  assert.deepEqual(byName[1]!.sharedTableRef, { tableId, fraction: 0.25, amountLabel: '1 pot' });
  assert.equal(byName[1]!.portion.servingDescription, 'Equal share (1/4)');
  assert.equal(byName[1]!.mealType, 'lunch');
  assert.equal(byName[1]!.date, '2026-12-21');
});

test('a table with nothing eaten logs nothing and stays', () => {
  const store = openApp();
  store.startSharedTable();
  store.addSharedDish(dish('Larb', { kind: 'none' }));
  assert.equal(store.logSharedTable(), 0);
  assert.equal(store.getState().meals.length, 0);
  assert.ok(store.getState().sharedTableDraft);
});

test('the table and logged shares survive a reload; data without the field loads', async () => {
  let store = openApp();
  assert.equal(store.getState().sharedTableDraft, null);
  store = setTable();
  const before = structuredClone(store.getState().sharedTableDraft);
  const reload = async () => {
    app.disposeStore();
    await vault.lockPrivateStorage();
    await vault.unlockPrivateVault(PIN);
    app.initializeStore();
  };
  await reload();
  assert.deepEqual(JSON.parse(JSON.stringify(app.store.getState().sharedTableDraft)), JSON.parse(JSON.stringify(before)));
  app.store.logSharedTable();
  const ref = app.store.getState().meals[0]!.sharedTableRef;
  await reload();
  assert.deepEqual(app.store.getState().meals[0]!.sharedTableRef, ref);
  assert.equal(app.store.getState().sharedTableDraft, null);
});

test('deleting meals or all data clears the table', () => {
  for (const target of ['meals', 'all'] as const) {
    const store = setTable();
    store.deleteSelectedLocalData(target);
    assert.equal(store.getState().sharedTableDraft, null);
  }
});

test('Insights totals and Weekly Story count a shared meal like any other', () => {
  const store = setTable();
  store.logSharedTable();
  const { meals } = store.getState();
  const [day] = calculateDailyNutritionTotals(meals, ['2026-12-21']);
  assert.equal(day!.calories, 600);
  assert.equal(day!.protein, 30);
  const story = buildWeeklyStory({ meals, waterByDate: {}, workoutHistory: [], dayContextByDate: {},
    goalsForDate: () => ({ calorieTarget: 2000, proteinTarget: 100, carbsTarget: 250, fatTarget: 60, waterTarget: 2000 }),
    dateKeys: ['2026-12-21'] });
  assert.equal(story.daysWithLogs, 1);
});
