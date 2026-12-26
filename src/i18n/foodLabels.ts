import { translatedLabel, tr } from './index.ts';
import type { FoodDefinition, FoodPortionOption, MealItem, LoggedFoodPortion } from '../types/index.ts';
function appFoodText(text: string): string {
  const translated = translatedLabel(text);
  if (translated !== text) return translated;
  if (/^\d/.test(text)) return text.replace(/\(([^)]+)\)/g, (_, description: string) => `(${translatedLabel(description)})`)
    .replace(/\b(g|kg|oz|lb|ml|l|serving|slice|scoop|piece|bowl|cup|tbsp|tsp|pack|bar)\b/g, unit => tr(unit));
  return text;
}
export function mealDescription(meal: MealItem): string {
  if (!meal.category) return tr(meal.mealType);
  if (meal.hiddenFatEstimate && meal.category === 'Cooking fat estimate') return tr(meal.category);
  if (meal.foodSource === 'built_in' || meal.foodSource === 'demo') return meal.category.split(' • ').map(appFoodText).join(' • ');
  // "Brand • 1 piece (55 g)": the amount was written by the app, the brand was not.
  const amount = meal.portion?.servingDescription;
  return amount && meal.portion.foodId === meal.foodId && meal.category.endsWith(amount)
    ? `${meal.category.slice(0, -amount.length)}${portionLabel(meal.portion)}` : meal.category;
}
export function foodLabel(food: Pick<FoodDefinition, 'source'>, text: string): string {
  return food.source === 'built_in' || food.source === 'demo' ? appFoodText(text) : text;
}
export function mealLabel(meal: MealItem, text: string): string {
  // A locally renamed diary meal is user text, not a catalog translation.
  if (text === meal.name && meal.editedAfterLogging?.includes('name')) return text;
  if (meal.hiddenFatEstimate && (text === 'Hidden cooking fat estimate' || text === 'Cooking fat estimate')) return tr(text);
  return meal.foodSource === 'built_in' || meal.foodSource === 'demo' ? appFoodText(text) : text;
}
/** Translate generated quantity/unit prefixes while preserving custom serving descriptions. */
export function portionLabel(portion: LoggedFoodPortion, appOwned = false): string {
  const text = portion.servingDescription;
  if (appOwned) return text.split(' • ').map(appFoodText).join(' • ');
  const quantity = Math.round(portion.quantity * 100) / 100;
  const prefix = `${quantity} ${portion.unit}`;
  return text.startsWith(prefix) ? `${quantity} ${tr(portion.unit)}${translateSize(text.slice(prefix.length))}` : text;
}
/** " (55 g)" after a piece or a serving. */
const translateSize = (text: string): string => text.replace(/^ \(([\d.]+) (g|ml)\)$/, (_, amount: string, unit: string) => ` (${amount} ${tr(unit)})`);

/** The label of a quick portion. Those of Open Food Facts products are written by the app: "1 piece (55 g)", "100 g". */
export function portionOptionLabel(food: Pick<FoodDefinition, 'source' | 'dataProvenance'>, option: FoodPortionOption): string {
  if (food.dataProvenance?.provider !== 'open_food_facts') return foodLabel(food, option.label);
  const prefix = `${option.quantity} ${option.unit}`;
  return option.label.startsWith(prefix) ? `${option.quantity} ${tr(option.unit)}${translateSize(option.label.slice(prefix.length))}` : option.label;
}

/** A quick portion without its size, for places that write the size next to it: "1 piece". A text of the user stays as it is. */
export function portionOptionName({ label, quantity, unit }: FoodPortionOption): string {
  return label.startsWith(`${quantity} ${unit}`) ? `${quantity} ${tr(unit)}` : label;
}
