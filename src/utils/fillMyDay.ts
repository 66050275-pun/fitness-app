/**
 * "Fill my day": which foods the user already eats fit what is left of today's targets. Local and rule-based;
 * `now` is passed in, so the same input always gives the same answer.
 */
import type {
  FoodDefinition, FoodUnit, MealItem, MealPrepBatch, NutritionGoals, NutritionValues, RecentFoodEntry,
} from '../types/index.ts';
import { boxNutrition, nextOpenBox } from './mealPrep.ts';
import { calculatePortionMultiplier, formatPortionLabel, scaleNutritionForPortion } from './portionCalculations.ts';
import { formatLocalDateKey } from './dateUtils.ts';

export interface FillRoom { kcal: number | null; protein: number | null; fat: number | null }
export type FillSource = 'meal_prep' | 'recent' | 'catalog';

export interface FillSuggestion {
  key: string;
  source: FillSource;
  foodId?: string;
  batchId?: string;
  boxIndex?: number;
  name: string;
  /** Of the last portion (recent), of one serving (catalog), or 1 box. */
  multiplier: number;
  /** The amount to prefill in the portion sheet. A meal prep box has none. */
  quantity?: number;
  unit?: FoodUnit;
  portionLabel: string;
  nutrition: NutritionValues;
  after: { kcal: number; protein: number | null };
  reasonKey: string;
}

export interface FillInput {
  room: FillRoom;
  recentFoods: readonly RecentFoodEntry[];
  /** The definitions behind the recent foods, and the built-in catalog. */
  foods: readonly FoodDefinition[];
  mealPrepBatches: readonly MealPrepBatch[];
  meals: readonly MealItem[];
  dateKey: string;
  now: Date;
  limit: number;
}

export const MIN_ROOM_KCAL = 150;
const MIN_PORTION_KCAL = 80;
const RECENT_DAYS = 30;
const RECENT_MULTIPLIERS = [1, 0.5, 1.5, 2];
const CATALOG_MULTIPLIERS = [1, 2];
const SOURCE_ORDER: Record<FillSource, number> = { meal_prep: 0, recent: 1, catalog: 2 };

const known = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value);
const round = (value: number) => Math.round(value * 100) / 100;

/** A target minus what was eaten. A part with an unknown value or no target stays unknown, never zero. */
export function roomLeft(
  goals: Pick<NutritionGoals, 'calorieTarget' | 'proteinTarget'> & { fatTarget?: number | null },
  totals: { calories: number | null; protein: number | null; fat: number | null },
  burnedKcal: number,
): FillRoom {
  const left = (target: number | null | undefined, eaten: number | null, extra = 0) =>
    known(target) && target > 0 && known(eaten) ? round(target + extra - eaten) : null;
  return {
    kcal: left(goals.calorieTarget, totals.calories, known(burnedKcal) ? burnedKcal : 0),
    protein: left(goals.proteinTarget, totals.protein),
    fat: left(goals.fatTarget, totals.fat),
  };
}

type Scored = { suggestion: FillSuggestion; score: number; useCount: number };

