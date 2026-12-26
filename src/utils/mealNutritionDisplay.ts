import { getNutrientReference } from '../data/nutrientReferenceValues.ts';
import type { MealItem, MicronutrientProfile, NutrientValue } from '../types/index.ts';

type MealNutrient = 'calories' | 'protein' | 'carbs' | 'fat';

/** An explicitly unknown snapshot nutrient must not become a legacy zero. */
export function getMealNutrientForDisplay(meal: MealItem, nutrient: MealNutrient): number | null {
  const snapshot = meal.nutritionSnapshot;
  const value = snapshot && Object.prototype.hasOwnProperty.call(snapshot, nutrient)
    ? snapshot[nutrient]
    : meal[nutrient];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

const COUNTED_UNITS: readonly string[] = ['piece', 'slice', 'bowl', 'scoop', 'serving'];

/** "280 × 2 = 560" for a portion that is counted. From the saved total, so it is right after an edit too.
 * Nothing for one piece, for grams and millilitres, or without known calories. */
export function mealCalorieMath(meal: MealItem): { each: number; count: number; total: number } | null {
  const { quantity: count, unit } = meal.portion ?? {};
  const total = getMealNutrientForDisplay(meal, 'calories');
  if (!total || typeof count !== 'number' || !Number.isFinite(count) || count <= 0 || count === 1 || !unit || !COUNTED_UNITS.includes(unit)) return null;
  return { each: total / count, count, total };
}

/** Use the recorded portion profile; legacy data is a fallback only if absent.
 * Fiber (g) and sodium (mg) are also saved as scalar portion values by catalog
 * and label logging. Surface them when no known detailed row already exists.
 * Never sum the two representations of the same nutrient. */
export function getMealMicronutrientsForDisplay(meal: MealItem): MicronutrientProfile | undefined {
  const snapshot = meal.nutritionSnapshot;
  const profile = snapshot && Object.prototype.hasOwnProperty.call(snapshot, 'micronutrients')
    ? snapshot.micronutrients
    : meal.micronutrients;
  const additions: NutrientValue[] = [];
  const existing = [...(profile?.vitamins ?? []), ...(profile?.minerals ?? []), ...(profile?.otherNutrients ?? [])];
  for (const [key, unit] of [['fiber', 'g'], ['sodium', 'mg']] as const) {
    const amount = snapshot?.[key];
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) continue;
    if (existing.some(row => getNutrientReference(row.key)?.key === key &&
      typeof row.amount === 'number' && Number.isFinite(row.amount) && row.amount >= 0 &&
      (['g', 'mg', 'mcg'] as const).some(unit => unit === row.unit))) continue;
    const config = getNutrientReference(key)!;
    const source = meal.foodSource === 'demo' ? 'demo'
      : meal.foodSource === 'ai_estimate' || snapshot.calorieSource === 'ai_estimate' ? 'ai_estimate'
      : snapshot.calorieSource === 'nutrition_label' ? 'nutrition_label'
      : meal.foodSource === 'database' ? 'database'
      : 'manual';
    additions.push({ key, name: config.name, amount, unit, source });
  }
  if (additions.length === 0) return profile;
  // Replace any unknown detailed duplicate; preserve the original saved object.
  const keep = (row: NutrientValue) => !additions.some(item => getNutrientReference(row.key)?.key === item.key);
  return {
    ...profile,
    vitamins: (profile?.vitamins ?? []).filter(keep),
    minerals: [...(profile?.minerals ?? []).filter(keep), ...additions.filter(item => item.key === 'sodium')],
    otherNutrients: [...(profile?.otherNutrients ?? []).filter(keep), ...additions.filter(item => item.key === 'fiber')],
  };
}
