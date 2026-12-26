/** A local export receipt, encrypted with the vault and never included in an exported archive.
 * A browser can report that a download was initiated, not that a person kept the file. */
import { getLocale, tr } from '../i18n/index.ts';
import type { AppState } from '../types/index.ts';
import { getVaultSession, isVaultUnlocked, privateStorage } from './privateStorage.ts';

export const BACKUP_STATUS_KEY = 'nutriai_backup_export';
const WEEK = 7 * 24 * 60 * 60 * 1000;
type Records = Pick<AppState, 'meals' | 'workoutHistory' | 'weightHistory' | 'customFoods'>;

export function getLastBackupTimestamp(now = Date.now()): number | null {
  try {
    const value = privateStorage.getItem(BACKUP_STATUS_KEY);
    const timestamp = value === null ? NaN : Number(value);
    return Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp <= now ? timestamp : null;
  } catch { return null; }
}

export function backupStatusLabel(last: number | null): string {
  return last === null ? tr('No backup downloaded on this device yet.')
    : tr('Last backup export: {0}', new Date(last).toLocaleDateString(getLocale(), { day: 'numeric', month: 'short', year: 'numeric' }));
}

/** No interruptions. Show a small status card once there is history worth protecting, or after a first export. */
export function getBackupStatus(records: Records, last: number | null, now = Date.now()): { visible: boolean; due: boolean } {
  const meals = records.meals.filter(meal => meal.foodSource !== 'demo');
  // A newly configured profile has one weight record, by itself not a reason to nag.
  const count = meals.length + records.workoutHistory.length + records.weightHistory.length + records.customFoods.length;
  const days = new Set([...meals.map(meal => meal.date), ...records.weightHistory.map(weight => weight.date),
    ...records.workoutHistory.map(workout => workout.scheduledDate ?? workout.startedAt.slice(0, 10))]);
  const meaningful = count >= 5 || days.size >= 3;
  return { visible: meaningful || last !== null, due: meaningful && (last === null || now - last >= WEEK) };
}

/** Mark only after the archive was built and its download successfully initiated.
 * If the vault locked during the download, do not write a receipt into another session. */
export async function exportWithBackupStatus(exportFile: () => Promise<void>, now: () => number = Date.now): Promise<void> {
  const session = getVaultSession();
  await exportFile();
  if (session !== null && getVaultSession() === session) {
    try { privateStorage.setItem(BACKUP_STATUS_KEY, String(now())); } catch { /* The file was still exported. */ }
  }
}

export function clearBackupStatus(): void {
  if (isVaultUnlocked()) privateStorage.removeItem(BACKUP_STATUS_KEY);
}
