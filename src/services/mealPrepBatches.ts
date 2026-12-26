/** Cleans meal prep batches coming from forms or from the vault. */
import type { MealItem, MealPrepBatch, MealPrepIngredient, NutritionValues } from '../types/index.ts';
import { isMealPhotoId } from '../utils/mealPhotoId.ts';
import { sumIngredients, validateShares } from '../utils/mealPrep.ts';

export const MAX_MEAL_PREP_BATCHES = 30;
export const MAX_INGREDIENTS = 30;
export const MAX_MEAL_PREP_NAME = 60;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

export type MealPrepBatchInput = Pick<MealPrepBatch, 'name' | 'cookedOn' | 'ingredients' | 'shares' | 'photoId'>;

const record = (raw: unknown): Record<string, unknown> => raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};

function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return [...raw.replace(/\p{Cc}/gu, '').trim()].slice(0, MAX_MEAL_PREP_NAME).join('').trim();
}

function isDateKey(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const date = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(raw);
}

const amount = (raw: unknown): number | null => typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;

function cleanNutrition(raw: unknown): NutritionValues {
  const value = record(raw);
  return {
    calories: amount(value.calories), protein: amount(value.protein), carbs: amount(value.carbs), fat: amount(value.fat),
    fiber: amount(value.fiber), sugar: amount(value.sugar), sodium: amount(value.sodium),
    // Only what the forms say on the screen: the numbers come from a photo.
    ...(value.calorieSource === 'ai_estimate' ? { calorieSource: 'ai_estimate' as const } : {}),
  };
}

function cleanIngredients(raw: unknown): MealPrepIngredient[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((candidate, index) => {
    const item = record(candidate);
    const name = cleanName(item.name);
    if (!name) return [];
    return [{
      id: typeof item.id === 'string' && item.id ? item.id : `ingredient-${index}`,
      foodId: typeof item.foodId === 'string' ? item.foodId : undefined,
      name,
      amountLabel: cleanName(item.amountLabel),
      nutrition: cleanNutrition(item.nutrition),
    }];
  }).slice(0, MAX_INGREDIENTS);
}

export function sanitizeMealPrepBatches(raw: unknown): MealPrepBatch[] {
  if (!Array.isArray(raw)) return [];
  const now = new Date().toISOString();
  const timestamp = (value: unknown) => typeof value === 'string' && ISO_TIMESTAMP.test(value) && !Number.isNaN(Date.parse(value)) ? value : now;
  const batches = new Map<string, MealPrepBatch>();
  for (const candidate of raw) {
    const batch = record(candidate);
    const { id, cookedOn } = batch;
    const name = cleanName(batch.name);
    const ingredients = cleanIngredients(batch.ingredients);
    const shares = Array.isArray(batch.shares) ? batch.shares.map(Number) : [];
    if (typeof id !== 'string' || !id || batches.has(id) || !name || !isDateKey(cookedOn)
      || ingredients.length === 0 || validateShares(shares)) continue;
    const logged = Array.isArray(batch.loggedMealIds) ? batch.loggedMealIds : [];
    batches.set(id, {
      id, name, cookedOn, ingredients, shares,
      totalNutrition: sumIngredients(ingredients),
      loggedMealIds: shares.map((_, i) => typeof logged[i] === 'string' && logged[i] ? logged[i] as string : null),
      archived: batch.archived === true,
      photoId: isMealPhotoId(batch.photoId) ? batch.photoId : undefined,
      createdAt: timestamp(batch.createdAt), updatedAt: timestamp(batch.updatedAt),
    });
    if (batches.size === MAX_MEAL_PREP_BATCHES) break;
  }
  return [...batches.values()];
}

/** A new batch, or `current` with the input applied. Logged boxes are carried over. */
export function buildMealPrepBatch(id: string, input: MealPrepBatchInput, current?: MealPrepBatch): MealPrepBatch | null {
  const now = new Date().toISOString();
  const [batch] = sanitizeMealPrepBatches([{
    id, name: input.name, cookedOn: input.cookedOn, ingredients: input.ingredients, shares: input.shares, photoId: input.photoId,
    loggedMealIds: current?.loggedMealIds, archived: current?.archived, createdAt: current?.createdAt ?? now, updatedAt: now,
  }]);
  return batch ?? null;
}

export function sanitizeMealPrepRef(raw: unknown): MealItem['mealPrepRef'] {
  const { batchId, boxIndex } = record(raw);
  return typeof batchId === 'string' && batchId && Number.isInteger(boxIndex) && (boxIndex as number) >= 0
    ? { batchId, boxIndex: boxIndex as number } : undefined;
}
