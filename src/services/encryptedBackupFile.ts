/**
 * The backup file: the encrypted vault, and since v1.10 the meal photos in the same JSON object. The photos are
 * already encrypted; their key is inside the vault. Older versions of the app ignore the extra field.
 */
import { encryptedBackup, restoreEncryptedBackup, toBase64 } from './privateStorage.ts';
import { MAX_FULL_BYTES, MAX_THUMB_BYTES } from './mealPhotoImage.ts';
import { capFullPhotos, clearMealPhotos, isMealPhotoId, mealPhotoIds, mealPhotoRecord, putMealPhoto, readMealPhoto, type SealedPhoto } from './mealPhotoStore.ts';

/** 300 full photos are 274 MB as base64. The rest is for the vault, 30 MB as before, and over 10,000 thumbnails. */
export const MAX_BACKUP_BYTES = 400 * 1024 * 1024;
const READ_BYTES = 4 * 1024 * 1024;
// One record on each line between these two, so a phone can write and read the file a piece at a time.
const PHOTOS_START = '  "mealPhotos": {"v":1,"records":[';
const PHOTOS_END = ']}';
const TAG_BYTES = 16;

async function photoLines(includeFullPhotos: boolean): Promise<Blob[]> {
  const lines: Blob[] = [];
  for (const id of await mealPhotoIds()) {
    const photo = await readMealPhoto(id).catch(() => undefined);
    if (!photo) continue;
    const full = includeFullPhotos && photo.iv && photo.data ? { iv: toBase64(photo.iv), data: toBase64(photo.data) } : {};
    lines.push(new Blob([lines.length ? ',\n' : '', JSON.stringify({ id, createdAt: photo.createdAt, removedAfterDays: photo.removedAfterDays,
      thumbIv: toBase64(photo.thumbIv), thumb: toBase64(photo.thumb), ...full })]));
  }
  return lines;
}
export async function buildBackupFile({ includeFullPhotos }: { includeFullPhotos: boolean }): Promise<Blob> {
  const type = 'application/json';
  const vault = await encryptedBackup();
  // This file may be the only way to rescue unsaved data, so trouble with the photos must not stop it.
  const photos = await photoLines(includeFullPhotos).catch(() => []);
  return new Blob(photos.length ? [vault.slice(0, vault.lastIndexOf('\n}')), `,\n${PHOTOS_START}\n`, ...photos, `\n${PHOTOS_END}\n}`] : [vault], { type });
}

async function* linesOf(file: Blob): AsyncGenerator<string> {
  let rest = '';
  for (let start = 0; start < file.size; start += READ_BYTES) {
    const lines = (rest + await file.slice(start, start + READ_BYTES).text()).split('\n');
    rest = lines.pop()!;
    yield* lines;
  }
  yield rest;
}
/** The vault part as a JSON text of its own, or the whole file when it was not written line by line. */
async function readVault(file: Blob): Promise<{ text: string; byLine: boolean }> {
  const lines: string[] = [];
  for await (const line of linesOf(file)) {
    if (line === PHOTOS_START) return { text: `${lines.join('\n').replace(/,$/, '')}\n}`, byLine: true };
    lines.push(line);
  }
  return { text: lines.join('\n'), byLine: false };
}
function parsed(line: string): unknown { try { return JSON.parse(line); } catch { return null; } }
/** Null stands for a record that cannot be read. */
async function* photosOf(file: Blob, vault: { text: string; byLine: boolean }): AsyncGenerator<unknown> {
  if (!vault.byLine) {
    const { mealPhotos } = JSON.parse(vault.text) as { mealPhotos?: { v?: unknown; records?: unknown } | null };
    if (mealPhotos === undefined) return;
    if (mealPhotos?.v === 1 && Array.isArray(mealPhotos.records)) yield* mealPhotos.records; else yield null;
    return;
  }
  let started = false;
  for await (const line of linesOf(file)) {
    if (started && line === PHOTOS_END) return;
    if (started) yield parsed(line.replace(/,$/, ''));
    started ||= line === PHOTOS_START;
  }
  yield null; // The end is missing: the file was cut off.
}

function decoded(text: unknown, min: number, max: number): Uint8Array<ArrayBuffer> | null {
  if (typeof text !== 'string' || text.length % 4 || text.length > Math.ceil(max / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null;
  const binary = atob(text);
  if (binary.length < min || binary.length > max) return null;
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
function sealed(ivText: unknown, dataText: unknown, maxBytes: number): SealedPhoto | null {
  const iv = decoded(ivText, 12, 12);
  const data = decoded(dataText, TAG_BYTES + 1, TAG_BYTES + maxBytes);
  return iv && data ? { iv, data } : null;
}
/** Thumbnails first, because they are small and stay for good; then the full photos, as many as fit. */
async function restorePhotos(photos: () => AsyncGenerator<unknown>): Promise<{ photosMissing: boolean }> {
  let photosMissing = false;
  for (const part of ['thumb', 'full'] as const) {
    const seen = new Set<string>();
    for await (const raw of photos()) {
      const { id, createdAt, removedAfterDays, thumbIv, thumb, iv, data } = (raw ?? {}) as Record<string, unknown>;
      const small = sealed(thumbIv, thumb, MAX_THUMB_BYTES);
      if (!isMealPhotoId(id) || seen.has(id) || !small || !Number.isSafeInteger(createdAt) || (createdAt as number) < 0) { photosMissing = true; continue; }
      seen.add(id);
      const hasFull = iv !== undefined || data !== undefined;
      if (part === 'full' && !hasFull) continue;
      const full = part === 'full' ? sealed(iv, data, MAX_FULL_BYTES) : null;
      if (part === 'full' && !full) { photosMissing = true; continue; }
      const days = !hasFull && Number.isInteger(removedAfterDays) && (removedAfterDays as number) > 0 ? removedAfterDays as number : null;
      await putMealPhoto(id, mealPhotoRecord(createdAt as number, small, full, days));
    }
  }
  await capFullPhotos();
  return { photosMissing };
}
export async function restoreBackupFile(file: Blob): Promise<{ photosMissing: boolean }> {
  const vault = await readVault(file);
  // First, because it also checks that a restore is allowed: if it fails, no photo has been touched.
  await restoreEncryptedBackup(vault.text);
  await clearMealPhotos().catch(() => {}); // Photos of a vault that is gone.
  try { return await restorePhotos(() => photosOf(file, vault)); }
  catch { return { photosMissing: true }; }
}
