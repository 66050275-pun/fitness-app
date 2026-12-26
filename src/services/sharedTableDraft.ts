/** Cleans shared dishes coming from forms or from the vault. */
import type { MealItem, MealType, MicronutrientProfile, NutritionValues, ShareChoice, SharedDish, SharedTableDraft } from '../types/index.ts';
import { MAX_DISH_NAME, MAX_PEOPLE, MAX_SHARED_DISHES, MIN_PEOPLE } from '../utils/sharedTable.ts';
import { isMealPhotoId } from '../utils/mealPhotoId.ts';
import { getTodayKey } from '../utils/dateUtils.ts';

export { MAX_SHARED_DISHES };
export const MAX_AMOUNT_LABEL = 30;
const MAX_DRAFT_AGE_MS = 2 * 86_400_000;
const MEAL_TYPES: readonly MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];

const record = (raw: unknown): Record<string, unknown> => raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};

function text(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return '';
  return [...raw.replace(/\p{Cc}/gu, '').trim()].slice(0, max).join('').trim();
}

function isDateKey(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const date = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(raw);
}

const amount = (raw: unknown): number | null => typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;

export function clampPeople(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.min(MAX_PEOPLE, Math.max(MIN_PEOPLE, Math.round(raw))) : MIN_PEOPLE;
}

export function cleanShareChoice(raw: unknown): ShareChoice {
  const { kind, value } = record(raw);
  if (kind === 'none') return { kind };
  if (kind === 'fraction' && (value === 0.25 || value === 0.3333 || value === 0.5 || value === 1)) return { kind, value };
  if (kind === 'percent' && typeof value === 'number' && Number.isFinite(value)) {
    return { kind, value: Math.min(100, Math.max(5, Math.round(value / 5) * 5)) };
  }
  return { kind: 'equal' };
}

function cleanNutrition(raw: unknown): NutritionValues {
  const value = record(raw);
  return {
    calories: amount(value.calories), protein: amount(value.protein), carbs: amount(value.carbs), fat: amount(value.fat),
    fiber: amount(value.fiber), sugar: amount(value.sugar), sodium: amount(value.sodium),
    // Only what the forms say on the screen: the numbers come from a photo.
    ...(value.calorieSource === 'ai_estimate' ? { calorieSource: 'ai_estimate' as const } : {}),
  };
}

function cleanMicronutrients(raw: unknown): MicronutrientProfile | undefined {
  const value = record(raw);
  return Array.isArray(value.vitamins) && Array.isArray(value.minerals) && Array.isArray(value.otherNutrients)
    ? value as unknown as MicronutrientProfile : undefined;
}

/** Null when the dish has no usable name. */
export function cleanSharedDish(raw: unknown): SharedDish | null {
  const dish = record(raw);
  const name = text(dish.name, MAX_DISH_NAME);
  if (!name || typeof dish.id !== 'string' || !dish.id) return null;
  return {
    id: dish.id,
    foodId: typeof dish.foodId === 'string' ? dish.foodId : undefined,
    name,
    amountLabel: text(dish.amountLabel, MAX_AMOUNT_LABEL),
    totalNutrition: cleanNutrition(dish.totalNutrition),
    micronutrients: cleanMicronutrients(dish.micronutrients),
    choice: cleanShareChoice(dish.choice),
    photoId: isMealPhotoId(dish.photoId) ? dish.photoId : undefined,
  };
}

/** Null for nothing to resume: no usable dish, or last touched more than 2 days ago. */
export function sanitizeSharedTableDraft(raw: unknown, now = Date.now()): SharedTableDraft | null {
  const table = record(raw);
  const touched = typeof table.updatedAt === 'string' ? Date.parse(table.updatedAt) : Number.NaN;
  if (typeof table.id !== 'string' || !table.id || !Number.isFinite(touched) || now - touched > MAX_DRAFT_AGE_MS) return null;
  const dishes = (Array.isArray(table.dishes) ? table.dishes : [])
    .flatMap(candidate => cleanSharedDish(candidate) ?? []).slice(0, MAX_SHARED_DISHES);
  if (!dishes.length) return null;
  return {
    id: table.id,
    people: clampPeople(table.people),
    mealType: MEAL_TYPES.includes(table.mealType as MealType) ? table.mealType as MealType : 'lunch',
    date: isDateKey(table.date) ? table.date : getTodayKey(),
    dishes,
    updatedAt: table.updatedAt as string,
  };
}

export function sanitizeSharedTableRef(raw: unknown): MealItem['sharedTableRef'] {
  const { tableId, fraction, amountLabel } = record(raw);
  if (typeof tableId !== 'string' || !tableId || typeof fraction !== 'number' || !(fraction > 0 && fraction <= 1)) return undefined;
  const label = text(amountLabel, MAX_AMOUNT_LABEL);
  return { tableId, fraction, ...(label ? { amountLabel: label } : {}) };
}
