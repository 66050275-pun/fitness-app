import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { PIN, removeVault } from './support/billing.ts';

const vault = await import('../src/services/privateStorage.ts');
const { deleteNutriAILocalData } = await import('../src/services/storagePersistence.ts');
const { privateStorage, DEVICE_ONLY_KEYS } = vault;
const [SESSION, LINK, SCAN, BACKUP] = ['nutriai_billing_session', 'nutriai_billing_link', 'nutriai_paid_scan', 'nutriai_backup_export'];
const fill = () => { for (const key of DEVICE_ONLY_KEYS) privateStorage.setItem(key, `SECRET-${key}`); };

before(async () => { await vault.createPrivateVault(PIN); });
after(async () => { if (vault.isVaultUnlocked()) await vault.lockPrivateStorage(); });

test('the sign-in and a scan on its way stay in the vault, and out of a backup', async () => {
  assert.deepEqual([...DEVICE_ONLY_KEYS], [SESSION, LINK, SCAN, BACKUP]);
  privateStorage.setItem('nutriai_meals', 'MY-MEALS'); fill();
  await vault.lockPrivateStorage(); await vault.unlockPrivateVault(PIN);
  for (const key of DEVICE_ONLY_KEYS) assert.equal(privateStorage.getItem(key), `SECRET-${key}`, 'they survive a lock');
  const backup = await vault.encryptedBackup();
  for (const key of DEVICE_ONLY_KEYS) assert.equal(privateStorage.getItem(key), `SECRET-${key}`, 'a backup changes nothing here');
  // On another device: the backup opens with the PIN, and nobody is signed in there.
  await vault.lockPrivateStorage(); await removeVault(vault.VAULT_DB);
  await vault.restoreEncryptedBackup(backup); await vault.unlockPrivateVault(PIN);
  assert.equal(privateStorage.getItem('nutriai_meals'), 'MY-MEALS');
  for (const key of DEVICE_ONLY_KEYS) assert.equal(privateStorage.getItem(key), null, key);
});

test('"Delete all local data" takes them along, and the other deletions do not', () => {
  fill();
  for (const target of ['meals', 'workouts', 'weights'] as const) deleteNutriAILocalData(target);
  for (const key of DEVICE_ONLY_KEYS) assert.ok(privateStorage.getItem(key), key);
  deleteNutriAILocalData('all');
  for (const key of DEVICE_ONLY_KEYS) assert.equal(privateStorage.getItem(key), null, key);
});
