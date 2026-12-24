import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { mealDescription, portionOptionLabel, portionOptionName } from '../src/i18n/foodLabels.ts';
import { setLanguage } from '../src/i18n/index.ts';
import type { FoodDefinition, FoodPortionOption } from '../src/types/index.ts';
import { foodFromMeal } from '../src/utils/foodFromMeal.ts';
import { calculatePortionMultiplier } from '../src/utils/portionCalculations.ts';

const { BUILT_IN_FOOD_DEFINITIONS } = await import('../src/data/foodDefinitions.ts');
setLanguage('en');
let app: typeof import('../src/store/appState.ts');
const option = (unit: FoodPortionOption['unit'], amount: number, quantity = 1): FoodPortionOption =>
  ({ id: `${unit}${amount}`, label: unit === 'g' ? `${quantity} g` : `${quantity} ${unit} (${amount} g)`, unit, dimension: 'count', quantity, equivalentBaseAmount: amount, equivalentBaseUnit: 'g' });
const COOKIES: FoodDefinition = { id: 'off_8850123456789', name: 'Cookies', source: 'database', barcode: '8850123456789', category: 'Packaged Foods', icon: 'nutrition',
  dataProvenance: { provider: 'open_food_facts' }, nutritionBasis: { amount: 100, unit: 'g' }, nutrition: { calories: 500, protein: 5, carbs: 60, fat: 25 },
  portionOptions: [option('piece', 42), option('g', 100, 100)], createdAt: '2026-12-25T00:00:00.000Z', updatedAt: '2026-12-25T00:00:00.000Z' };
const state = () => app.store.getState();
const saved = () => state().customFoods.find(food => food.id === COOKIES.id)!;
/** The portion the sheet starts with, and its calories. */
const opened = (food = saved()) => {
  app.store.openSetPortion(food);
  const result = app.store.calculateSelectedPortionNutrition()!;
  return [`${state().activePortionQuantity} ${state().activePortionUnit}`, result.nutrition.calories, result.error];
};

before(async () => {
  const plain = new Map<string, string>();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (name: string) => plain.get(name) ?? null, setItem: (name: string, value: string) => plain.set(name, value), removeItem: (name: string) => plain.delete(name) } });
  const vault = await import('../src/services/privateStorage.ts');
  app = await import('../src/store/appState.ts');
  await vault.createPrivateVault('135792');
});
beforeEach(() => {
  try { app.disposeStore(); } catch { /* First test. */ }
  app.initializeStore();
  Object.assign(state(), { meals: [], recentFoods: [], customFoods: [structuredClone(COOKIES)] });
});
after(() => app.disposeStore());

test('one egg is one egg', () => {
  const egg = BUILT_IN_FOOD_DEFINITIONS.find(food => food.portionOptions.some(portion => portion.id === 'egg-1pc'))!;
  assert.deepEqual(egg.portionOptions.map(portion => calculatePortionMultiplier(portion.quantity, portion.unit, egg)), [1, 2, 3, 1]);
  assert.deepEqual(opened(egg), ['1 piece', 72, undefined]);
});

test('every quick portion of a built-in food is a sensible amount', () => {
  for (const food of BUILT_IN_FOOD_DEFINITIONS) for (const portion of food.portionOptions) {
    const calories = (calculatePortionMultiplier(portion.quantity, portion.unit, food) ?? NaN) * food.nutrition.calories!;
    assert.ok(calories >= 0 && calories < 2500, `${food.id} ${portion.label}: ${calories}`);
  }
});

test('a product that is now counted per serving loses its pieces in grams', () => {
  opened(); app.store.addSelectedFoodToDiary();
  app.store.openCreateCustomFoodModal(COOKIES.id);
  app.store.updateCustomFoodDraft({ basisType: 'per_serving', basisAmount: 1, basisUnit: 'serving', servingDescription: '1 bag', calories: 250, protein: 3, carbs: 30, fat: 12 });
  assert.deepEqual(app.store.usableDraftPortions(), []);
  // Looking at another basis takes nothing away.
  app.store.updateCustomFoodDraft({ basisType: 'per_100g' }); assert.equal(app.store.usableDraftPortions().length, 2);
  app.store.updateCustomFoodDraft({ basisType: 'per_serving' });
  assert.equal(app.store.saveCustomFoodDraft().success, true);
  assert.deepEqual(saved().portionOptions, []);
  // The sheet opens by itself, and the last portion was one piece.
  assert.deepEqual(opened(), ['1 serving', 250, undefined]);
  app.store.closeSetPortion();
  // A mapping in the new unit stays.
  app.store.openCreateCustomFoodModal(COOKIES.id);
  app.store.addDraftPortionOption({ ...option('piece', 0.5), equivalentBaseUnit: 'serving' });
  assert.equal(app.store.saveCustomFoodDraft().success, true);
  assert.deepEqual(opened(), ['1 piece', 125, undefined]);
});

