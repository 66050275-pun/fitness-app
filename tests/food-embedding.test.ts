import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import sample from './fixtures/food-sample.json' with { type: 'json' };
import model from '../src/data/foodEmbeddingModel.json' with { type: 'json' };
import { FOOD_EMBEDDING_MODEL_ID, FOOD_RECOGNISER_DOWNLOAD_MB, fingerprintFoodPhoto, registerFoodEmbedder } from '../src/services/foodEmbedding.ts';
import type { FoodEmbeddingProgress } from '../src/services/foodEmbedding.ts';
import { createRecogniserFiles } from '../src/services/foodEmbeddingFiles.ts';
import type { RecogniserFile } from '../src/services/foodEmbeddingFiles.ts';
import { canRecogniseOnPhone, createFoodFingerprinter } from '../src/services/foodEmbeddingRules.ts';
import type { FoodEmbedder, PhoneScope } from '../src/services/foodEmbeddingRules.ts';
import { cropFoodPhoto, foodPhotoTensor } from '../src/utils/foodPhotoTensor.ts';
import { sanitizeUserPreferences } from '../src/services/storagePersistence.ts';

const { RUNTIME_PIN, createWorkerFoodEmbedder } = await import('../src/services/foodEmbeddingWorker.ts');

const sha256 = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');
const photo = new Blob(['photo'], { type: 'image/jpeg' });
const VECTOR = Array.from({ length: model.dimensions }, () => 1 / Math.sqrt(model.dimensions));
const phone: PhoneScope = { WebAssembly, Worker: class {}, caches: {}, crypto, navigator: {} };

/** Lets promises and streams finish while the clock stands still. */
async function settle(): Promise<void> { for (let turn = 0; turn < 60; turn++) await new Promise(setImmediate); }
async function until(done: () => boolean): Promise<void> {
  for (let turn = 0; turn < 100_000 && !done(); turn++) await new Promise(setImmediate);
  assert.ok(done(), 'still waiting');
}
/** The value a promise already has, or 'waiting'. */
async function now<Value>(work: Promise<Value>): Promise<Value | 'waiting'> {
  await settle();
  return Promise.race([work, new Promise<'waiting'>(resolve => setImmediate(resolve, 'waiting'))]);
}

// ---------------------------------------------------------------- pixels to numbers

function samplePixels(): Uint8Array {
  const rgb = gunzipSync(readFileSync(new URL('./fixtures/food-sample.rgb.gz', import.meta.url)));
  assert.equal(sha256(rgb), sample.rgbSha256);
  const rgba = new Uint8Array(sample.width * sample.height * 4).fill(255);
  for (let pixel = 0; pixel < sample.width * sample.height; pixel++) rgba.set(rgb.subarray(pixel * 3, pixel * 3 + 3), pixel * 4);
  return rgba;
}

test('the browser resizes and crops the sample photo to exactly the pixels the server gets', () => {
  assert.equal(sha256(cropFoodPhoto(samplePixels(), sample.width, sample.height)), sample.cropSha256);
});

test('the browser tensor has the same shape, order and values as the server tensor', () => {
  const tensor = foodPhotoTensor(samplePixels(), sample.width, sample.height);
  assert.equal(tensor.length, 3 * model.cropSize * model.cropSize);
  assert.ok(sample.tensorSamples.length > 0);
  for (const { index, value } of sample.tensorSamples) assert.equal(Number(tensor[index].toFixed(6)), value, `value ${index}`);
});

test('a photo whose size does not match its pixels is refused', () => {
  assert.throws(() => foodPhotoTensor(new Uint8Array(12), 2, 2));
  assert.throws(() => foodPhotoTensor(new Uint8Array(0), 0, 0));
});

test('the fixture, the pin and the browser name the same model', () => {
  assert.equal(FOOD_EMBEDDING_MODEL_ID, model.id);
  assert.equal(sample.embeddingModel, model.id);
  assert.ok(model.url.includes(`/resolve/${model.revision}/`) && model.id.includes(model.revision));
});

