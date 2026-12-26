import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { createMealEditDraft, editLoggedMeal, foodForMealEdit, previewMealEdit } from '../src/utils/mealEdit.ts';
import { mealLabel } from '../src/i18n/foodLabels.ts';
import { setLanguage } from '../src/i18n/index.ts';
import { applyLook } from '../src/utils/look.ts';
import type { MealItem, ScanMealAnalysis } from '../src/types/index.ts';

const day = '2026-12-26', otherDay = '2026-12-25', PHOTO = '6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b';
const APP_DATA = 'nutriai_app_data_v2';
const PIN = '135792';
const scan: ScanMealAnalysis = {
  version: 1, scanId: 'scan-one', source: 'ai_estimate', analyzedAt: '2026-12-26T01:00:00Z',
  originalFoodName: 'Rice', originalServingDescription: 'One dish', originalServingWeightGrams: 350,
  originalNutrition: { calories: 650, protein: 25, carbs: null, fat: 20 }, originalCookingFat: null,
  reviewedCookingFatGrams: 10, confidence: 0.7, warnings: [], editedFields: ['calories']
};
function meal(over: Partial<MealItem> = {}): MealItem {
  return {
    id: 'meal-one', foodId: 'food-rice', foodName: 'Rice', name: 'Rice', date: day, time: '12:00',
    mealType: 'lunch', category: '350 g', loggedAt: '2026-12-26T01:00:00Z', foodSource: 'custom',
    icon: 'restaurant', calories: 600, protein: 24, carbs: 0, fat: 20,
    nutritionSnapshot: { calories: 600, protein: 24, carbs: null, fat: 20, fiber: 4, sodium: 1200, micronutrients: { vitamins: [], minerals: [], otherNutrients: [
      { key: 'fiber', name: 'Dietary Fiber', amount: 4, dailyValuePercent: null, unit: 'g', source: 'manual' }
    ] }, calorieSource: 'database' },
    portion: { foodId: 'food-rice', quantity: 350, unit: 'g', baseAmount: 350, baseUnit: 'g', servingDescription: '350 g' },
    photoId: PHOTO, ...over
  };
}
const initial = { quantity: 350, unit: 'g' as const, date: day, mealType: 'lunch' as const, time: '12:00' };

test('editing amount scales saved data, not a current catalog, with unknowns retained', () => {
  const original = meal();
  const draft = createMealEditDraft(original);
  const changed = editLoggedMeal(original, draft, { ...initial, quantity: 175 })!;
  assert.equal(changed.id, original.id);
  assert.equal(changed.photoId, PHOTO);
  assert.equal(changed.loggedAt, original.loggedAt);
  assert.equal(changed.portion.servingDescription, '175 g');
  assert.deepEqual([changed.calories, changed.protein, changed.nutritionSnapshot.carbs, changed.fat, changed.nutritionSnapshot.fiber, changed.nutritionSnapshot.sodium], [300, 12, null, 10, 2, 600]);
  assert.equal(changed.nutritionSnapshot.micronutrients!.otherNutrients[0].amount, 2);
  assert.equal(changed.nutritionSnapshot.calorieSource, 'database');
  assert.deepEqual(changed.editedAfterLogging, ['portion'], 'ordinary portion scaling does not claim manual overrides of the source');
  assert.equal(original.calories, 600);
  assert.equal(previewMealEdit(original, draft, { ...initial, quantity: 0.175, unit: 'kg' }).preview?.nutrition.calories, 300);
  // No hidden rounding or loss on a metadata-only edit.
  const same = editLoggedMeal(original, draft, { ...initial, date: otherDay })!;
  assert.deepEqual(same.nutritionSnapshot, original.nutritionSnapshot);
});

