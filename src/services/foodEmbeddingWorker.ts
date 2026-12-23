import RecogniserWorker from '../workers/foodEmbedding.worker.ts?worker&inline';
import runtimePath from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import model from '../data/foodEmbeddingModel.json' with { type: 'json' };
import type { RecogniserReply, RecogniserRequest } from '../workers/foodEmbedding.worker.ts';
import { MAX_ASPECT_RATIO } from '../utils/foodPhotoTensor.ts';
import { createRecogniserFiles } from './foodEmbeddingFiles.ts';
import type { LoadRecogniserFiles } from './foodEmbeddingFiles.ts';
import { RecogniserUnusableError } from './foodEmbeddingRules.ts';
import type { FoodEmbedder } from './foodEmbeddingRules.ts';

/** ort-wasm-simd-threaded.wasm of the onnxruntime-web version in package.json. Update both together. */
export const RUNTIME_PIN = { bytes: 14239897, sha256: '3398c10d07d229bd91b364548e130e0e51a8e5704b88c7c083ebbeb78842dee2' };
/** The loaded model needs a lot of memory, so let it go when nobody has scanned for a while. */
const IDLE_MS = 120_000;

type PhotoPixels = Extract<RecogniserRequest, { pixels: unknown }>;
type WorkerPort = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'onmessageerror'>;

export interface RecogniserParts {
  /** The runtime, then the model. */
  loadFiles: LoadRecogniserFiles;
  createWorker(): WorkerPort;
  readPixels(photo: Blob): Promise<PhotoPixels>;
}

