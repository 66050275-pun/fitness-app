import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB, IDBObjectStore } from 'fake-indexeddb';
import { createPrivateVault, unlockPrivateVault, lockPrivateStorage, flushPrivateStorage, retryPrivateStorage, isVaultUnlocked,
  privateStorage, encryptedBackup, restoreEncryptedBackup, toBase64, vaultExists, VAULT_DB } from '../src/services/privateStorage.ts';
import * as photos from '../src/services/mealPhotoStore.ts';
import { prepareMealPhoto } from '../src/services/mealPhotoImage.ts';
import { prepareFoodPhoto } from '../src/services/foodPhotoService.ts';
import { buildBackupFile, restoreBackupFile, MAX_BACKUP_BYTES } from '../src/services/encryptedBackupFile.ts';

const { MEAL_PHOTO_DB, MEAL_PHOTO_KEY } = photos;
const PIN = '135792';
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 24);
Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } });

/** Object URLs that exist now, with what they show. */
const live = new Map<string, Blob>();
let made = 0;
URL.createObjectURL = blob => { const url = `blob:test/${++made}`; live.set(url, blob as Blob); return url; };
URL.revokeObjectURL = url => { assert.ok(live.delete(url), `${url} is revoked once`); };
const shown = async (url: string | null | undefined) => url ? live.get(url)!.text() : null;

const newId = () => crypto.randomUUID();
const jpeg = (text: string) => new Blob([text], { type: 'image/jpeg' });
const photo = (name: string) => ({ full: jpeg(`full photo of ${name}`), thumb: jpeg(`thumbnail of ${name}`) });
async function stored(name: string, createdAt = NOW): Promise<string> {
  const id = newId();
  await photos.storeMealPhoto(id, photo(name), createdAt);
  return id;
}
const databases = async () => (await indexedDB.databases()).map(({ name }) => name);
const drop = (name: string) => new Promise<void>((resolve, reject) => {
  const request = indexedDB.deleteDatabase(name); request.onsuccess = () => resolve(); request.onerror = () => reject(request.error);
});
const relock = async () => { await lockPrivateStorage(); await unlockPrivateVault(PIN); };
/** Moves the app to a browser with nothing in it. */
async function emptyBrowser() {
  if (isVaultUnlocked()) await lockPrivateStorage();
  await drop(VAULT_DB); await drop(MEAL_PHOTO_DB);
}
async function withPatch<T extends object, K extends keyof T>(target: T, name: K, patch: (original: T[K]) => T[K], run: () => Promise<unknown>) {
  const original = target[name];
  target[name] = patch(original);
  try { await run(); } finally { target[name] = original; }
}
/** Writes to one object store fail while `when` says so, as they do when the disk is full. */
const fullDisk = (store: string, run: () => Promise<unknown>, when: (value: any) => boolean = () => true) =>
  withPatch(IDBObjectStore.prototype, 'put', original => function (this: any, value: any, key?: any) {
    if (this.name === store && when(value)) throw new DOMException('Test quota', 'QuotaExceededError');
    return original.call(this, value, key);
  }, run);

beforeEach(async () => { await emptyBrowser(); await createPrivateVault(PIN); });

test('only UUIDs are photo ids', async () => {
  assert.ok(photos.isMealPhotoId(newId()));
  for (const bad of ['', 'meal-1', `${newId()}x`, ` ${newId()}`, 5, null, undefined, {}]) assert.equal(photos.isMealPhotoId(bad), false);
  await assert.rejects(photos.storeMealPhoto('meal-1', photo('rice')), /id/);
  assert.deepEqual([await photos.getThumbUrl('meal-1'), await photos.getPhotoUrl('meal-1'), await photos.getPhotoInfo('meal-1')], [null, null, null]);
});

