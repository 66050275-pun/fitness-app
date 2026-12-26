/** Photos picked in an open form. They stay in memory until the form is saved, and are forgotten when it closes. */
import { prepareMealPhoto, type PreparedMealPhoto } from './mealPhotoImage.ts';

export type PhotoSlot = 'portion' | 'quickLog' | 'sharedDish' | 'mealPrep';

export interface PhotoDraft {
  /** What the saved item will point to: the photo it already has, or the one just picked. */
  photoId?: string;
  /** The photo the edited item had when the form opened. */
  original?: string;
  /** Set only for a photo that is not stored yet. */
  previewUrl?: string;
  busy: boolean;
  error: string | null;
}

const EMPTY: Readonly<PhotoDraft> = { busy: false, error: null };
export const PHOTO_ERROR = 'This photo could not be opened. Try another image.';
const KNOWN_ERRORS = new Set(['Choose a JPEG, PNG or WebP photo.', 'Choose a photo smaller than 12 MB.', PHOTO_ERROR,
  'This photo is too large to process. Choose a smaller image.']);

export const photoErrorText = (error: unknown): string =>
  error instanceof Error && KNOWN_ERRORS.has(error.message) ? error.message : PHOTO_ERROR;

export class MealPhotoDrafts {
  private drafts = new Map<PhotoSlot, PhotoDraft>();
  private picked = new Map<PhotoSlot, PreparedMealPhoto>();
  private readonly onChange: () => void;
  readonly prepare: typeof prepareMealPhoto;

  constructor(onChange: () => void, prepare = prepareMealPhoto) {
    this.onChange = onChange;
    this.prepare = prepare;
  }

  get(slot: PhotoSlot): Readonly<PhotoDraft> { return this.drafts.get(slot) ?? EMPTY; }

  /** Starts a form, with the photo the edited item already has. */
  open(slot: PhotoSlot, photoId?: string): void {
    this.close(slot);
    this.drafts.set(slot, { photoId, original: photoId, busy: false, error: null });
  }

  /** False when the photo cannot be used or the form was closed in the meantime. */
  async choose(slot: PhotoSlot, file: Blob): Promise<boolean> {
    const draft = this.drafts.get(slot);
    if (!draft || draft.busy) return false;
    draft.busy = true; draft.error = null;
    this.onChange();
    let photo: PreparedMealPhoto | null = null;
    let error: string | null = null;
    try { photo = await this.prepare(file); }
    catch (problem) { error = photoErrorText(problem); }
    // A form opened again since then has a draft of its own.
    if (this.drafts.get(slot) !== draft) return false;
    draft.busy = false; draft.error = error;
    if (photo) {
      this.release(draft);
      this.picked.set(slot, photo);
      draft.photoId = crypto.randomUUID();
      draft.previewUrl = URL.createObjectURL(photo.full);
    }
    this.onChange();
    return !!photo;
  }

  remove(slot: PhotoSlot): void {
    const draft = this.drafts.get(slot);
    if (!draft || draft.busy) return;
    this.release(draft);
    this.picked.delete(slot);
    draft.photoId = undefined; draft.error = null;
    this.onChange();
  }

  /** The newly picked photo, which stays where it is. Null for a photo that was saved earlier. */
  peek(slot: PhotoSlot): PreparedMealPhoto | null { return this.picked.get(slot) ?? null; }

  /** The newly picked photo to store under `get(slot).photoId`, or null when nothing new was picked. */
  take(slot: PhotoSlot): PreparedMealPhoto | null {
    const photo = this.picked.get(slot) ?? null;
    this.picked.delete(slot);
    return photo;
  }

  close(slot: PhotoSlot): void {
    const draft = this.drafts.get(slot);
    if (draft) this.release(draft);
    this.drafts.delete(slot); this.picked.delete(slot);
  }

  clear(): void { for (const slot of [...this.drafts.keys()]) this.close(slot); }

  private release(draft: PhotoDraft): void {
    if (draft.previewUrl) URL.revokeObjectURL(draft.previewUrl);
    draft.previewUrl = undefined;
  }
}