test('the runtime pin and the size shown to the user match the installed package', () => {
  const runtime = readFileSync(new URL('../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', import.meta.url));
  assert.deepEqual(RUNTIME_PIN, { bytes: runtime.length, sha256: sha256(runtime) });
  const { dependencies } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(dependencies['onnxruntime-web'], '1.30.0');
  assert.ok(FOOD_RECOGNISER_DOWNLOAD_MB * 1e6 > model.bytes);
});

// ---------------------------------------------------------------- when to use the photo path

const enabled = (signal = new AbortController().signal, onProgress?: (progress: FoodEmbeddingProgress) => void) => ({ enabled: true, signal, onProgress });

test('a phone that cannot run the recogniser uses the photo path without asking it to download anything', async () => {
  const phones: Record<string, PhoneScope> = {
    'no WebAssembly': { ...phone, WebAssembly: undefined },
    'WebAssembly without SIMD': { ...phone, WebAssembly: { validate: () => false } },
    'no Worker': { ...phone, Worker: undefined },
    'no Cache Storage': { ...phone, caches: undefined },
    'blocked storage': { ...phone, get caches(): unknown { throw new DOMException('Blocked', 'SecurityError'); } },
    'no crypto.subtle': { ...phone, crypto: {} },
    'low memory': { ...phone, navigator: { deviceMemory: 1 } },
    'Save-Data': { ...phone, navigator: { deviceMemory: 8, connection: { saveData: true } } },
  };
  for (const [name, scope] of Object.entries(phones)) {
    let asked = 0;
    const { register, fingerprint } = createFoodFingerprinter(scope);
    register({ embed: async () => { asked++; return VECTOR; } });
    assert.equal(await fingerprint(photo, enabled()), null, name);
    assert.equal(asked, 0, name);
  }
});

test('a capable phone, or one that does not say how much memory it has, returns the vector', async () => {
  assert.equal(canRecogniseOnPhone(phone), true);
  for (const navigator of [{}, { deviceMemory: 2 }, { deviceMemory: 8, connection: { saveData: false } }]) {
    const { register, fingerprint } = createFoodFingerprinter({ ...phone, navigator });
    register({ embed: async () => VECTOR });
    assert.deepEqual(await fingerprint(photo, enabled()), VECTOR);
  }
});

test('turned off in settings, or not registered, means the photo path', async () => {
  let asked = 0;
  const { register, fingerprint } = createFoodFingerprinter(phone);
  assert.equal(await fingerprint(photo, enabled()), null);
  register({ embed: async () => { asked++; return VECTOR; } });
  assert.equal(await fingerprint(photo, { ...enabled(), enabled: false }), null);
  assert.equal(asked, 0);
});

test('a vector the server would refuse is never returned', async () => {
  for (const wrong of [[], VECTOR.slice(1), [...VECTOR.slice(1), Number.NaN], [...VECTOR.slice(1), Infinity]]) {
    const { register, fingerprint } = createFoodFingerprinter(phone);
    register({ embed: async () => wrong });
    assert.equal(await fingerprint(photo, enabled()), null);
  }
});

test('an embedding over five seconds is given up, stopped and not tried again this session', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let asked = 0;
  let stopped: AbortSignal | undefined;
  const slow: FoodEmbedder = { embed: (_, { signal, onProgress }) => {
    asked++; stopped = signal; onProgress?.({ phase: 'fingerprint' });
    return new Promise(() => {});
  } };
  const { register, fingerprint } = createFoodFingerprinter(phone);
  register(slow);
  const scan = fingerprint(photo, enabled());
  t.mock.timers.tick(4_999);
  assert.equal(await now(scan), 'waiting');
  t.mock.timers.tick(1);
  assert.equal(await now(scan), null);
  assert.equal(stopped?.aborted, true);
  assert.equal(await fingerprint(photo, enabled()), null);
  assert.equal(asked, 1);
  register(slow);
  void fingerprint(photo, enabled());
  assert.equal(asked, 2, 'a newly registered recogniser starts fresh');
});

