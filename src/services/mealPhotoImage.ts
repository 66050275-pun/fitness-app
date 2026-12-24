import { encodeJpeg, fitWithin, freeCanvas, openPhoto, paintCanvas, PHOTO_TOO_LARGE } from './foodPhotoService.ts';

export interface PreparedMealPhoto { full: Blob; thumb: Blob }
export const MAX_FULL_BYTES = 700 * 1024;
/** A 128x128 JPEG is about 5 KB; this only keeps out what cannot be a thumbnail. */
export const MAX_THUMB_BYTES = 64 * 1024;
const FULL_SIDE = 1280;
const THUMB_SIDE = 128;

/** Redrawing leaves the EXIF data behind, and with it where the photo was taken. */
export async function prepareMealPhoto(file: Blob): Promise<PreparedMealPhoto> {
  const photo = await openPhoto(file);
  const canvases: HTMLCanvasElement[] = [];
  try {
    const { width, height } = fitWithin(photo, FULL_SIDE);
    const full = paintCanvas(width, height, context => context.drawImage(photo.image, 0, 0, width, height));
    canvases.push(full);
    const side = Math.min(width, height);
    const thumb = paintCanvas(THUMB_SIDE, THUMB_SIDE, context => {
      context.imageSmoothingQuality = 'high';
      context.drawImage(full, (width - side) / 2, (height - side) / 2, side, side, 0, 0, THUMB_SIDE, THUMB_SIDE);
    });
    canvases.push(thumb);
    let jpeg = await encodeJpeg(full, 0.8);
    if (jpeg.size > MAX_FULL_BYTES) jpeg = await encodeJpeg(full, 0.7);
    if (jpeg.size > MAX_FULL_BYTES) throw new Error(PHOTO_TOO_LARGE);
    return { full: jpeg, thumb: await encodeJpeg(thumb, 0.7) };
  } finally { canvases.forEach(freeCanvas); photo.close(); }
}
