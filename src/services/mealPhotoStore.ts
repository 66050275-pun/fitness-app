/**
 * Meal photos, on this device only. One random key encrypts them all. It lives in the private vault, so the PIN
 * protects it and a new PIN needs no re-encryption. The photos stay out of the vault, which is rewritten on every save.
 */
import { flushPrivateStorage, fromBase64, isVaultUnlocked, onSaveStatus, privateStorage, toBase64 } from './privateStorage.ts';
import { MAX_FULL_BYTES, MAX_THUMB_BYTES, prepareMealPhoto, type PreparedMealPhoto } from './mealPhotoImage.ts';
import { PHOTO_TOO_LARGE } from './foodPhotoService.ts';
import { isMealPhotoId } from '../utils/mealPhotoId.ts';

export type { PreparedMealPhoto } from './mealPhotoImage.ts';
export { isMealPhotoId } from '../utils/mealPhotoId.ts';
export const MEAL_PHOTO_DB = 'nutriai_meal_photos';
export const MEAL_PHOTO_KEY = 'nutriai_meal_photo_key';
export const MAX_FULL_PHOTOS = 300;
const STORE = 'photos';
const MAX_FULL_URLS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
export const PHOTO_STORAGE_FAILED = 'Meal photos could not be read or saved. Storage may be full or blocked.';

type Part = 'thumb' | 'full';
export interface SealedPhoto { iv: Uint8Array<ArrayBuffer>; data: Uint8Array<ArrayBuffer> }
export interface MealPhotoRecord {
  v: 1; createdAt: number; bytes: number;
  thumbIv: Uint8Array<ArrayBuffer>; thumb: Uint8Array<ArrayBuffer>;
  /** These four exist only while the full photo does, so the 'full' index lists exactly the photos that have one. */
  full?: 1; fullBytes?: number; iv?: Uint8Array<ArrayBuffer>; data?: Uint8Array<ArrayBuffer>;
  /** The retention setting that removed the full photo; null when something else did. */
  removedAfterDays: number | null;
}
export function mealPhotoRecord(createdAt: number, thumb: SealedPhoto, full: SealedPhoto | null, removedAfterDays: number | null = null): MealPhotoRecord {
  return { v: 1, createdAt, bytes: thumb.data.byteLength + (full?.data.byteLength ?? 0), thumbIv: thumb.iv, thumb: thumb.data,
    ...(full ? { full: 1, fullBytes: full.data.byteLength, iv: full.iv, data: full.data } : {}), removedAfterDays };
}

// ─── Database ─────────────────────────────────────────────────────────────────

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(MEAL_PHOTO_DB, 1);
    request.onupgradeneeded = () => {
      const photos = request.result.createObjectStore(STORE);
      photos.createIndex('all', ['createdAt', 'bytes']);
      photos.createIndex('full', ['full', 'createdAt', 'fullBytes']);
    };
    request.onerror = () => reject(new Error(PHOTO_STORAGE_FAILED));
    request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result); };
  });
}
async function transact<T>(mode: IDBTransactionMode, work: (photos: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDB();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(new Error(PHOTO_STORAGE_FAILED));
    });
  } finally { db.close(); }
}
/** Index keys, oldest first. Never the records: 300 full photos are too much memory for a phone. */
async function indexKeys(index: 'all' | 'full'): Promise<{ id: string; key: number[] }[]> {
  const found: { id: string; key: number[] }[] = [];
  await transact('readonly', photos => {
    const request = photos.index(index).openKeyCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (cursor) { found.push({ id: cursor.primaryKey as string, key: cursor.key as number[] }); cursor.continue(); }
    };
    return request;
  });
  return found;
}
/** Another tab in the middle of a read delays this for a moment; it closes its connection when asked to. */
function dropDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(MEAL_PHOTO_DB);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(new Error(PHOTO_STORAGE_FAILED));
  });
}
/** Writes and clean-ups run one after another, so none can undo or miss what another is doing. */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job);
  queue = run.catch(() => {});
  return run;
}

// ─── Key and encryption ───────────────────────────────────────────────────────

interface PhotoKey { raw: string; key: Promise<CryptoKey>; saved: boolean }
let photoKey: PhotoKey | null = null;
/** Throws while the vault is locked. Has no await before the new key is stored, so two saves cannot make two keys. */
function getPhotoKey(create: boolean): PhotoKey | null {
  let raw = privateStorage.getItem(MEAL_PHOTO_KEY);
  const isNew = raw === null;
  if (raw === null) {
    if (!create) return null;
    raw = toBase64(crypto.getRandomValues(new Uint8Array(32)));
    privateStorage.setItem(MEAL_PHOTO_KEY, raw);
  }
  // Not replaced with a new key: that would make every stored photo unreadable without a word.
  if (!/^[A-Za-z0-9+/]{43}=$/.test(raw)) throw new Error('The key for your meal photos is damaged. Delete all meal photos to start again.');
  if (photoKey?.raw !== raw) {
    photoKey = { raw, saved: !isNew, key: crypto.subtle.importKey('raw', fromBase64(raw), 'AES-GCM', false, ['encrypt', 'decrypt']) };
  }
  return photoKey;
}
/** Bound to the photo and the part, so records cannot be swapped, nor a thumbnail passed off as the full photo. */
const cipher = (id: string, part: Part, iv: Uint8Array<ArrayBuffer>) =>
  ({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(`NutriAI meal photo v1:${id}:${part}`) });
