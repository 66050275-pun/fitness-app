import model from '../data/foodEmbeddingModel.json' with { type: 'json' };

/** When a photo may be recognised on this phone, and when to give up and use the photo path instead. */
export type FoodEmbeddingProgress = { phase: 'downloading'; percent: number } | { phase: 'fingerprint' };

export interface FoodEmbedder {
  embed(photo: Blob, options: { signal: AbortSignal; onProgress?: (progress: FoodEmbeddingProgress) => void }): Promise<number[]>;
}

export interface FingerprintOptions {
  enabled: boolean;
  signal: AbortSignal;
  onProgress?: (progress: FoodEmbeddingProgress) => void;
}

/** Another try would fail the same way: the wrong file, or a runtime this browser cannot run. */
export class RecogniserUnusableError extends Error {}

/** The browser features the recogniser needs; tests pass a smaller phone. */
export interface PhoneScope {
  WebAssembly?: Pick<typeof WebAssembly, 'validate'>;
  Worker?: unknown;
  caches?: unknown;
  crypto?: { subtle?: unknown };
  navigator?: { deviceMemory?: number; connection?: { saveData?: boolean } };
}

const LIMITS = {
  /** Waiting for the one-time download. After this the photo goes to the server and the download carries on. */
  loadMs: 20_000,
  embedMs: 5_000,
};

// The smallest module that uses a 128-bit instruction. The runtime needs SIMD, so check before downloading it.
const SIMD_MODULE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0,
  65, 0, 253, 15, 253, 98, 11]);

export function canRecogniseOnPhone(scope: PhoneScope): boolean {
  try {
    const memory = scope.navigator?.deviceMemory;
    if (scope.navigator?.connection?.saveData || (typeof memory === 'number' && memory < 2)) return false;
    return !!scope.Worker && !!scope.caches && !!scope.crypto?.subtle && !!scope.WebAssembly?.validate(SIMD_MODULE);
  } catch { return false; } // Reading `caches` throws in some restricted frames.
}

const aborted = () => new DOMException('Aborted', 'AbortError');
const isVector = (value: unknown): value is number[] =>
  Array.isArray(value) && value.length === model.dimensions && value.every(Number.isFinite);

export function createFoodFingerprinter(scope: PhoneScope, limits = LIMITS) {
  let embedder: FoodEmbedder | null = null;
  let unusable = false;
  let loadWasSlow = false;

  return {
    register(next: FoodEmbedder | null): void { embedder = next; unusable = false; loadWasSlow = false; },

    async fingerprint(photo: Blob, { enabled, signal, onProgress }: FingerprintOptions): Promise<number[] | null> {
      if (signal.aborted) throw aborted();
      const current = embedder;
      if (!enabled || !current || unusable || !canRecogniseOnPhone(scope)) return null;

      const attempt = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let settled = false;
      let cancel = () => {};
      try {
        return await new Promise<number[] | null>((resolve, reject) => {
          cancel = () => reject(aborted());
          signal.addEventListener('abort', cancel, { once: true });
          timer = setTimeout(() => { loadWasSlow = true; resolve(null); }, limits.loadMs);
          (async () => current.embed(photo, { signal: attempt.signal, onProgress: progress => {
            if (settled) return;
            if (progress.phase === 'fingerprint') {
              loadWasSlow = false;
              clearTimeout(timer);
              timer = setTimeout(() => { if (embedder === current) unusable = true; resolve(null); }, limits.embedMs);
            } else if (loadWasSlow) {
              // One photo already waited for this download. The rest of the queue does not have to.
              resolve(null);
              return;
            }
            try { onProgress?.(progress); } catch { /* A view callback cannot fail the scan. */ }
          } }))().then(vector => resolve(isVector(vector) ? vector : null), error => {
            if (!settled && embedder === current && error instanceof RecogniserUnusableError) unusable = true;
            resolve(null);
          });
        });
      } finally {
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        attempt.abort(); // Stops work nobody is waiting for. A download that has started still finishes.
      }
    },
  };
}