test('cancelling throws AbortError before and during a fingerprint, and nothing else ever throws', async () => {
  const { register, fingerprint } = createFoodFingerprinter(phone);
  register({ embed: () => new Promise(() => {}) });
  const isAbort = (error: Error) => error.name === 'AbortError';
  await assert.rejects(fingerprint(photo, enabled(AbortSignal.abort())), isAbort);
  await assert.rejects(fingerprint(photo, { ...enabled(AbortSignal.abort()), enabled: false }), isAbort);
  const controller = new AbortController();
  const scan = fingerprint(photo, enabled(controller.signal));
  controller.abort(new Error('some other reason'));
  await assert.rejects(scan, isAbort);
  register({ embed: async () => { throw new Error('broken'); } });
  assert.equal(await fingerprint(photo, enabled()), null);
  register({ embed: () => { throw new Error('broken at once'); } });
  assert.equal(await fingerprint(photo, enabled()), null);
  register({ embed: async (_, { onProgress }) => { onProgress?.({ phase: 'fingerprint' }); return VECTOR; } });
  assert.deepEqual(await fingerprint(photo, enabled(undefined, () => { throw new Error('broken view'); })), VECTOR);
});

test('the exported function uses the same rules', async () => {
  let asked = 0;
  registerFoodEmbedder({ embed: async () => { asked++; return VECTOR; } });
  try {
    assert.equal(await fingerprintFoodPhoto(photo, { ...enabled(), enabled: false }), null);
    assert.equal(asked, 0);
    await assert.rejects(fingerprintFoodPhoto(photo, enabled(AbortSignal.abort())), { name: 'AbortError' });
  } finally { registerFoodEmbedder(null); }
});

// ---------------------------------------------------------------- download, checks and storage

class FakeCache {
  readonly entries = new Map<string, Uint8Array>();
  async match(key: string) { const content = this.entries.get(key); return content && new Response(content as BodyInit); }
  async put(key: string, response: Response) { this.entries.set(key, new Uint8Array(await response.arrayBuffer())); }
  async keys() { return [...this.entries.keys()].map(url => ({ url })); }
  async delete({ url }: { url: string }) { return this.entries.delete(url); }
}
class FakeCaches {
  readonly stores = new Map<string, FakeCache>();
  async open(name: string) { if (!this.stores.has(name)) this.stores.set(name, new FakeCache()); return this.stores.get(name)!; }
  async keys() { return [...this.stores.keys()]; }
  async delete(name: string) { return this.stores.delete(name); }
}

const CACHE = `nutriai-food-recogniser:${model.id}`;
const contents: Record<string, Uint8Array> = { 'runtime.wasm': new TextEncoder().encode('runtime file'), 'model.onnx': new TextEncoder().encode('the larger model file') };
const files: RecogniserFile[] = Object.entries(contents).map(([name, content]) =>
  ({ name, url: `https://files.test/${name}`, bytes: content.length, sha256: sha256(content), credentials: name === 'model.onnx' ? 'omit' : 'same-origin' }));

interface Transfer { url: string; options: RequestInit; send(part: Uint8Array): void; end(): void; drop(): void }
let transfers: Transfer[] = [];
/** Null leaves the response open, so the test can send it slowly. */
let serve: (name: string) => Uint8Array | null | Response = name => contents[name];
let storage = new FakeCaches();
const originals = { fetch: globalThis.fetch, caches: Object.getOwnPropertyDescriptor(globalThis, 'caches') };

