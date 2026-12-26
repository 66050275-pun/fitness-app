import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { applyLook } from '../src/utils/look.ts';
import { setLanguage } from '../src/i18n/index.ts';

const PIN = '135792';
const APP_DATA = 'nutriai_app_data_v2';
const HISTORY = 'nutriai_workout_history';
let app: typeof import('../src/store/appState.ts');
let vault: typeof import('../src/services/privateStorage.ts');
let screens: { fitness: () => string; detail: () => string };

before(async () => {
  const plaintext = new Map<string, string>();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (name: string) => plaintext.get(name) ?? null,
    setItem: (name: string, value: string) => plaintext.set(name, value),
    removeItem: (name: string) => plaintext.delete(name),
  } });
  vault = await import('../src/services/privateStorage.ts');
  app = await import('../src/store/appState.ts');
  screens = {
    fitness: (await import('../src/screens/FitnessScreen.ts')).renderFitnessScreen,
    detail: (await import('../src/screens/WorkoutDetailScreen.ts')).renderWorkoutDetailScreen,
  };
  await vault.createPrivateVault(PIN);
});
after(() => { if (app?.store?.getState()) app.disposeStore(); });

function setup(history: unknown[] = []) {
  if (app.store?.getState()) app.disposeStore();
  vault.privateStorage.setItem(HISTORY, JSON.stringify(history));
  vault.privateStorage.setItem(APP_DATA, JSON.stringify({ schemaVersion: 9, onboardingState: { status: 'completed', currentStep: 6 } }));
  app.initializeStore();
  applyLook('plate');
  setLanguage('en');
  app.store.selectWorkoutType('full-body');
  while (app.store.getState().draftWorkout!.length > 1) app.store.removeDraftExercise(0);
  return app.store;
}

test('Plank has a seconds prescription, not 45 reps, in both languages and both looks', () => {
  const store = setup();
  const draft = store.getState().draftWorkout![0]!;
  assert.equal(draft.name, 'Plank');
  assert.equal(draft.measurement, 'duration');
  assert.equal(draft.targetReps, 0);
  assert.equal(draft.targetDurationSeconds, 45);
  assert.deepEqual(draft.sets.map(set => set.targetDurationSeconds), [45, 45, 45]);
  store.updateDraftDuration(0, 5);
  store.updateDraftSets(0, 1);
  assert.deepEqual(draft.sets.map(set => set.targetDurationSeconds), [50, 50, 50, 50]);
  store.updateDraftSets(0, -1);
  store.updateDraftDuration(0, -5);
  assert.match(screens.fitness(), /id="workout-duration-0-up"/);
  assert.doesNotMatch(screens.fitness(), /id="workout-reps-0-up"/);
  store.startWorkout();
  for (const look of ['plate', 'classic'] as const) {
    applyLook(look);
    assert.match(screens.fitness(), /Hold for 45 seconds/);
    assert.match(screens.fitness(), /id="active-hold-start"/);
    assert.doesNotMatch(screens.fitness(), /id="active-set-reps-0-0"/);
    setLanguage('th');
    assert.match(screens.fitness(), /ค้างท่า 45 วินาที/);
    setLanguage('en');
  }
});

