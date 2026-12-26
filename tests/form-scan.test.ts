import test from 'node:test';
import assert from 'node:assert/strict';
import './support/app-modules.ts';
import { fillFields, formNutrition, isStillScanned, scanFill } from '../src/services/formScan.ts';
import { cleanSharedDish } from '../src/services/sharedTableDraft.ts';
import { sanitizeMealPrepBatches } from '../src/services/mealPrepBatches.ts';
import { mealCalorieMath } from '../src/utils/mealNutritionDisplay.ts';
import type { MealItem, ScannedFood } from '../src/types/index.ts';

const nutrient = (key: string, amount: number | null, unit: string) => ({ key, name: key, amount, unit, dailyValuePercent: null, confidence: 0.5, source: 'ai_estimate' });
const FOOD = { name: 'Pad kra pao with a very long name', subtitle: 'One plate with rice and an egg on top', calories: 612.4, protein: 31, carbs: null, fat: 28,
  micronutrients: { vitamins: [], minerals: [nutrient('sodium', 1330, 'mg')], otherNutrients: [nutrient('fiber', 4.2, 'g'), nutrient('sugar', null, 'g')] } } as unknown as ScannedFood;
const LIMITS = { name: 12, amountLabel: 9 };
const EMPTY = { name: '', amountLabel: '', calories: '', protein: '', carbs: '', fat: '' };

test('a scan fills in empty fields, and an unknown number leaves its field empty', () => {
  const fill = scanFill(FOOD, 'photo-1', LIMITS);
  assert.deepEqual(fillFields(EMPTY, fill), { name: 'Pad kra pao', amountLabel: 'One plate', calories: '612.4', protein: '31', carbs: '', fat: '28' });
  assert.deepEqual([fill.nutrition.carbs, fill.nutrition.sodium, fill.nutrition.fiber, fill.nutrition.sugar, fill.nutrition.calorieSource], [null, 1330, 4.2, null, 'ai_estimate']);
});

test('what the user typed stays, and what an earlier scan has written makes room', () => {
  const first = scanFill(FOOD, 'photo-1', LIMITS), typed = { ...fillFields(EMPTY, first), protein: '40' };
  const second = scanFill({ ...FOOD, name: 'Curry', protein: 12, calories: 480 }, 'photo-2', LIMITS), next = fillFields(typed, second, first);
  assert.deepEqual([next.name, next.calories, next.protein], ['Curry', '480', '40']);
  assert.equal(isStillScanned(next, second), false, 'one of the four numbers is the user’s');
});

test('fiber, sugar and sodium are saved only with the numbers they came with', () => {
  const fill = scanFill(FOOD, 'photo-1', LIMITS), typed = fillFields(EMPTY, fill);
  assert.deepEqual(formNutrition(typed, fill), fill.nutrition);
  assert.deepEqual(formNutrition({ ...typed, calories: '500' }, fill), { calories: 500, protein: 31, carbs: null, fat: 28 });
  assert.deepEqual(formNutrition(EMPTY, undefined), { calories: null, protein: null, carbs: null, fat: null });
  assert.equal(isStillScanned(EMPTY, scanFill({ ...FOOD, calories: null, protein: null, fat: null }, 'photo-1', LIMITS)), false, 'nothing is known, so nothing is an estimate');
});

test('a saved dish and a saved ingredient still say that they are an estimate', () => {
  const { nutrition } = scanFill(FOOD, 'photo-1', LIMITS);
  const dish = cleanSharedDish({ id: 'a', name: 'Curry', amountLabel: '', totalNutrition: nutrition, choice: { kind: 'equal' } })!;
  assert.equal(dish.totalNutrition.calorieSource, 'ai_estimate');
  const [batch] = sanitizeMealPrepBatches([{ id: 'b', name: 'Curry', cookedOn: '2026-12-20', shares: [1], loggedMealIds: [null], archived: false, ingredients: [{ id: 'i', name: 'Curry', amountLabel: '', nutrition }, { id: 'j', name: 'Rice', amountLabel: '', nutrition: { ...nutrition, calorieSource: 'typed' } }] }]);
  assert.deepEqual(batch!.ingredients.map(item => item.nutrition.calorieSource), ['ai_estimate', undefined]);
});

test('a counted food shows its sum, and one piece, a weight or an unknown value does not', () => {
  const meal = (quantity: number, unit: string, calories: number | null) => ({ calories: calories ?? 0, portion: { quantity, unit }, nutritionSnapshot: { calories, protein: 1, carbs: 1, fat: 1 } }) as unknown as MealItem;
  assert.deepEqual(mealCalorieMath(meal(2, 'piece', 560)), { each: 280, count: 2, total: 560 });
  for (const other of [meal(1, 'piece', 280), meal(350, 'g', 648), meal(2, 'piece', null)]) assert.equal(mealCalorieMath(other), null);
});