test('a photo is stored encrypted and comes back the same after unlocking', async () => {
  const id = await stored('rice');
  assert.equal(await shown(photos.cachedThumbUrl(id)), 'thumbnail of rice');
  const record = (await photos.readMealPhoto(id))!;
  const bytes = Buffer.concat([record.thumb, record.data!]).toString('latin1');
  assert.doesNotMatch(bytes, /photo of|thumbnail of/);
  assert.deepEqual([record.v, record.createdAt, record.bytes], [1, NOW, record.thumb.length + record.data!.length]);
  assert.equal(record.thumbIv.length, 12);

  await relock();
  assert.equal(photos.cachedThumbUrl(id), undefined);
  assert.equal(await shown(await photos.getThumbUrl(id)), 'thumbnail of rice');
  assert.equal(await shown(await photos.getPhotoUrl(id)), 'full photo of rice');
  assert.equal(photos.cachedThumbUrl(id), await photos.getThumbUrl(id));
  assert.deepEqual(await photos.getPhotoInfo(id), { full: true, removedAfterDays: null });

  await photos.storeMealPhoto(id, photo('rice'), NOW);
  const again = (await photos.readMealPhoto(id))!;
  const ivs = [record.thumbIv, record.iv!, again.thumbIv, again.iv!].map(toBase64);
  assert.equal(new Set(ivs).size, 4, 'every write has a fresh IV');
});

test('photos of the wrong key, changed bytes, another id or the other part do not open', async () => {
  const [rice, soup] = [await stored('rice'), await stored('soup')];
  const record = (await photos.readMealPhoto(rice))!;
  const cannotOpen = async (why: string, part: 'thumb' | 'full' = 'thumb') => {
    await relock();
    const count = made;
    assert.equal(await (part === 'thumb' ? photos.getThumbUrl(rice) : photos.getPhotoUrl(rice)), null, why);
    assert.equal(made, count);
  };
  await photos.putMealPhoto(rice, { ...record, thumb: record.thumb.map((byte, i) => i === 3 ? byte ^ 1 : byte) });
  await cannotOpen('changed');
  await photos.putMealPhoto(rice, (await photos.readMealPhoto(soup))!);
  await cannotOpen('swapped with another photo');
  await photos.putMealPhoto(rice, { ...record, iv: record.thumbIv, data: record.thumb });
  await cannotOpen('a thumbnail in place of the full photo', 'full');
  await photos.putMealPhoto(rice, record);
  assert.equal(await shown(await photos.getThumbUrl(rice)), 'thumbnail of rice');
  privateStorage.setItem(MEAL_PHOTO_KEY, toBase64(new Uint8Array(32)));
  await cannotOpen('wrong key');
});

test('a damaged key is reported and kept until all photos are deleted', async () => {
  const id = await stored('rice');
  privateStorage.setItem(MEAL_PHOTO_KEY, 'damaged');
  await assert.rejects(photos.storeMealPhoto(newId(), photo('soup')), /damaged/);
  assert.equal(await photos.getPhotoUrl(id), null);
  assert.equal(privateStorage.getItem(MEAL_PHOTO_KEY), 'damaged');
  await photos.deleteAllMealPhotos();
  assert.equal(await shown(await photos.getThumbUrl(await stored('soup'))), 'thumbnail of soup');
});

test('locking revokes every URL, and nothing can be read or saved until it is unlocked', async () => {
  const ids = [await stored('rice'), await stored('soup')];
  await photos.getPhotoUrl(ids[0]);
  assert.equal(live.size, 3);
  await lockPrivateStorage();
  assert.equal(live.size, 0);
  assert.deepEqual([photos.cachedThumbUrl(ids[0]), await photos.getThumbUrl(ids[0]), await photos.getPhotoUrl(ids[0])], [undefined, null, null]);
  await assert.rejects(photos.storeMealPhoto(newId(), photo('egg')), /Unlock/);
  assert.equal(await photos.collectUnused([]), 0, 'nobody knows what is used while locked');
  assert.equal(live.size, 0);

  await unlockPrivateVault(PIN);
  const reads = [photos.getThumbUrl(ids[0]), photos.getPhotoUrl(ids[0]), photos.getThumbUrl(ids[1])];
  const count = made;
  await lockPrivateStorage();
  assert.deepEqual(await Promise.all(reads), [null, null, null]);
  assert.equal(made, count, 'a read that was running when the vault locked shows nothing');
});

