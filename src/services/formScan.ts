/** What a scanned photo fills into New batch or Add a dish. Pure: no store, no page. */
import type { FormScanFill, FormScanFields, NutritionValues, ScannedFood } from '../types/index.ts';
import { getNutrientReference } from '../data/nutrientReferenceValues.ts';
import { inputNumber } from './foodScanService.ts';

const NUMBERS = ['calories', 'protein', 'carbs', 'fat'] as const;
const FIELDS = ['name', 'amountLabel', ...NUMBERS] as const;
const cut = (text: string, max: number) => [...text.trim()].slice(0, max).join('').trim();

/** Fiber, sugar and sodium come with the detailed nutrients. Unknown stays unknown. */
function detail(food: ScannedFood, key: 'fiber' | 'sugar' | 'sodium', unit: 'g' | 'mg'): number | null {
  const profile = food.micronutrients;
  const row = [...(profile?.otherNutrients ?? []), ...(profile?.minerals ?? []), ...(profile?.vitamins ?? [])]
    .find(item => item.key === key || getNutrientReference(item.key)?.key === key);
  if (!row || typeof row.amount !== 'number' || !Number.isFinite(row.amount) || row.amount < 0) return null;
  if (row.unit === unit) return row.amount;
  if (unit === 'mg' && row.unit === 'g') return row.amount * 1000;
  return unit === 'g' && row.unit === 'mg' ? row.amount / 1000 : null;
}

export function scanFill(food: ScannedFood, photoId: string | undefined, limits: { name: number; amountLabel: number }): FormScanFill {
  const { calories, protein, carbs, fat } = food;
  return {
    photoId,
    fromLibrary: !!food.cacheMatch,
    matchToken: food.cacheMatch?.token,
    fields: { name: cut(food.name, limits.name), amountLabel: cut(food.subtitle, limits.amountLabel),
      calories: inputNumber(calories), protein: inputNumber(protein), carbs: inputNumber(carbs), fat: inputNumber(fat) },
    nutrition: { calories, protein, carbs, fat, fiber: detail(food, 'fiber', 'g'), sugar: detail(food, 'sugar', 'g'), sodium: detail(food, 'sodium', 'mg'), calorieSource: 'ai_estimate' },
    micronutrients: food.micronutrients,
  };
}

/** Fills what is empty or still says what an earlier scan has written. What the user typed stays. */
export function fillFields<T extends Partial<FormScanFields>>(typed: T, scan: FormScanFill, before?: FormScanFill): T {
  const next = { ...typed };
  for (const key of FIELDS) {
    const text = typed[key];
    if (text !== undefined && (!text.trim() || text === before?.fields[key])) next[key] = scan.fields[key];
  }
  return next;
}

/** True while the four numbers are the AI's. Its other nutrients belong to these numbers and to no others. */
export function isStillScanned(typed: Pick<FormScanFields, typeof NUMBERS[number]>, scan: FormScanFill | undefined): scan is FormScanFill {
  return !!scan && NUMBERS.some(key => scan.fields[key] !== '') && NUMBERS.every(key => typed[key].trim() === scan.fields[key]);
}

const amount = (text: string): number | null => text.trim() && Number.isFinite(Number(text)) && Number(text) >= 0 ? Number(text) : null;
/** What is saved for the numbers in the form. */
export function formNutrition(typed: Pick<FormScanFields, typeof NUMBERS[number]>, scan: FormScanFill | undefined): NutritionValues {
  if (isStillScanned(typed, scan)) return { ...scan.nutrition };
  return { calories: amount(typed.calories), protein: amount(typed.protein), carbs: amount(typed.carbs), fat: amount(typed.fat) };
}
