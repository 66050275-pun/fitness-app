import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { setLanguage } from '../src/i18n/index.ts';
import { BUILT_IN_FOOD_DEFINITIONS } from '../src/data/foodDefinitions.ts';
import { applyModifiers, buildVariantFood, canHaveVariant, cleanPercent, cleanPicks, compareVariant, defaultPlateAmount, modifierLimit, variantPlateSizes } from '../src/utils/mealVariant.ts';
import { sanitizeCustomFood } from '../src/services/storagePersistence.ts';
import type { FoodDefinition, RecentFoodEntry, VariantPick } from '../src/types/index.ts';

setLanguage('en');
const KRAPOW = 'thai_dish_pad_krapow_pork_egg';
const builtIn = (id: string) => BUILT_IN_FOOD_DEFINITIONS.find(food => food.id === id)!;
const krapow = builtIn(KRAPOW);
const pick = (modifierId: VariantPick['modifierId'], count = 1): VariantPick => ({ modifierId, count });
const food = (nutrition: Partial<FoodDefinition['nutrition']>, over: Partial<FoodDefinition> = {}): FoodDefinition => ({
  id: 'mine', name: 'My dish', source: 'custom', nutritionBasis: { amount: 1, unit: 'serving' },
  nutrition: { calories: 400, protein: 20, carbs: 40, fat: 20, fiber: 3, sugar: 8, sodium: 1000, ...nutrition },
  portionOptions: [], createdAt: '', updatedAt: '', ...over,
});
const recent = (foodId: string, useCount: number) => ({ foodId, useCount } as RecentFoodEntry);

test('80% of pad krapow with one ladle of rice less and a fried egg', () => {
  assert.equal(defaultPlateAmount(krapow), 350);
  const usual = applyModifiers(krapow, 350, []);
  const mine = applyModifiers(krapow, 280, [pick('rice_less'), pick('fried_egg')]);
  assert.deepEqual([usual.calories, usual.protein, usual.carbs, usual.fat, usual.sodium], [647.5, 23.8, 74.9, 28.35, 1330]);
  assert.deepEqual([mine.calories, mine.protein, mine.carbs, mine.fat, mine.sodium], [528, 23.54, 42.32, 29.48, 1158]);
  assert.deepEqual(compareVariant(usual, mine), { kcal: -119.5, protein: -0.26, carbs: -32.58, fat: 1.13, sodium: -172 });
});

test('rice is never negative, and a nutrient never goes below zero', () => {
  const little = food({ calories: 100, protein: 3, carbs: 9, fat: 5 });
  assert.equal(modifierLimit(little, 1, 'rice_less'), 1);
  // Half a ladle is all there is, so only half of its calories leave the plate.
  const less = applyModifiers(little, 1, [pick('rice_less', 3)]);
  assert.deepEqual([less.calories, less.protein, less.carbs], [60, 2.25, 0]);
  for (const base of BUILT_IN_FOOD_DEFINITIONS) for (const id of ['rice_less', 'less_oil', 'no_sugar', 'sauce_side'] as const) {
    const plate = applyModifiers(base, defaultPlateAmount(base) / 2, [pick(id, 3)]);
    for (const key of ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'sodium'] as const) assert.ok(plate[key] === null || plate[key]! >= 0, `${base.id} ${id} ${key}`);
  }
});

test('a known dish without rice, and a dish with unknown numbers, offer nothing to take away', () => {
  assert.equal(modifierLimit(builtIn('thai_dish_som_tum_thai'), 200, 'rice_less'), 0);
  assert.deepEqual(applyModifiers(builtIn('thai_dish_som_tum_thai'), 200, [pick('rice_less')]), applyModifiers(builtIn('thai_dish_som_tum_thai'), 200, []));
  assert.equal(modifierLimit(krapow, 350, 'rice_less'), 3);
  assert.equal(modifierLimit(krapow, 350, 'no_sugar'), 0); // its sugar is unknown
  assert.equal(modifierLimit(food({ carbs: null }), 1, 'rice_less'), 0);
  assert.equal(modifierLimit(food({ fat: null }), 1, 'less_oil'), 0);
});