export function suggestFill(input: FillInput): FillSuggestion[] {
  const { room, meals, dateKey, now, limit } = input;
  const roomKcal = room.kcal;
  if (!known(roomKcal) || roomKcal < MIN_ROOM_KCAL || limit <= 0 || dateKey !== formatLocalDateKey(now)) return [];
  const today = meals.filter(meal => meal.date === dateKey);
  if (today.length === 0) return [];

  const proteinGap = Math.max(room.protein ?? 0, 10);
  const loggedToday = new Map<string, number>();
  for (const meal of today) if (meal.foodId) loggedToday.set(meal.foodId, (loggedToday.get(meal.foodId) ?? 0) + 1);

  /** The candidate with its score, or null when it does not fit. */
  const score = (
    base: Omit<FillSuggestion, 'after' | 'reasonKey'>, useCount: number,
  ): Scored | null => {
    const { calories, protein, fat } = base.nutrition;
    if (!known(calories) || !known(protein)) return null;
    if (calories < MIN_PORTION_KCAL || calories > roomKcal * 1.05) return null;
    if (room.fat !== null && known(fat) && fat > room.fat + 10) return null;
    const value = room.protein === null ? calories / roomKcal
      : 0.6 * Math.min(protein, proteinGap) / proteinGap + 0.4 * calories / roomKcal;
    const reasonKey = base.source === 'meal_prep' ? 'Uses a box you already cooked'
      : room.protein !== null && room.protein > 0 && protein >= proteinGap * 0.5 ? 'High in protein for what is left'
      : useCount >= 2 ? 'You eat this often'
      : base.source === 'recent' ? 'You logged this recently' : 'Fits what is left today';
    return {
      score: value, useCount,
      suggestion: {
        ...base, reasonKey,
        after: { kcal: round(roomKcal - calories), protein: room.protein === null ? null : round(room.protein - protein) },
      },
    };
  };
  const rank = (a: Scored, b: Scored) => Math.abs(b.score - a.score) > 1e-9 ? b.score - a.score
    : SOURCE_ORDER[a.suggestion.source] - SOURCE_ORDER[b.suggestion.source] || b.useCount - a.useCount
      || a.suggestion.name.localeCompare(b.suggestion.name) || a.suggestion.key.localeCompare(b.suggestion.key);
  /** One portion for each food or batch, the best scoring, best first. */
  const best = (candidates: (Scored | null)[]): Scored[] => {
    const seen = new Set<string>();
    return candidates.filter((item): item is Scored => item !== null).sort(rank)
      .filter(item => !seen.has(item.suggestion.key) && !!seen.add(item.suggestion.key));
  };
  const skipped = (food: FoodDefinition) => food.source === 'demo' || (loggedToday.get(food.id) ?? 0) > 2;

  const portion = (
    source: FillSource, food: FoodDefinition, quantity: number, unit: FoodUnit, multiplier: number, useCount: number,
  ): Scored | null => {
    const scale = calculatePortionMultiplier(quantity, unit, food);
    if (scale === null) return null;
    return score({
      key: `food:${food.id}`, source, foodId: food.id, name: food.name, multiplier, quantity, unit,
      portionLabel: formatPortionLabel(quantity, unit), nutrition: scaleNutritionForPortion(food.nutrition, scale),
    }, useCount);
  };

  const own: (Scored | null)[] = [];
  for (const batch of input.mealPrepBatches) {
    const boxIndex = batch.archived ? null : nextOpenBox(batch);
    if (boxIndex === null) continue;
    own.push(score({
      key: `prep:${batch.id}`, source: 'meal_prep', batchId: batch.id, boxIndex, name: batch.name, multiplier: 1,
      portionLabel: `Box ${boxIndex + 1} of ${batch.shares.length}`, nutrition: boxNutrition(batch, boxIndex),
    }, 0));
  }
  const foodsById = new Map(input.foods.map(food => [food.id, food]));
  const recentIds = new Set<string>();
  const since = now.getTime() - RECENT_DAYS * 86_400_000;
  for (const entry of input.recentFoods) {
    const food = foodsById.get(entry.foodId);
    if (!food || skipped(food) || !(Date.parse(entry.lastUsedAt) >= since)) continue;
    recentIds.add(food.id);
    for (const times of RECENT_MULTIPLIERS) {
      own.push(portion('recent', food, round(entry.lastPortion.quantity * times), entry.lastPortion.unit, times, entry.useCount));
    }
  }

  const picked = best(own).slice(0, limit);
  if (picked.length < limit) {
    const catalog: (Scored | null)[] = [];
    for (const food of input.foods) {
      if (food.source !== 'built_in' || recentIds.has(food.id) || skipped(food)) continue;
      // One serving is the food's first portion, which is the app's default.
      const serving = food.portionOptions[0];
      if (!serving) continue;
      for (const times of CATALOG_MULTIPLIERS) {
        catalog.push(portion('catalog', food, round(serving.quantity * times), serving.unit, times, 0));
      }
    }
    picked.push(...best(catalog).slice(0, limit - picked.length));
  }
  return picked.map(item => item.suggestion);
}
