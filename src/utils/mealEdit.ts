import type { EditableMealNutrient, FoodDefinition, FoodUnit, LoggedFoodPortion, MealEditDraft, MealEditField, MealItem, MealType, NutritionValues } from '../types/index.ts';
import { isDateKey } from '../services/mealCheckInStorage.ts';
import { mealLabel, portionLabel } from '../i18n/foodLabels.ts';
import { getMealNutrientForDisplay } from './mealNutritionDisplay.ts';
import { calculatePortionMultiplier, convertMassUnit, convertVolumeUnit, formatPortionLabel, getUnitDimension, resolvePortionToBaseAmount, scaleNutritionForPortion } from './portionCalculations.ts';

export const EDITABLE_MEAL_NUTRIENTS: readonly EditableMealNutrient[] = ['calories', 'protein', 'carbs', 'fat'];
export const MEAL_EDIT_FIELDS: readonly MealEditField[] = ['name', 'portion', 'mealType', 'date', 'time', ...EDITABLE_MEAL_NUTRIENTS];
const positive = (value: number): boolean => Number.isFinite(value) && value > 0;
export const canEditMeal = (meal: MealItem): boolean => meal.foodSource !== 'demo' && meal.scanAnalysis?.source !== 'demo'
  && !!meal.portion && typeof meal.portion.unit === 'string' && typeof meal.portion.servingDescription === 'string'
  && positive(meal.portion.quantity);
export const canChangeMealNutrition = (meal: MealItem): boolean => !meal.hiddenFatEstimate;

export function createMealEditDraft(meal: MealItem): MealEditDraft {
  const name = mealLabel(meal, meal.name);
  return { mealId: meal.id, initialName: name, name, overrides: {} };
}

/** Base edits on what was actually recorded, never today's mutable catalog or recipe.
 * For a count/portion we only know the conversion of the logged unit; an unknown gram
 * equivalent stays unknown. For shared servings, one serving is the user's original share. */
export function foodForMealEdit(meal: MealItem): FoodDefinition {
  const { portion } = meal;
  const dimension = getUnitDimension(portion.unit);
  const quantity = positive(portion.quantity) ? portion.quantity : 1;
  const unit = portion.unit;
  // Keep the same recorded base unit where a conversion is known, including a serving
  // mapped to grams or ml. Older physical-unit logs with no conversion still know their
  // own weight/volume. Never guess a density from an unrelated catalog entry.
  const hasPhysicalBase = !meal.sharedTableRef && ['g', 'ml'].includes(portion.baseUnit) && positive(portion.baseAmount);
  const baseUnit = hasPhysicalBase ? portion.baseUnit : dimension === 'mass' ? 'g' : dimension === 'volume' ? 'ml' : 'serving';
  const baseAmount = baseUnit === 'g' && dimension === 'mass' ? convertMassUnit(quantity, unit, 'g')!
    : baseUnit === 'ml' && dimension === 'volume' ? convertVolumeUnit(quantity, unit, 'ml')!
    : baseUnit !== 'serving' ? portion.baseAmount : quantity;
  const densityGramsPerMl = baseUnit === 'g' && dimension === 'volume' ? baseAmount / convertVolumeUnit(quantity, unit, 'ml')!
    : baseUnit === 'ml' && dimension === 'mass' ? convertMassUnit(quantity, unit, 'g')! / baseAmount : undefined;
  const snapshot = meal.nutritionSnapshot;
  const nutrition = {
    ...snapshot,
    ...Object.fromEntries(EDITABLE_MEAL_NUTRIENTS.map(field => [field, getMealNutrientForDisplay(meal, field)])),
    micronutrients: snapshot && Object.prototype.hasOwnProperty.call(snapshot, 'micronutrients') ? snapshot.micronutrients : meal.micronutrients
  } as NutritionValues;
  return {
    id: meal.foodId || portion.foodId, name: meal.name,
    source: meal.foodSource === 'built_in' || meal.foodSource === 'database' ? meal.foodSource : 'custom',
    category: meal.category, icon: meal.icon,
    nutritionBasis: { amount: baseAmount, unit: baseUnit },
    ...(densityGramsPerMl !== undefined && positive(densityGramsPerMl) ? { densityGramsPerMl } : {}),
    nutrition,
    portionOptions: [{ id: 'saved-portion', label: portionLabel(portion, meal.foodSource === 'built_in'),
      unit, dimension, quantity, equivalentBaseAmount: baseAmount, equivalentBaseUnit: baseUnit }],
    createdAt: meal.loggedAt, updatedAt: meal.loggedAt
  };
}

