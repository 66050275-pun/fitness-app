/** "Same as before": the same meal of earlier days as whole sets, and the copy that is logged. No store, no DOM. */
import type { MealItem, MealType } from '../types/index.ts';
import { addDays, formatLocalDateKey, parseLocalDateKey } from './dateUtils.ts';
import { getMealNutrientForDisplay } from './mealNutritionDisplay.ts';

export interface RepeatSet {
  /** "YYYY-MM-DD:mealType" */
  key: string;
  sourceDate: string;
  mealType: MealType;
  /** In the order they were logged. */
  items: MealItem[];
  totals: { calories: number | null; protein: number | null };
  /** On how many of the days this same set was eaten. */
  count: number;
}

const MAX_SETS = 5;

/** A total is only known when every part of it is. */
export function repeatTotal(items: readonly MealItem[], nutrient: 'calories' | 'protein'): number | null {
  let sum = 0;
  for (const item of items) {
    const value = getMealNutrientForDisplay(item, nutrient);
    if (value === null) return null;
    sum += value;
  }
  return sum;
}

const signature = (items: readonly MealItem[]) => JSON.stringify(items.map(item => item.foodId || item.name.trim().toLowerCase()).sort());

export function findRepeatableSets(meals: readonly MealItem[], targetDate: string, mealType: MealType, days = 7): RepeatSet[] {
  const target = parseLocalDateKey(targetDate);
  const found = new Map<string, RepeatSet>();
  for (let back = 1; back <= days; back += 1) {
    const sourceDate = formatLocalDateKey(addDays(target, -back));
    // The diary keeps the newest meal first.
    const items = meals.filter(meal => meal.date === sourceDate && meal.mealType === mealType && meal.foodSource !== 'demo')
      .reverse().sort((a, b) => (a.loggedAt ?? '').localeCompare(b.loggedAt ?? ''));
    if (!items.length) continue;
    const same = found.get(signature(items));
    if (same) { same.count += 1; continue; }
    found.set(signature(items), { key: `${sourceDate}:${mealType}`, sourceDate, mealType, items, count: 1,
      totals: { calories: repeatTotal(items, 'calories'), protein: repeatTotal(items, 'protein') } });
  }
  return [...found.values()].slice(0, MAX_SETS);
}

/**
 * What logMeal gets. The photo, the scan review and the box or shared dish belong to the old meal and are not copied,
 * so deleting one meal never touches the other.
 */
export function toRepeatDraft(item: MealItem, targetDate: string, mealType: MealType, now: Date) {
  const { foodId, foodName, name, portion, nutritionSnapshot, micronutrients, category, icon, hiddenFatEstimate,
    ingredients, offProductIds, calories, protein, carbs, fat, foodSource } = item;
  return structuredClone({
    date: targetDate, mealType, time: now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }),
    foodId, foodName, name, portion, nutritionSnapshot, micronutrients, category, icon, hiddenFatEstimate,
    ingredients, offProductIds, calories, protein, carbs, fat,
    foodSource: foodSource === 'meal_prep' || foodSource === 'shared_table' ? 'quick_log' as const : foodSource,
  });
}
