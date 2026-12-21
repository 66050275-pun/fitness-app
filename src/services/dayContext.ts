import type { DashboardWidgetId, DayContextId } from '../types/index.ts';

export const DAY_CONTEXT_IDS: readonly DayContextId[] = ['eating_out', 'travel', 'no_time_to_cook'];
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function isDayContextId(value: unknown): value is DayContextId {
  return typeof value === 'string' && (DAY_CONTEXT_IDS as readonly string[]).includes(value);
}

/** Keeps only YYYY-MM-DD keys that map to a known context. Anything else is dropped. */
export function sanitizeDayContextMap(raw: unknown): Record<string, DayContextId> {
  const result: Record<string, DayContextId> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  for (const [dateKey, value] of Object.entries(raw)) {
    if (DATE_KEY.test(dateKey) && isDayContextId(value)) result[dateKey] = value;
  }
  return result;
}

/** Returns a new map with one date set, or cleared when `id` is null or unknown. */
export function withDayContext(map: Readonly<Record<string, DayContextId>>, dateKey: string, id: DayContextId | null): Record<string, DayContextId> {
  const next = { ...map };
  if (isDayContextId(id) && DATE_KEY.test(dateKey)) next[dateKey] = id;
  else delete next[dateKey];
  return next;
}

/**
 * Validates a saved Home widget order and adds widgets it lacks, shown.
 * A newly added dayContext goes right after energy, so existing users see it near the top.
 */
export function mergeWidgetOrder(saved: unknown, defaults: readonly DashboardWidgetId[]): DashboardWidgetId[] {
  const valid = new Set<string>(defaults);
  const order: DashboardWidgetId[] = [...new Set((Array.isArray(saved) ? saved : [])
    .filter((id): id is DashboardWidgetId => typeof id === 'string' && valid.has(id)))];
  for (const id of defaults) {
    if (order.includes(id)) continue;
    const energy = order.indexOf('energy');
    if (id === 'dayContext' && energy >= 0) order.splice(energy + 1, 0, id);
    else order.push(id);
  }
  return order;
}
