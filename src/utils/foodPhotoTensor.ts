import model from '../data/foodEmbeddingModel.json' with { type: 'json' };

/**
 * Photo pixels -> model input, the same numbers the server gets from Pillow.
 * The vectors are only comparable when both sides resize alike, and a browser canvas does not say how it
 * resizes. So this is Pillow's own 8-bit bicubic resample: antialiased, fixed-point weights, one horizontal
 * and one vertical pass, each rounded back to whole pixel values.
 */
const { cropSize, resizeShortestEdge } = model;
const PRECISION_BITS = 32 - 8 - 2;
const CUBIC_SUPPORT = 2;
/** The server makes no fingerprint of narrower strips, so the phone does not either. */
export const MAX_ASPECT_RATIO = 8;

function cubic(distance: number): number {
  const a = -0.5;
  const x = Math.abs(distance);
  if (x < 1) return ((a + 2) * x - (a + 3)) * x * x + 1;
  if (x < 2) return (((x - 5) * x + 8) * x - 4) * a;
  return 0;
}

interface Weights { first: Int32Array; count: Int32Array; values: Int32Array; stride: number }

/** Weights for output positions `from` to `from + cropSize` only; the rest is cropped away anyway. */
function cropWeights(inputSize: number, outputSize: number, from: number): Weights {
  const scale = inputSize / outputSize;
  const filterScale = Math.max(1, scale);
  const support = CUBIC_SUPPORT * filterScale;
  const stride = Math.ceil(support) * 2 + 1;
  const first = new Int32Array(cropSize), count = new Int32Array(cropSize), values = new Int32Array(cropSize * stride);
  const raw = new Float64Array(stride);
  for (let index = 0; index < cropSize; index++) {
    const center = (from + index + 0.5) * scale;
    const start = Math.max(0, Math.trunc(center - support + 0.5));
    const length = Math.min(inputSize, Math.trunc(center + support + 0.5)) - start;
    let total = 0;
    for (let offset = 0; offset < length; offset++) {
      // Multiplying by the inverse, not dividing, is what Pillow does; the last bit can differ.
      raw[offset] = cubic((offset + start - center + 0.5) * (1 / filterScale));
      total += raw[offset];
    }
    for (let offset = 0; offset < length; offset++) {
      const weight = (total === 0 ? raw[offset] : raw[offset] / total) * (1 << PRECISION_BITS);
      values[index * stride + offset] = Math.trunc(weight + (weight < 0 ? -0.5 : 0.5));
    }
    first[index] = start; count[index] = length;
  }
  return { first, count, values, stride };
}

/** The 224 x 224 RGB centre crop of the photo with its shorter side resized to 256. */
export function cropFoodPhoto(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || rgba.length !== width * height * 4) throw new Error('The photo size does not match its pixels.');
  const [resizedWidth, resizedHeight] = width <= height
    ? [resizeShortestEdge, Math.trunc(resizeShortestEdge * height / width)]
    : [Math.trunc(resizeShortestEdge * width / height), resizeShortestEdge];
  const across = cropWeights(width, resizedWidth, Math.floor((resizedWidth - cropSize) / 2));
  const down = cropWeights(height, resizedHeight, Math.floor((resizedHeight - cropSize) / 2));
  const top = down.first[0];
  const rows = down.first[cropSize - 1] + down.count[cropSize - 1] - top;
  const half = 1 << (PRECISION_BITS - 1);

  // Uint8ClampedArray clamps to 0-255 like Pillow's clip8. The rounding is the added half before the shift.
  const narrow = new Uint8ClampedArray(rows * cropSize * 3);
  for (let row = 0; row < rows; row++) {
    const line = (top + row) * width * 4;
    for (let column = 0; column < cropSize; column++) {
      let red = half, green = half, blue = half;
      let pixel = line + across.first[column] * 4;
      let at = column * across.stride;
      for (const end = at + across.count[column]; at < end; at++, pixel += 4) {
        const weight = across.values[at];
        red += rgba[pixel] * weight; green += rgba[pixel + 1] * weight; blue += rgba[pixel + 2] * weight;
      }
      const target = (row * cropSize + column) * 3;
      narrow[target] = red >> PRECISION_BITS;
      narrow[target + 1] = green >> PRECISION_BITS;
      narrow[target + 2] = blue >> PRECISION_BITS;
    }
  }

  const crop = new Uint8ClampedArray(cropSize * cropSize * 3);
  const lineLength = cropSize * 3;
  for (let row = 0; row < cropSize; row++) {
    const start = (down.first[row] - top) * lineLength;
    for (let channel = 0; channel < lineLength; channel++) {
      let sum = half;
      let pixel = start + channel;
      let at = row * down.stride;
      for (const end = at + down.count[row]; at < end; at++, pixel += lineLength) sum += narrow[pixel] * down.values[at];
      crop[row * lineLength + channel] = sum >> PRECISION_BITS;
    }
  }
  return crop;
}

/** RGBA pixels -> Float32Array shaped [1, 3, 224, 224], normalised in 32-bit steps like the server. */
export function foodPhotoTensor(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Float32Array {
  const crop = cropFoodPhoto(rgba, width, height);
  const size = cropSize * cropSize;
  const tensor = new Float32Array(size * 3);
  for (let channel = 0; channel < 3; channel++) {
    const mean = Math.fround(model.mean[channel]), std = Math.fround(model.std[channel]);
    const lookup = Float32Array.from({ length: 256 }, (_, value) => Math.fround(Math.fround(value / 255) - mean) / std);
    for (let index = 0; index < size; index++) tensor[channel * size + index] = lookup[crop[index * 3 + channel]];
  }
  return tensor;
}
