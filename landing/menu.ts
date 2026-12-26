import { THAI_SINGLE_DISH_CATALOG } from '../src/data/thaiFoodCatalog.ts';
import { scaleNutritionForPortion } from '../src/utils/portionCalculations.ts';

const menu = [
  ['pad_thai_shrimp', 'Shrimp Pad Thai', 'ผัดไทยกุ้งสด'],
  ['khao_man_gai', 'Chicken rice', 'ข้าวมันไก่'],
  ['som_tum_thai', 'Papaya salad', 'ส้มตำไทย'],
] as const;

export const sampleMenu = menu.map(([id, en, th]) => {
  const food = THAI_SINGLE_DISH_CATALOG.find((item) => item.id === 'thai_dish_' + id)!;
  const grams = food.portionOptions!.find((portion) => portion.id === 'regular')!.quantity;
  const nutrition = (part: number) =>
    scaleNutritionForPortion(food.nutrition, (grams * part) / food.nutritionBasis.amount);
  return { en, th, grams, portions: [nutrition(0.25), nutrition(0.5), nutrition(1)] };
});