test('a food of an older quick log keeps its portion when it is edited', () => {
  const soup: FoodDefinition = { ...structuredClone(COOKIES), id: 'custom-food-1', source: 'custom', barcode: undefined, dataProvenance: undefined,
    nutritionBasis: { amount: 1, unit: 'serving', servingDescription: '1 bowl' }, portionOptions: [{ ...option('bowl', 1), label: '1 bowl' }] };
  state().customFoods.push(soup);
  app.store.openCreateCustomFoodModal(soup.id); app.store.updateCustomFoodDraft({ name: 'Soup' });
  assert.equal(app.store.saveCustomFoodDraft().success, true);
  assert.deepEqual(opened(app.store.getFoodDefinitionById(soup.id)!), ['1 bowl', 500, undefined]);
});

test('the user\'s own size of a piece takes the place of the package', () => {
  app.store.openCreateCustomFoodModal(COOKIES.id);
  app.store.addDraftPortionOption(option('piece', 10));
  // The same size in another number, and another unit, are no contradiction.
  app.store.addDraftPortionOption(option('piece', 30, 3));
  app.store.addDraftPortionOption(option('scoop', 5));
  assert.deepEqual(state().customFoodDraft.portionOptions.map(({ unit, quantity, equivalentBaseAmount }) => `${quantity} ${unit} ${equivalentBaseAmount}`),
    ['1 piece 10', '100 g 100', '3 piece 30', '1 scoop 5']);
  app.store.removeDraftPortionOption(3); assert.equal(app.store.usableDraftPortions().length, 3);
  assert.equal(app.store.saveCustomFoodDraft().success, true);
  assert.deepEqual(opened(), ['1 piece', 50, undefined]);
  assert.deepEqual(COOKIES.portionOptions[0]!.equivalentBaseAmount, 42);
});

test('a last portion that is gone is not opened', () => {
  app.store.openSetPortion(saved(), { quantity: 2, unit: 'piece' }); app.store.addSelectedFoodToDiary();
  assert.deepEqual(opened(), ['2 piece', 420, undefined]);
  saved().portionOptions = [];
  assert.deepEqual(opened(), ['100 g', 500, undefined]);
});

test('a meal whose food was deleted is logged again with the right size', t => {
  t.after(() => setLanguage('en'));
  app.store.openSetPortion(saved(), { quantity: 2, unit: 'piece' });
  const meal = app.store.addSelectedFoodToDiary()!;
  app.store.deleteCustomFood(COOKIES.id);
  const food = foodFromMeal(meal);
  assert.equal(calculatePortionMultiplier(2, 'piece', food), 1);
  app.store.openSetPortion(food, { quantity: 3, unit: 'piece' });
  const again = app.store.addSelectedFoodToDiary()!;
  assert.deepEqual([again.calories, again.portion.servingDescription, again.portion.baseAmount], [630, '3 piece (126 g)', 126]);
  setLanguage('th');
  assert.equal(portionOptionLabel(food, food.portionOptions[0]!), '2 ชิ้น (84 กรัม)');
  assert.equal(mealDescription(again), '3 ชิ้น (126 กรัม)');
  assert.equal(saved().dataProvenance!.url, 'https://world.openfoodfacts.org/product/8850123456789');
});

test('meals in grams, in servings and of a quick log can be logged again too', () => {
  app.store.openSetPortion(saved(), { quantity: 50, unit: 'g' });
  const grams = foodFromMeal(app.store.addSelectedFoodToDiary()!);
  assert.deepEqual([grams.nutritionBasis, calculatePortionMultiplier(100, 'g', grams)], [{ amount: 50, unit: 'g' }, 2]);
  app.store.logMeal({ name: 'Soup', calories: 120, mealType: 'lunch', foodId: 'quick-1', foodSource: 'quick_log',
    portion: { foodId: 'quick-1', quantity: 2, unit: 'bowl', baseAmount: 2, baseUnit: 'serving', servingDescription: '2 small bowls' } });
  const soup = foodFromMeal(state().meals[0]!);
  assert.deepEqual([soup.source, soup.portionOptions[0]!.label, soup.nutritionBasis.servingDescription], ['custom', '2 small bowls', '2 small bowls']);
  assert.deepEqual([calculatePortionMultiplier(2, 'bowl', soup), calculatePortionMultiplier(1, 'bowl', soup)], [1, 0.5]);
});

test('the food editor names a portion once, in the language of the app', async t => {
  t.after(() => setLanguage('en'));
  const { renderCustomFoodModal } = await import('../src/components/Modals/CustomFoodModal.ts');
  setLanguage('th');
  assert.equal(portionOptionName(COOKIES.portionOptions[0]!), '1 ชิ้น');
  assert.equal(portionOptionName({ ...option('bowl', 1), label: 'ชามใหญ่ของแม่' }), 'ชามใหญ่ของแม่');
  app.store.openCreateCustomFoodModal(COOKIES.id); state().customFoodStep = 4;
  const html = renderCustomFoodModal().replace(/\s+/g, ' ');
  assert.ok(html.includes('1 ชิ้น (42 กรัม) </span>') && html.includes('100 กรัม </span>') && !html.includes('1 piece'), html.match(/.{80}ชิ้น.{80}/g)?.join('\n'));
});
