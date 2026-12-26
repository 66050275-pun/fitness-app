import test, { after, before, beforeEach, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { applyLook } from '../src/utils/look.ts';
import { setLanguage } from '../src/i18n/index.ts';

const PIN = '135792';
const APP_DATA = 'nutriai_app_data_v2';
const HISTORY = 'nutriai_workout_history';
const DRAFT = 'nutriai_workout_draft';
const START = Date.parse('2026-12-26T04:00:00Z');
const MINUTE = 60_000;
const plaintext = new Map<string, string>();
let app: typeof import('../src/store/appState.ts');
let vault: typeof import('../src/services/privateStorage.ts');
let drafts: typeof import('../src/services/workoutDraft.ts');
let question: () => string;
let fitness: () => string;

before(async () => {
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (name: string) => plaintext.get(name) ?? null,
    setItem: (name: string, value: string) => plaintext.set(name, value),
    removeItem: (name: string) => plaintext.delete(name),
  } });
  vault = await import('../src/services/privateStorage.ts');
  app = await import('../src/store/appState.ts');
  drafts = await import('../src/services/workoutDraft.ts');
  question = (await import('../src/components/Fitness/UnfinishedWorkoutDialog.ts')).renderUnfinishedWorkoutDialog;
  fitness = (await import('../src/screens/FitnessScreen.ts')).renderFitnessScreen;
  await vault.createPrivateVault(PIN);
});
beforeEach(() => { setLanguage('en'); applyLook('plate'); });
after(() => { if (app?.store?.getState()) app.disposeStore(); });

const stored = () => JSON.parse(vault.privateStorage.getItem(DRAFT) ?? 'null');
const state = () => app.store.getState();
const active = () => state().activeWorkout!;

/** The app with nothing but a finished first launch, and `draft` as the vault's draft. */
function open(draft: unknown = null) {
  if (app.store?.getState()) app.disposeStore();
  vault.privateStorage.setItem(HISTORY, '[]');
  vault.privateStorage.setItem(APP_DATA, JSON.stringify({ schemaVersion: 9, onboardingState: { status: 'completed', currentStep: 6 } }));
  if (draft === null) vault.privateStorage.removeItem(DRAFT);
  else vault.privateStorage.setItem(DRAFT, typeof draft === 'string' ? draft : JSON.stringify(draft));
  app.initializeStore();
  setLanguage('en');
  return app.store;
}
/** A clock that the test moves. The store of the test before goes first: its timer has a number that a new one could get. */
function setClock(t: TestContext) {
  if (app.store?.getState()) app.disposeStore();
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: START });
}
/** The Push Day program, started at START. */
function train(t: TestContext) {
  setClock(t);
  const store = open();
  store.selectWorkoutType('push-day');
  store.startWorkout();
  assert.ok(active().exercises.length > 2);
  return store;
}
/** Locks the way the app does, waits, and unlocks with the PIN. */
async function lockAndUnlock(t: TestContext, away = 0, at?: number) {
  app.store.holdWorkoutForLock(at);
  await vault.lockPrivateStorage();
  app.disposeStore();
  t.mock.timers.tick(away);
  await vault.unlockPrivateVault(PIN);
  app.initializeStore();
  setLanguage('en');
}
function countSaves(t: TestContext) {
  const saves = { count: 0 };
  const { setItem, removeItem } = vault.privateStorage;
  t.mock.method(vault.privateStorage, 'setItem', (name: string, value: string) => { saves.count++; setItem(name, value); });
  t.mock.method(vault.privateStorage, 'removeItem', (name: string) => { saves.count++; removeItem(name); });
  return saves;
}

// ------------------------------------------------------------ 1. what is saved, and when