test('a save that was running when the vault locked still reaches storage', async () => {
  const id = newId();
  const saving = photos.storeMealPhoto(id, photo('rice'));
  assert.equal(await shown(photos.cachedThumbUrl(id)), 'thumbnail of rice', 'shown before it is written');
  const count = made;
  await lockPrivateStorage();
  await saving;
  assert.deepEqual([made, live.size], [count, 0]);
  await unlockPrivateVault(PIN);
  assert.equal(await shown(await photos.getPhotoUrl(id)), 'full photo of rice');
  const next = newId();
  const [, url] = await Promise.all([photos.storeMealPhoto(next, photo('soup')), photos.getPhotoUrl(next)]);
  assert.equal(await shown(url), 'full photo of soup', 'opened before it was written');
});

test('a photo that cannot be stored is taken back, and no photo gets a key that was not saved', async () => {
  const id = newId();
  await fullDisk('vault', async () => {
    const saving = photos.storeMealPhoto(id, photo('rice'));
    assert.ok(photos.cachedThumbUrl(id));
    await assert.rejects(saving);
    await assert.rejects(photos.storeMealPhoto(id, photo('rice')), 'the key is still not saved');
  });
  assert.deepEqual([photos.cachedThumbUrl(id), live.size, (await photos.usage()).count], [undefined, 0, 0]);
  await retryPrivateStorage();
  await fullDisk('photos', () => assert.rejects(photos.storeMealPhoto(id, photo('rice'))));
  assert.deepEqual([photos.cachedThumbUrl(id), live.size, (await photos.usage()).count], [undefined, 0, 0]);
  await photos.storeMealPhoto(id, photo('rice'));
  await relock();
  assert.equal(await shown(await photos.getThumbUrl(id)), 'thumbnail of rice');
  for (const bad of [{ ...photo('big'), full: jpeg('x'.repeat(700 * 1024 + 1)) }, { ...photo('empty'), thumb: jpeg('') }])
    await assert.rejects(photos.storeMealPhoto(newId(), bad), /too large/);
});

test('saves at the same time share one key, and reads of one photo decrypt it once', async () => {
  const ids = Array.from({ length: 5 }, newId);
  await Promise.all(ids.map((id, i) => photos.storeMealPhoto(id, photo(`${i}`), NOW)));
  await relock();
  let decrypted = 0;
  await withPatch(crypto.subtle, 'decrypt', original => function (this: SubtleCrypto, ...args: Parameters<typeof original>) { decrypted++; return original.apply(this, args); }, async () => {
    const urls = await Promise.all([...ids, ...ids].map(id => photos.getThumbUrl(id)));
    assert.deepEqual(await Promise.all(urls.slice(0, 5).map(shown)), ids.map((_, i) => `thumbnail of ${i}`));
    assert.deepEqual([decrypted, new Set(urls).size, live.size], [5, 5, 5]);
  });
  const full = [];
  for (const id of ids.slice(0, 3)) full.push(await photos.getPhotoUrl(id));
  assert.equal(await photos.getPhotoUrl(ids[0]), full[0], 'cached, and now the newest');
  await photos.getPhotoUrl(ids[3]);
  assert.deepEqual([live.size, live.has(full[0]!), live.has(full[1]!), live.has(full[2]!)], [5 + 3, true, false, true]);
});

test('listeners hear about new and removed photos, once for many', async () => {
  let calls = 0;
  const stop = photos.onMealPhotosChange(() => { calls++; });
  const settled = () => new Promise(resolve => setTimeout(resolve, 60));
  const ids = [await stored('rice'), await stored('soup')];
  await settled();
  await relock(); await settled();
  calls = 0;
  await Promise.all(ids.map(photos.getThumbUrl)); await settled();
  assert.equal(calls, 1);
  await photos.deletePhoto(ids[0]); await settled();
  assert.equal(calls, 2);
  void photos.deletePhoto(ids[1]);
  await lockPrivateStorage(); await settled();
  assert.equal(calls, 2, 'nothing is drawn while locked');
  stop();
});

