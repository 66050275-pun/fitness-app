/**
 * What somebody changes when they order a dish they know. Every figure here is an estimate for one ordinary use,
 * never a measurement: the screen says so, and a saved dish is marked as an estimate.
 */
import type { NutritionValues } from '../types/index.ts';
import { BUILT_IN_FOOD_DEFINITIONS } from './foodDefinitions.ts';

export type DishModifierId = 'rice_more' | 'rice_less' | 'fried_egg' | 'boiled_egg' | 'less_oil' | 'no_sugar' | 'sauce_side';
type PlainNutrition = Pick<NutritionValues, 'calories' | 'protein' | 'carbs' | 'fat' | 'fiber' | 'sugar' | 'sodium'>;

interface ModifierBase {
  id: DishModifierId;
  /** English text, also the translation key. */
  labelKey: string;
  icon: string;
  /** The most times it can be used on one plate. */
  max: number;
  /** The other direction of the same thing: only one of the two is used. */
  opposite?: DishModifierId;
}
export type DishModifier = ModifierBase & (
  | { kind: 'add'; nutrition: PlainNutrition }
  /** Takes one use away, as far as the dish has it. */
  | { kind: 'remove'; nutrition: PlainNutrition }
  /** Lowers one nutrient of the dish itself; what was added keeps its own. `kcalPerUnit` follows it. */
  | { kind: 'scale'; nutrient: 'fat' | 'sodium'; factor: number; kcalPerUnit: number }
);

// One ladle (thap-phi) of cooked white rice, about 60 g. The plan's estimate of 80 kcal, 1.5 g protein and 18 g carbs;
// the small rest follows USDA FoodData Central, "Rice, white, long-grain, cooked" (per 100 g: 0.3 g fat, 0.4 g fiber, 1 mg sodium).
const RICE_LADLE: PlainNutrition = { calories: 80, protein: 1.5, carbs: 18, fat: 0.2, fiber: 0.2, sugar: 0, sodium: 1 };

// The app's own large egg, so that a boiled egg is the same everywhere. Its sugar and fiber are not in the catalog;
// USDA, "Egg, whole, cooked, hard-boiled" has 0.6 g sugar and no fiber for 50 g.
const CATALOG_EGG = BUILT_IN_FOOD_DEFINITIONS.find(food => food.id === 'food-eggs-large')!.nutrition;
const BOILED_EGG: PlainNutrition = { calories: CATALOG_EGG.calories, protein: CATALOG_EGG.protein, carbs: CATALOG_EGG.carbs,
  fat: CATALOG_EGG.fat, fiber: 0, sugar: 0.6, sodium: CATALOG_EGG.sodium };

// The plan's estimate of 90 kcal, 6 g protein and 7 g fat; the rest is USDA, "Egg, whole, cooked, fried", one large egg (46 g).
// An egg fried in much oil at a street stall can have more.
const FRIED_EGG: PlainNutrition = { calories: 90, protein: 6, carbs: 0.4, fat: 7, fiber: 0, sugar: 0.2, sodium: 95 };

export const DISH_MODIFIERS: readonly DishModifier[] = [
  { id: 'rice_less', labelKey: 'Less rice (1 ladle)', icon: 'rice_bowl', kind: 'remove', max: 3, opposite: 'rice_more', nutrition: RICE_LADLE },
  { id: 'rice_more', labelKey: 'More rice (1 ladle)', icon: 'rice_bowl', kind: 'add', max: 3, opposite: 'rice_less', nutrition: RICE_LADLE },
  { id: 'fried_egg', labelKey: 'Fried egg', icon: 'egg_alt', kind: 'add', max: 3, nutrition: FRIED_EGG },
  { id: 'boiled_egg', labelKey: 'Boiled egg', icon: 'egg', kind: 'add', max: 3, nutrition: BOILED_EGG },
  // An assumption of this app, not a published figure: asking for less oil leaves about 70% of the dish's fat. Fat has 9 kcal/g.
  { id: 'less_oil', labelKey: 'Less oil', icon: 'water_drop', kind: 'scale', max: 1, nutrient: 'fat', factor: 0.7, kcalPerUnit: 9 },
  // One teaspoon and a bit, the sugar a cook usually adds to a plate: at most 5 g. Sugar is a carbohydrate with 4 kcal/g.
  { id: 'no_sugar', labelKey: 'No added sugar', icon: 'grain', kind: 'remove', max: 1,
    nutrition: { calories: 20, protein: 0, carbs: 5, fat: 0, fiber: 0, sugar: 5, sodium: 0 } },
  // An assumption of this app: with the sauce on the side, about 30% of the dish's sodium stays in the bowl.
  { id: 'sauce_side', labelKey: 'Sauce on the side', icon: 'soup_kitchen', kind: 'scale', max: 1, nutrient: 'sodium', factor: 0.7, kcalPerUnit: 0 },
];

export const findDishModifier = (id: unknown): DishModifier | undefined => DISH_MODIFIERS.find(modifier => modifier.id === id);