beforeEach(() => {
  transfers = []; serve = name => contents[name]; storage = new FakeCaches();
  Object.defineProperty(globalThis, 'caches', { value: storage, configurable: true });
  globalThis.fetch = (async (url: string, options: RequestInit) => {
    const answer = serve(url.split('/').pop()!);
    let body!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start: controller => { body = controller; } });
    const transfer = { url, options, send: (part: Uint8Array) => body.enqueue(part), end: () => body.close(), drop: () => body.error(new TypeError('network')) };
    transfers.push(transfer);
    if (answer instanceof Response) return answer;
    if (answer) { transfer.send(answer.slice(0, 5)); transfer.send(answer.slice(5)); transfer.end(); }
    return new Response(stream);
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = originals.fetch;
  if (originals.caches) Object.defineProperty(globalThis, 'caches', originals.caches); else delete (globalThis as any).caches;
});
/** Finishes both open downloads. The second starts only after the first was checked and saved. */
async function sendFiles(): Promise<void> {
  for (const [index, content] of Object.values(contents).entries()) {
    await until(() => transfers.length > index);
    transfers[index].send(content); transfers[index].end();
  }
}
const requested = () => transfers.map(transfer => transfer.url.split('/').pop());
const text = (loaded: ArrayBuffer[]) => loaded.map(content => new TextDecoder().decode(content));

test('the files are downloaded once, without identifying the user, checked and kept', async () => {
  const seen: number[] = [];
  assert.deepEqual(text(await createRecogniserFiles(files)(percent => seen.push(percent))), ['runtime file', 'the larger model file']);
  assert.deepEqual(requested(), ['runtime.wasm', 'model.onnx']);
  assert.deepEqual(transfers.map(({ options }) => [options.credentials, options.referrerPolicy]),
    [['same-origin', 'no-referrer'], ['omit', 'no-referrer']]);
  assert.deepEqual(seen, [...new Set(seen)].sort((a, b) => a - b), 'progress only goes up');
  assert.equal(seen[0], 0); assert.equal(seen.at(-1), 100);
  assert.ok([...storage.stores.get(CACHE)!.entries.keys()].every(key => key.includes(model.id)));

  const later: number[] = [];
  assert.deepEqual(text(await createRecogniserFiles(files)(percent => later.push(percent))), ['runtime file', 'the larger model file']);
  assert.equal(transfers.length, 2);
  assert.deepEqual(later, []);
});

test('a damaged saved copy is downloaded again, and copies from older recognisers are removed', async () => {
  await createRecogniserFiles(files)(() => {});
  await storage.open('nutriai-food-recogniser:older-model');
  await storage.open('someone-elses-cache');
  const cache = storage.stores.get(CACHE)!;
  cache.entries.set('https://nutriai.invalid/old-runtime.wasm', contents['runtime.wasm']);
  const saved = [...cache.entries.keys()].find(key => key.endsWith('model.onnx'))!;
  cache.entries.set(saved, new TextEncoder().encode('the larger model FILE'));
  assert.equal(text(await createRecogniserFiles(files)(() => {}))[1], 'the larger model file');
  assert.deepEqual(requested(), ['runtime.wasm', 'model.onnx', 'model.onnx']);
  await settle();
  assert.deepEqual([...storage.stores.keys()].sort(), [CACHE, 'someone-elses-cache']);
  assert.deepEqual([...cache.entries.keys()].map(key => key.split('/').pop()).sort(), ['model.onnx', 'runtime.wasm']);
});

test('storage errors only mean "not saved": the files work, and are not downloaded twice in one session', async () => {
  for (const broken of [{ open: async () => { throw new DOMException('Full', 'QuotaExceededError'); }, keys: async () => { throw new Error(); } },
    { open: async () => ({ match: async () => undefined, put: async () => { throw new DOMException('Full', 'QuotaExceededError'); } }), keys: async () => [] }]) {
    transfers = [];
    Object.defineProperty(globalThis, 'caches', { value: broken, configurable: true });
    const load = createRecogniserFiles(files);
    assert.deepEqual(text(await load(() => {})), ['runtime file', 'the larger model file']);
    assert.deepEqual(text(await load(() => {})), ['runtime file', 'the larger model file']);
    assert.equal(transfers.length, 2);
  }
});

// ---------------------------------------------------------------- the worker-backed recogniser

