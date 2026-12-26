/** "My version" of a dish: the plate after some changes, and the food that is saved from it. No store and no DOM. */
import { findDishModifier, type DishModifier, type DishModifierId } from '../data/dishModifiers.ts';
import { tr } from '../i18n/index.ts';
import type { FoodDefinition, NutritionValues, RecentFoodEntry, VariantPick } from '../types/index.ts';
import { resolvePortionToBaseAmount, scaleNutritionForPortion } from './portionCalculations.ts';

export const MIN_USES = 3;
export const MAX_VARIANT_NAME = 120;
export const PERCENT = { min: 50, max: 150, step: 10 } as const;

const NUTRIENTS = ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'sodium'] as const;
type Nutrient = typeof NUTRIENTS[number];
type Plate = Record<Nutrient, number | null>;
const known = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Only a dish that is eaten often, and never a version of a version. */
export function canHaveVariant(food: FoodDefinition | undefined, recentFoods: readonly RecentFoodEntry[]): food is FoodDefinition {
  return !!food && !food.variantOf && recentFoods.some(entry => entry.foodId === food.id && entry.useCount >= MIN_USES);
}

export function cleanPercent(value: unknown): number {
  const percent = Number(value);
  if (!Number.isFinite(percent)) return 100;
  return Math.min(PERCENT.max, Math.max(PERCENT.min, Math.round(percent / PERCENT.step) * PERCENT.step));
}

/** Known add-ons, each once, with a whole count from 1 to what one plate can have. */
export function cleanPicks(raw: unknown): VariantPick[] {
  const picks: VariantPick[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const modifier = findDishModifier(item?.modifierId);
    const count = Math.min(modifier?.max ?? 0, Math.floor(Number(item?.count)));
    if (modifier && count >= 1 && !picks.some(pick => pick.modifierId === modifier.id)) picks.push({ modifierId: modifier.id, count });
  }
  return picks;
}

/** One ordinary plate of the dish in the unit of its numbers (g, ml or servings): its first portion. */
export function defaultPlateAmount(food: FoodDefinition): number {
  const first = food.portionOptions[0];
  return (first && resolvePortionToBaseAmount(first.quantity, first.unit, food)?.baseAmount) || food.nutritionBasis.amount;
}

function dishPart(base: FoodDefinition, amount: number): Plate {
  const scaled = scaleNutritionForPortion(base.nutrition, amount / base.nutritionBasis.amount);
  return Object.fromEntries(NUTRIENTS.map(key => [key, known(scaled[key]) ? scaled[key] : null])) as Plate;
}

/** How many times something can be taken away before one of its nutrients would be below zero. 0 when nothing says it is there. */
function removableUses(plate: Plate, modifier: DishModifier & { kind: 'remove' }): number {
  // Without a number for what it mainly consists of, there is no telling how much of it is in the dish.
  if (!known(plate[modifier.id === 'no_sugar' ? 'sugar' : 'carbs'])) return 0;
  return Math.min(...NUTRIENTS.flatMap(key => {
    const have = plate[key];
    const one = modifier.nutrition[key];
    // Traces of fat, fiber or sodium in the rice do not decide how much rice there is.
    return known(have) && known(one) && one > 0 && (key === 'calories' || key === 'protein' || key === 'carbs' || key === 'sugar') ? [have / one] : [];
  }));
}

/** A dish of the app's own list without rice in its name has none to leave out. Nobody knows that about a food the user made. */
function mayHaveRice(base: FoodDefinition): boolean {
  return base.source === 'custom' || [base.name, base.category ?? '', ...(base.searchAliases ?? [])].some(text => /\brice\b|ข้าว/i.test(text));
}

/** The highest count that still changes something on this plate; 0 when it cannot be used. */
export function modifierLimit(base: FoodDefinition, amount: number, id: DishModifierId): number {
  const modifier = findDishModifier(id);
  if (!modifier) return 0;
  if (modifier.kind === 'add') return modifier.max;
  const plate = dishPart(base, amount);
  if (modifier.kind === 'scale') return (plate[modifier.nutrient] ?? 0) > 0 ? modifier.max : 0;
  if (modifier.id === 'rice_less' && !mayHaveRice(base)) return 0;
  return Math.min(modifier.max, Math.ceil(removableUses(plate, modifier)));
}

/**
 * The numbers of the whole plate. `amount` is the size of the dish itself, in the unit of its nutrition basis, and what is
 * added does not shrink or grow with it. A nutrient the dish has no number for stays unknown, and nothing goes below 0.
 */
