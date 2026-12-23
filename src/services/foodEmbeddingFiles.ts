import model from '../data/foodEmbeddingModel.json' with { type: 'json' };
import { RecogniserUnusableError } from './foodEmbeddingRules.ts';

/** The two files the recogniser needs: downloaded once, checked, and kept in this browser's Cache Storage. */
export interface RecogniserFile { name: string; url: string; bytes: number; sha256: string; credentials: RequestCredentials }
export type LoadRecogniserFiles = (onPercent: (percent: number) => void, signal?: AbortSignal) => Promise<ArrayBuffer[]>;

const CACHE_PREFIX = 'nutriai-food-recogniser:';
const CACHE_NAME = CACHE_PREFIX + model.id;
/** Give up on a connection that stopped sending, so a later scan can start again. */
const STALL_MS = 60_000;
// Cache keys must look like web addresses. This one is only a label and is never requested.
const cacheKey = (file: RecogniserFile) => `https://nutriai.invalid/${model.id}/${file.name}`;

async function isIntact(content: ArrayBuffer, file: RecogniserFile): Promise<boolean> {
  if (content.byteLength !== file.bytes) return false;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', content));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') === file.sha256;
}

async function download(file: RecogniserFile, onBytes: (count: number) => void, signal?: AbortSignal): Promise<ArrayBuffer> {
  const request = new AbortController();
  const stop = () => request.abort();
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) stop();
  let timer = setTimeout(stop, STALL_MS);
  try {
    const response = await fetch(file.url, { credentials: file.credentials, referrerPolicy: 'no-referrer', signal: request.signal,
      cache: 'no-store' }); // Cache Storage keeps the checked copy; a second one would only use the phone's space.
    if (!response.ok || !response.body) throw new Error('The dish recogniser could not be downloaded.');
    const content = new Uint8Array(file.bytes);
    const reader = response.body.getReader();
    let received = 0;
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      clearTimeout(timer); timer = setTimeout(stop, STALL_MS);
      if (received + part.value.length > file.bytes) {
        stop();
        throw new RecogniserUnusableError('The dish recogniser file is not the expected one.');
      }
      content.set(part.value, received);
      received += part.value.length; onBytes(part.value.length);
    }
    if (received < file.bytes) throw new Error('The dish recogniser download stopped early.');
    if (!await isIntact(content.buffer, file)) throw new RecogniserUnusableError('The dish recogniser file is not the expected one.');
    return content.buffer;
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
}

/** Files are fetched in the order given, so a missing small file is noticed before the large one is downloaded. */
export function createRecogniserFiles(files: RecogniserFile[]): LoadRecogniserFiles {
  // Used only when the browser refuses to store a file, so that a restart does not download it again.
  const unsaved = new Map<string, Blob>();

  // Every storage error below means "not cached": the recogniser still works, it just is not kept.
  async function readSaved(file: RecogniserFile): Promise<ArrayBuffer | null> {
    try {
      const saved = unsaved.get(file.name) ?? await (await caches.open(CACHE_NAME)).match(cacheKey(file));
      const content = await saved?.arrayBuffer();
      return content && await isIntact(content, file) ? content : null;
    } catch { return null; }
  }

  async function save(file: RecogniserFile, content: ArrayBuffer): Promise<void> {
    try { await (await caches.open(CACHE_NAME)).put(cacheKey(file), new Response(content)); }
    catch { unsaved.set(file.name, new Blob([content])); }
  }

  async function removeOldCopies(): Promise<void> {
    try {
      for (const name of await caches.keys())
        if (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME) await caches.delete(name);
      const cache = await caches.open(CACHE_NAME);
      const current = new Set(files.map(cacheKey));
      for (const request of await cache.keys()) if (!current.has(request.url)) await cache.delete(request);
    } catch { /* Old copies only take up space. */ }
  }

  return async (onPercent, signal) => {
    const contents = await Promise.all(files.map(readSaved));
    const missing = files.filter((_, index) => !contents[index]);
    const total = missing.reduce((sum, file) => sum + file.bytes, 0);
    let received = 0, shown = -1;
    const advance = (count: number) => {
      received += count;
      const percent = Math.floor(received / total * 100);
      if (percent !== shown) { shown = percent; onPercent(percent); }
    };
    if (missing.length) advance(0);
    for (const file of missing) {
      const content = await download(file, advance, signal);
      await save(file, content);
      contents[files.indexOf(file)] = content;
    }
    void removeOldCopies();
    return contents as ArrayBuffer[];
  };
}