test('clean-up removes only photos nothing points to, after a minimum age and once the change is saved', async () => {
  const [used, unused, recent] = [await stored('used', NOW - DAY), await stored('unused', NOW - DAY), await stored('recent', NOW - 1000)];
  const left = async () => (await Promise.all([used, unused, recent].map(async id => (await photos.getPhotoInfo(id)) !== null)));
  await fullDisk('vault', async () => {
    privateStorage.setItem('meals', 'without the meal');
    assert.equal(await photos.collectUnused([], { now: NOW }), 0, 'the meal is still in the saved data');
  });
  await retryPrivateStorage();
  assert.equal(await photos.collectUnused(new Set([used]), { minAgeMs: 60_000, now: NOW }), 1);
  assert.deepEqual(await left(), [true, false, true]);
  assert.deepEqual([photos.cachedThumbUrl(unused), live.size], [undefined, 2]);
  // A photo saved while the clean-up waits for the vault is not in its list, and must survive it.
  privateStorage.setItem('meals', 'x'.repeat(4_000_000));
  const cleaning = photos.collectUnused([used], { now: NOW });
  const late = newId();
  await Promise.all([cleaning, photos.storeMealPhoto(late, photo('late'), NOW)]);
  assert.equal(await cleaning, 1);
  assert.deepEqual(await left(), [true, false, false]);
  assert.ok(await photos.getPhotoInfo(late));
  await photos.deletePhoto(late);
  assert.equal(await photos.getPhotoInfo(late), null);
});

test('full photos expire by the current setting, thumbnails stay, and nothing else is loaded', async () => {
  const [old, edge, young] = [await stored('old', NOW - 61 * DAY), await stored('edge', NOW - 60 * DAY), await stored('young', NOW - 59 * DAY)];
  const before = await photos.usage();
  const records = await Promise.all([old, edge, young].map(async id => (await photos.readMealPhoto(id))!));
  assert.deepEqual(before, { count: 3, bytes: records.reduce((sum, { bytes }) => sum + bytes, 0),
    fullBytes: records.reduce((sum, { data }) => sum + toBase64(data!).length, 0) });
  await photos.getPhotoUrl(old);
  let loaded = 0;
  await withPatch(IDBObjectStore.prototype, 'get', original => function (this: any, key: any) { if (this.name === 'photos') loaded++; return original.call(this, key); }, async () => {
    assert.equal(await photos.expireFullPhotos(90, NOW), 0);
    assert.equal(await photos.collectUnused([old, edge, young], { now: NOW }), 0);
    await photos.usage();
    assert.equal(loaded, 0);
    assert.equal(await photos.expireFullPhotos(60, NOW), 2);
    assert.equal(loaded, 2);
  });
  assert.deepEqual(await photos.getPhotoInfo(old), { full: false, removedAfterDays: 60 });
  assert.deepEqual(await photos.getPhotoInfo(young), { full: true, removedAfterDays: null });
  assert.equal(await photos.getPhotoUrl(old), null);
  await relock();
  assert.deepEqual(await Promise.all([old, edge, young].map(async id => shown(await photos.getThumbUrl(id)))), ['old', 'edge', 'young'].map(name => `thumbnail of ${name}`));
  assert.equal(await photos.deleteFullPhotos(), 1);
  assert.deepEqual(await photos.getPhotoInfo(young), { full: false, removedAfterDays: null });
  const stripped = (await photos.readMealPhoto(young))!;
  assert.deepEqual([stripped.createdAt, stripped.data, stripped.iv, stripped.full], [NOW - 59 * DAY, undefined, undefined, undefined]);
  assert.deepEqual(await photos.usage(), { count: 3, bytes: records.reduce((sum, { thumb }) => sum + thumb.length, 0), fullBytes: 0 });
});

test('over 300 full photos the oldest lose theirs, never a thumbnail', async () => {
  const ids: string[] = [];
  // The newest is saved first: the date decides, not the order of saving.
  for (let i = 302; i > 0; i--) ids[i] = await stored(`${i}`, NOW + i);
  const { full: _full, fullBytes: _bytes, ...rest } = { ...(await photos.readMealPhoto(ids[1]))! };
  assert.deepEqual([rest.data, rest.iv, rest.bytes, rest.createdAt], [undefined, undefined, rest.thumb.length, NOW + 1]);
  const without = [];
  for (let i = 1; i <= 302; i++) if (!(await photos.getPhotoInfo(ids[i]))!.full) without.push(i);
  assert.deepEqual(without, [1, 2]);
  assert.equal((await photos.usage()).count, 302);
  assert.equal(await shown(await photos.getThumbUrl(ids[1])), 'thumbnail of 1');
});

