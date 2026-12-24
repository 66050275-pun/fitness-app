const MAX_FILE_BYTES = 12 * 1024 * 1024;
const MAX_IMAGE_SIDE = 1600;
const UNREADABLE = 'This photo could not be opened. Try another image.';
export const PHOTO_TOO_LARGE = 'This photo is too large to process. Choose a smaller image.';

export interface DecodedPhoto { image: CanvasImageSource; width: number; height: number; close(): void }

async function decodePhoto(file: Blob): Promise<DecodedPhoto> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve(); image.onerror = () => reject(new Error(UNREADABLE));
      image.src = url;
    });
    return { image, width: image.naturalWidth, height: image.naturalHeight, close: () => { image.src = ''; } };
  } finally { URL.revokeObjectURL(url); }
}

/** Checks the type and size, and turns the photo upright. The caller must close it. */
export async function openPhoto(file: Blob): Promise<DecodedPhoto> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Choose a JPEG, PNG or WebP photo.');
  if (file.size <= 0 || file.size > MAX_FILE_BYTES) throw new Error('Choose a photo smaller than 12 MB.');
  let decoded: DecodedPhoto;
  try { decoded = await decodePhoto(file); }
  catch { throw new Error(UNREADABLE); }
  if (!decoded.width || !decoded.height || decoded.width * decoded.height > 40_000_000
    || decoded.width > 12_000 || decoded.height > 12_000) { decoded.close(); throw new Error(PHOTO_TOO_LARGE); }
  return decoded;
}

/** Never enlarges. */
export function fitWithin(photo: { width: number; height: number }, side: number): { width: number; height: number } {
  const ratio = Math.min(1, side / Math.max(photo.width, photo.height));
  return { width: Math.max(1, Math.round(photo.width * ratio)), height: Math.max(1, Math.round(photo.height * ratio)) };
}

/** On white, because a JPEG has no transparency. */
export function paintCanvas(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error(UNREADABLE);
  context.fillStyle = '#fff'; context.fillRect(0, 0, width, height);
  draw(context);
  return canvas;
}

export function encodeJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob
    ? resolve(blob) : reject(new Error(UNREADABLE)), 'image/jpeg', quality));
}

/** Gives the memory back at once: phones allow little for canvases. */
export function freeCanvas(canvas: HTMLCanvasElement): void { canvas.width = 0; canvas.height = 0; }

/** Local rasterization strips original EXIF/filename and bounds the image sent to a future backend. */
export async function prepareFoodPhoto(file: File): Promise<Blob> {
  const decoded = await openPhoto(file);
  try {
    const { width, height } = fitWithin(decoded, MAX_IMAGE_SIDE);
    const canvas = paintCanvas(width, height, context => context.drawImage(decoded.image, 0, 0, width, height));
    const photo = await encodeJpeg(canvas, 0.85);
    freeCanvas(canvas);
    if (photo.size > 4 * 1024 * 1024) throw new Error(PHOTO_TOO_LARGE);
    return photo;
  } finally { decoded.close(); }
}