function runtimeName(): string { return /[^/?#]+\.wasm(?=$|[?#])/.exec(runtimePath)?.[0] ?? 'runtime.wasm'; }

/** Inside the Streamlit srcdoc iframe the runtime is served by the app's own component, like the exercise images. */
function runtimeUrl(): string {
  if (import.meta.env.DEV || window.parent === window) return runtimePath;
  try {
    const frame = window.parent.document.querySelector<HTMLIFrameElement>('iframe[title*="nutriai_food_bridge"]');
    if (frame?.src) {
      const base = new URL(frame.src, window.parent.location.href);
      if (base.origin === window.parent.location.origin && ['https:', 'http:'].includes(base.protocol))
        return new URL(`exercise-assets/${runtimeName()}`, base).href;
    }
  } catch { /* Standalone and restricted embeds use their normal local asset path. */ }
  return runtimePath;
}

/** The photo's own pixel values, without the colour conversion a browser would normally make and the server does not. */
async function readPixels(photo: Blob): Promise<PhotoPixels> {
  const bitmap = await createImageBitmap(photo, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = document.createElement('canvas');
  try {
    const { width, height } = bitmap;
    if (Math.max(width, height) > MAX_ASPECT_RATIO * Math.min(width, height)) throw new Error('This photo is too narrow to recognise.');
    canvas.width = width; canvas.height = height;
    // Read back from a plain memory canvas: a graphics-card canvas may round differently.
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('This photo could not be read.');
    context.drawImage(bitmap, 0, 0);
    return { pixels: context.getImageData(0, 0, width, height).data, width, height };
  } finally { bitmap.close(); canvas.width = 0; canvas.height = 0; }
}

function untilAborted<Value>(work: Promise<Value>, signal: AbortSignal): Promise<Value> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) abort();
    signal.addEventListener('abort', abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** One worker, one question at a time. Stopping it also answers whoever is still waiting. */
class Recogniser {
  private waiting: { resolve(reply: RecogniserReply): void; reject(error: Error): void } | null = null;
  private stopped = false;
  private readonly worker: WorkerPort;
  private readonly onStop: () => void;

  constructor(worker: WorkerPort, onStop: () => void) {
    this.worker = worker; this.onStop = onStop;
    const fail = () => this.stop(new RecogniserUnusableError('The dish recogniser failed.'));
    worker.onmessage = ({ data }: MessageEvent<RecogniserReply>) => {
      if ('failed' in data) fail();
      else { this.waiting?.resolve(data); this.waiting = null; }
    };
    worker.onerror = worker.onmessageerror = fail;
  }

  ask(request: RecogniserRequest, transfer: Transferable[]): Promise<RecogniserReply> {
    return new Promise((resolve, reject) => {
      if (this.stopped) throw new Error('The dish recogniser was stopped.');
      this.waiting = { resolve, reject };
      this.worker.postMessage(request, transfer);
    });
  }

  stop(reason = new Error('The dish recogniser was stopped.')): void {
    if (this.stopped) return;
    this.stopped = true;
    this.worker.terminate();
    this.onStop();
    this.waiting?.reject(reason);
    this.waiting = null;
  }
}

export function createWorkerFoodEmbedder(parts: RecogniserParts, idleMs = IDLE_MS): FoodEmbedder & { release(): void; turnOff(): void } {
  let loading: Promise<Recogniser> | null = null;
  let running: Recogniser | null = null;
  let download = new AbortController();
  /** False from release() until the next photo, so a load that is still running does not start a worker for nobody. */
  let wanted = false;
  let turn: Promise<unknown> = Promise.resolve();
  let idle: ReturnType<typeof setTimeout> | undefined;
  let percent: number | null = null;
  const listeners = new Set<(percent: number) => void>();

  const release = () => { wanted = false; clearTimeout(idle); running?.stop(); };
  const keepAlive = () => { clearTimeout(idle); idle = setTimeout(release, idleMs); };

  async function start(): Promise<Recogniser> {
    clearTimeout(idle); // Still counting for the recogniser before this one.
    const [runtime, weights] = await parts.loadFiles(next => { percent = next; for (const listener of listeners) listener(next); }, download.signal);
    if (!wanted) throw new Error('The dish recogniser is not needed now.');
    let worker: WorkerPort;
    try { worker = parts.createWorker(); }
    catch { throw new RecogniserUnusableError('The dish recogniser could not start.'); }
    const recogniser = running = new Recogniser(worker, () => { running = null; loading = null; });
    await recogniser.ask({ runtime, model: weights }, [runtime, weights]);
    keepAlive();
    return recogniser;
  }

  /** Every photo shares this one load. It is not tied to a photo, so it goes on when that photo gives up. */
  function load(): Promise<Recogniser> {
    wanted = true;
    if (loading) return loading;
    const current = loading = start();
    current.catch(() => { if (loading === current) loading = null; }).finally(() => { percent = null; });
    return current;
  }

  return {
    /** Frees the memory, and with it what is left of the last photo. The next scan starts from the saved files. */
    release,

    /** The user switched the recogniser off: also ends a running download. */
    turnOff() { release(); download.abort(); download = new AbortController(); },

    async embed(photo, { signal, onProgress }) {
      const report = (value: number) => onProgress?.({ phase: 'downloading', percent: value });
      const previous = turn;
      let finish = () => {};
      const mine = new Promise<void>(resolve => { finish = resolve; });
      turn = previous.then(() => mine);
      listeners.add(report);
      if (percent !== null) report(percent);
      try {
        await untilAborted(previous, signal);
        const recogniser = await untilAborted(load(), signal);
        listeners.delete(report);
        keepAlive();
        onProgress?.({ phase: 'fingerprint' });
        const photoPixels = await untilAborted(parts.readPixels(photo), signal);
        try {
          const reply = await untilAborted(recogniser.ask(photoPixels, [photoPixels.pixels.buffer as ArrayBuffer]), signal);
          return (reply as { vector: number[] }).vector;
        } catch (error) {
          // A running recogniser cannot be interrupted, only ended. The next photo gets a fresh one.
          if (signal.aborted) recogniser.stop();
          throw error;
        }
      } finally { listeners.delete(report); finish(); }
    },
  };
}

export function createBrowserFoodEmbedder(): ReturnType<typeof createWorkerFoodEmbedder> {
  // Built on the first scan, when the Streamlit component that serves the runtime is on the page.
  let files: LoadRecogniserFiles | null = null;
  return createWorkerFoodEmbedder({
    loadFiles: (...options) => (files ??= createRecogniserFiles([
      // This app's own file: a private Streamlit app only serves it with the visitor's session cookie.
      { name: runtimeName(), url: runtimeUrl(), ...RUNTIME_PIN, credentials: 'same-origin' },
      { name: 'model.onnx', url: model.url, bytes: model.bytes, sha256: model.sha256, credentials: 'omit' },
    ]))(...options),
    createWorker: () => new RecogniserWorker(),
    readPixels,
  });
}
