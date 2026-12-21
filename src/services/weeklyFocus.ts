import type { WeeklyFocusId } from '../types/index.ts';

export const WEEKLY_FOCUS_IDS: readonly WeeklyFocusId[] = [
  'protein_breakfast', 'water_by_noon', 'log_one_meal', 'plan_eating_out', 'one_extra_workout', 'fiber_side',
];
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function isWeeklyFocusId(value: unknown): value is WeeklyFocusId {
  return typeof value === 'string' && (WEEKLY_FOCUS_IDS as readonly string[]).includes(value);
}

/** Keeps only YYYY-MM-DD week keys that map to a known focus. Anything else is dropped. */
export function sanitizeWeeklyFocusMap(raw: unknown): Record<string, WeeklyFocusId> {
  const result: Record<string, WeeklyFocusId> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  for (const [weekStart, value] of Object.entries(raw)) {
    if (DATE_KEY.test(weekStart) && isWeeklyFocusId(value)) result[weekStart] = value;
  }
  return result;
}

/** Returns a new map with one week set, or cleared when `id` is null or unknown. */
export function withWeeklyFocus(map: Readonly<Record<string, WeeklyFocusId>>, weekStart: string, id: WeeklyFocusId | null): Record<string, WeeklyFocusId> {
  const next = { ...map };
  if (isWeeklyFocusId(id) && DATE_KEY.test(weekStart)) next[weekStart] = id;
  else delete next[weekStart];
  return next;
}

export const WEEKLY_FOCUS_LABELS: Record<WeeklyFocusId, string> = {
  protein_breakfast: 'Add some protein to breakfast',
  water_by_noon: 'Drink half your water by noon',
  log_one_meal: 'Log at least one meal a day',
  plan_eating_out: 'Glance at the menu before eating out',
  one_extra_workout: 'Add one short workout',
  fiber_side: 'Add a vegetable or fruit side',
};
