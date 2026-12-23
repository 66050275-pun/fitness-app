/** Shared dishes arithmetic: the user's part of each dish on the table. Pure and deterministic. */
import type { NutritionValues, ShareChoice, SharedDish, SharedTableDraft } from '../types/index.ts';
import { trIn, type Language } from '../i18n/index.ts';
import { scaleNutritionForPortion } from './portionCalculations.ts';
import { scaleMicronutrientProfile } from './nutrientCalculations.ts';
import { sumIngredients } from './mealPrep.ts';

export const MIN_PEOPLE = 2;
export const MAX_PEOPLE = 20;
export const MAX_SHARED_DISHES = 12;
export const MAX_DISH_NAME = 60;

const MACROS = ['calories', 'protein', 'carbs', 'fat'] as const;

/** The part of a whole dish, 0 to 1. Anything unusable is 0. */
export function shareFraction(choice: ShareChoice, people: number): number {
  let value = 0;
  if (choice?.kind === 'equal') value = Number.isFinite(people) && people >= 1 ? 1 / people : 0;
  else if (choice?.kind === 'fraction') value = choice.value === 0.3333 ? 1 / 3 : choice.value;
  else if (choice?.kind === 'percent') value = choice.value / 100;
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

export function myShare(dish: Pick<SharedDish, 'totalNutrition' | 'micronutrients' | 'choice'>, people: number): NutritionValues {
  const fraction = shareFraction(dish.choice, people);
  const { micronutrients: _ignored, ...total } = dish.totalNutrition;
  const share = scaleNutritionForPortion(total, fraction);
  if (fraction > 0 && dish.micronutrients) share.micronutrients = scaleMicronutrientProfile(dish.micronutrients, fraction);
  return share;
}

/** A nutrient is unknown in the total as soon as one eaten dish does not know it. */
export function tableSummary(draft: Pick<SharedTableDraft, 'dishes' | 'people'>): { myTotal: NutritionValues; eatenDishes: number; unknownNutrients: string[] } {
  const eaten = draft.dishes.filter(dish => shareFraction(dish.choice, draft.people) > 0);
  const myTotal = sumIngredients(eaten.map(dish => ({ id: dish.id, name: dish.name, amountLabel: '', nutrition: myShare(dish, draft.people) })));
  return { myTotal, eatenDishes: eaten.length, unknownNutrients: eaten.length ? MACROS.filter(key => myTotal[key] === null) : [] };
}

/** Returns a translation key describing the problem, or null when the table can be logged. */
export function validateDraft(draft: SharedTableDraft): string | null {
  if (draft.dishes.length < 1) return 'Add at least one dish.';
  if (draft.dishes.length > MAX_SHARED_DISHES) return 'A table can hold up to 12 dishes.';
  if (!Number.isInteger(draft.people) || draft.people < MIN_PEOPLE || draft.people > MAX_PEOPLE) return 'Choose 2 to 20 people.';
  if (draft.dishes.some(dish => !dish.name.trim() || [...dish.name].length > MAX_DISH_NAME)) return 'Each dish needs a name of up to 60 characters.';
  return draft.dishes.some(dish => shareFraction(dish.choice, draft.people) > 0) ? null : 'Choose how much you ate of at least one dish.';
}

/** "1/3", "30%" — used inside the diary entry name. */
export function shortShare(choice: ShareChoice, people: number, lang: Language): string {
  if (choice.kind === 'equal') return `1/${people}`;
  if (choice.kind === 'fraction') {
    return choice.value === 1 ? trIn(lang, 'Whole dish') : choice.value === 0.5 ? '1/2' : choice.value === 0.25 ? '1/4' : '1/3';
  }
  return choice.kind === 'percent' ? `${choice.value}%` : trIn(lang, "Didn't eat");
}

export function shareLabel(choice: ShareChoice, people: number, lang: Language): string {
  if (choice.kind === 'equal') return trIn(lang, 'Equal share (1/{0})', people);
  if (choice.kind === 'fraction' && choice.value === 0.5) return trIn(lang, 'Half');
  return shortShare(choice, people, lang);
}