export function applyModifiers(base: FoodDefinition, amount: number, picks: readonly VariantPick[]): NutritionValues {
  const plate = dishPart(base, amount);
  const chosen = cleanPicks(picks).map(pick => ({ modifier: findDishModifier(pick.modifierId)!, count: pick.count }));
  const change = (key: Nutrient, by: number) => { const value = plate[key]; if (value !== null) plate[key] = Math.max(0, value + by); };
  const use = (nutrition: Partial<Record<Nutrient, number | null>>, times: number) => { for (const key of NUTRIENTS) change(key, (nutrition[key] ?? 0) * times); };
  // The dish itself first, so that less oil never takes fat out of an added egg.
  for (const { modifier } of chosen) if (modifier.kind === 'scale') {
    const saved = (plate[modifier.nutrient] ?? 0) * (1 - modifier.factor);
    change(modifier.nutrient, -saved);
    change('calories', -saved * modifier.kcalPerUnit);
  }
  for (const { modifier, count } of chosen) if (modifier.kind === 'remove' && modifierLimit(base, amount, modifier.id) > 0)
    use(modifier.nutrition, -Math.min(count, removableUses(plate, modifier)));
  for (const { modifier, count } of chosen) if (modifier.kind === 'add') use(modifier.nutrition, count);
  for (const key of NUTRIENTS) { const value = plate[key]; if (value !== null) plate[key] = Math.round(value * 100) / 100; }
  // Nobody knows the vitamins of what was added or left out, so they are only kept for the dish as it is.
  const micronutrients = chosen.length ? undefined : scaleNutritionForPortion(base.nutrition, amount / base.nutritionBasis.amount).micronutrients;
  return { ...plate, ...(micronutrients ? { micronutrients } : {}) };
}

export interface VariantDifference { kcal: number | null; protein: number | null; carbs: number | null; fat: number | null; sodium: number | null }

/** After minus before; null when one of the two is unknown. */
export function compareVariant(before: NutritionValues, after: NutritionValues): VariantDifference {
  const difference = (key: Nutrient) => {
    const [from, to] = [before[key], after[key]];
    return known(from) && known(to) ? Math.round((to - from) * 100) / 100 : null;
  };
  return { kcal: difference('calories'), protein: difference('protein'), carbs: difference('carbs'), fat: difference('fat'), sodium: difference('sodium') };
}

/** Widths of the two plates in percent of the room each has. The area follows calories, on one scale for both. */
export function variantPlateSizes(before: number | null, after: number | null): { before: number; after: number } {
  const usual = 76;
  if (!known(before) || !known(after) || before <= 0) return { before: usual, after: usual };
  const ratio = Math.sqrt(Math.max(0, after) / before);
  const first = Math.min(usual, 100 / Math.max(ratio, 0.01));
  return { before: Math.round(first), after: Math.round(Math.max(24, first * ratio)) };
}

/** The user's own food for the changed plate: one serving is the whole plate. */
export function buildVariantFood(base: FoodDefinition, picks: readonly VariantPick[], percent: number, name: string, now = new Date().toISOString()): FoodDefinition {
  const portion = cleanPercent(percent);
  const plate = (id: string, label: string, quantity: number) => ({ id, label, unit: 'serving' as const, dimension: 'serving' as const,
    quantity, equivalentBaseAmount: quantity, equivalentBaseUnit: 'serving' as const });
  return {
    id: `custom-food-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: name.trim().slice(0, MAX_VARIANT_NAME),
    brand: base.brand,
    category: base.category,
    source: 'custom',
    calorieSource: 'manual',
    // The numbers of an Open Food Facts product stay under its licence after a change.
    dataProvenance: base.dataProvenance?.provider === 'open_food_facts'
      ? { ...base.dataProvenance, modifiedLocally: true } : { provider: 'user_estimate', modifiedLocally: true },
    nutritionBasis: { amount: 1, unit: 'serving', servingDescription: tr('1 plate') },
    nutrition: { ...applyModifiers(base, defaultPlateAmount(base) * portion / 100, picks), calorieSource: 'manual' },
    portionOptions: [plate('plate-1', tr('1 plate'), 1), plate('plate-half', tr('½ plate'), 0.5)],
    icon: base.icon,
    searchAliases: base.searchAliases,
    variantOf: base.id,
    variantPicks: cleanPicks(picks),
    variantPercent: portion,
    createdAt: now,
    updatedAt: now,
  };
}