test('a workout is in the encrypted vault from its start, and nowhere in plain text', async t => {
  train(t);
  assert.equal(stored().workout.presetTitle, 'Push Day');
  assert.deepEqual(stored().workout.exercises, JSON.parse(JSON.stringify(active().exercises)));
  assert.equal(stored().summary, null);
  await vault.flushPrivateStorage();
  assert.ok(![...plaintext].flat().some(text => /workout_draft|Push Day/.test(text)), 'localStorage has none of it');
  const records = await new Promise<unknown[]>((resolve, reject) => {
    const request = indexedDB.open(vault.VAULT_DB);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result; const store = db.objectStoreNames[0]!;
      const all = db.transaction(store).objectStore(store).getAll();
      all.onsuccess = () => { db.close(); resolve(all.result); };
    };
  });
  assert.ok(records.length > 0);
  assert.doesNotMatch(JSON.stringify(records), /workout_draft|Push Day/, 'the vault on the disk shows no text of it');
});

test('every change of a set or an exercise is saved', t => {
  const store = train(t);
  const saves = countSaves(t);
  store.updateActiveSetData(0, 0, 42.5, 9);
  assert.equal(stored().workout.exercises[0].sets[0].weightKg, 42.5);
  assert.equal(stored().workout.exercises[0].sets[0].actualReps, 9);
  store.completeActiveSet(0, 0);
  assert.equal(stored().workout.exercises[0].sets[0].completed, true);
  store.completeActiveSet(0, 0);
  assert.equal(stored().workout.exercises[0].sets[0].completed, false);
  store.nextActiveExercise();
  assert.equal(stored().workout.currentExerciseIndex, 1);
  store.prevActiveExercise();
  assert.equal(stored().workout.currentExerciseIndex, 0);
  assert.equal(saves.count, 5, 'one save each');
});

test('the clocks save nothing: not the workout, not a rest that ends, not a hold', t => {
  const store = train(t);
  store.completeActiveSet(0, 0);
  const saves = countSaves(t);
  t.mock.timers.tick(10 * MINUTE);
  assert.equal(active().elapsedSeconds, 600);
  assert.equal(active().restTimerSeconds, null, 'the rest has ended meanwhile');
  assert.equal(saves.count, 0);

  store.cancelActiveWorkout(true);
  store.selectWorkoutType('full-body');
  while (state().draftWorkout!.length > 1) store.removeDraftExercise(0);
  store.startWorkout();
  saves.count = 0;
  store.startTimedSet(0, 0);
  t.mock.timers.tick(44_000);
  assert.equal(saves.count, 0, 'a running hold');
  t.mock.timers.tick(1000);
  assert.equal(active().exercises[0]!.sets[0]!.completed, true);
  assert.equal(saves.count, 1, 'the set that the hold completed');
  assert.equal(stored().workout.exercises[0].sets[0].actualDurationSeconds, 45);
});

test('the lock saves the clock as well, and nothing is written while it locks', t => {
  const store = train(t);
  store.updateActiveSetData(0, 0, 40, 8);
  t.mock.timers.tick(95_000);
  assert.equal(stored().workout.elapsedSeconds, 0);
  store.holdWorkoutForLock();
  assert.equal(stored().workout.elapsedSeconds, 95);
  const saves = countSaves(t);
  store.updateActiveSetData(0, 0, 60, 6);
  store.nextActiveExercise();
  assert.equal(saves.count, 0, 'the key may be gone at any moment');
});

test('when the app could not lock, the workout goes on and is saved again', t => {
  const store = train(t);
  store.completeActiveSet(0, 0);
  t.mock.timers.tick(5000);
  const rest = active().restTimerSeconds!;
  store.holdWorkoutForLock();
  store.updateActiveSetData(0, 1, 55, 7);
  store.releaseWorkoutAfterLock();
  assert.equal(stored().workout.exercises[0].sets[1].weightKg, 55);
  t.mock.timers.tick(5000);
  assert.equal(active().elapsedSeconds, 10);
  assert.equal(active().restTimerSeconds, rest - 5, 'its rest was never stopped');
});

// ------------------------------------------------------------ 2. the question, and what comes back