test('an unknown nutrient stays unknown', () => {
  const plate = applyModifiers(food({ sodium: null, sugar: undefined, calories: null }), 1, [pick('fried_egg', 2), pick('sauce_side'), pick('no_sugar')]);
  assert.deepEqual([plate.sodium, plate.sugar, plate.calories, plate.protein], [null, null, null, 32]);
  assert.equal(compareVariant(food({ sodium: null }).nutrition, plate).sodium, null);
});

test('two eggs count twice, and only the dish itself gets smaller', () => {
  const base = food({});
  const plain = applyModifiers(base, 0.5, []);
  const eggs = applyModifiers(base, 0.5, [pick('fried_egg', 2)]);
  assert.deepEqual([plain.calories, plain.protein, plain.sodium], [200, 10, 500]);
  assert.deepEqual([eggs.calories, eggs.protein, eggs.fat, eggs.sodium], [380, 22, 24, 690]);
});

test('less oil, no sugar and sauce on the side change the dish and not what is added', () => {
  const base = food({});
  const oil = applyModifiers(base, 1, [pick('fried_egg'), pick('less_oil')]);
  assert.deepEqual([oil.fat, oil.calories], [21, 436]); // 20 x 0.7 + 7, and 400 - 6 x 9 + 90
  const sugar = applyModifiers(base, 1, [pick('no_sugar')]);
  assert.deepEqual([sugar.sugar, sugar.carbs, sugar.calories], [3, 35, 380]);
  assert.equal(applyModifiers(food({ sugar: 2 }), 1, [pick('no_sugar')]).sugar, 0);
  assert.equal(applyModifiers(base, 1, [pick('sauce_side')]).sodium, 700);
});

test('a saved version remembers its dish and says that it is an estimate', () => {
  const picks = [pick('rice_less'), pick('fried_egg')];
  const saved = buildVariantFood(krapow, picks, 80, '  Mine  ');
  assert.equal(saved.name, 'Mine');
  assert.equal(saved.source, 'custom');
  assert.equal(saved.variantOf, KRAPOW);
  assert.deepEqual(saved.variantPicks, picks);
  assert.equal(saved.variantPercent, 80);
  assert.equal(saved.nutrition.calories, 528);
  assert.equal(saved.calorieSource, 'manual');
  assert.deepEqual(saved.dataProvenance, { provider: 'user_estimate', modifiedLocally: true });
  assert.deepEqual(saved.portionOptions.map(option => [option.label, option.equivalentBaseAmount]), [['1 plate', 1], ['½ plate', 0.5]]);
  assert.notEqual(saved.id, buildVariantFood(krapow, picks, 80, 'Mine').id);
  // A product of Open Food Facts keeps its source and licence.
  const product = food({}, { id: 'off_8850000000000', source: 'database', dataProvenance: { provider: 'open_food_facts', license: 'ODbL-1.0' } });
  assert.deepEqual(buildVariantFood(product, picks, 100, 'x').dataProvenance, { provider: 'open_food_facts', license: 'ODbL-1.0', modifiedLocally: true });
});

test('only a dish logged three times, that is no version itself, can be changed', () => {
  assert.equal(canHaveVariant(krapow, [recent(KRAPOW, 2)]), false);
  assert.equal(canHaveVariant(krapow, [recent(KRAPOW, 3)]), true);
  assert.equal(canHaveVariant({ ...krapow, id: 'v', variantOf: KRAPOW }, [recent('v', 9)]), false);
  assert.equal(canHaveVariant(undefined, [recent('gone', 9)]), false);
  assert.equal(canHaveVariant(krapow, []), false);
});