test('deleting everything removes the database and the key, and wins over saves in flight', async () => {
  const id = await stored('rice');
  await photos.getPhotoUrl(id);
  const saves = Array.from({ length: 3 }, (_, i) => photos.storeMealPhoto(newId(), photo(`${i}`)));
  const read = photos.getThumbUrl(id);
  const results = Promise.allSettled(saves);
  await photos.deleteAllMealPhotos();
  assert.ok((await results).every(({ status }) => status === 'rejected'));
  await read;
  assert.equal(live.size, 0);
  assert.equal((await databases()).includes(MEAL_PHOTO_DB), false);
  assert.equal(privateStorage.getItem(MEAL_PHOTO_KEY), null);
  await flushPrivateStorage();
  // One more save afterwards gets a key of its own.
  const next = await stored('soup');
  await relock();
  assert.equal(await shown(await photos.getThumbUrl(next)), 'thumbnail of soup');
  await lockPrivateStorage();
  await photos.deleteAllMealPhotos();
  assert.equal((await databases()).includes(MEAL_PHOTO_DB), false, 'also while locked');
});

test('a backup always has the thumbnails, and full photos when asked', async () => {
  const [rice, soup] = [await stored('rice'), await stored('soup', NOW - 100 * DAY)];
  await photos.expireFullPhotos(60, NOW);
  const { fullBytes } = await photos.usage();
  const small = await buildBackupFile({ includeFullPhotos: false });
  const large = await buildBackupFile({ includeFullPhotos: true });
  assert.ok(Math.abs(large.size - small.size - fullBytes) < 50, 'usage() says how much the full photos add');
  const text = await large.text();
  assert.doesNotMatch(text, /photo of|thumbnail of/);
  assert.deepEqual(Object.keys(JSON.parse(text)).slice(-2), ['iterations', 'mealPhotos']);

  await emptyBrowser();
  await restoreEncryptedBackup(await small.text()); // What an older version of the app does with this file.
  await unlockPrivateVault(PIN);

  for (const [file, hasFull] of [[small, false], [large, true]] as const) {
    await emptyBrowser();
    await photos.putMealPhoto(newId(), photos.mealPhotoRecord(NOW, { iv: new Uint8Array(12), data: new Uint8Array(20) }, null)); // Left over from another vault.
    assert.deepEqual(await restoreBackupFile(file), { photosMissing: false });
    await unlockPrivateVault(PIN);
    assert.equal((await photos.usage()).count, 2);
    assert.deepEqual(await Promise.all([rice, soup].map(async id => shown(await photos.getThumbUrl(id)))), ['thumbnail of rice', 'thumbnail of soup']);
    assert.equal(await shown(await photos.getPhotoUrl(rice)), hasFull ? 'full photo of rice' : null);
    assert.deepEqual(await photos.getPhotoInfo(soup), { full: false, removedAfterDays: 60 });
    assert.equal(await photos.expireFullPhotos(60, NOW + 59 * DAY), 0);
    assert.equal(await photos.expireFullPhotos(60, NOW + 60 * DAY), hasFull ? 1 : 0, 'the original date still counts');
  }
  assert.ok(MAX_BACKUP_BYTES > photos.MAX_FULL_PHOTOS * Math.ceil((700 * 1024 + 16) / 3) * 4 + 30 * 1024 * 1024);
});

test('backups without photos, and files another program has formatted, restore too', async () => {
  privateStorage.setItem('meals', 'mine');
  assert.equal((await buildBackupFile({ includeFullPhotos: true })).size, (await encryptedBackup()).length, 'no photos: the file is as before');
  const old = await encryptedBackup();
  const id = await stored('rice');
  const compact = JSON.stringify(JSON.parse(await (await buildBackupFile({ includeFullPhotos: true })).text()));
  await emptyBrowser();
  assert.deepEqual(await restoreBackupFile(new Blob([old])), { photosMissing: false });
  await unlockPrivateVault(PIN);
  assert.deepEqual([privateStorage.getItem('meals'), await photos.getThumbUrl(id)], ['mine', null]);
  await emptyBrowser();
  assert.deepEqual(await restoreBackupFile(new Blob([compact])), { photosMissing: false });
  await unlockPrivateVault(PIN);
  assert.equal(await shown(await photos.getPhotoUrl(id)), 'full photo of rice');
});

