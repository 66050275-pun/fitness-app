import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { calculateProfileTargets } from '../src/utils/profileTargets.ts';
import { getOnboardingTargets } from '../src/utils/onboardingGoals.ts';
import { setLanguage } from '../src/i18n/index.ts';
import type { FitnessObjective, OnboardingDraft, UserProfile } from '../src/types/index.ts';

setLanguage('en');
// Mifflin–St Jeor at moderate activity: maintenance 2,718 kcal.
const PERSON: UserProfile = {
  displayName: 'Synthetic', biologicalSex: 'male', ageYears: 25, heightCm: 175, currentWeightKg: 78,
  activityLevel: 'moderate', dietProgram: 'standard', weightGoalType: 'maintain',
  primaryObjective: 'maintain_weight', weeklyGoalRateKg: 0,
};
const targets = (over: Partial<UserProfile> = {}) => calculateProfileTargets({ ...PERSON, ...over });
const calories = (over: Partial<UserProfile> = {}) => {
  const result = targets(over);
  assert.ok('goals' in result, JSON.stringify(result));
  return result.goals.calorieTarget;
};

test('bulk goes above maintenance and cut below it, by the chosen weekly pace', () => {
  assert.equal(calories(), 2718);
  assert.equal(calories({ weightGoalType: 'gain', weeklyGoalRateKg: 0.25 }), 2993);
  assert.equal(calories({ weightGoalType: 'gain', weeklyGoalRateKg: 0.5 }), 3268);
  assert.equal(calories({ weightGoalType: 'lose', weeklyGoalRateKg: -0.25 }), 2443);
  assert.equal(calories({ weightGoalType: 'lose', weeklyGoalRateKg: -0.75 }), 1893);
  assert.ok(calories({ activityLevel: 'athlete' }) > calories({ activityLevel: 'sedentary' }));
});

test('a fast cut stops at the planning floor and never rises above maintenance', () => {
  const small = { biologicalSex: 'female' as const, weightGoalType: 'lose' as const, weeklyGoalRateKg: -0.75 };
  assert.equal(calories({ ...small, currentWeightKg: 60, heightCm: 165, ageYears: 30, activityLevel: 'sedentary' }), 1200);
  assert.equal(calories({ ...small, currentWeightKg: 45, heightCm: 150, ageYears: 60, activityLevel: 'sedentary' }), 1112);
});

test('nothing is guessed when a measurement or calculation profile is missing', () => {
  for (const over of [{ heightCm: null }, { ageYears: null }, { currentWeightKg: null }, { activityLevel: null }, { biologicalSex: 'other' as const }]) {
    assert.deepEqual(targets(over), { issue: 'missing_profile' }, JSON.stringify(over));
  }
});

test('the numbers match what first-time setup would have set for the same goal', () => {
  const setup = (primaryObjective: FitnessObjective) => getOnboardingTargets({
    primaryObjective, biologicalSex: 'male', ageYears: 25, heightCm: 175, currentWeightKg: 78, targetWeightKg: null,
    activityLevel: 'moderate', calorieOverride: null,
  } as unknown as OnboardingDraft)!.goals;
  const cases: [FitnessObjective, Partial<UserProfile>][] = [
    ['build_muscle', { weightGoalType: 'gain', weeklyGoalRateKg: 250 * 7 / 7700 }],
    ['lose_weight', { weightGoalType: 'lose', weeklyGoalRateKg: -400 * 7 / 7700 }],
    ['maintain_weight', {}],
    ['mini_cut', { dietProgram: 'mini_cut', weightGoalType: 'lose' }],
    ['lean_bulk', { dietProgram: 'lean_bulk', weightGoalType: 'gain' }],
  ];
  for (const [objective, over] of cases) {
    const result = targets({ ...over, primaryObjective: objective });
    assert.ok('goals' in result);
    const { calorieTarget, proteinTarget, carbsTarget, fatTarget } = setup(objective);
    assert.deepEqual([result.goals.calorieTarget, result.goals.proteinTarget, result.goals.carbsTarget, result.goals.fatTarget],
      [calorieTarget, proteinTarget, carbsTarget, fatTarget], objective);
  }
});

// ------------------------------------------------- the real store and vault

const PIN = '135792';
const APP_DATA = 'nutriai_app_data_v2';
const DEFAULTS = { calorieTarget: 2100, proteinTarget: 145, carbsTarget: 220, fatTarget: 70, waterTarget: 2000 };
let app: typeof import('../src/store/appState.ts');
let vault: typeof import('../src/services/privateStorage.ts');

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
  await vault.createPrivateVault(PIN);
});
after(() => { if (app?.store?.getState()) app.disposeStore(); });

function openApp(profile: Partial<UserProfile> = {}) {
  if (app.store?.getState()) app.disposeStore();
  vault.privateStorage.setItem(APP_DATA, JSON.stringify({ schemaVersion: 9, onboardingState: { status: 'completed', currentStep: 6 },
    userProfile: { ...PERSON, ...profile }, nutritionGoals: DEFAULTS }));
  app.initializeStore();
  return app.store;
}
function saveGoal(type: 'lose' | 'maintain' | 'gain') {
  const { store } = app;
  store.setScreen('profile');
  store.setProfileSubpage('weight_goal');
  store.updateWeightGoalDraft({ dietProgram: 'standard', weightGoalType: type,
    weeklyGoalRateKg: type === 'gain' ? 0.25 : type === 'lose' ? -0.25 : 0 });
  return store.saveWeightGoalDraft();
}

test('saving Bulk in Goal Settings moves the tracked calories and macros, and it persists', async () => {
  openApp();
  assert.equal(app.store.getEffectiveCalorieTarget(), 2100);
  const update = saveGoal('gain');
  assert.equal(update?.status, 'updated');
  assert.ok(update?.status === 'updated' && update.previous.calorieTarget === 2100 && update.adjustment === 275);
  assert.equal(app.store.getState().calorieTarget, 2993);
  assert.equal(app.store.getEffectiveCalorieTarget(), 2993);
  const { proteinTarget, carbsTarget, fatTarget, waterTarget } = app.store.getState().nutritionGoals;
  assert.deepEqual([proteinTarget, carbsTarget, fatTarget, waterTarget], [224, 299, 100, 2000]);
  assert.equal(saveGoal('gain')?.status, 'unchanged');

  app.disposeStore();
  await vault.lockPrivateStorage();
  await vault.unlockPrivateVault(PIN);
  app.initializeStore();
  assert.equal(app.store.getState().calorieTarget, 2993);
});

test('switching to Cut moves the target back down', () => {
  openApp();
  saveGoal('gain');
  saveGoal('lose');
  assert.equal(app.store.getState().calorieTarget, 2443);
});

test('an incomplete profile keeps the old target and says why', () => {
  openApp({ heightCm: null });
  assert.deepEqual(saveGoal('gain'), { status: 'missing_profile' });
  assert.equal(app.store.getState().userProfile.weightGoalType, 'gain', 'the goal itself is still saved');
  assert.deepEqual(app.store.getState().nutritionGoals, DEFAULTS);
});

test('a new activity level recalculates from the same goal', () => {
  openApp({ weightGoalType: 'gain', primaryObjective: 'build_muscle', weeklyGoalRateKg: 0.25 });
  assert.equal(app.store.recalculateNutritionTargets('very_active').status, 'updated');
  assert.equal(app.store.getState().calorieTarget, 3300);
  assert.equal(app.store.getState().userProfile.activityLevel, 'moderate', 'previewing a level does not save it');
});