test('after the PIN the app asks, and "continue" brings the same workout back', async t => {
  const store = train(t);
  store.updateActiveSetData(0, 0, 42.5, 9);
  store.completeActiveSet(0, 0);
  store.nextActiveExercise();
  store.updateActiveSetData(1, 2, 17.5, 11);
  t.mock.timers.tick(3 * MINUTE);
  const before = structuredClone(active());
  await lockAndUnlock(t, 20 * MINUTE);

  assert.equal(state().activeWorkout, null, 'nothing goes on before the answer');
  assert.equal(state().currentScreen, 'dashboard');
  assert.ok(question());
  app.store.resumeUnfinishedWorkout();
  assert.equal(question(), '');
  assert.equal(state().currentScreen, 'fitness');
  assert.equal(state().fitnessSubView, 'active');
  assert.deepEqual(active().exercises, before.exercises, 'exercises, sets, weights and reps');
  assert.equal(active().currentExerciseIndex, 1);
  assert.equal(active().startedAt, before.startedAt);
  assert.equal(active().presetTitle, 'Push Day');
  assert.match(fitness(), /17\.5/);
  // And it is a live workout again.
  app.store.completeActiveSet(1, 2);
  assert.equal(stored().workout.exercises[1].sets[2].completed, true);
});

test('a workout that was paused comes back paused, and one that ran runs', async t => {
  train(t).togglePauseActiveWorkout();
  await lockAndUnlock(t, MINUTE);
  app.store.resumeUnfinishedWorkout();
  assert.equal(active().isPaused, true);
  t.mock.timers.tick(5000);
  assert.equal(active().elapsedSeconds, 0);
  app.store.togglePauseActiveWorkout();
  t.mock.timers.tick(5000);
  assert.equal(active().elapsedSeconds, 5);
});

test('"discard" deletes the draft, and the next unlock asks nothing', async t => {
  train(t).completeActiveSet(0, 0);
  await lockAndUnlock(t);
  app.store.discardUnfinishedWorkout();
  assert.equal(question(), '');
  assert.equal(vault.privateStorage.getItem(DRAFT), null);
  assert.equal(state().activeWorkout, null);
  assert.deepEqual(state().workoutHistory, []);
  await lockAndUnlock(t);
  assert.equal(question(), '');
});

test('a question that is not answered is asked again after the next lock', async t => {
  train(t).updateActiveSetData(0, 0, 42.5, 9);
  await lockAndUnlock(t, MINUTE);
  const draft = stored();
  app.store.setScreen('diary');
  assert.ok(question(), 'going elsewhere is no answer');
  await lockAndUnlock(t, MINUTE);
  assert.deepEqual(stored(), draft);
  assert.ok(question());
  app.store.resumeUnfinishedWorkout();
  assert.equal(active().exercises[0]!.sets[0]!.weightKg, 42.5);
});