export type MealEditInputs = {
  quantity: number; unit: FoodUnit; mealType: MealType; date: string; time: string;
};
type EditPreview = { nutrition: NutritionValues; portion: LoggedFoodPortion; multiplier: number; fields: MealEditField[]; name: string };
type EditResult = { preview: EditPreview; error?: undefined } | { preview?: undefined; error: string };

const limit: Record<EditableMealNutrient, number> = { calories: 20_000, protein: 2_000, carbs: 2_000, fat: 2_000 };

/** Blanks intentionally stay unknown. The same limits as scan review apply, no exponent/Infinity or negative input. */
function readOverride(value: string, field: EditableMealNutrient): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\d+(?:\.\d+)?$/.test(trimmed) && !/^\.\d+$/.test(trimmed)) throw new Error('invalid');
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed > limit[field] || parsed < 0) throw new Error('invalid');
  return parsed;
}

export function previewMealEdit(meal: MealItem, draft: MealEditDraft, input: MealEditInputs, validateDetails = true): EditResult {
  if (!canEditMeal(meal) || draft.mealId !== meal.id) return { error: 'This meal is no longer available to edit.' };
  if (validateDetails && (!draft.name.trim() || draft.name.trim().length > 200)) return { error: 'Enter a food name of up to 200 characters.' };
  if (validateDetails && (!isDateKey(input.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time)
      || !['breakfast', 'lunch', 'dinner', 'snack'].includes(input.mealType))) return { error: 'Choose a valid meal date and time.' };

  const food = foodForMealEdit(meal);
  const samePortion = input.quantity === meal.portion.quantity && input.unit === meal.portion.unit;
  const multiplier = samePortion ? 1 : calculatePortionMultiplier(input.quantity, input.unit, food);
  if (multiplier === null || !positive(input.quantity)) return { error: 'Please enter a quantity greater than zero and a compatible unit.' };
  if (!canChangeMealNutrition(meal) && (!samePortion || Object.keys(draft.overrides).length || draft.name !== draft.initialName))
    return { error: 'Only the logging details can be changed for this cooking fat estimate.' };

  const resolved = resolvePortionToBaseAmount(input.quantity, input.unit, food);
  if (!resolved || !positive(resolved.baseAmount)) return { error: 'Please enter a quantity greater than zero and a compatible unit.' };
  const original = food.nutrition;
  const nutrition: NutritionValues = multiplier === 1 ? { ...original }
    : { ...scaleNutritionForPortion(original, multiplier), calorieSource: original.calorieSource };
  const manualFields: EditableMealNutrient[] = [];
  try {
    for (const field of EDITABLE_MEAL_NUTRIENTS) {
      const override = draft.overrides[field];
      if (override === undefined) continue;
      const value = readOverride(override, field);
      if (value !== nutrition[field]) manualFields.push(field);
      nutrition[field] = value;
    }
  } catch { return { error: 'Enter valid, non-negative nutrition values.' }; }

  // Unknown values are not zeros. Legacy values above input limits may stay as recorded on an unrelated edit,
  // but an amount change must not create unbounded/invalid data.
  const scalarKeys = [...EDITABLE_MEAL_NUTRIENTS, 'fiber', 'sugar', 'sodium'] as const;
  if (scalarKeys.some(field => nutrition[field] != null && (!Number.isFinite(nutrition[field]!) || nutrition[field]! < 0))
      || Object.values(nutrition.micronutrients ?? {}).some(group => Array.isArray(group) && group.some(item => item.amount != null && !Number.isFinite(item.amount))))
    return { error: 'Enter valid, non-negative nutrition values.' };
  if (multiplier !== 1 && EDITABLE_MEAL_NUTRIENTS.some(field => nutrition[field] !== null && nutrition[field]! > limit[field]))
    return { error: 'This portion is too large. Enter a smaller amount.' };
  if (manualFields.includes('calories')) nutrition.calorieSource = 'manual';

  const name = draft.name.trim() === draft.initialName.trim() ? meal.name : draft.name.trim();
  const portion = samePortion ? { ...meal.portion } : {
    ...meal.portion, quantity: input.quantity, unit: input.unit,
    // Shared table base = fraction of original full dish, not serving count; retain that meaning.
    baseAmount: meal.sharedTableRef ? meal.portion.baseAmount * multiplier : resolved.baseAmount,
    baseUnit: meal.sharedTableRef ? meal.portion.baseUnit : resolved.baseUnit,
    servingDescription: formatPortionLabel(input.quantity, input.unit)
  };
  if (!positive(portion.baseAmount)) return { error: 'Please enter a quantity greater than zero and a compatible unit.' };
  const fields: MealEditField[] = [
    ...(name !== meal.name ? ['name' as const] : []),
    ...(!samePortion ? ['portion' as const] : []),
    ...(input.mealType !== meal.mealType ? ['mealType' as const] : []),
    ...(input.date !== meal.date ? ['date' as const] : []),
    ...(input.time !== meal.time ? ['time' as const] : []),
    // A scaled portion is a portion edit, not an override of the source's nutrient values.
    ...manualFields,
  ];
  return { preview: { nutrition, portion, multiplier, fields, name } };
}

