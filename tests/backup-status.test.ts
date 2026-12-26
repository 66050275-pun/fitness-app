import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import { getBackupStatus, backupStatusLabel, exportWithBackupStatus, getLastBackupTimestamp, clearBackupStatus } from '../src/services/backupStatus.ts';

const day = 24 * 60 * 60 * 1000;
const now = Date.parse('2026-12-26T12:00:00Z');
const data = (count: number) => ({
  meals: Array.from({ length: count }, (_, id) => ({ id: String(id), date: '2026-12-26', foodSource: 'quick_log' })),
  workoutHistory: [], customFoods: [], weightHistory: [],
}) as Parameters<typeof getBackupStatus>[0];

test('backup card starts after meaningful logging, ignores demos, and marks a weekly refresh', () => {
  assert.deepEqual(getBackupStatus(data(0), null, now), { visible: false, due: false });
  assert.deepEqual(getBackupStatus(data(4), null, now), { visible: false, due: false });
  assert.deepEqual(getBackupStatus(data(5), null, now), { visible: true, due: true });
  assert.deepEqual(getBackupStatus(data(5), now, now), { visible: true, due: false });
  assert.deepEqual(getBackupStatus(data(5), now - 7*day, now), { visible: true, due: true });
  assert.deepEqual(getBackupStatus(data(0), now, now), { visible: true, due: false });
  const demo = data(5); demo.meals.forEach(meal => meal.foodSource = 'demo');
  assert.deepEqual(getBackupStatus(demo, null, now), { visible: false, due: false });
  const three = data(3); three.meals[0].date = '2026-12-24'; three.meals[1].date = '2026-12-25';
  assert.deepEqual(getBackupStatus(three, null, now), { visible: true, due: true });
  assert.match(backupStatusLabel(null), /No backup/);
});

test('failed export leaves prior receipt alone; successful export persists encrypted and resets when cleared', async () => {
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  const plain = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => plain.get(key) ?? null, setItem: (key: string, val: string) => plain.set(key, val), removeItem: (key: string) => plain.delete(key)
  } });
  const vault = await import('../src/services/privateStorage.ts');
  await vault.createPrivateVault('135792');
  assert.equal(getLastBackupTimestamp(now), null);
  await assert.rejects(exportWithBackupStatus(async () => { throw Error('download failed'); }, () => now - day), /failed/);
  assert.equal(getLastBackupTimestamp(now), null);
  await exportWithBackupStatus(async () => {}, () => now - day);
  assert.equal(getLastBackupTimestamp(now), now - day);
  await assert.rejects(exportWithBackupStatus(async () => { throw Error('download failed'); }, () => now), /failed/);
  assert.equal(getLastBackupTimestamp(now), now - day);
  await vault.lockPrivateStorage();
  assert.equal(getLastBackupTimestamp(now), null);
  await vault.unlockPrivateVault('135792');
  assert.equal(getLastBackupTimestamp(now), now - day);
  assert.equal(plain.has('nutriai_backup_export'), false);
  // A download started in an older session cannot stamp a newly unlocked session.
  await exportWithBackupStatus(async () => { await vault.lockPrivateStorage(); await vault.unlockPrivateVault('135792'); }, () => now);
  assert.equal(getLastBackupTimestamp(now), now - day);
  clearBackupStatus();
  assert.equal(getLastBackupTimestamp(now), null);
  await vault.lockPrivateStorage();
});