class FakeWorker {
  static started: FakeWorker[] = [];
  static answers = true;
  asked: string[] = [];
  terminated = false;
  onmessage: any = null; onerror: any = null; onmessageerror: any = null;
  constructor() { FakeWorker.started.push(this); }
  postMessage(message: any) {
    const kind = 'model' in message ? 'load' : 'embed';
    this.asked.push(kind);
    if (kind === 'load') setImmediate(() => this.reply({ ready: true }));
    else if (FakeWorker.answers) setImmediate(() => this.reply({ vector: VECTOR }));
  }
  reply(data: unknown) { if (!this.terminated) this.onmessage({ data }); }
  terminate() { this.terminated = true; }
}

function recogniser(scope = phone) {
  FakeWorker.started = []; FakeWorker.answers = true;
  const embedder = createWorkerFoodEmbedder({
    loadFiles: createRecogniserFiles(files),
    createWorker: () => new FakeWorker() as unknown as Worker,
    readPixels: async () => ({ pixels: new Uint8ClampedArray(4), width: 1, height: 1 }),
  });
  const { register, fingerprint } = createFoodFingerprinter(scope);
  register(embedder);
  return { embedder, scan: (signal?: AbortSignal, onProgress?: (progress: FoodEmbeddingProgress) => void) => fingerprint(photo, enabled(signal, onProgress)) };
}

test('two photos share one download and one worker, and each hears about the progress', async () => {
  const { embedder, scan } = recogniser();
  serve = () => null;
  const heard: FoodEmbeddingProgress[][] = [[], []];
  const first = scan(undefined, progress => heard[0].push(progress));
  await settle();
  const second = scan(undefined, progress => heard[1].push(progress));
  await sendFiles();
  assert.deepEqual(await Promise.all([first, second]), [VECTOR, VECTOR]);
  assert.deepEqual(requested(), ['runtime.wasm', 'model.onnx']);
  assert.equal(FakeWorker.started.length, 1);
  assert.deepEqual(FakeWorker.started[0].asked, ['load', 'embed', 'embed']);
  for (const progress of heard) {
    assert.equal(progress[0].phase, 'downloading');
    assert.deepEqual(progress.at(-1), { phase: 'fingerprint' });
  }
  embedder.release();
});

test('a failed download uses the photo path, and the next photo tries again', async () => {
  const { embedder, scan } = recogniser();
  serve = () => new Response('missing', { status: 404 });
  assert.equal(await scan(), null);
  assert.deepEqual(requested(), ['runtime.wasm'], 'the large file is not fetched when the small one is missing');
  serve = () => null;
  const dropped = scan();
  await until(() => transfers.length === 2);
  transfers.at(-1)!.send(contents['runtime.wasm'].slice(0, 3)); transfers.at(-1)!.drop();
  assert.equal(await dropped, null);
  assert.equal(FakeWorker.started.length, 0);
  serve = name => contents[name];
  assert.deepEqual(await scan(), VECTOR);
  embedder.release();
});

test('a file with the wrong checksum or size is never used, saved or downloaded again this session', async () => {
  for (const wrong of ['THE LARGER MODEL FILE', 'the larger model file and more']) {
    const { scan } = recogniser();
    transfers = []; storage.stores.clear();
    serve = name => name === 'model.onnx' ? new TextEncoder().encode(wrong) : contents[name];
    assert.equal(await scan(), null);
    assert.equal(FakeWorker.started.length, 0);
    assert.deepEqual([...storage.stores.get(CACHE)!.entries.keys()].map(key => key.split('/').pop()), ['runtime.wasm']);
    assert.equal(await scan(), null);
    assert.equal(transfers.length, 2);
  }
});

test('a slow download stops holding the scan after 20 seconds but finishes for a later photo', async t => {
  const { embedder, scan } = recogniser();
  t.after(() => embedder.release());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  serve = () => null;
  const first = scan();
  await until(() => transfers.length === 1);
  transfers[0].send(contents['runtime.wasm']); transfers[0].end();
  await until(() => transfers.length === 2);
  transfers[1].send(contents['model.onnx'].slice(0, 4));
  t.mock.timers.tick(19_999);
  assert.equal(await now(first), 'waiting');
  t.mock.timers.tick(1);
  assert.equal(await now(first), null);

  const heard: FoodEmbeddingProgress[] = [];
  assert.equal(await now(scan(undefined, progress => heard.push(progress))), null, 'the next photo does not wait 20 seconds again');
  assert.deepEqual(heard, []);
  assert.equal(transfers[1].options.signal?.aborted, false);

  transfers[1].send(contents['model.onnx'].slice(4)); transfers[1].end();
  // The checksum is worked out on another thread, so wait for the worker instead of a fixed time.
  await until(() => FakeWorker.started[0]?.asked[0] === 'load');
  await settle();
  assert.deepEqual(await scan(), VECTOR);
  assert.equal(transfers.length, 2);
});

