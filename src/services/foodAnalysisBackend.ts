import type { Language } from '../i18n/index.ts';
import type { FoodAnalysisProgress } from '../types/index.ts';

/** What makes one photo a scan with credits. */
export interface PaidUpload {
  /** The number of the request, of the scan and of its credits. */
  jobId: string;
  token: string;
  /** Whoever has it can ask for the result later. */
  resumeKey: string;
  /** Called in the moment the photo goes out. Before that nothing can have cost anything. */
  onSent(): void;
  /** The photo is with the AI now, for this many credits. */
  onCharged(credits: number): void;
}
/** What the wait before an upload has ended with. `libraryOnly`: this photo must not go to the AI. */
export type UploadPass = PaidUpload | { libraryOnly: true } | void;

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
  /** Awaited right before the photo is sent, so only real image requests are spaced out. Used with the library on, and with credits.
   * `canBeInLibrary`: the server can still find the photo there, because the phone could not ask with a fingerprint. */
  beforePhotoUpload?: (canBeInLibrary: boolean) => Promise<UploadPass>;
  /** Look in the food library and nowhere else. No match gives {kind: 'food_library_miss'}. A photo leaves the phone only when
   * the phone cannot make its fingerprint. */
  libraryOnly?: boolean;
  /** The AI would cost the user credits. So a lookup without an answer is no miss: the server looks again, with the photo. */
  costsCredits?: boolean;
}

export interface FoodSelectionRequest extends Pick<FoodAnalysisRequest, 'language' | 'signal' | 'onProgress'> {
  selectionToken: string;
  candidateId: string;
}

export interface FoodLibraryBackend {
  /** Reports a wrong library match. The token came with that result and is only valid in this session. */
  rejectMatch(token: string, options: { language: Language; signal: AbortSignal }): Promise<void>;
}

/** What became of a scan whose answer never came: the result or the choices as the server sends them, or one of these. */
export type ResumedScan = { kind: 'scan_running' } | { kind: 'scan_failed'; code: string } | { kind: 'scan_gone'; creditsReturned: number }
  | { kind: 'unknown' } | { kind: 'answer'; result: unknown };
export interface PaidScans {
  /** 'unknown' is no end: ask again later. */
  resume(jobId: string, resumeKey: string): Promise<ResumedScan>;
  /** The user has seen the result, so the server need not keep it. */
  received(jobId: string): void;
  /** Stops the scan and gives what it has cost, or null when the server does not say so within 10 seconds. */
  cancel(jobId: string): Promise<number | null>;
  /** Nobody waits for the answer any more, but the scan is not canceled. */
  lose(jobId: string): void;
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
  /** Present only while the owner has switched credits on. */
  paid?: PaidScans;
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
