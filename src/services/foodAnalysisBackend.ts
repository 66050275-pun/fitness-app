import type { Language } from '../i18n/index.ts';
import type { FoodAnalysisProgress } from '../types/index.ts';

export interface FoodAnalysisRequest {
  /** JPEG resized locally and re-encoded without the original filename/EXIF metadata. */
  photo: Blob;
  /** Optional side view of the same serving, prepared the same way. Sent only together with the photo, when the AI is needed. */
  sidePhoto?: Blob;
  /** Asked right before the upload: false when the user has switched detailed mode off in the meantime. */
  maySendSidePhoto?: () => boolean;
  /** Optional user-supplied dish name; untrusted text, bounded to 160 characters. */
  dishHint?: string;
  language: Language;
  signal: AbortSignal;
  /** Completed workflow milestones from the backend, never a simulated provider percentage. */
  onProgress?: (progress: FoodAnalysisProgress) => void;
  /** Go straight to the AI: the user already turned down the food library for this photo. */
  skipLibrary?: boolean;
  /** The user's setting. False leaves the photo's fingerprint to the server. */
  recogniseOnDevice?: boolean;
  /** Awaited right before the photo is sent, so only real image requests are spaced out. Used with the library on. */
  beforePhotoUpload?: () => Promise<void>;
}

export interface FoodSelectionRequest extends Pick<FoodAnalysisRequest, 'language' | 'signal' | 'onProgress'> {
  selectionToken: string;
  candidateId: string;
}

export interface FoodLibraryBackend {
  /** Reports a wrong library match. The token came with that result and is only valid in this session. */
  rejectMatch(token: string, options: { language: Language; signal: AbortSignal }): Promise<void>;
}

export interface FoodAnalysisBackend {
  label: string;
  /** Public-facing photo processing/retention notice. Supply both supported languages. */
  photoProcessingNotice: Record<Language, string>;
  analyze(request: FoodAnalysisRequest): Promise<unknown>;
  /** Resume detailed nutrition for one server-validated candidate without uploading the photo again. Can be repeated
   * with the same token until a result came out, at least five seconds apart. */
  confirmSelection?(request: FoodSelectionRequest): Promise<unknown>;
  /** Forget what the server keeps under this token: choices, or a result with nutrients missing. */
  discardSelection?(token: string): void;
  /** One more run for the nutrients a result came without, by the token in its missingNutrients. No photo is sent.
   * Can be repeated until an answer came out, at least five seconds apart. */
  completeNutrients?(token: string, options: Pick<FoodAnalysisRequest, 'language' | 'signal' | 'onProgress'>): Promise<unknown>;
  /** Present only while the server offers the shared food library. */
  library?: FoodLibraryBackend;
}

let backend: FoodAnalysisBackend | null = null;

/**
 * Register only from trusted application code after backend/authentication details are agreed.
 * The implementation must call NutriAI's backend, which holds provider credentials.
 * There is deliberately no default endpoint, frontend API key or automatic upload.
 */
export function registerFoodAnalysisBackend(next: FoodAnalysisBackend | null): void {
  if (next && (!next.label.trim() || !next.photoProcessingNotice.en.trim() || !next.photoProcessingNotice.th.trim()))
    throw new Error('Food analysis needs a provider label and a localized privacy notice.');
  backend = next;
}

export function getFoodAnalysisBackend(): FoodAnalysisBackend | null { return backend; }