test('a download that stops sending is dropped, so a later photo can start it again', async t => {
  const { embedder, scan } = recogniser();
  t.after(() => embedder.release());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  serve = () => null;
  const first = scan();
  await until(() => transfers.length === 1);
  t.mock.timers.tick(20_000);
  assert.equal(await now(first), null);
  t.mock.timers.tick(40_000);
  assert.equal(transfers[0].options.signal?.aborted, true);
});

test('cancelling a running fingerprint stops that worker, and the next photo gets a fresh one', async () => {
  const { embedder, scan } = recogniser();
  assert.deepEqual(await scan(), VECTOR);
  FakeWorker.answers = false;
  const controller = new AbortController();
  const cancelled = scan(controller.signal);
  await until(() => FakeWorker.started[0].asked.length === 3);
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  await settle();
  assert.equal(FakeWorker.started[0].terminated, true);
  FakeWorker.answers = true;
  assert.deepEqual(await scan(), VECTOR);
  assert.equal(FakeWorker.started.length, 2);
  assert.equal(transfers.length, 2, 'the saved files are used, not a new download');
  embedder.release();
});

test('cancelling a photo that is still waiting leaves the download and the other photo alone', async () => {
  const { embedder, scan } = recogniser();
  serve = () => null;
  const controller = new AbortController();
  const cancelled = scan(controller.signal);
  const other = scan();
  await until(() => transfers.length === 1);
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(transfers[0].options.signal?.aborted, false);
  await sendFiles();
  assert.deepEqual(await other, VECTOR);
  assert.deepEqual(FakeWorker.started[0].asked, ['load', 'embed']);
  embedder.release();
});

test('a worker that cannot run the model means the photo path for the rest of the session', async () => {
  const { scan } = recogniser();
  const { postMessage } = FakeWorker.prototype;
  FakeWorker.prototype.postMessage = function () { setImmediate(() => this.reply({ failed: true })); };
  try {
    assert.equal(await scan(), null);
    assert.equal(await scan(), null);
  } finally { FakeWorker.prototype.postMessage = postMessage; }
  assert.equal(FakeWorker.started.length, 1);
  assert.equal(FakeWorker.started[0].terminated, true);
});

test('locking the app or a quiet spell frees the worker, and the next photo starts it from the saved files', async t => {
  const { embedder, scan } = recogniser();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await scan();
  embedder.release();
  assert.equal(FakeWorker.started[0].terminated, true);
  assert.deepEqual(await scan(), VECTOR);
  t.mock.timers.tick(120_000);
  assert.equal(FakeWorker.started[1].terminated, true);
  assert.deepEqual(await scan(), VECTOR);
  assert.equal(FakeWorker.started.length, 3);
  assert.equal(transfers.length, 2);
  embedder.release();
});

test('locking the app during a download lets it finish, but starts no worker until the next photo', async () => {
  const { embedder, scan } = recogniser();
  serve = () => null;
  const controller = new AbortController();
  const stopped = scan(controller.signal);
  await until(() => transfers.length === 1);
  controller.abort(); embedder.release();
  await assert.rejects(stopped, { name: 'AbortError' });
  await sendFiles();
  await until(() => storage.stores.get(CACHE)?.entries.size === 2);
  await settle();
  assert.equal(FakeWorker.started.length, 0);
  assert.deepEqual(await scan(), VECTOR);
  assert.equal(transfers.length, 2, 'the files were saved');
  embedder.release();
});

