import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { applyLook } from '../src/utils/look.ts';
import { EXERCISE_CATALOG, tracksWeight } from '../src/data/exerciseCatalog.ts';
import { WORKOUT_PRESETS } from '../src/data/workoutPresets.ts';
import { setLanguage } from '../src/i18n/index.ts';

setLanguage('en');
const PIN = '135792';
const APP_DATA = 'nutriai_app_data_v2';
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

/** Starts a workout made of one exercise, through the same steps the app uses. */
function start(name: string) {
  if (app.store?.getState()) app.disposeStore();
  vault.privateStorage.setItem('nutriai_workout_history', '[]');
  vault.privateStorage.setItem(APP_DATA, JSON.stringify({ schemaVersion: 9, onboardingState: { status: 'completed', currentStep: 6 } }));
  app.initializeStore(); applyLook('classic');
  const { store } = app;
  store.selectWorkoutType('full-body');
  store.addExerciseToDraft(name, 'Chest', 2, 12, 60);
  while (store.getState().draftWorkout!.length > 1) store.removeDraftExercise(0);
  store.startWorkout();
  return store;
}

test('bodyweight and band movements take no weight; loaded, weighted and assisted ones do', () => {
  for (const name of ['Push-up', 'Pull-up', 'Glute Bridge', 'Banded Row', 'Towel Row', 'Plank', 'plank']) assert.equal(tracksWeight(name), false, name);
  for (const name of ['Bench Press', 'Goblet Squat', 'Weighted Push-up', 'Weighted Pull-up', 'Assisted Pull-up', 'My own machine']) assert.equal(tracksWeight(name), true, name);
  for (const exercise of EXERCISE_CATALOG) assert.equal(tracksWeight(exercise.name), exercise.exerciseType !== 'bodyweight_reps', exercise.name);
  const presetNames = WORKOUT_PRESETS.flatMap(preset => preset.exercises.map(exercise => exercise.name));
  assert.deepEqual([...new Set(presetNames.filter(name => !tracksWeight(name)))], ['Plank']);
});

test('the set log asks for reps only on a push-up, and for both on a bench press', () => {
  start('Push-up');
  const bodyweight = screens.fitness();
  assert.match(bodyweight, /id="active-set-reps-0-0"/);
  assert.doesNotMatch(bodyweight, /active-set-weight|WEIGHT \(KG\)/);
  start('Bench Press');
  const loaded = screens.fitness();
  assert.match(loaded, /id="active-set-reps-0-0"/);
  assert.match(loaded, /id="active-set-weight-0-0"/);
  assert.match(loaded, /WEIGHT \(KG\)/);
});

test('a bodyweight set is saved with its reps and no weight, and history does not say 0 kg', () => {
  const store = start('Push-up');
  store.updateActiveSetData(0, 0, 40, 15);
  assert.equal(store.getState().activeWorkout!.exercises[0]!.sets[0]!.weightKg, 0);
  store.completeActiveSet(0, 0);
  store.finishActiveWorkout();
  store.saveWorkoutSummary();
  const saved = store.getState().workoutHistory[0]!;
  assert.equal(saved.totalVolume, 0);
  assert.deepEqual([saved.exercises[0]!.sets[0]!.reps, saved.exercises[0]!.sets[0]!.weightKg], [15, 0]);
  store.openWorkoutDetail(saved.id);
  const detail = screens.detail();
  assert.match(detail, /15 reps/);
  assert.doesNotMatch(detail, />\s*0 kg\s*</);
  assert.doesNotMatch(detail, /0 kg vol/);
});

test('a loaded set keeps its weight', () => {
  const store = start('Weighted Push-up');
  store.updateActiveSetData(0, 0, 10, 12);
  assert.equal(store.getState().activeWorkout!.exercises[0]!.sets[0]!.weightKg, 10);
});

test('the plate look asks for the same: reps only on a push-up, both on a bench press', () => {
  start('Push-up'); applyLook('plate');
  assert.match(screens.fitness(), /id="active-set-reps-0-0"/);
  assert.match(screens.fitness(), /id="active-reps-up"/);
  assert.doesNotMatch(screens.fitness(), /active-set-weight|active-weight-up/);
  const store = start('Barbell Bench Press'); store.updateActiveSetData(0, 0, 65, 8); applyLook('plate');
  assert.match(screens.fitness(), /id="active-set-weight-0-0"/);
  assert.match(screens.fitness(), /20 \+ 2\.5 kg on each side/);
  store.updateActiveSetData(0, 0, 61, 8);
  assert.doesNotMatch(screens.fitness(), /on each side/, '61 kg cannot be loaded with these plates');
  applyLook('classic');
});