test('count and serving conversions use known mappings only; shared table retains original lineage', () => {
  const original = meal({ portion: { foodId: 'food-rice', quantity: 2, unit: 'piece', baseAmount: 84, baseUnit: 'g', servingDescription: '2 piece (84 g)' } });
  const draft = createMealEditDraft(original);
  assert.equal(foodForMealEdit(original).nutritionBasis.amount, 84);
  assert.equal(previewMealEdit(original, draft, { ...initial, quantity: 1, unit: 'piece' }).preview?.nutrition.calories, 300);
  assert.ok(previewMealEdit(original, draft, { ...initial, quantity: 1, unit: 'bowl' }).error);
  const serving = meal({ portion: { foodId: 'food-rice', quantity: 1, unit: 'serving', baseAmount: 100, baseUnit: 'g', servingDescription: 'One serving (100 g)' } });
  const half = editLoggedMeal(serving, createMealEditDraft(serving), { ...initial, quantity: 0.5, unit: 'serving' })!;
  assert.deepEqual([half.portion.baseAmount, half.portion.baseUnit, half.calories], [50, 'g', 300]);
  const share = meal({ foodSource: 'shared_table', sharedTableRef: { tableId: 'table', fraction: 0.5 },
    portion: { foodId: 'dish', quantity: 1, unit: 'serving', baseAmount: 0.5, baseUnit: 'serving', servingDescription: 'half dish' } });
  const edited = editLoggedMeal(share, createMealEditDraft(share), { ...initial, quantity: 0.5, unit: 'serving' })!;
  assert.equal(edited.portion.baseAmount, 0.25);
  assert.equal(edited.calories, 300);
  assert.deepEqual(edited.sharedTableRef, share.sharedTableRef);
});

test('manual edits distinguish zero and unknown and preserve original scan provenance', () => {
  const original = meal({ foodSource: 'ai_estimate', scanAnalysis: scan });
  const draft = createMealEditDraft(original);
  draft.name = 'Rice and chicken';
  draft.overrides = { calories: '450', protein: '', carbs: '0', fat: '9' };
  const changed = editLoggedMeal(original, draft, { ...initial, quantity: 175 })!;
  assert.equal(changed.foodSource, 'ai_estimate');
  assert.equal(changed.name, changed.foodName);
  assert.deepEqual([changed.calories, changed.nutritionSnapshot.protein, changed.nutritionSnapshot.carbs, changed.fat], [450, null, 0, 9]);
  assert.equal(changed.nutritionSnapshot.calorieSource, 'manual');
  assert.deepEqual(changed.scanAnalysis!.originalNutrition, scan.originalNutrition);
  assert.equal(changed.scanAnalysis!.originalFoodName, scan.originalFoodName);
  assert.deepEqual(changed.scanAnalysis!.editedFields, scan.editedFields);
  assert.equal(changed.scanAnalysis!.reviewedCookingFatGrams, null, 'manual total-fat correction no longer implies a known cooking-fat split');
  assert.ok(changed.editedAfterLogging?.includes('portion'));
  assert.ok(changed.editedAfterLogging?.includes('calories'));
  const scaled = editLoggedMeal(original, createMealEditDraft(original), { ...initial, quantity: 175 })!;
  assert.equal(scaled.scanAnalysis!.reviewedCookingFatGrams, 5);
});

test('invalid inputs cannot write and demos cannot be edited', () => {
  const original = meal();
  const draft = createMealEditDraft(original);
  for (const value of ['-1', 'abc', '1e309', '25000']) {
    draft.overrides.calories = value;
    assert.equal(editLoggedMeal(original, draft, initial), null);
  }
  draft.overrides = {};
  assert.equal(editLoggedMeal(original, draft, { ...initial, quantity: Infinity }), null);
  assert.equal(editLoggedMeal(original, draft, { ...initial, date: '2026-02-30' }), null);
  assert.equal(editLoggedMeal(original, draft, { ...initial, time: '25:00' }), null);
  assert.equal(editLoggedMeal(meal({ foodSource: 'demo' }), draft, initial), null);
  assert.equal(editLoggedMeal(original, draft, initial), original);
});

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
beforeEach(() => {
  if (!app) return;
  try { app.disposeStore(); } catch { /* First test. */ }
  vault.privateStorage.setItem(APP_DATA, JSON.stringify({ schemaVersion: 9, meals: [meal({ foodSource: 'ai_estimate', scanAnalysis: scan })], onboardingState: { status: 'completed', currentStep: 6 },
    mealCheckIns: { 'meal-one': { mealId: 'meal-one', date: day, checkedAt: '2026-12-26T04:00:00Z', fullness: 3, energy: 2 } } }));
  app.initializeStore();
});
after(() => { app?.disposeStore(); });