test('saved picks and percent are cleaned, and a food from before still loads', () => {
  assert.deepEqual(cleanPicks([{ modifierId: 'fried_egg', count: 99 }, { modifierId: 'fried_egg', count: 1 }, { modifierId: 'gold', count: 1 }, null, { modifierId: 'less_oil', count: -1 }]), [pick('fried_egg', 3)]);
  assert.deepEqual(['x', 1, 84, 999].map(cleanPercent), [100, 50, 80, 150]);
  const old = { id: 'custom-1', name: 'Old soup', source: 'custom', nutritionBasis: { amount: 1, unit: 'serving' }, nutrition: { calories: 100, protein: 5, carbs: 5, fat: 5 }, portionOptions: [] };
  const loaded = sanitizeCustomFood(old)!;
  assert.equal(loaded.name, 'Old soup');
  assert.ok(!('variantOf' in loaded));
  assert.equal(loaded.dataProvenance, undefined);
  const again = sanitizeCustomFood(JSON.parse(JSON.stringify(buildVariantFood(krapow, [pick('less_oil')], 90, 'Mine'))))!;
  assert.deepEqual([again.variantOf, again.variantPicks, again.variantPercent, again.dataProvenance], [KRAPOW, [pick('less_oil')], 90, { provider: 'user_estimate', modifiedLocally: true }]);
});

test('the two plates share one scale and stay inside their room', () => {
  assert.deepEqual(variantPlateSizes(500, 500), { before: 76, after: 76 });
  const smaller = variantPlateSizes(600, 300);
  assert.ok(Math.abs((smaller.after / smaller.before) ** 2 - 0.5) < 0.02);
  const larger = variantPlateSizes(200, 900);
  assert.ok(larger.after <= 100 && Math.abs((larger.after / larger.before) ** 2 - 4.5) < 0.2);
  assert.deepEqual(variantPlateSizes(null, 300), { before: 76, after: 76 });
});

const PIN = '135792';
let app: typeof import('../src/store/appState.ts');
let vault: typeof import('../src/services/privateStorage.ts');
before(async () => {
  const plain = new Map<string, string>();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (name: string) => plain.get(name) ?? null, setItem: (name: string, value: string) => plain.set(name, value), removeItem: (name: string) => plain.delete(name) } });
  vault = await import('../src/services/privateStorage.ts');
  app = await import('../src/store/appState.ts');
  await vault.createPrivateVault(PIN);
});
after(() => { app.disposeStore(); vault.lockPrivateStorage(); });

function openApp(times: number) {
  vault.privateStorage.removeItem('nutriai_app_data_v2');
  app.initializeStore();
  for (let i = 0; i < times; i += 1) { app.store.openSetPortion(krapow); app.store.addSelectedFoodToDiary(); }
  return app.store;
}
const saveVersion = (thenLog = false) => {
  app.store.openDishVariant(KRAPOW);
  app.store.updateDishVariant({ percent: 80, picks: [pick('rice_less'), pick('fried_egg')] });
  return app.store.saveFoodVariant(thenLog)!;
};

test('the third log opens the way to a version, and saving it shows it in My Foods', () => {
  assert.equal(openApp(2).openDishVariant(KRAPOW), false);
  const store = openApp(3);
  store.openSetPortion(krapow, undefined, 'dinner', '2026-12-20', '18:30');
  assert.equal(store.openDishVariant(KRAPOW), true);
  assert.equal(store.getState().currentScreen, 'dishVariant');
  assert.equal(store.getState().isSetPortionOpen, false);
  assert.equal(store.saveFoodVariant(), null); // nothing changed yet
  store.updateDishVariant({ picks: [pick('fried_egg')], name: '   ' });
  assert.equal(store.saveFoodVariant(), null); // no name
  store.updateDishVariant({ name: 'Mine' });
  const saved = store.saveFoodVariant(true)!;
  const state = store.getState();
  assert.deepEqual([state.currentScreen, state.foodSearchTab, state.customFoods[0]!.id], ['foodSearch', 'myFoods', saved.id]);
  assert.equal(state.dishVariantDraft, null);
  // The meal, day and time chosen before stay.
  assert.deepEqual([state.isSetPortionOpen, state.activePortionFood!.id, state.activePortionMealType, state.activePortionDate, state.activePortionTime],
    [true, saved.id, 'dinner', '2026-12-20', '18:30']);
});