async function seal(key: CryptoKey, id: string, part: Part, blob: Blob): Promise<SealedPhoto> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv, data: new Uint8Array(await crypto.subtle.encrypt(cipher(id, part, iv), key, await blob.arrayBuffer())) };
}

// ─── Object URLs ──────────────────────────────────────────────────────────────

const urls: Record<Part, Map<string, string>> = { thumb: new Map(), full: new Map() };
/** A finished photo is used only if its entry is still here: locking and deleting remove it. */
const loading = new Map<string, Promise<string | null>>();
let session = 0; // One more at every lock.
let wipes = 0; // One more at every "delete all".

function remember(part: Part, id: string, blob: Blob): string {
  const url = URL.createObjectURL(blob);
  urls[part].set(id, url);
  if (part === 'full' && urls.full.size > MAX_FULL_URLS) forget(urls.full.keys().next().value!, ['full']);
  return url;
}
function forget(id: string, parts: Part[] = ['thumb', 'full']): void {
  for (const part of parts) {
    const url = urls[part].get(id);
    if (url) URL.revokeObjectURL(url);
    urls[part].delete(id); loading.delete(`${part}:${id}`);
  }
}
function forgetAll(): void {
  for (const cache of Object.values(urls)) { cache.forEach(url => URL.revokeObjectURL(url)); cache.clear(); }
  loading.clear();
}
onSaveStatus(status => { if (status === 'locked') { session++; photoKey = null; forgetAll(); } });

const listeners = new Set<() => void>();
let notice: ReturnType<typeof setTimeout> | undefined;
/** Many changes close together make one call: a diary full of thumbnails must not redraw once for each. */
function changed(): void {
  notice ??= setTimeout(() => { notice = undefined; if (isVaultUnlocked()) listeners.forEach(listener => listener()); }, 30);
}
export function onMealPhotosChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

async function decrypt(part: Part, id: string): Promise<Blob | null> {
  const key = isVaultUnlocked() ? getPhotoKey(false) : null;
  if (!key) return null;
  if (part === 'full') await queue; // A photo taken a moment ago may still be on its way to storage.
  const record = await transact<MealPhotoRecord | undefined>('readonly', photos => photos.get(id));
  const [iv, data] = part === 'thumb' ? [record?.thumbIv, record?.thumb] : [record?.iv, record?.data];
  return iv && data ? new Blob([await crypto.subtle.decrypt(cipher(id, part, iv), await key.key, data)], { type: 'image/jpeg' }) : null;
}
function photoUrl(part: Part, id: string): Promise<string | null> {
  const cached = urls[part].get(id);
  if (cached) { urls[part].delete(id); urls[part].set(id, cached); return Promise.resolve(cached); } // Now the newest.
  const slot = `${part}:${id}`;
  const running = loading.get(slot);
  if (running) return running;
  const load: Promise<string | null> = decrypt(part, id).catch(() => null).then(blob => {
    if (loading.get(slot) !== load) return urls[part].get(id) ?? null;
    loading.delete(slot);
    if (!blob) return null;
    changed();
    return remember(part, id, blob);
  });
  loading.set(slot, load);
  return load;
}
export function cachedThumbUrl(id: string): string | undefined { return urls.thumb.get(id); }
/** Null for every photo that cannot be shown: missing, locked, damaged or encrypted with another key. */
export async function getThumbUrl(id: string): Promise<string | null> { return photoUrl('thumb', id); }
/** Null when the full photo is gone. The last three stay usable; older URLs are revoked. */
export async function getPhotoUrl(id: string): Promise<string | null> { return photoUrl('full', id); }
export async function getPhotoInfo(id: string): Promise<{ full: boolean; removedAfterDays: number | null } | null> {
  await queue;
  const record = await readMealPhoto(id);
  return record ? { full: record.full === 1, removedAfterDays: record.removedAfterDays } : null;
}

// ─── Saving ───────────────────────────────────────────────────────────────────

/** Taken before the first await of a save, which may then finish after the vault locks. */
const startSave = () => ({ key: getPhotoKey(true)!, session, wipes });

