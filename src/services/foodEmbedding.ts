import model from '../data/foodEmbeddingModel.json' with { type: 'json' };
import { createFoodFingerprinter } from './foodEmbeddingRules.ts';
import type { FingerprintOptions, FoodEmbedder, PhoneScope } from './foodEmbeddingRules.ts';

export type { FoodEmbedder, FoodEmbeddingProgress } from './foodEmbeddingRules.ts';

export const FOOD_EMBEDDING_MODEL_ID: string = model.id;
/** What the first scan really transfers: the 24.4 MB model and the compressed runtime. */
export const FOOD_RECOGNISER_DOWNLOAD_MB: number = 29;

const phone = createFoodFingerprinter(globalThis as PhoneScope);

/** main.ts registers the worker-backed recogniser. Registering again forgets this session's failures. */
export function registerFoodEmbedder(next: FoodEmbedder | null): void { phone.register(next); }

/** The photo's fingerprint, or null when the photo path must be used. Throws only AbortError, when the caller cancelled. */
export function fingerprintFoodPhoto(photo: Blob, options: FingerprintOptions): Promise<number[] | null> {
  return phone.fingerprint(photo, options);
}