test('the question names the workout and offers two answers in both looks and languages', async t => {
  train(t).completeActiveSet(0, 0);
  await lockAndUnlock(t);
  for (const look of ['plate', 'classic'] as const) {
    applyLook(look);
    setLanguage('en');
    assert.match(question(), /Push Day/);
    assert.match(question(), /1 of \d+ sets/);
    setLanguage('th');
    const html = question();
    assert.match(html, /window\.resumeUnfinishedWorkout\(\)"[^>]*>\s*ทำต่อ\s*</);
    assert.match(html, /window\.discardUnfinishedWorkout\(\)"[^>]*>\s*ทิ้ง\s*</);
    // Escape, Back and a tap beside it must not lose a workout.
    assert.doesNotMatch(html, /data-dialog-close|event\.target/);
    assert.equal(html.includes('plate-question'), look === 'plate');
  }
});

test('the first launch comes before the question', t => {
  train(t);
  app.disposeStore();
  vault.privateStorage.setItem(APP_DATA, JSON.stringify({ schemaVersion: 9, onboardingState: { status: 'in_progress', currentStep: 2 } }));
  app.initializeStore();
  assert.equal(state().currentScreen, 'onboarding');
  assert.equal(question(), '');
  assert.ok(stored(), 'and the draft waits');
});

// ------------------------------------------------------------ 3. time

test('the time the app was locked is no training time, on the clock or in the history', async t => {
  const store = train(t);
  store.updateActiveSetData(0, 0, 40, 8);
  store.completeActiveSet(0, 0);
  t.mock.timers.tick(10 * MINUTE);
  await lockAndUnlock(t, 60 * MINUTE);
  t.mock.timers.tick(MINUTE); // The question stands on the screen for a minute.
  app.store.resumeUnfinishedWorkout();
  assert.equal(active().elapsedSeconds, 600);
  t.mock.timers.tick(5 * MINUTE);
  await lockAndUnlock(t, 30 * MINUTE);
  app.store.resumeUnfinishedWorkout();
  t.mock.timers.tick(2 * MINUTE);
  assert.equal(active().elapsedSeconds, 17 * 60);
  app.store.finishActiveWorkout();
  const summary = state().lastWorkoutSummary!;
  assert.equal(summary.durationSeconds, 17 * 60);
  assert.equal(summary.startedAt, new Date(START).toISOString());
  assert.equal(summary.finishedAt, new Date(START + 108 * MINUTE).toISOString());
  assert.equal(summary.estimatedCalories, Math.round(17 * 5.5 + 320 * 0.02));
});

test('a phone that slept past the lock counts only until the app should have locked', async t => {
  train(t);
  t.mock.timers.tick(2 * MINUTE);
  // Its timers wake up an hour late, and the clock runs before the lock does.
  t.mock.timers.tick(60 * MINUTE);
  assert.equal(active().elapsedSeconds, 62 * 60);
  await lockAndUnlock(t, MINUTE, START + 7 * MINUTE);
  app.store.resumeUnfinishedWorkout();
  assert.equal(active().elapsedSeconds, 7 * 60);
  app.store.finishActiveWorkout();
  assert.equal(state().lastWorkoutSummary!.durationSeconds, 7 * 60);
});

test('an app that was closed without locking counts no time after its last save', t => {
  train(t);
  t.mock.timers.tick(4 * MINUTE);
  app.store.updateActiveSetData(0, 0, 40, 8);
  app.disposeStore();
  t.mock.timers.tick(90 * MINUTE);
  app.initializeStore();
  app.store.resumeUnfinishedWorkout();
  t.mock.timers.tick(MINUTE);
  app.store.finishActiveWorkout();
  assert.equal(state().lastWorkoutSummary!.durationSeconds, 5 * 60);
});

test('a rest comes back stopped, with the time it had left', async t => {
  const store = train(t);
  store.completeActiveSet(0, 0);
  const total = active().restTimerTotal;
  t.mock.timers.tick(20_000);
  await lockAndUnlock(t, 10 * MINUTE);
  app.store.resumeUnfinishedWorkout();
  assert.equal(active().restTimerSeconds, total - 20);
  assert.equal(active().restTimerTotal, total);
  assert.equal(active().restTimerPaused, true);
  assert.equal(active().restTimerOpen, false);
  t.mock.timers.tick(5 * MINUTE);
  assert.equal(active().restTimerSeconds, total - 20);
  app.store.toggleRestTimerPause();
  t.mock.timers.tick(10_000);
  assert.equal(active().restTimerSeconds, total - 30);
});

test('a hold comes back stopped, with the time it had left', async t => {
  setClock(t);
  const store = open();
  store.selectWorkoutType('full-body');
  while (state().draftWorkout!.length > 1) store.removeDraftExercise(0);
  store.startWorkout();
  store.startTimedSet(0, 0);
  t.mock.timers.tick(10_000);
  await lockAndUnlock(t, 10 * MINUTE);
  app.store.resumeUnfinishedWorkout();
  assert.equal(active().holdTimer?.remainingMs, 35_000);
  assert.equal(active().holdTimer?.paused, true);
  t.mock.timers.tick(5 * MINUTE);
  assert.equal(active().exercises[0]!.sets[0]!.completed, false);
  app.store.toggleTimedSetPause();
  t.mock.timers.tick(35_000);
  assert.equal(active().exercises[0]!.sets[0]!.completed, true);
  assert.equal(active().exercises[0]!.sets[0]!.actualDurationSeconds, 45);
});

test('a rest or a hold that ended before the lock does not come back', async t => {
  const store = train(t);
  store.completeActiveSet(0, 0);
  store.closeRestTimer();
  t.mock.timers.setTime(START + 6 * MINUTE); // No tick has run since.
  await lockAndUnlock(t);
  app.store.resumeUnfinishedWorkout();
  assert.equal(active().restTimerSeconds, null);
});

// ------------------------------------------------------------ 4. when the draft goes, and the summary

test('the draft goes with cancelling, with saving and with discarding the summary', t => {
  const ends: Record<string, (store: typeof app.store) => void> = {
    'cancelled without a set': store => store.cancelActiveWorkout(),
    'cancelled after a set': store => { store.completeActiveSet(0, 0); store.cancelActiveWorkout(); assert.ok(stored(), 'asked first'); store.confirmDeleteWorkout(); },
    saved: store => { store.finishActiveWorkout(); store.saveWorkoutSummary(); },
    discarded: store => { store.finishActiveWorkout(); store.discardWorkoutSummary(); },
  };
  setClock(t);
  for (const [name, end] of Object.entries(ends)) {
    const store = open();
    store.selectWorkoutType('push-day');
    store.startWorkout();
    assert.ok(stored(), name);
    end(store);
    assert.equal(vault.privateStorage.getItem(DRAFT), null, name);
  }
});

test('deleting all data takes the draft along, asked about or not; deleting a part does not', async t => {
  const store = train(t);
  for (const target of ['meals', 'workouts', 'weights'] as const) { store.deleteSelectedLocalData(target); assert.ok(stored(), target); }
  store.deleteSelectedLocalData('all');
  assert.equal(vault.privateStorage.getItem(DRAFT), null);
  assert.equal(state().activeWorkout, null);
  assert.equal(state().fitnessSubView, 'home');
  t.mock.timers.tick(MINUTE);
  store.updateOnboardingDraft({ displayName: 'New' });
  assert.equal(vault.privateStorage.getItem(DRAFT), null, 'it does not come back');

  open(); app.store.selectWorkoutType('push-day'); app.store.startWorkout();
  await lockAndUnlock(t);
  assert.ok(question());
  app.store.deleteSelectedLocalData('all');
  assert.equal(vault.privateStorage.getItem(DRAFT), null);
  assert.equal(state().unfinishedWorkout, null);

  open(); app.store.selectWorkoutType('push-day'); app.store.startWorkout(); app.store.finishActiveWorkout();
  app.store.deleteSelectedLocalData('all');
  assert.equal(vault.privateStorage.getItem(DRAFT), null);
  assert.equal(state().lastWorkoutSummary, null);
});

test('a summary that was not saved yet survives a lock and can still be saved, once', async t => {
  const store = train(t);
  store.updateActiveSetData(0, 0, 40, 8);
  store.completeActiveSet(0, 0);
  t.mock.timers.tick(10 * MINUTE);
  store.finishActiveWorkout();
  const summary = structuredClone(state().lastWorkoutSummary!);
  await lockAndUnlock(t, 60 * MINUTE);
  assert.equal(state().lastWorkoutSummary, null);
  assert.match(question(), /Push Day/);
  app.store.resumeUnfinishedWorkout();
  assert.equal(state().currentScreen, 'fitness');
  assert.equal(state().fitnessSubView, 'summary');
  assert.deepEqual(JSON.parse(JSON.stringify(state().lastWorkoutSummary)), JSON.parse(JSON.stringify(summary)));
  // Still not saved: the next lock must not lose it either.
  await lockAndUnlock(t, MINUTE);
  app.store.resumeUnfinishedWorkout();
  app.store.saveWorkoutSummary();
  assert.deepEqual(state().workoutHistory.map(item => [item.id, item.durationSeconds]), [[summary.id, 600]]);
  await lockAndUnlock(t);
  assert.equal(question(), '');
  assert.equal(state().workoutHistory.length, 1);
});

test('a workout that went on after a lock adds its calories once, and deleting it takes just those away', async t => {
  const store = train(t);
  store.updateActiveSetData(0, 0, 40, 8);
  store.completeActiveSet(0, 0);
  t.mock.timers.tick(10 * MINUTE);
  await lockAndUnlock(t, 60 * MINUTE);
  const day = '2026-12-26';
  for (const remove of [(id: string) => { app.store.openDeleteModal(id); app.store.confirmDeleteWorkout(); }, () => app.store.deleteSelectedLocalData('workouts')]) {
    if (question()) app.store.resumeUnfinishedWorkout();
    else { app.store.selectWorkoutType('push-day'); app.store.startWorkout(); app.store.updateActiveSetData(0, 0, 40, 8); app.store.completeActiveSet(0, 0); t.mock.timers.tick(10 * MINUTE); }
    app.store.finishActiveWorkout();
    await lockAndUnlock(t, 60 * MINUTE);
    app.store.resumeUnfinishedWorkout();
    state().burnedByDate[day] = 100; // Another activity that day.
    app.store.saveWorkoutSummary();
    const [saved] = state().workoutHistory;
    assert.equal(saved.estimatedCalories, 61); // 10 minutes and 320 kg, without the hours away.
    assert.equal(state().burnedByDate[day], 161);
    await lockAndUnlock(t);
    remove(saved.id);
    assert.equal(state().burnedByDate[day], 100);
    await lockAndUnlock(t);
    assert.deepEqual([state().burnedByDate[day], state().workoutHistory.length, question()], [100, 0, '']);
  }
});

// Two ways to delete, and the app is opened again between the save and the delete.
const REMOVALS: [string, (id: string) => void][] = [
  ['deleting it', id => { app.store.openDeleteModal(id); app.store.confirmDeleteWorkout(); }],
  ['clearing the history', () => app.store.deleteSelectedLocalData('workouts')],
];

for (const [how, remove] of REMOVALS) {
  test(`a workout under 30 seconds never has calories, so ${how} takes none away`, async t => {
    const day = '2026-12-26';
    for (const [seconds, calories] of [[29, null], [30, 23]] as const) {
      const store = train(t);
      store.updateActiveSetData(0, 0, 100, 10);
      store.completeActiveSet(0, 0);
      t.mock.timers.tick(seconds * 1000);
      store.finishActiveWorkout();
      state().burnedByDate[day] = 100; // Another activity that day.
      store.saveWorkoutSummary();
      assert.equal(state().workoutHistory[0].estimatedCalories, calories, `${seconds} s, saved`);
      assert.equal(state().burnedByDate[day], 100 + (calories ?? 0));
      await lockAndUnlock(t);
      assert.equal(state().workoutHistory[0].estimatedCalories, calories, `${seconds} s, opened again`);
      remove(state().workoutHistory[0].id);
      assert.equal(state().burnedByDate[day], 100, `${seconds} s, removed`);
      t.mock.timers.reset();
    }
  });

  test(`a workout done for another day: ${how} takes its calories from the day that got them`, async t => {
    const store = train(t);
    store.cancelActiveWorkout(true);
    store.startWorkoutFromPlan('2026-12-24', 'push-day');
    store.startWorkout();
    store.updateActiveSetData(0, 0, 40, 8);
    store.completeActiveSet(0, 0);
    t.mock.timers.tick(10 * MINUTE);
    store.finishActiveWorkout();
    Object.assign(state().burnedByDate, { '2026-12-24': 50, '2026-12-26': 100 });
    store.saveWorkoutSummary();
    assert.deepEqual(state().burnedByDate, { '2026-12-24': 111, '2026-12-26': 100 });
    await lockAndUnlock(t);
    assert.equal(state().workoutHistory[0].scheduledDate, '2026-12-24');
    remove(state().workoutHistory[0].id);
    assert.deepEqual(state().burnedByDate, { '2026-12-24': 50, '2026-12-26': 100 });
  });
}

test('calories that an earlier version made up for a short workout are gone when the app opens', t => {
  setClock(t);
  open();
  const workout = (id: string, more: object) => ({
    id, name: 'Push Day', workoutType: 'Push Day', status: 'completed', startedAt: new Date(START).toISOString(), finishedAt: new Date(START).toISOString(),
    exercises: [], completedSetCount: 1, totalVolume: 1000, ...more,
  });
  app.disposeStore();
  vault.privateStorage.setItem(HISTORY, JSON.stringify([
    workout('made-up', { durationSeconds: 20, estimatedCalories: 22 }),
    workout('never-added', { durationSeconds: 600, estimatedCalories: null }),
    workout('kept', { durationSeconds: 600, estimatedCalories: 90 }),
    workout('from-before-estimates', { durationSeconds: 600 }),
    workout('odd-day', { durationSeconds: 600, estimatedCalories: 90, scheduledDate: '<b>' }),
  ]));
  app.initializeStore();
  assert.deepEqual(state().workoutHistory.map(item => [item.id, item.estimatedCalories]),
    [['made-up', null], ['never-added', null], ['kept', 90], ['from-before-estimates', 75], ['odd-day', 90]]);
  assert.equal(state().workoutHistory[4].scheduledDate, undefined);
});

test('a summary that is in the history already is not offered again', t => {
  const store = train(t);
  store.completeActiveSet(0, 0);
  store.finishActiveWorkout();
  const draft = stored();
  store.saveWorkoutSummary();
  const history = vault.privateStorage.getItem(HISTORY)!;
  // The app was closed after the history was written and before the draft was gone.
  vault.privateStorage.setItem(DRAFT, JSON.stringify(draft));
  app.disposeStore(); app.initializeStore();
  assert.equal(vault.privateStorage.getItem(HISTORY), history);
  assert.equal(question(), '');
});

// ------------------------------------------------------------ 5. a draft that is damaged

const SET = { setNumber: 1, targetReps: 10, actualReps: 9, weightKg: 42.5, completed: true, isUserEdited: true };
const EXERCISE = { id: 'e1', name: 'Barbell Bench Press', muscleGroup: 'Chest', targetSets: 1, targetReps: 10, restSeconds: 90, sets: [SET] };
const WORKOUT = { presetId: 'push-day', presetTitle: 'Push Day', startTime: START, startedAt: new Date(START).toISOString(), elapsedSeconds: 300,
  isPaused: false, currentExerciseIndex: 0, exercises: [EXERCISE], restTimerSeconds: 30, restTimerTotal: 90, restTimerPaused: false, restTimerOpen: true, restTimerEndsAt: START + 330_000 };
const draftOf = (workout: object = {}, more: object = {}) => ({ version: 1, savedAt: START + 300_000, workout: { ...WORKOUT, ...workout }, summary: null, ...more });

test('a draft that cannot be read is passed over, and the app opens', () => {
  const damaged: Record<string, unknown> = {
    'no JSON': '{"version":1,"workout":', text: '"hello"', number: '7', list: '[]', empty: '{}',
    'another version': draftOf({}, { version: 99 }),
    'neither workout nor summary': { version: 1, savedAt: START, workout: null, summary: null },
    'no exercises': draftOf({ exercises: [] }), 'exercises that are no list': draftOf({ exercises: { length: 3 } }),
    'only broken exercises': draftOf({ exercises: [null, 5, { name: '' }, { name: 'Squat', sets: 'x' }, { name: 'Squat', sets: [{ weightKg: 'NaN' }] }] }),
    'no start': draftOf({ startedAt: 'yesterday' }),
    'a broken summary': { version: 1, savedAt: START, workout: null, summary: { id: 5, exercises: 'x' } },
  };
  for (const [name, draft] of Object.entries(damaged)) {
    assert.doesNotThrow(() => open(draft), name);
    assert.equal(state().currentScreen, 'dashboard', name);
    assert.equal(state().unfinishedWorkout, null, name);
    assert.equal(question(), '', name);
    assert.equal(vault.privateStorage.getItem(DRAFT), null, name);
    // And it is not in the way of the next workout.
    app.store.selectWorkoutType('push-day'); app.store.startWorkout();
    assert.equal(stored().workout.presetTitle, 'Push Day', name);
  }
});

test('what is still readable in a damaged draft is kept', () => {
  const draft = drafts.sanitizeWorkoutDraft(draftOf({
    exercises: [null, { ...EXERCISE, name: 'First' }, { name: 7 }, { ...EXERCISE, name: 'Second', restSeconds: 'x', sets: [{ ...SET, weightKg: -4 }, SET, { ...SET, actualReps: Infinity }] }],
    currentExerciseIndex: 3, elapsedSeconds: 'long', isPaused: 'yes', restTimerSeconds: -5, awayMs: -1,
    holdTimer: { exerciseIndex: 3, setIndex: 0, totalMs: 45000, remainingMs: 9000, endsAt: 1, paused: false },
    overloadSuggestion: { exerciseIndex: 9, completedSetIndex: 0, nextSetIndex: 1, applied: true },
  }))!.workout!;
  assert.deepEqual(draft.exercises.map(exercise => [exercise.name, exercise.restSeconds, exercise.sets.length]), [['First', 90, 1], ['Second', 60, 1]]);
  assert.deepEqual(draft.exercises[1]!.sets[0], SET);
  assert.equal(draft.currentExerciseIndex, 1, 'still the same exercise');
  assert.equal(draft.elapsedSeconds, 0);
  assert.equal(draft.isPaused, false);
  assert.equal(draft.restTimerSeconds, null);
  assert.equal(draft.holdTimer, null, 'a hold needs the set it belongs to');
  assert.equal(draft.overloadSuggestion, null);
});

test('timers always come out of a draft stopped, and only with a time that can be', () => {
  const timed = { ...EXERCISE, name: 'Plank', measurement: 'duration', targetDurationSeconds: 45, sets: [{ ...SET, completed: false, targetDurationSeconds: 45, actualDurationSeconds: 0 }] };
  const hold = { exerciseIndex: 0, setIndex: 0, totalMs: 45_000, remainingMs: 12_000, endsAt: START, paused: false };
  const read = (workout: object) => drafts.sanitizeWorkoutDraft(draftOf(workout))!.workout!;
  const rest = read({});
  assert.deepEqual([rest.restTimerSeconds, rest.restTimerTotal, rest.restTimerPaused, rest.restTimerOpen, rest.restTimerEndsAt], [30, 90, true, false, null]);
  assert.deepEqual(read({ exercises: [timed], restTimerSeconds: null, holdTimer: hold }).holdTimer, { ...hold, endsAt: null, paused: true });
  assert.equal(read({ exercises: [timed], holdTimer: { ...hold, remainingMs: 46_000 } }).holdTimer, null);
  assert.equal(read({ exercises: [timed], holdTimer: { ...hold, setIndex: 4 } }).holdTimer, null);
  assert.equal(read({ holdTimer: hold }).holdTimer, null, 'counted reps are not held');
  assert.equal(read({ exercises: [{ ...timed, sets: [{ ...timed.sets[0], completed: true }] }], holdTimer: hold }).holdTimer, null, 'a completed set is not held');
});

test('a clock that was set back adds no time', () => {
  const store = open(draftOf({ startedAt: new Date(Date.now() + 86_400_000).toISOString() }, { savedAt: Date.now() + 90_000_000 }));
  store.resumeUnfinishedWorkout();
  store.finishActiveWorkout();
  assert.equal(state().lastWorkoutSummary!.durationSeconds, 0);
});

test('the draft is ordinary private data: an encrypted backup has it, like the diary', () => {
  assert.equal(drafts.WORKOUT_DRAFT_KEY, DRAFT);
  assert.ok(!(vault.DEVICE_ONLY_KEYS as readonly string[]).includes(DRAFT));
});