test('damaged photo records are skipped and never stop the vault', async () => {
  const [rice, soup] = [await stored('rice'), await stored('soup')];
  privateStorage.setItem('meals', 'mine');
  const text = await (await buildBackupFile({ includeFullPhotos: true })).text();
  const file = JSON.parse(text);
  const good = file.mealPhotos.records.find((record: { id: string }) => record.id === rice);
  const other = file.mealPhotos.records.find((record: { id: string }) => record.id === soup);
  const bad = [null, 5, [], {}, { ...good, id: 'x' }, { ...good, id: newId(), createdAt: '1' }, { ...good, id: newId(), createdAt: -1 }, { ...good, id: newId(), createdAt: 1.5 },
    { ...good, id: newId(), thumb: '???' }, { ...good, id: newId(), thumb: '' }, { ...good, id: newId(), thumb: 'A'.repeat(100_000) },
    { ...good, id: newId(), thumbIv: good.thumb }, { ...other, id: rice }];
  const restoredWith = async (mealPhotos: unknown) => {
    await emptyBrowser();
    const result = await restoreBackupFile(new Blob([JSON.stringify({ ...file, mealPhotos })]));
    await unlockPrivateVault(PIN);
    assert.equal(privateStorage.getItem('meals'), 'mine');
    return result.photosMissing;
  };
  assert.equal(await restoredWith({ v: 1, records: [good, ...bad, { ...other, data: 'AAAA' }] }), true);
  assert.equal((await photos.usage()).count, 2);
  assert.equal(await shown(await photos.getPhotoUrl(rice)), 'full photo of rice');
  assert.equal(await shown(await photos.getThumbUrl(soup)), 'thumbnail of soup', 'its full photo is damaged, its thumbnail is not');
  assert.equal((await photos.getPhotoInfo(soup))!.full, false);
  for (const broken of [null, 'x', { v: 2, records: [good] }, { v: 1, records: {} }]) assert.equal(await restoredWith(broken), true);

  for (const cut of [text.slice(0, -60), text.split('\n').slice(0, -3).join('\n')]) { // In the last record, and just before it.
    await emptyBrowser();
    assert.deepEqual(await restoreBackupFile(new Blob([cut])), { photosMissing: true }, 'a cut-off download');
    await unlockPrivateVault(PIN);
    assert.equal(privateStorage.getItem('meals'), 'mine');
    assert.equal((await photos.usage()).count, 1);
  }
});

test('when storage runs out a restore keeps what fits, and a failed one leaves no photos', async () => {
  const ids = [await stored('rice', NOW), await stored('soup', NOW + 1), await stored('egg', NOW + 2)];
  const file = await buildBackupFile({ includeFullPhotos: true });
  await emptyBrowser();
  let written = 0;
  await fullDisk('photos', async () => assert.deepEqual(await restoreBackupFile(file), { photosMissing: true }), value => value.full && ++written > 1);
  await unlockPrivateVault(PIN);
  assert.deepEqual(await Promise.all(ids.map(photos.getPhotoInfo)), [true, false, false].map(full => ({ full, removedAfterDays: null })));
  assert.equal(await shown(await photos.getThumbUrl(ids[2])), 'thumbnail of egg');

  await assert.rejects(restoreBackupFile(file), /without an existing vault/);
  assert.equal((await photos.usage()).count, 3, 'the photos of the open vault are untouched');
  await emptyBrowser();
  await assert.rejects(restoreBackupFile(new Blob([(await file.text()).replace('nutriai-encrypted-vault', 'something-else')])), /Invalid/);
  await fullDisk('vault', () => assert.rejects(restoreBackupFile(file)));
  assert.deepEqual([await vaultExists(), (await databases()).includes(MEAL_PHOTO_DB)], [false, false]);
});

