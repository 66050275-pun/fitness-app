import { safeOpenFoodFactsImageUrl } from '../utils/openFoodFactsImage.ts';
import { encodeJpeg, freeCanvas, paintCanvas } from './foodPhotoService.ts';
import { prepareMealPhoto, type PreparedMealPhoto } from './mealPhotoImage.ts';

const TIMEOUT_MS = 20_000;

/** A product's picture from Open Food Facts, ready for the photo store. It is loaded once, when the product is logged, by an
 * image element as in the search results, so no other address has to be opened to the app. */
export async function loadProductPhoto(address: string, barcode: string): Promise<PreparedMealPhoto> {
  // The list shows 200 px. The same picture exists in 400 px, about 40 KB.
  const safe = safeOpenFoodFactsImageUrl(address, barcode)?.replace(/\.(?:100|200)\.(\w+)$/, '.400.$1');
  if (!safe) throw new Error('Not a product picture');
  const image = new Image();
  image.crossOrigin = 'anonymous'; image.referrerPolicy = 'no-referrer';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const loaded = new Promise<void>((resolve, reject) => {
    image.onload = () => resolve(); image.onerror = () => reject(new Error('The picture did not load'));
    timer = setTimeout(() => reject(new Error('The picture took too long')), TIMEOUT_MS);
  });
  image.src = safe;
  try { await loaded; }
  catch (error) { image.src = ''; throw error; }
  finally { clearTimeout(timer); }
  // Packages are tall or wide. On a white square nothing of them is cut off in the small picture.
  const { naturalWidth: width, naturalHeight: height } = image;
  const side = Math.max(width, height);
  if (!side || side > 2000) throw new Error('Not a product picture');
  const square = paintCanvas(side, side, context => context.drawImage(image, (side - width) / 2, (side - height) / 2));
  try { return await prepareMealPhoto(await encodeJpeg(square, 0.9)); }
  finally { freeCanvas(square); }
}
