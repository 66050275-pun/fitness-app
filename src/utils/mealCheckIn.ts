import type { EnergyLevel, FullnessLevel, MealCheckIn, MealItem, MealType } from '../types/index.ts';
import { formatLocalDateKey } from './dateUtils.ts';
import { getMealNutrientForDisplay } from './mealNutritionDisplay.ts';

/** N04 meal check-in: pure rules over the user's own answers. No network, no AI, no randomness. */

export const FULLNESS_LABELS: Record<FullnessLevel, string> = {
  1: 'Still hungry', 2: 'A bit hungry', 3: 'Just right', 4: 'Very full', 5: 'Too full',
};
export const ENERGY_LABELS: Record<EnergyLevel, string> = { 1: 'Sleepy', 2: 'Normal', 3: 'Energetic' };
export const FULLNESS_LEVELS: readonly FullnessLevel[] = [1, 2, 3, 4, 5];
export const ENERGY_LEVELS: readonly EnergyLevel[] = [1, 2, 3];

export const MIN_CHECK_INS = 8;
export const MIN_CHECK_IN_DAYS = 4;
const MIN_GROUP = 3;
const MIN_DIFFERENCE_PERCENT = 30;
const MAX_OBSERVATIONS = 3;
const HIGH_PROTEIN_GRAMS = 25;
const MINUTE = 60_000;

/** The newest meal eaten 45 minutes to 4 hours ago today that has not been answered or put off. */
export function pendingCheckIn(meals: readonly MealItem[], checkIns: Record<string, MealCheckIn>,
  dismissed: readonly string[], now: Date): MealItem | null {
  const today = formatLocalDateKey(now);
  let newest: MealItem | null = null;
  let newestAt = -Infinity;
  for (const meal of meals) {
    const loggedAt = Date.parse(meal.loggedAt);
    const age = now.getTime() - loggedAt;
    if (!(age >= 45 * MINUTE && age <= 240 * MINUTE) || meal.date !== today || meal.foodSource === 'demo') continue;
    if (Object.hasOwn(checkIns, meal.id) || dismissed.includes(meal.id) || loggedAt <= newestAt) continue;
    newest = meal;
    newestAt = loggedAt;
  }
  return newest;
}

export interface Observation {
  id: string;
  kind: 'fullness' | 'energy';
  textKey: string;
  /** Matches and totals of the first group, then of the group it is compared with. */
  params: number[];
  evidenceMealIds: string[];
}

export interface CheckInInsights {
  count: number;
  days: number;
  /** Check-ins still needed before patterns are shown. Zero once enough. */
  moreNeeded: number;
  /** True when there are enough check-ins but they cover too few days. */
  needsMoreDays: boolean;
  observations: Observation[];
}

interface Answered { meal: MealItem; checkIn: MealCheckIn }
type Group = (entry: Answered) => boolean;

const TYPE_TEXT: Record<MealType, Record<Observation['kind'], string>> = {
  breakfast: {
    fullness: 'After breakfast you felt just right or fuller {0} of {1} times. After other meals: {2} of {3} times.',
    energy: 'After breakfast you marked sleepy {0} of {1} times; after other meals {2} of {3} times.',
  },
  lunch: {
    fullness: 'After lunch you felt just right or fuller {0} of {1} times. After other meals: {2} of {3} times.',
    energy: 'After lunch you marked sleepy {0} of {1} times; after other meals {2} of {3} times.',
  },
  dinner: {
    fullness: 'After dinner you felt just right or fuller {0} of {1} times. After other meals: {2} of {3} times.',
    energy: 'After dinner you marked sleepy {0} of {1} times; after other meals {2} of {3} times.',
  },
  snack: {
    fullness: 'After snacks you felt just right or fuller {0} of {1} times. After other meals: {2} of {3} times.',
    energy: 'After snacks you marked sleepy {0} of {1} times; after other meals {2} of {3} times.',
  },
};

interface Candidate extends Observation { difference: number; order: number }

