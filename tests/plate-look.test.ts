import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import './support/app-modules.ts';
import { layoutTable, TABLE_MAX_HEIGHT, TABLE_WIDTH } from '../src/utils/plateTable.ts';

test('no two plates cover each other and none leaves the table, on 1,000 made-up days', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let day = 0; day < 1000; day += 1) {
    const dishes = Array.from({ length: Math.floor(random() * 7) }, (_, i) => ({ id: `m${i}`, kcal: random() < 0.07 ? null : Math.round(20 + random() * 1100) }));
    const left = random() < 0.15 ? -random() * 400 : Math.round(random() * 2600);
    const table = layoutTable(dishes, left);
    const label = `day ${day}: ${dishes.map(dish => dish.kcal)} left ${left}`;
    assert.ok(table.height <= TABLE_MAX_HEIGHT, label);
    assert.equal(table.plate === null, left <= 0, label);
    table.dishes.forEach((a, i) => {
      assert.ok(a.x - a.d / 2 >= -0.5 && a.x + a.d / 2 <= TABLE_WIDTH + 0.5 && a.y - a.d / 2 >= -0.5 && a.y + a.d / 2 <= table.height + 0.5, label);
      for (const b of table.dishes.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= (a.d + b.d) / 2 - 3.1, label);
    });
  }
});

test('the same day always gives the same table, and more calories left give a larger empty plate', () => {
  const dishes = [{ id: 'a', kcal: 260 }, { id: 'b', kcal: 620 }, { id: 'c', kcal: 150 }];
  assert.deepEqual(layoutTable(dishes, 1070), layoutTable(dishes, 1070));
  assert.ok(layoutTable(dishes, 1070).plate!.d > layoutTable(dishes, 400).plate!.d);
  assert.ok(layoutTable(dishes, 1070).dishes[1]!.d > layoutTable(dishes, 1070).dishes[0]!.d);
});

test('an unknown look falls back to the default, and each look keeps its own markup', async () => {
  const { DEFAULT_LOOK, applyLook, getLook, normalizeLook } = await import('../src/utils/look.ts');
  assert.equal(normalizeLook('classic'), 'classic');
  assert.equal(normalizeLook('<img>'), null);
  applyLook(null);
  assert.equal(getLook(), DEFAULT_LOOK);
  applyLook('classic');
  assert.equal(getLook(), 'classic');
  applyLook(null);
});

const PLATES = /plate-dish|share-plate|"prep-box|fill-disc|plate-glass/;

test('both looks have the same buttons and links on the pages that draw plates', async () => {
  const { applyLook } = await import('../src/utils/look.ts');
  const plain = new Map<string, string>();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (name: string) => plain.get(name) ?? null, setItem: (name: string, value: string) => plain.set(name, value), removeItem: (name: string) => plain.delete(name) } });
  const vault = await import('../src/services/privateStorage.ts');
  const app = await import('../src/store/appState.ts');
  await vault.createPrivateVault('135792');
  app.initializeStore();
  const { store } = app;
  const { renderSharedTableScreen } = await import('../src/screens/SharedTableScreen.ts');
  const { renderMealPrepScreen } = await import('../src/screens/MealPrepScreen.ts');
  const { renderMealDetailModal } = await import('../src/components/Modals/MealDetailModal.ts');
  const { renderDiaryMeals, renderDiaryWeek } = await import('../src/components/Food/DiarySections.ts');
  const { renderQuickAddBottomSheet } = await import('../src/components/BottomSheets/QuickAddBottomSheet.ts');
  const { renderWeightHistoryScreen } = await import('../src/screens/profile/WeightHistoryScreen.ts');
  const { renderProfileScreen } = await import('../src/screens/ProfileScreen.ts');
  const { renderInsightsScreen } = await import('../src/screens/InsightsScreen.ts');
  const nutrition = { calories: 600, protein: 20, carbs: 70, fat: 20, fiber: null, sugar: null, sodium: null };
  const at = '2026-12-25T05:00:00.000Z';
  const meal = { id: 'm1', name: 'Lunch', foodName: 'Lunch', date: '2026-12-25', time: '12:00', mealType: 'lunch' as const, category: 'other', icon: 'restaurant',
    calories: 600, protein: 20, carbs: 70, fat: 20, foodSource: 'quick_log' as const };
  Object.assign(store.getState(), {
    sharedTableDraft: { id: 't', people: 3, mealType: 'dinner', date: '2026-12-25', updatedAt: at,
      dishes: [{ id: 'd1', name: 'Curry', totalNutrition: nutrition, choice: { kind: 'percent', value: 25 } }] },
    mealPrepBatches: [{ id: 'b1', name: 'Curry', cookedOn: '2026-12-24', ingredients: [], totalNutrition: nutrition, shares: [1, 1, 1], loggedMealIds: ['x', null, null], archived: false, createdAt: at, updatedAt: at }],
    meals: [meal], selectedMealDetailId: 'm1', quickAddOpen: true,
  });
  const pages: Record<string, () => string> = {
    shared: renderSharedTableScreen, prep: renderMealPrepScreen, meal: renderMealDetailModal, add: renderQuickAddBottomSheet,
    weight: renderWeightHistoryScreen, profile: renderProfileScreen, insights: renderInsightsScreen,
    diary: () => renderDiaryWeek('2026-12-21', '2026-12-25', { '2026-12-25': 2500 }, () => 2000) + renderDiaryMeals([meal] as never, '2026-12-25'),
  };
  const controls = (html: string) => [...html.matchAll(/<(?:button|a|input|select)\b[^>]*?\s(?:onclick|oninput|onchange|href)="([^"]*)"/g)].map(match => match[1]).sort();
  try {
    for (const [name, render] of Object.entries(pages)) {
      applyLook('classic'); const classic = render();
      applyLook('plate'); const plate = render();
      assert.ok(controls(classic).length > 0, name);
      assert.deepEqual(controls(plate), controls(classic), name);
      assert.doesNotMatch(classic, PLATES, name);
      assert.match(plate, PLATES, name);
    }
    assert.match(pages.shared!(), /--share:25\.0%/);
    assert.equal([...pages.prep!().matchAll(/class="prep-box is-eaten"/g)].length, 1);
  } finally {
    applyLook(null);
    app.disposeStore();
  }
});

test('the plate style sheets come last, and only style the plate look', () => {
  const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
  const main = read('main.ts');
  const order = ['liquidGlass', 'plate', 'plateFood', 'platePages'].map(name => main.indexOf(`import './ui/${name}.css'`));
  assert.ok(order.every((at, i) => at > (order[i - 1] ?? 0)));
  // Every selector asks for the plate look, or for a class that only plate components write.
  const own = /plate|scan-|fill-disc|diary-day-number|add-wheel|share-|prep-box|day-plates|weight-dial|weight-needle|set-disc|welcome-table|settings-look|checkin-fullness/;
  for (const file of ['plate', 'plateFood', 'platePages']) {
    const css = read(`ui/${file}.css`).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selector] of css.matchAll(/([^{}]+)\{/g)) if (!selector!.trim().startsWith('@')) assert.match(selector!, own, `${file}.css`);
  }
});