/** Produce one replacement record; preserve IDs, original AI estimates, photos, lineage and loggedAt.
 * No calls to the scan service, food library, or network. */
export function editLoggedMeal(meal: MealItem, draft: MealEditDraft, input: MealEditInputs): MealItem | null {
  const { preview } = previewMealEdit(meal, draft, input);
  if (!preview) return null;
  const { fields, name, nutrition, portion, multiplier } = preview;
  if (!fields.length) return meal;
  let scanAnalysis = meal.scanAnalysis;
  if (scanAnalysis) {
    const previous = scanAnalysis.reviewedCookingFatGrams;
    const scaled = previous === null ? null : multiplier === 1 ? previous : Math.round(previous * multiplier * 100) / 100;
    // If the total fat was corrected manually, the amount attributable to cooking fat is unknown.
    // Do not invent a new cooking-fat split or drop the original AI estimate.
    const expectedFat = multiplier === 1 ? getMealNutrientForDisplay(meal, 'fat') : scaleNutritionForPortion(foodForMealEdit(meal).nutrition, multiplier).fat;
    const reviewedCookingFatGrams = scaled !== null && nutrition.fat !== null && nutrition.fat === expectedFat && scaled <= nutrition.fat && scaled <= 2000 ? scaled : null;
    scanAnalysis = { ...scanAnalysis, reviewedCookingFatGrams };
  }
  const category = fields.includes('portion') && meal.category.endsWith(meal.portion.servingDescription)
    ? meal.category.slice(0, -meal.portion.servingDescription.length) + portion.servingDescription : meal.category;
  return { ...meal, date: input.date, time: input.time, mealType: input.mealType, name, foodName: name, category, portion,
    nutritionSnapshot: nutrition, calories: nutrition.calories ?? 0, protein: nutrition.protein ?? 0,
    carbs: nutrition.carbs ?? 0, fat: nutrition.fat ?? 0, micronutrients: nutrition.micronutrients,
    editedAfterLogging: MEAL_EDIT_FIELDS.filter(field => fields.includes(field) || meal.editedAfterLogging?.includes(field)), scanAnalysis };
}
