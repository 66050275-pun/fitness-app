import { tr } from '../i18n/index.ts';
import { portionLabel } from '../i18n/foodLabels.ts';
import type { FoodDefinition, MealItem } from '../types/index.ts';
import { offProductIds } from './offProductIds.ts';
import { getUnitDimension } from './portionCalculations.ts';

/** For logging a meal again when its food is gone from My Foods. The nutrition is that of the whole meal, so the amount of the
 * meal is the basis: with "2 piece" of 84 g, 3 pieces are 126 g. */
export function foodFromMeal(meal: MealItem): FoodDefinition {
  const { portion, foodId, foodSource } = meal;
  const { quantity, unit } = portion;
  const baseUnit = unit === 'g' || unit === 'ml' ? unit : portion.baseAmount > 0 ? portion.baseUnit : 'serving';
  // A portion that says nothing about grams or ml is its own basis.
  const baseAmount = baseUnit === unit || baseUnit === 'serving' ? quantity : portion.baseAmount;
  const [productId] = offProductIds([foodId]) ?? [];
  const description = portion.servingDescription || tr('1 serving');
  return {
    id: foodId || `legacy-${meal.id}`,
    name: meal.name,
    category: meal.category,
    source: foodSource === 'built_in' || foodSource === 'database' || foodSource === 'demo' ? foodSource : 'custom',
    ...(meal.icon ? { icon: meal.icon } : {}),
    ...(productId ? { dataProvenance: { provider: 'open_food_facts', license: 'ODbL-1.0', modifiedLocally: foodSource === 'custom',
      url: `https://world.openfoodfacts.org/product/${productId.slice('off_'.length)}` } } : {}),
    nutritionBasis: { amount: baseAmount, unit: baseUnit, ...(baseUnit === 'serving' ? { servingDescription: description } : {}) },
    nutrition: { ...meal.nutritionSnapshot, micronutrients: meal.nutritionSnapshot.micronutrients ?? meal.micronutrients },
    portionOptions: [{
      id: `opt-${meal.id}`, label: productId ? description : portionLabel(portion), unit, dimension: getUnitDimension(unit),
      quantity, equivalentBaseAmount: baseAmount, equivalentBaseUnit: baseUnit
    }],
    createdAt: meal.loggedAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}
