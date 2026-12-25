import type { EnergyLevel, FullnessLevel, MealCheckIn } from '../types/index.ts';

export const MAX_CHECK_INS = 400;
export const MAX_DISMISSED_CHECK_INS = 50;

const level = <T extends number>(value: unknown, max: number): T | null =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= max ? value as T : null;

export function isDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function sanitizeMealCheckIns(raw: unknown): Record<string, MealCheckIn> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const clean: MealCheckIn[] = [];
  for (const [key, value] of Object.entries(raw as Record<string, any>)) {
    if (!value || typeof value !== 'object' || !key || value.mealId !== key || !isDateKey(value.date)) continue;
    const fullness = level<FullnessLevel>(value.fullness, 5);
    const energy = level<EnergyLevel>(value.energy, 3);
    if (fullness === null && energy === null) continue;
    if (typeof value.checkedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value.checkedAt) || !Number.isFinite(Date.parse(value.checkedAt))) continue;
    clean.push({ mealId: key, date: value.date, fullness, energy, checkedAt: value.checkedAt });
  }
  clean.sort((a, b) => Date.parse(b.checkedAt) - Date.parse(a.checkedAt));
  return Object.fromEntries(clean.slice(0, MAX_CHECK_INS).map(item => [item.mealId, item]));
}

/** Newest last. */
export function sanitizeDismissedCheckIns(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(-MAX_DISMISSED_CHECK_INS);
}
