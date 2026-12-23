/** Portions of a food-library meal. The library stores one weighed serving, so any other amount is plain proportion. */
import { tr } from '../i18n/index.ts';
import type { FoodScanReview, MicronutrientProfile, NutrientValue, PortionCorrections, ScannedFood } from '../types/index.ts';
import { isLibraryMeal } from '../services/aiFoodAnalysisAdapter.ts';
import { createScanReview, inputNumber, readReviewNumber } from '../services/foodScanService.ts';
import { calculateDailyValuePercent } from './nutrientCalculations.ts';
import { formatDisplayNumber } from './safeNumbers.ts';

export const PORTION_STEPS = [0.5, 1, 1.5, 2] as const;
const MIN_GRAMS = 1;
const MAX_GRAMS = 10_000;
const PORTION_FIELDS = ['calories', 'protein', 'carbs', 'fat', 'cookingFatGrams', 'cookingFatInput'] as const;

const known = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value);
const rows = (profile: MicronutrientProfile | undefined): NutrientValue[] =>
  profile ? [...profile.vitamins, ...profile.minerals, ...profile.otherNutrients] : [];

/** Weight of the serving the library knows, or null when this meal cannot be scaled. */
export function portionBasis(meal: ScannedFood | null | undefined): number | null {
  return meal && isLibraryMeal(meal) && known(meal.servingWeightGrams) && meal.servingWeightGrams > 0 ? meal.servingWeightGrams : null;
}

/** Largest portion whose values the review form and the diary still accept. */
export function maxPortionGrams(meal: ScannedFood): number {
  const basis = portionBasis(meal);
  if (basis === null) return 0;
  const cooking = meal.cookingFat;
  const limits: [number | null | undefined, number][] = [
    [meal.calories, 20_000], [meal.protein, 2000], [meal.carbs, 2000], [meal.fat, 2000],
    [cooking?.estimatedGrams, 2000], [cooking?.rangeMinGrams, 2000], [cooking?.rangeMaxGrams, 2000],
    ...rows(meal.micronutrients).map((row): [number | null, number] => [row.amount, 1_000_000]),
  ];
  const limit = limits.reduce((lowest, [value, maximum]) => known(value) && value > 0 ? Math.min(lowest, basis * maximum / value) : lowest, MAX_GRAMS);
  return Math.max(basis, Math.floor(limit));
}

function isUsablePortion(meal: ScannedFood, grams: number): boolean {
  return grams === portionBasis(meal) || (grams >= MIN_GRAMS && grams <= maxPortionGrams(meal));
}

/** Grams for one of the PORTION_STEPS, or null when that much is outside the accepted range. */
export function portionStepGrams(meal: ScannedFood | null | undefined, step: number): number | null {
  const basis = portionBasis(meal);
  if (!meal || basis === null) return null;
  const grams = step === 1 ? basis : Math.round(basis * step * 100) / 100;
  return isUsablePortion(meal, grams) ? grams : null;
}

/** Reads the grams field; null while the text is not a usable portion. */
export function readPortionGrams(meal: ScannedFood, text: string): number | null {
  if (!/^\d+(?:\.\d*)?$/.test(text.trim())) return null;
  const grams = Math.round(Number(text.trim()) * 100) / 100;
  return isUsablePortion(meal, grams) ? grams : null;
}

/** Always pass the meal as the library sent it: scaling a scaled meal would add up the rounding. */
export function scaleLibraryMeal(meal: ScannedFood, grams: number): ScannedFood | null {
  const basis = portionBasis(meal);
  if (basis === null || !Number.isFinite(grams) || !isUsablePortion(meal, grams)) return null;
  if (grams === basis) return meal;
  const ratio = grams / basis;
  const amount = (value: number | null) => value === null ? null : Math.round(value * ratio * 100) / 100;
  // Significant digits, because trace nutrients would vanish with two decimals.
  const nutrient = (row: NutrientValue): NutrientValue => {
    const scaled = row.amount === null ? null : Number((row.amount * ratio).toPrecision(6));
    return { ...row, amount: scaled, dailyValuePercent: calculateDailyValuePercent(scaled, row.unit, row.key) };
  };
  // Two decimals would describe a very small portion as "0×".
  const times = ratio < 0.1 ? formatDisplayNumber(Number(ratio.toPrecision(2)), 6) : formatDisplayNumber(ratio);
  return { ...meal, servingWeightGrams: grams,
    subtitle: tr('{0} g ({1}× of {2})', formatDisplayNumber(grams), times, meal.subtitle).slice(0, 300),
    calories: amount(meal.calories), protein: amount(meal.protein), carbs: amount(meal.carbs), fat: amount(meal.fat),
    cookingFat: meal.cookingFat && { ...meal.cookingFat, estimatedGrams: amount(meal.cookingFat.estimatedGrams),
      rangeMinGrams: amount(meal.cookingFat.rangeMinGrams), rangeMaxGrams: amount(meal.cookingFat.rangeMaxGrams) },
    micronutrients: meal.micronutrients && { ...meal.micronutrients, vitamins: meal.micronutrients.vitamins.map(nutrient),
      minerals: meal.micronutrients.minerals.map(nutrient), otherNutrients: meal.micronutrients.otherNutrients.map(nutrient) } };
}

/**
 * The form's numbers when the portion changes from one scaled meal to another. A number the user corrected is not
 * replaced by the library's: it changes in proportion as well, and a field the user emptied stays empty.
 */
export function rescaleReview(review: FoodScanReview, basis: number, from: ScannedFood, to: ScannedFood,
  corrections: PortionCorrections = {}): { values: Partial<FoodScanReview>; corrections: PortionCorrections } {
  const values: Partial<FoodScanReview> = {}, kept: PortionCorrections = {};
  if (from.servingWeightGrams === to.servingWeightGrams) return { values, corrections };
  const before = createScanReview(from), after = createScanReview(to);
  const ratio = (food: ScannedFood) => food.servingWeightGrams! / basis;
  const text = (correction: number | null, food: ScannedFood) =>
    inputNumber(correction === null ? null : Math.round(correction * ratio(food) * 100) / 100);
  for (const field of PORTION_FIELDS) {
    let correction = corrections[field];
    // Any text except the one written here for the last portion is new typing.
    if (correction === undefined || text(correction, from) !== review[field]) {
      if (review[field] === before[field]) { values[field] = after[field]; continue; }
      let typed: number | null;
      try { typed = readReviewNumber(review[field], Infinity); } catch { continue; } // Unreadable text stays for the user to fix.
      correction = typed === null ? null : typed / ratio(from);
    }
    kept[field] = correction;
    values[field] = text(correction, to);
  }
  return { values, corrections: kept };
}
