import * as ort from 'onnxruntime-web/wasm';
import model from '../data/foodEmbeddingModel.json' with { type: 'json' };
import { foodPhotoTensor } from '../utils/foodPhotoTensor.ts';

/** Runs the recogniser away from the main thread. It gets every byte by message and never uses the network. */
export type RecogniserRequest =
  | { runtime: ArrayBuffer; model: ArrayBuffer }
  | { pixels: Uint8ClampedArray; width: number; height: number };
export type RecogniserReply = { ready: true } | { vector: number[] } | { failed: true };

let session: ort.InferenceSession | null = null;
const reply = (message: RecogniserReply) => self.postMessage(message);

async function load(request: { runtime: ArrayBuffer; model: ArrayBuffer }): Promise<void> {
  // More threads need cross-origin isolation, which the Streamlit host does not have.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = request.runtime;
  session = await ort.InferenceSession.create(new Uint8Array(request.model), { executionProviders: ['wasm'] });
  ort.env.wasm.wasmBinary = undefined; // Compiled now; do not keep a second copy in memory.
}

async function embed(pixels: Uint8ClampedArray, width: number, height: number): Promise<number[]> {
  const { cropSize, dimensions, input, output } = model;
  const tensor = new ort.Tensor('float32', foodPhotoTensor(pixels, width, height), [1, 3, cropSize, cropSize]);
  const result = (await session!.run({ [input]: tensor }))[output].data as Float32Array;
  // The first token describes the whole picture. The server compares directions, so scale it to length 1.
  const summary = Array.from(result.subarray(0, dimensions));
  const length = Math.sqrt(summary.reduce((sum, value) => sum + value * value, 0));
  return summary.map(value => value / length);
}

self.onmessage = async ({ data }: MessageEvent<RecogniserRequest>) => {
  try {
    if ('model' in data) { await load(data); reply({ ready: true }); }
    else reply({ vector: await embed(data.pixels, data.width, data.height) });
  } catch { reply({ failed: true }); }
};
