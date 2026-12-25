/**
 * Scans with credits whose result the user has not seen yet. The server keeps such a result for 20 minutes, for whoever has the key.
 * In the encrypted vault, and left out of backups (DEVICE_ONLY_KEYS in privateStorage.ts).
 */
import { flushPrivateStorage, isVaultUnlocked, privateStorage } from './privateStorage.ts';

const KEY = 'nutriai_paid_scan';
/** A scan can take 4 minutes, and its result waits 20 more. */
export const PAID_SCAN_LIFETIME_MS = 25 * 60_000;
/** One queue has 5 photos. More than that nobody has open. */
const MOST = 10;

export interface PaidScanRecord {
  jobId: string;
  resumeKey: string;
  /** When the photo was about to go out. */
  startedAt: number;
  /** What the user was told that it costs. */
  price: number;
  /** The AI has started, so credits were taken. */
  isCharged?: true;
}

function read(): PaidScanRecord[] {
  let kept: unknown;
  try { kept = JSON.parse(privateStorage.getItem(KEY) ?? '[]'); } catch { return []; }
  if (!Array.isArray(kept)) return [];
  const now = Date.now();
  return kept.filter((item): item is PaidScanRecord => !!item && typeof item === 'object' && /^[a-zA-Z0-9-]{1,80}$/.test(item.jobId) && /^[A-Za-z0-9_-]{22,128}$/.test(item.resumeKey)
    && Number.isSafeInteger(item.price) && typeof item.startedAt === 'number' && item.startedAt <= now + 60_000 && now - item.startedAt < PAID_SCAN_LIFETIME_MS);
}
function write(records: PaidScanRecord[]): void {
  if (records.length) privateStorage.setItem(KEY, JSON.stringify(records.slice(-MOST))); else if (privateStorage.getItem(KEY) !== null) privateStorage.removeItem(KEY);
}
/** The oldest first. Too old ones are left out: the server has forgotten them. */
export function paidScans(): PaidScanRecord[] { return isVaultUnlocked() ? read() : []; }
export function findPaidScan(jobId: string): PaidScanRecord | undefined { return paidScans().find(record => record.jobId === jobId); }
/** Resolves when it is saved. Without that a lost connection could cost the credits and the result. */
export async function keepPaidScan(record: PaidScanRecord): Promise<void> {
  write([...read(), record]);
  try { await flushPrivateStorage(); }
  catch (error) { if (isVaultUnlocked()) forgetPaidScan(record.jobId); throw error; }
}
export function markPaidScanCharged(jobId: string): void {
  if (findPaidScan(jobId)) write(read().map(record => record.jobId === jobId ? { ...record, isCharged: true } : record));
}
export function forgetPaidScan(jobId: string): void {
  if (isVaultUnlocked() && privateStorage.getItem(KEY) !== null) write(read().filter(record => record.jobId !== jobId));
}