test('hold clock pauses exactly, auto-completes once, starts rest, and records actual early finish', t => {
  const store = setup();
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.parse('2026-12-26T04:00:00Z') });
  store.startWorkout();
  const active = store.getState().activeWorkout!;
  const plank = active.exercises[0]!;
  // Tapping a chip must never claim the prescribed time before a hold.
  store.completeActiveSet(0, 0);
  assert.equal(plank.sets[0]!.completed, false);
  store.startTimedSet(0, 0);
  assert.equal(active.holdTimer?.remainingMs, 45000);
  t.mock.timers.tick(10000);
  store.toggleTimedSetPause();
  assert.equal(active.holdTimer?.remainingMs, 35000);
  assert.equal(active.holdTimer?.paused, true);
  t.mock.timers.tick(60000);
  assert.equal(plank.sets[0]!.completed, false);
  assert.equal(active.holdTimer?.remainingMs, 35000);
  store.toggleTimedSetPause();
  t.mock.timers.tick(35000);
  assert.equal(active.holdTimer, null);
  assert.equal(plank.sets[0]!.actualDurationSeconds, 45);
  assert.equal(plank.sets[0]!.completed, true);
  assert.equal(active.restTimerSeconds, 45);
  store.startTimedSet(0, 1);
  assert.equal(active.holdTimer, null, 'must finish or skip rest first');
  t.mock.timers.tick(45000);
  assert.equal(active.restTimerSeconds, null);
  store.startTimedSet(0, 1);
  t.mock.timers.tick(7000);
  store.togglePauseActiveWorkout();
  t.mock.timers.tick(60000);
  assert.equal(active.holdTimer?.remainingMs, 38000, 'whole-session pause also freezes the hold');
  store.togglePauseActiveWorkout();
  t.mock.timers.tick(3000);
  store.finishTimedSet();
  assert.equal(plank.sets[1]!.actualDurationSeconds, 10);
  assert.equal(plank.sets[1]!.actualReps, 0);
  assert.equal(active.restTimerSeconds, 45);
  store.skipRestTimer();
  store.startTimedSet(0, 2);
  t.mock.timers.tick(2000);
  store.resetTimedSet();
  assert.equal(plank.sets[2]!.completed, false);
  assert.equal(active.restTimerSeconds, null);
  store.finishActiveWorkout();
  const summary = store.getState().lastWorkoutSummary!;
  assert.equal(summary.exercises[0]!.measurement, 'duration');
  assert.equal(summary.completedSetCount, 2);
  assert.equal(summary.totalVolume, 0);
  assert.deepEqual(summary.exercises[0]!.sets.map(set => set.actualDurationSeconds), [45, 10, undefined]);
  assert.match(screens.fitness(), /Set 1: 45 s/);
  assert.match(screens.fitness(), /Set 2: 10 s/);
  store.saveWorkoutSummary();
  store.openWorkoutDetail(summary.id);
  assert.match(screens.detail(), /55 s/);
  assert.doesNotMatch(screens.detail(), /45 reps/);
  // The real persistence entry keeps its measured unit after disposing/reopening.
  app.disposeStore();
  app.initializeStore();
  const saved = app.store.getState().workoutHistory.find(item => item.id === summary.id)!;
  assert.equal(saved.exercises[0]!.measurement, 'duration');
  assert.equal(saved.exercises[0]!.sets[1]!.actualDurationSeconds, 10);
  app.store.repeatWorkout(summary.id);
  assert.equal(app.store.getState().draftWorkout![0]!.targetDurationSeconds, 45);
});

test('legacy ambiguous Plank history is not silently converted to seconds', () => {
  const old = { id: 'legacy-plank', name: 'Full Body', workoutType: 'Full Body', status: 'completed',
    startedAt: '2026-12-24T05:00:00Z', finishedAt: '2026-12-24T05:01:00Z', durationSeconds: 60,
    completedSetCount: 1, totalVolume: 0, estimatedCalories: null,
    exercises: [{ exerciseId: 'ex1', exerciseName: 'Plank', muscleGroups: 'Core Stability',
      sets: [{ setNumber: 1, weightKg: 0, reps: 45, targetReps: 45, completed: true }] }],
  };
  const store = setup([old]);
  store.openWorkoutDetail(old.id);
  assert.match(screens.detail(), /45 reps/);
  assert.equal(store.getWorkoutById(old.id)?.exercises[0]?.measurement, undefined);
  store.repeatWorkout(old.id);
  assert.equal(store.getState().draftWorkout![0]!.measurement, 'duration');
  assert.equal(store.getState().draftWorkout![0]!.targetDurationSeconds, 45);
  assert.equal(store.getWorkoutById(old.id)?.exercises[0]?.sets[0]?.reps, 45);
});