test('turning the recogniser off ends the download at once, and it can be turned on again', async () => {
  const { embedder, scan } = recogniser();
  serve = () => null;
  const waiting = scan();
  await until(() => transfers.length === 1);
  embedder.turnOff();
  assert.equal(transfers[0].options.signal?.aborted, true);
  transfers[0].drop(); // What a real download does when its signal is aborted.
  assert.equal(await waiting, null, 'the photo path is used');
  assert.equal(FakeWorker.started.length, 0);

  serve = name => contents[name];
  assert.deepEqual(await scan(), VECTOR, 'turned on again, it downloads the files');
  FakeWorker.answers = false;
  const reading = scan();
  await until(() => FakeWorker.started[0].asked.length === 3);
  embedder.turnOff();
  assert.equal(await reading, null);
  assert.equal(FakeWorker.started[0].terminated, true);
  FakeWorker.answers = true;
  assert.deepEqual(await scan(), VECTOR, 'being turned off is not a failure of this phone');
  embedder.release();
});

test('the idle time of a stopped recogniser does not end the next one while it is loading', async t => {
  const { embedder, scan } = recogniser();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await scan();
  FakeWorker.answers = false;
  const controller = new AbortController();
  const cancelled = scan(controller.signal);
  await until(() => FakeWorker.started[0].asked.length === 3);
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  t.mock.timers.tick(110_000);
  FakeWorker.answers = true;
  storage.stores.clear(); serve = () => null;
  const next = scan();
  await until(() => transfers.length === 3);
  t.mock.timers.tick(10_000);
  transfers[2].send(contents['runtime.wasm']); transfers[2].end();
  await until(() => transfers.length === 4);
  transfers[3].send(contents['model.onnx']); transfers[3].end();
  assert.deepEqual(await next, VECTOR);
  embedder.release();
});

// ---------------------------------------------------------------- the setting

test('on-device recognition is on unless the user turned it off', () => {
  assert.equal(sanitizeUserPreferences(null).onDeviceFoodRecognition, true);
  assert.equal(sanitizeUserPreferences({}).onDeviceFoodRecognition, true);
  assert.equal(sanitizeUserPreferences({ onDeviceFoodRecognition: 'no' }).onDeviceFoodRecognition, true);
  assert.equal(sanitizeUserPreferences({ onDeviceFoodRecognition: false }).onDeviceFoodRecognition, false);
});

test('the switch appears only while the food library is available, and follows the setting', async t => {
  const plaintext = new Map<string, string>();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (name: string) => plaintext.get(name) ?? null,
    setItem: (name: string, value: string) => plaintext.set(name, value),
    removeItem: (name: string) => plaintext.delete(name),
  } });
  await (await import('../src/services/privateStorage.ts')).createPrivateVault('135792');
  const app = await import('../src/store/appState.ts');
  const { renderAppSettingsScreen } = await import('../src/screens/profile/AppSettingsScreen.ts');
  const { registerFoodAnalysisBackend } = await import('../src/services/foodAnalysisBackend.ts');
  app.initializeStore();
  t.after(() => { registerFoodAnalysisBackend(null); app.disposeStore(); });
  const backend = { label: 'Test', photoProcessingNotice: { en: 'Notice', th: 'ประกาศ' }, analyze: async () => null };

  assert.doesNotMatch(renderAppSettingsScreen(), /settings-food-recognition/);
  registerFoodAnalysisBackend(backend);
  assert.doesNotMatch(renderAppSettingsScreen(), /settings-food-recognition/);
  registerFoodAnalysisBackend({ ...backend, library: { rejectMatch: async () => {} } });
  assert.match(renderAppSettingsScreen(), /id="settings-food-recognition" role="switch" aria-checked="true"/);
  assert.match(renderAppSettingsScreen(), new RegExp(`Downloads a ${FOOD_RECOGNISER_DOWNLOAD_MB} MB dish recogniser once`));
  app.store.updateUserPreferences({ onDeviceFoodRecognition: false });
  assert.match(renderAppSettingsScreen(), /id="settings-food-recognition" role="switch" aria-checked="false"/);
});
