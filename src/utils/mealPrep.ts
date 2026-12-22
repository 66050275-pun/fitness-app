/** Meal prep arithmetic. Pure and deterministic; it never estimates how long food keeps. */
import type { MealPrepBatch, MealPrepIngredient, NutritionValues } from '../types/index.ts';
import { scaleNutritionForPortion } from './portionCalculations.ts';

export const MAX_BOXES = 12;
export const MAX_SHARE = 10;

const NUTRIENTS = ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'sodium'] as const;

/** A nutrient is unknown in the total as soon as one ingredient does not know it: never a lower number. */
export function sumIngredients(ingredients: readonly MealPrepIngredient[]): NutritionValues {
  const total: NutritionValues = { calories: null, protein: null, carbs: null, fat: null, fiber: null, sugar: null, sodium: null };
  if (ingredients.length === 0) return total;
  for (const key of NUTRIENTS) {
    let sum: number | null = 0;
    for (const { nutrition } of ingredients) {
      const value = nutrition[key];
      sum = sum === null || typeof value !== 'number' || !Number.isFinite(value) ? null : sum + value;
    }
    total[key] = sum === null ? null : Math.round(sum * 100) / 100;
  }
  return total;
}

export function boxNutrition(batch: Pick<MealPrepBatch, 'totalNutrition' | 'shares'>, boxIndex: number): NutritionValues {
  const all = batch.shares.reduce((sum, share) => sum + share, 0);
  return scaleNutritionForPortion(batch.totalNutrition, (batch.shares[boxIndex] ?? 0) / all);
}

export function boxesLeft(batch: Pick<MealPrepBatch, 'loggedMealIds'>): number {
  return batch.loggedMealIds.filter(id => id === null).length;
}

export function nextOpenBox(batch: Pick<MealPrepBatch, 'loggedMealIds'>): number | null {
  const index = batch.loggedMealIds.indexOf(null);
  return index < 0 ? null : index;
}

export function isFinished(batch: Pick<MealPrepBatch, 'loggedMealIds'>): boolean {
  return nextOpenBox(batch) === null;
}

/** Returns a translation key describing the problem, or null when the boxes are usable. */
export function validateShares(shares: readonly number[]): string | null {
  if (shares.length < 1 || shares.length > MAX_BOXES) return 'Choose 1 to 12 boxes.';
  return shares.every(share => Number.isFinite(share) && share > 0 && share <= MAX_SHARE)
    ? null : 'Each box size must be more than 0 and at most 10.';
}