async function save(id: string, photo: PreparedMealPhoto, now: number, start: ReturnType<typeof startSave>): Promise<void> {
  if (!photo.full.size || photo.full.size > MAX_FULL_BYTES || !photo.thumb.size || photo.thumb.size > MAX_THUMB_BYTES) throw new Error(PHOTO_TOO_LARGE);
  let url: string | undefined;
  if (start.session === session && start.wipes === wipes) { forget(id); url = remember('thumb', id, photo.thumb); changed(); }
  try {
    await inTurn(async () => {
      // A photo must never be encrypted with a key that could still be lost.
      if (!start.key.saved) { await flushPrivateStorage(); start.key.saved = true; }
      const key = await start.key.key;
      const record = mealPhotoRecord(now, await seal(key, id, 'thumb', photo.thumb), await seal(key, id, 'full', photo.full));
      if (start.wipes !== wipes) throw new Error('Meal photos were deleted.');
      await putMealPhoto(id, record);
      await capFullPhotos().catch(() => {}); // The photo is safe; the next save tries again.
    });
    changed();
  } catch (error) {
    if (url && urls.thumb.get(id) === url) { forget(id); changed(); }
    throw error;
  }
}
/** The thumbnail shows at once. Rejects, and takes it back, if the photo could not be stored. */
export async function storeMealPhoto(id: string, photo: PreparedMealPhoto, now = Date.now()): Promise<void> {
  if (!isMealPhotoId(id)) throw new Error('Invalid meal photo id.');
  await save(id, photo, now, startSave());
}
export async function savePhoto(blob: Blob, id: string = crypto.randomUUID()): Promise<string> {
  if (!isMealPhotoId(id)) throw new Error('Invalid meal photo id.');
  const start = startSave();
  await save(id, await prepareMealPhoto(blob), Date.now(), start);
  return id;
}

// ─── Clean-up ─────────────────────────────────────────────────────────────────

async function removePhotos(ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  await transact('readwrite', photos => ids.map(id => photos.delete(id)).at(-1)!);
  ids.forEach(id => forget(id)); changed();
  return ids.length;
}
/** Keeps the thumbnails. Each record is rewritten on its own, so only one full photo is in memory. */
async function removeFullPhotos(ids: string[], removedAfterDays: number | null = null): Promise<number> {
  for (const id of ids) {
    await transact('readwrite', photos => {
      const request: IDBRequest<MealPhotoRecord | undefined> = photos.get(id);
      request.onsuccess = () => {
        const old = request.result;
        if (old) photos.put(mealPhotoRecord(old.createdAt, { iv: old.thumbIv, data: old.thumb }, null, removedAfterDays), id);
      };
      return request;
    });
    forget(id, ['full']); changed();
  }
  return ids.length;
}
export async function capFullPhotos(): Promise<void> {
  const extra = await transact('readonly', photos => photos.index('full').count()) - MAX_FULL_PHOTOS;
  if (extra > 0) await removeFullPhotos((await indexKeys('full')).slice(0, extra).map(({ id }) => id));
}
export async function deletePhoto(id: string): Promise<void> { await inTurn(() => removePhotos([id])); }
/** Deletes every photo no meal, dish or batch points to, thumbnails included. Does nothing while the vault is locked. */
export async function collectUnused(referenced: Iterable<string>, { minAgeMs = 0, now = Date.now() } = {}): Promise<number> {
  const keep = new Set(referenced);
  if (!isVaultUnlocked()) return 0;
  return inTurn(async () => {
    // If deleting the meal was not saved, the meal comes back at the next start and still needs its photo.
    try { await flushPrivateStorage(); } catch { return 0; }
    return removePhotos((await indexKeys('all'))
      .filter(({ id, key: [createdAt] }) => !keep.has(id) && Math.abs(now - createdAt) >= minAgeMs).map(({ id }) => id));
  });
}
/** Those in `keep` never get too old. */
export async function expireFullPhotos(days: number, now = Date.now(), keep: readonly string[] = []): Promise<number> {
  return inTurn(async () => removeFullPhotos((await indexKeys('full'))
    .filter(({ id, key: [, createdAt] }) => createdAt + days * DAY_MS <= now && !keep.includes(id)).map(({ id }) => id), days));
}
export async function deleteFullPhotos(): Promise<number> {
  return inTurn(async () => removeFullPhotos((await indexKeys('full')).map(({ id }) => id)));
}
/** Saves already running end before the database goes; the ones that have not written yet give up. */
export async function deleteAllMealPhotos(): Promise<void> {
  wipes++; photoKey = null; forgetAll();
  if (isVaultUnlocked() && privateStorage.getItem(MEAL_PHOTO_KEY) !== null) privateStorage.removeItem(MEAL_PHOTO_KEY);
  await inTurn(dropDatabase);
  changed();
}
/** fullBytes is what the full photos add to a backup file, where they are written as base64. */
export async function usage(): Promise<{ count: number; bytes: number; fullBytes: number }> {
  const all = await indexKeys('all');
  const full = await indexKeys('full');
  return { count: all.length, bytes: all.reduce((sum, { key }) => sum + key[1], 0),
    fullBytes: full.reduce((sum, { key }) => sum + Math.ceil(key[2] / 3) * 4, 0) };
}

// ─── For the backup file, which holds the records as they are: still encrypted ───

export async function mealPhotoIds(): Promise<string[]> { await queue; return (await indexKeys('all')).map(({ id }) => id); }
export function readMealPhoto(id: string): Promise<MealPhotoRecord | undefined> { return transact('readonly', photos => photos.get(id)); }
export function clearMealPhotos(): Promise<void> { return inTurn(dropDatabase); }
export async function putMealPhoto(id: string, record: MealPhotoRecord): Promise<void> { await transact('readwrite', photos => photos.put(record, id)); }