test('one tap logs a whole plate; changing and deleting the version leaves meals and the dish alone', async () => {
  let store = openApp(3);
  const saved = saveVersion();
  const total = store.getConsumedCalories();
  const meal = store.logFoodVariant(saved.id)!;
  assert.deepEqual([meal.calories, meal.foodId, meal.portion.quantity, meal.portion.unit], [528, saved.id, 1, 'serving']);
  assert.ok(Math.abs(store.getConsumedCalories() - total - 528) < 0.01);
  assert.equal(store.getFrequentlyUsedFoods().some(item => item.food.id === saved.id), true);
  assert.equal(store.logFoodVariant(KRAPOW), null);

  assert.equal(store.openDishVariant(saved.id), true);
  assert.deepEqual([store.getState().dishVariantDraft!.percent, store.getState().dishVariantDraft!.picks], [80, saved.variantPicks]);
  store.updateDishVariant({ percent: 100 });
  const changed = store.saveFoodVariant()!;
  assert.deepEqual([changed.id, changed.createdAt, store.getCustomFoods().length], [saved.id, saved.createdAt, 1]);
  assert.notEqual(changed.nutrition.calories, 528);
  assert.equal(store.getState().meals.find(item => item.id === meal.id)!.calories, 528);

  // Correcting the numbers by hand keeps the tag.
  store.openCreateCustomFoodModal(saved.id);
  const edited = store.saveCustomFoodDraft();
  assert.equal(edited.success, true);
  assert.deepEqual([edited.food!.variantOf, edited.food!.dataProvenance?.provider], [KRAPOW, 'user_estimate']);

  app.disposeStore();
  await vault.lockPrivateStorage();
  await vault.unlockPrivateVault(PIN);
  app.initializeStore();
  store = app.store;
  assert.equal(store.getCustomFoods()[0]!.variantOf, KRAPOW);
  store.deleteCustomFood(saved.id);
  assert.equal(store.getState().meals.find(item => item.id === meal.id)!.calories, 528);
  assert.equal(store.getFoodDefinitionById(KRAPOW)!.nutrition.calories, 185);
  assert.equal(store.openDishVariant(saved.id), false);
});

test('both looks and languages draw the screen, the chips and the tag', async () => {
  const { applyLook } = await import('../src/utils/look.ts');
  const { renderDishVariantScreen } = await import('../src/screens/DishVariantScreen.ts');
  const { renderFoodSearchScreen } = await import('../src/screens/FoodSearchScreen.ts');
  const { renderSetPortionModal } = await import('../src/components/Modals/SetPortionModal.ts');
  const store = openApp(3);
  try {
    for (const look of ['plate', 'classic'] as const) for (const language of ['en', 'th'] as const) {
      applyLook(look); setLanguage(language);
      store.openSetPortion(krapow);
      assert.match(renderSetPortionModal(), /id="set-portion-variant"/);
      store.openDishVariant(KRAPOW);
      store.updateDishVariant({ percent: 80, picks: [pick('rice_less'), pick('fried_egg')], name: '<b>x</b>' });
      const html = renderDishVariantScreen();
      assert.match(html, />648</); assert.match(html, />528</);
      assert.match(html, language === 'th' ? /−120 แคล/ : /−120 kcal/);
      assert.match(html, /&lt;b&gt;x/);
      assert.doesNotMatch(html, /<b>x<\/b>|variant-more-no_sugar|undefined|NaN/);
      store.closeDishVariant();
      store.setFoodSearchTab('recent');
      assert.match(renderFoodSearchScreen(), new RegExp(`id="variant-adjust-recent-${KRAPOW}"`));
      const saved = saveVersion();
      for (const tab of ['myFoods', 'recent'] as const) {
        store.setFoodSearchTab(tab);
        const list = renderFoodSearchScreen();
        assert.match(list, /class="variant-tag"/, `${look} ${tab}`);
        assert.match(list, /window\.logDishVariant/, `${look} ${tab}`);
      }
      store.deleteCustomFood(saved.id);
    }
  } finally { applyLook(null); setLanguage('en'); }
});
