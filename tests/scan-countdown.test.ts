import test from 'node:test';
import assert from 'node:assert/strict';
import { createScanGate, ScanGateStopped } from '../src/utils/scanCountdown.ts';

/** A clock that only moves when a test says so. */
function clock() {
  let now = 5000, id = 0; const timers = new Map<number, { at: number; run: () => void }>();
  return { now: () => now, setTimer: (run: () => void, ms: number) => { timers.set(++id, { at: now + ms, run }); return id; }, clearTimer: (timer: unknown) => { timers.delete(timer as number); }, timers,
    pass(ms: number) { const end = now + ms; for (;;) { const next = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; timers.delete(next[0]); now = Math.max(now, next[1].at); next[1].run(); } now = end; } };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('it is over after three seconds, and not a moment before', async () => {
  const time = clock(), seen: number[] = []; let over = false;
  const gate = createScanGate({ ...time, feature: 'food_scan', onTick: seconds => seen.push(seconds) }); void gate.done.then(() => { over = true; });
  assert.deepEqual([gate.secondsLeft, gate.state, gate.feature], [3, 'running', 'food_scan']);
  time.pass(999); assert.equal(gate.secondsLeft, 3); time.pass(1); assert.equal(gate.secondsLeft, 2); time.pass(1900); await settle(); assert.deepEqual([gate.secondsLeft, gate.state, over], [1, 'running', false]);
  time.pass(100); await settle(); assert.deepEqual([gate.secondsLeft, gate.state, over, seen], [0, 'over', true, [2, 1, 0]]); assert.equal(time.timers.size, 0);
  gate.cancel('cancel'); await gate.done; assert.equal(gate.state, 'over', 'what is over cannot be stopped');
});

test('a stop is for good, says why, and leaves no timer', async () => {
  const time = clock(), seen: number[] = []; const gate = createScanGate({ ...time, feature: 'food_scan', onTick: seconds => seen.push(seconds) });
  time.pass(2900); gate.cancel('hidden'); gate.cancel('cancel'); assert.deepEqual([gate.state, time.timers.size], ['stopped', 0]); time.pass(60_000);
  await assert.rejects(gate.done, (error: unknown) => error instanceof ScanGateStopped && error.reason === 'hidden'); assert.deepEqual([gate.secondsLeft, seen], [0, [2, 1]]);
});

test('a phone that slept wakes up to a countdown that is over at once, and another length works too', async () => {
  const time = clock(); const gate = createScanGate({ ...time, feature: 'menu_scan', seconds: 1 }); assert.equal(gate.secondsLeft, 1);
  time.timers.forEach(timer => { timer.at += 9000; }); time.pass(8000); assert.equal(gate.secondsLeft, 0); time.pass(3000); await gate.done;
});

test('nobody has to listen to a countdown that was stopped', async () => {
  const problems: unknown[] = []; const note = (error: unknown) => problems.push(error); process.on('unhandledRejection', note);
  try { createScanGate({ ...clock(), feature: 'food_scan' }).cancel('cancel'); await settle(); await settle(); } finally { process.off('unhandledRejection', note); }
  assert.deepEqual(problems, []);
});