test('the vault can be backed up when the photos cannot be read', async () => {
  await stored('rice');
  privateStorage.setItem('meals', 'mine');
  await withPatch(indexedDB, 'open', original => function (this: IDBFactory, name: string, version?: number) {
    if (name === MEAL_PHOTO_DB) throw new Error('Test failure');
    return original.call(this, name, version);
  } as typeof original, async () => {
    const file = JSON.parse(await (await buildBackupFile({ includeFullPhotos: true })).text());
    assert.deepEqual([file.format, 'mealPhotos' in file], ['nutriai-encrypted-vault', false]);
  });
});

test('pictures are bounded, cropped to a square thumbnail, retried once, and their memory is given back', async () => {
  const canvases: any[] = [];
  let closed = 0;
  let sizes: Record<number, number> = {};
  Object.assign(globalThis, {
    createImageBitmap: async (_file: Blob, options: unknown) => {
      assert.deepEqual(options, { imageOrientation: 'from-image' });
      return { width: 4000, height: 3000, close: () => { closed++; } };
    },
    document: { createElement: () => {
      const canvas: any = { draws: [], qualities: [], toBlob(done: (blob: Blob) => void, type: string, quality: number) {
        canvas.size = [canvas.width, canvas.height]; canvas.qualities.push(quality);
        done(new Blob([new Uint8Array(canvas.width === 128 ? 5000 : sizes[quality])], { type }));
      } };
      canvas.getContext = () => ({ fillRect() {}, drawImage: (_image: unknown, ...numbers: number[]) => canvas.draws.push(numbers) });
      canvases.push(canvas);
      return canvas;
    } },
  });
  const camera = new File(['x'], 'camera.jpg', { type: 'image/jpeg' });
  sizes = { 0.8: 300_000 };
  const prepared = await prepareMealPhoto(camera);
  assert.deepEqual([prepared.full.size, prepared.thumb.size, prepared.full.type], [300_000, 5000, 'image/jpeg']);
  const [full, thumb] = canvases;
  assert.deepEqual([full.size, full.draws, full.qualities], [[1280, 960], [[0, 0, 1280, 960]], [0.8]]);
  assert.deepEqual([thumb.size, thumb.draws, thumb.qualities], [[128, 128], [[160, 0, 960, 960, 0, 0, 128, 128]], [0.7]]);

  sizes = { 0.8: 800_000, 0.7: 600_000 };
  assert.equal((await prepareMealPhoto(camera)).full.size, 600_000);
  sizes = { 0.8: 900_000, 0.7: 800_000 };
  await assert.rejects(prepareMealPhoto(camera), /too large/);
  assert.equal(closed, 3);
  assert.ok(canvases.every(({ width, height }) => width === 0 && height === 0));

  sizes = { 0.8: 300_000 };
  const id = await photos.savePhoto(camera);
  await relock();
  assert.equal(live.get((await photos.getPhotoUrl(id))!)!.size, 300_000);
  const slow = photos.savePhoto(camera);
  const count = made;
  await lockPrivateStorage();
  const saved = await slow;
  assert.equal(made, count, 'locked while the picture was being prepared');
  await unlockPrivateVault(PIN);
  assert.ok(await photos.getThumbUrl(saved));
  const cancelled = photos.savePhoto(camera);
  await photos.deleteAllMealPhotos();
  await assert.rejects(cancelled, /deleted/);
  assert.deepEqual(await photos.usage(), { count: 0, bytes: 0, fullBytes: 0 });

  await assert.rejects(prepareMealPhoto(new Blob(['x'], { type: 'image/gif' })), /JPEG, PNG or WebP/);
  await assert.rejects(prepareMealPhoto(new Blob([], { type: 'image/png' })), /12 MB/);
  // The photo for the AI scan is prepared as it always was.
  sizes = { 0.85: 1_000_000 };
  assert.equal((await prepareFoodPhoto(camera)).size, 1_000_000);
  assert.deepEqual([canvases.at(-1).size, canvases.at(-1).draws, canvases.at(-1).qualities], [[1600, 1200], [[0, 0, 1600, 1200]], [0.85]]);
  sizes = { 0.85: 4 * 1024 * 1024 + 1 };
  await assert.rejects(prepareFoodPhoto(camera), /too large/);
});
