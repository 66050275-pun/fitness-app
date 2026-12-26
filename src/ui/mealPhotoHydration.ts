/** Screens are HTML strings and photos are decrypted later, so pictures are filled in after each render. */
import { tr } from '../i18n/index.ts';
import { getPhotoInfo, getPhotoUrl, getThumbUrl, usage } from '../services/mealPhotoStore.ts';

async function fillThumb(image: HTMLImageElement): Promise<void> {
  const url = await getThumbUrl(image.dataset.mealPhotoThumb!).catch(() => null);
  if (!image.isConnected) return;
  // Only the button that opens the photo. A food card is a button too, and works without its picture.
  const button = image.closest<HTMLButtonElement>('.meal-photo-button');
  if (button) button.disabled = !url;
  if (url && image.getAttribute('src') !== url) image.src = url;
  image.hidden = !url;
}

/** A large plate on Home: the small photo first, then the full one while it is still kept. */
async function fillSharp(image: HTMLImageElement): Promise<void> {
  const id = image.dataset.mealPhotoSharp!;
  const url = (await getPhotoInfo(id).catch(() => null))?.full ? await getPhotoUrl(id).catch(() => null) : null;
  if (!url || !image.isConnected) return;
  image.src = url;
  image.hidden = false;
}

async function fillFull(figure: HTMLElement): Promise<void> {
  const id = figure.dataset.mealPhotoFull!;
  const image = figure.querySelector('img')!;
  const note = figure.querySelector('figcaption')!;
  const show = (url: string | null) => {
    if (!url || !figure.isConnected) return;
    if (image.getAttribute('src') !== url) image.src = url;
    image.hidden = false;
  };
  try {
    const info = await getPhotoInfo(id);
    if (!info?.full) show(await getThumbUrl(id));
    else show(await getPhotoUrl(id) ?? await getThumbUrl(id));
    note.textContent = !info ? tr('This photo is not on this device.')
      : info.full ? '' : info.removedAfterDays ? tr('The full-size photo was removed after {0} days.', info.removedAfterDays)
        : tr('Only the small photo is on this device.');
  } catch { note.textContent = tr('This photo could not be opened. Try another image.'); }
  note.hidden = !note.textContent;
}

const megabytes = (bytes: number) => bytes > 0 && bytes < 51_200 ? '0.1' : (bytes / 1_048_576).toFixed(1);

async function fillUsage(): Promise<void> {
  const labels = [...document.querySelectorAll<HTMLElement>('[data-meal-photo-usage]')];
  if (!labels.length) return;
  const { bytes, fullBytes } = await usage().catch(() => ({ bytes: 0, fullBytes: 0 }));
  for (const label of labels) {
    label.textContent = label.dataset.mealPhotoUsage === 'backup'
      ? tr('Include full-size photos (about {0} MB)', megabytes(fullBytes))
      : tr('{0} meals with photos · {1} MB on this device', label.dataset.mealPhotoMeals, megabytes(bytes));
  }
}

/** `refresh` looks again at pictures already filled in, after a photo was stored or removed. */
export function hydrateMealPhotos(refresh = false): void {
  const pending = refresh ? '' : ':not([data-hydrated])';
  for (const image of document.querySelectorAll<HTMLImageElement>(`img[data-meal-photo-thumb]${pending}`)) {
    image.dataset.hydrated = '';
    void fillThumb(image).then(() => image.dataset.mealPhotoSharp ? fillSharp(image) : undefined);
  }
  for (const figure of document.querySelectorAll<HTMLElement>(`[data-meal-photo-full]${pending}`)) {
    figure.dataset.hydrated = '';
    void fillFull(figure);
  }
  if (refresh || document.querySelector(`[data-meal-photo-usage]${pending}`)) {
    for (const label of document.querySelectorAll<HTMLElement>('[data-meal-photo-usage]')) label.dataset.hydrated = '';
    void fillUsage();
  }
}