function compare(entries: readonly Answered[], kind: Observation['kind'], first: Group, second: Group,
  id: string, textKey: string, order: number): Candidate | null {
  const answered = entries.filter(entry => entry.checkIn[kind] !== null);
  const a = answered.filter(first);
  const b = answered.filter(second);
  if (a.length < MIN_GROUP || b.length < MIN_GROUP) return null;
  const matches: Group = ({ checkIn }) => kind === 'fullness' ? checkIn.fullness! >= 3 : checkIn.energy === 1;
  const hitsA = a.filter(matches).length;
  const hitsB = b.filter(matches).length;
  // Whole numbers, so exactly 30 points counts.
  const gap = Math.abs(hitsA * b.length - hitsB * a.length);
  if (gap * 100 < MIN_DIFFERENCE_PERCENT * a.length * b.length) return null;
  return { id: `${kind}-${id}`, kind, textKey, params: [hitsA, a.length, hitsB, b.length],
    evidenceMealIds: [...a, ...b].map(entry => entry.meal.id), difference: gap / (a.length * b.length), order };
}

/** The lower and upper third of the user's own checked-in calories, or null when they cannot be told apart. */
function calorieThirds(entries: readonly Answered[]): { low: Group; high: Group } | null {
  const values = entries.map(({ meal }) => getMealNutrientForDisplay(meal, 'calories'))
    .filter((value): value is number => value !== null).sort((a, b) => a - b);
  const size = Math.round(values.length / 3);
  if (size < 1) return null;
  const lowCut = values[size - 1]!;
  const highCut = values[values.length - size]!;
  if (lowCut >= highCut) return null;
  const calories = ({ meal }: Answered) => getMealNutrientForDisplay(meal, 'calories');
  return {
    low: entry => { const value = calories(entry); return value !== null && value <= lowCut; },
    high: entry => { const value = calories(entry); return value !== null && value >= highCut; },
  };
}

export function checkInInsights(meals: readonly MealItem[], checkIns: Record<string, MealCheckIn>,
  dateKeys: readonly string[]): CheckInInsights {
  const inRange = new Set(dateKeys);
  const entries: Answered[] = meals
    .filter(meal => inRange.has(meal.date) && Object.hasOwn(checkIns, meal.id))
    .map(meal => ({ meal, checkIn: checkIns[meal.id]! }));
  const count = entries.length;
  const days = new Set(entries.map(entry => entry.meal.date)).size;
  const moreNeeded = Math.max(0, MIN_CHECK_INS - count, MIN_CHECK_IN_DAYS - days);
  if (moreNeeded) return { count, days, moreNeeded, needsMoreDays: count >= MIN_CHECK_INS, observations: [] };

  const protein = ({ meal }: Answered) => getMealNutrientForDisplay(meal, 'protein');
  const thirds = calorieThirds(entries);
  const candidates: (Candidate | null)[] = [];
  for (const kind of ['fullness', 'energy'] as const) {
    candidates.push(compare(entries, kind,
      entry => { const grams = protein(entry); return grams !== null && grams >= HIGH_PROTEIN_GRAMS; },
      entry => { const grams = protein(entry); return grams !== null && grams < HIGH_PROTEIN_GRAMS; },
      'protein', kind === 'fullness'
        ? 'Meals with 25 g protein or more: you felt just right or fuller {0} of {1} times. Under 25 g: {2} of {3} times.'
        : 'After meals with 25 g protein or more you marked sleepy {0} of {1} times; under 25 g: {2} of {3} times.',
      kind === 'fullness' ? 0 : 1));
    // One observation per answer for meal type: the type that stands out most from the rest.
    const byType = (['breakfast', 'lunch', 'dinner', 'snack'] as const)
      .map(type => compare(entries, kind, entry => entry.meal.mealType === type, entry => entry.meal.mealType !== type,
        'type', TYPE_TEXT[type][kind], kind === 'fullness' ? 2 : 3))
      .reduce<Candidate | null>((best, next) => next && (!best || next.difference > best.difference) ? next : best, null);
    candidates.push(byType);
    if (thirds) {
      candidates.push(compare(entries, kind, thirds.high, thirds.low, 'calories', kind === 'fullness'
        ? 'Your higher-calorie meals (top third): you felt just right or fuller {0} of {1} times. Lower-calorie meals (bottom third): {2} of {3} times.'
        : 'After your higher-calorie meals (top third) you marked sleepy {0} of {1} times; after lower-calorie meals (bottom third) {2} of {3} times.',
        kind === 'fullness' ? 4 : 5));
    }
  }
  const observations = candidates.filter((item): item is Candidate => item !== null)
    .sort((a, b) => b.difference - a.difference || a.order - b.order)
    .slice(0, MAX_OBSERVATIONS)
    .map(({ difference: _difference, order: _order, ...observation }) => observation);
  return { count, days, moreNeeded: 0, needsMoreDays: false, observations };
}