test('store replaces only one meal, updates moved date and check-in, and persists after reopen', async () => {
  let store = app.store;
  store.selectDate(day);
  const before = store.getState().meals[0]!;
  store.openMealDetail(before.id);
  assert.equal(store.openMealEdit(before.id), true);
  assert.equal(store.getState().activePortionQuantity, 350);
  assert.equal(store.getState().activePortionDate, day);
  assert.equal(store.getState().mealEditDraft!.name, mealLabel(before, before.name));
  store.setPortionQuantity(175);
  store.setPortionDate(otherDay);
  store.setPortionMealType('dinner');
  store.setPortionTime('18:45');
  store.setMealEditField('name', 'Corrected record');
  store.setMealEditField('carbs', '0');
  assert.equal(store.addSelectedFoodToDiary(), null, 'add action cannot create a duplicate during an edit');
  assert.equal(store.saveMealEdit(), true);
  assert.equal(store.saveMealEdit(), false, 'a second save cannot add anything');
  assert.equal(store.getState().meals.length, 1);
  assert.equal(store.getState().currentScreen, 'diary');
  assert.equal(store.getState().selectedDate, otherDay);
  assert.equal(store.getConsumedCalories(day), 0);
  assert.equal(store.getConsumedCalories(otherDay), 300);
  assert.deepEqual(store.getState().mealCheckIns[before.id], { ...{ mealId: before.id, date: otherDay, checkedAt: '2026-12-26T04:00:00Z', fullness: 3, energy: 2 } });
  assert.equal(store.getState().meals[0]!.photoId, PHOTO);
  assert.deepEqual(store.getState().meals[0]!.scanAnalysis!.originalNutrition, scan.originalNutrition);
  app.disposeStore();
  await vault.lockPrivateStorage();
  await vault.unlockPrivateVault(PIN);
  app.initializeStore();
  store = app.store;
  const after = store.getState().meals[0]!;
  assert.equal(after.id, before.id);
  assert.equal(after.name, 'Corrected record');
  assert.equal(after.nutritionSnapshot.carbs, 0);
  assert.equal(after.mealType, 'dinner');
  assert.equal(after.time, '18:45');
  assert.equal(after.photoId, PHOTO);
  assert.deepEqual(after.scanAnalysis!.originalNutrition, scan.originalNutrition);
  assert.ok(after.editedAfterLogging?.includes('date'));
  assert.equal(store.getState().mealCheckIns[before.id]!.date, otherDay);
});

test('cancelling leaves the previous meal alone; both looks and languages show edit action and prefilled controls', async () => {
  const { renderMealDetailModal } = await import('../src/components/Modals/MealDetailModal.ts');
  const { renderSetPortionModal } = await import('../src/components/Modals/SetPortionModal.ts');
  const store = app.store;
  try {
    for (const look of ['plate', 'classic'] as const) for (const language of ['en', 'th'] as const) {
      setLanguage(language); applyLook(look);
      const before = structuredClone(store.getState().meals[0]);
      store.openMealDetail('meal-one');
      const detail = renderMealDetailModal();
      assert.match(detail, /id="meal-detail-edit"/);
      assert.match(detail, language === 'th' ? /aria-label="แก้ไขมื้ออาหาร"/ : /aria-label="Edit Meal"/);
      assert.equal(store.openMealEdit('meal-one'), true);
      const edit = renderSetPortionModal();
      assert.match(edit, /id="meal-edit-name"[\s\S]*?value="Rice"/);
      assert.match(edit, /id="set-portion-qty-input"[\s\S]*?value="350"/);
      assert.match(edit, /id="meal-edit-calories"[\s\S]*?value="600"/);
      assert.match(edit, /id="meal-edit-carbs"[\s\S]*?value=""/);
      assert.match(edit, /window.saveMealEdit\(\)/);
      assert.doesNotMatch(edit, /window.confirmAddPortionToDiary/);
      store.setMealEditField('name', '<unsafe>');
      assert.match(renderSetPortionModal(), /&lt;unsafe&gt;/);
      store.setPortionQuantity(0);
      assert.match(renderSetPortionModal(), /id="set-portion-submit-btn"[\s\S]*?disabled/);
      store.closeSetPortion();
      assert.equal(store.getState().mealEditDraft, null);
      assert.deepEqual(store.getState().meals[0], before);
      assert.equal(store.getState().selectedMealDetailId, 'meal-one');
    }
  } finally { applyLook(null); setLanguage('en'); }
});
