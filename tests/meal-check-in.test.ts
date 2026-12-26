import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { applyLook } from '../src/utils/look.ts';
import { checkInInsights, pendingCheckIn } from '../src/utils/mealCheckIn.ts';
import { sanitizeDismissedCheckIns, sanitizeMealCheckIns } from '../src/services/mealCheckInStorage.ts';
import { calculateDailyNutritionTotals } from '../src/utils/insightCalculations.ts';
import { formatLocalDateKey } from '../src/utils/dateUtils.ts';
import { setLanguage, tr, trIn } from '../src/i18n/index.ts';
import type { EnergyLevel, FullnessLevel, MealCheckIn, MealItem, MealType } from '../src/types/index.ts';

setLanguage('en');
const APP_DATA = 'nutriai_app_data_v2';
const NOW = new Date(2026, 11, 24, 14, 0);
const DAYS = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'];

const meal = (id: string, over: Partial<MealItem> & { protein?: number | null; calories?: number | null } = {}): MealItem => {
  const { protein = 20, calories = 500, ...rest } = over;
  return {
    id, date: DAYS[3], time: '12:30', mealType: 'lunch', name: id, foodName: id, icon: 'restaurant', category: '1 serving',
    nutritionSnapshot: { calories, protein, carbs: 1, fat: 1 }, calories: calories ?? 0, protein: protein ?? 0, carbs: 1, fat: 1,
    portion: { foodId: id, quantity: 1, unit: 'serving', baseAmount: 1, baseUnit: 'serving', servingDescription: '1' },
    loggedAt: new Date(NOW.getTime() - 60 * 60_000).toISOString(), ...rest,
  };
};
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const answer = (item: MealItem, fullness: FullnessLevel | null, energy: EnergyLevel | null = 2): MealCheckIn =>
  ({ mealId: item.id, date: item.date, fullness, energy, checkedAt: NOW.toISOString() });

/** Meals with their answers, spread over four days. */
function dataset(rows: { protein?: number | null; calories?: number | null; type?: MealType; fullness?: FullnessLevel | null; energy?: EnergyLevel | null }[]) {
  const meals: MealItem[] = [];
  const checkIns: Record<string, MealCheckIn> = {};
  rows.forEach((row, i) => {
    const item = meal(`m${i}`, { date: DAYS[i % 4], protein: row.protein === undefined ? 20 : row.protein,
      calories: row.calories === undefined ? 500 : row.calories, mealType: row.type ?? 'lunch' });
    meals.push(item);
    checkIns[item.id] = answer(item, row.fullness === undefined ? 3 : row.fullness, row.energy === undefined ? 2 : row.energy);
  });
  return { meals, checkIns };
}
const run = (data: ReturnType<typeof dataset>) => checkInInsights(data.meals, data.checkIns, DAYS);
/** High and low protein groups, with how many of each felt at least just right. */
const proteinSplit = (highHits: number, high: number, lowHits: number, low: number) => dataset([
  ...Array.from({ length: high }, (_, i) => ({ protein: 30, fullness: (i < highHits ? 3 : 1) as FullnessLevel })),
  ...Array.from({ length: low }, (_, i) => ({ protein: 10, fullness: (i < lowHits ? 3 : 1) as FullnessLevel })),
]);

test('the newest meal from 45 minutes to 4 hours ago today is asked about', () => {
  const older = meal('older', { loggedAt: ago(200) });
  const newer = meal('newer', { loggedAt: ago(45) });
  assert.equal(pendingCheckIn([older, newer], {}, [], NOW)!.id, 'newer');
  assert.equal(pendingCheckIn([older, newer], { newer: answer(newer, 3) }, [], NOW)!.id, 'older');
  assert.equal(pendingCheckIn([older, newer], {}, ['newer'], NOW)!.id, 'older');
  assert.equal(pendingCheckIn([meal('edge', { loggedAt: ago(240) })], {}, [], NOW)!.id, 'edge');
  for (const other of [meal('soon', { loggedAt: ago(44) }), meal('late', { loggedAt: ago(241) }), meal('demo', { foodSource: 'demo' }),
    meal('yesterday', { date: DAYS[2] }), meal('broken', { loggedAt: 'x' })]) {
    assert.equal(pendingCheckIn([other], {}, [], NOW), null, other.id);
  }
});

test('patterns wait for 8 check-ins on 4 days', () => {
  const seven = dataset(Array.from({ length: 7 }, () => ({})));
  assert.deepEqual([run(seven).moreNeeded, run(seven).observations.length], [1, 0]);
  const threeDays = dataset(Array.from({ length: 9 }, () => ({})));
  for (const item of threeDays.meals) if (item.date === DAYS[3]) item.date = DAYS[0];
  const result = run(threeDays);
  assert.deepEqual([result.count, result.days, result.moreNeeded, result.needsMoreDays, result.observations.length], [9, 3, 1, true, 0]);
  assert.equal(checkInInsights(seven.meals, seven.checkIns, []).moreNeeded, 8);
  delete seven.checkIns.m0;
  seven.checkIns.gone = answer(meal('gone'), 3);
  assert.equal(run(seven).count, 6);
});

test('a 30 point difference is reported with counts and evidence, a smaller one is not', () => {
  const [only, ...rest] = run(proteinSplit(8, 10, 5, 10)).observations;
  assert.equal(rest.length, 0);
  assert.deepEqual([only!.kind, only!.params, only!.evidenceMealIds.length], ['fullness', [8, 10, 5, 10], 20]);
  assert.equal(tr(only!.textKey, ...only!.params),
    'Meals with 25 g protein or more: you felt just right or fuller 8 of 10 times. Under 25 g: 5 of 10 times.');
  assert.equal(run(proteinSplit(5, 7, 3, 7)).observations.length, 0); // 28.6 points
  assert.equal(run(proteinSplit(2, 2, 0, 6)).observations.length, 0); // a group of 2
});

test('unknown values leave a meal out of that comparison only', () => {
  const data = proteinSplit(4, 4, 0, 4);
  data.meals[0]!.nutritionSnapshot.protein = null;
  data.checkIns.m4 = answer(data.meals[4]!, null, 1);
  const observation = run(data).observations.find(item => item.textKey.startsWith('Meals with 25 g'))!;
  assert.deepEqual(observation.params, [3, 3, 0, 3]);
});

test('calorie thirds come from the user\'s own meals', () => {
  const rows = (base: number) => dataset(Array.from({ length: 9 }, (_, i) => ({ calories: base + i, fullness: (i >= 6 ? 4 : 1) as FullnessLevel })));
  for (const base of [100, 2000]) {
    const found = run(rows(base)).observations.find(item => item.id === 'fullness-calories')!;
    assert.deepEqual(found.params, [3, 3, 0, 3]);
    assert.deepEqual([...found.evidenceMealIds].sort(), ['m0', 'm1', 'm2', 'm6', 'm7', 'm8']);
  }
  const unknown = dataset(Array.from({ length: 9 }, (_, i) => ({ calories: null, fullness: (i >= 6 ? 4 : 1) as FullnessLevel })));
  assert.ok(!run(unknown).observations.some(item => item.id.endsWith('calories')));
});

test('at most three observations, ties in a fixed order, and no claim of a cause', () => {
  // Protein, meal type and calories all split the answers the same way.
  const data = dataset(Array.from({ length: 12 }, (_, i) => i < 6
    ? { protein: 30, type: 'lunch' as const, calories: 900, fullness: 4 as const, energy: 1 as const }
    : { protein: 10, type: 'dinner' as const, calories: 300, fullness: 1 as const, energy: 3 as const }));
  const observations = run(data).observations;
  assert.deepEqual(observations.map(item => item.id), ['fullness-protein', 'energy-protein', 'fullness-type']);
  const everyKey = observations.map(item => item.textKey).concat(
    ['breakfast', 'lunch', 'dinner', 'snacks'].flatMap(type => [
      `After ${type} you felt just right or fuller {0} of {1} times. After other meals: {2} of {3} times.`,
      `After ${type} you marked sleepy {0} of {1} times; after other meals {2} of {3} times.`]));
  for (const key of everyKey) {
    assert.notEqual(trIn('th', key, 1, 2, 3, 4), trIn('en', key, 1, 2, 3, 4), `no Thai for ${key}`);
    for (const language of ['en', 'th'] as const) assert.doesNotMatch(trIn(language, key, 1, 2, 3, 4), /because|cause|makes you|ทำให้|เพราะ/i);
  }
});

test('saved check-ins are cleaned and only the newest are kept', () => {
  const good = answer(meal('a'), 3, null);
  const clean = sanitizeMealCheckIns({
    a: good, wrong: answer(meal('other'), 3), date: { ...answer(meal('date'), 3), date: '2026-02-30' },
    time: { ...answer(meal('time'), 3), checkedAt: 'soon' }, empty: answer(meal('empty'), null, null),
    levels: { ...answer(meal('levels'), 3), fullness: 6, energy: 0 },
    half: { ...answer(meal('half'), 3), fullness: 9 },
  });
  assert.deepEqual(Object.keys(clean).sort(), ['a', 'half']);
  assert.equal(clean.half!.fullness, null);
  const many = sanitizeMealCheckIns(Object.fromEntries(Array.from({ length: 405 }, (_, i) =>
    [`m${i}`, { ...answer(meal(`m${i}`), 3), checkedAt: new Date(NOW.getTime() + i * 1000).toISOString() }])));
  assert.equal(Object.keys(many).length, 400);
  assert.ok(many.m404 && !many.m4);
  assert.deepEqual(sanitizeMealCheckIns(undefined), {});
  assert.deepEqual(sanitizeDismissedCheckIns([1, 'x']), ['x']);
  assert.equal(sanitizeDismissedCheckIns(Array.from({ length: 60 }, (_, i) => `${i}`)).length, 50);
});

let app: typeof import('../src/store/appState.ts');
let vault: typeof import('../src/services/privateStorage.ts');
let storage: typeof import('../src/services/storagePersistence.ts');

before(async () => {
  const plain = new Map<string, string>();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (name: string) => plain.get(name) ?? null, setItem: (name: string, value: string) => plain.set(name, value), removeItem: (name: string) => plain.delete(name) } });
  vault = await import('../src/services/privateStorage.ts');
  app = await import('../src/store/appState.ts');
  storage = await import('../src/services/storagePersistence.ts');
  await vault.createPrivateVault('135792');
});
after(() => { if (app?.store?.getState()) app.disposeStore(); });

test('the reminder setting is on unless turned off, and reset turns it on', () => {
  assert.equal(storage.sanitizeUserPreferences({ theme: 'dark' }).mealCheckInPrompts, true);
  assert.equal(storage.sanitizeUserPreferences(null).mealCheckInPrompts, true);
  assert.equal(storage.sanitizeUserPreferences({ mealCheckInPrompts: false }).mealCheckInPrompts, false);
  assert.equal(storage.resetPreferences().mealCheckInPrompts, true);
});

test('partial answers merge, survive a reload and change nothing else; deleting the meal removes them', async () => {
  vault.privateStorage.setItem(APP_DATA, JSON.stringify({ schemaVersion: 9, meals: [], onboardingState: { status: 'completed', currentStep: 6 } }));
  assert.deepEqual(storage.loadPersistedAppData().mealCheckIns, {});
  app.initializeStore(); applyLook('classic');
  const today = formatLocalDateKey(new Date());
  app.store.logMeal({ name: 'Rice', calories: 400, protein: 10, mealType: 'lunch', date: today });
  const id = app.store.getState().meals[0]!.id;
  const snapshot = () => JSON.stringify([app.store.getState().meals, app.store.getState().nutritionGoals,
    app.store.getState().waterByDate, app.store.getState().burnedByDate, calculateDailyNutritionTotals(app.store.getState().meals, [today])]);
  const before = snapshot();
  assert.equal(app.store.saveMealCheckIn(id, { fullness: 3 }), true);
  app.store.saveMealCheckIn(id, { energy: 1 });
  assert.equal(app.store.saveMealCheckIn('missing', { energy: 1 }), false);
  assert.equal(snapshot(), before);
  app.disposeStore(); app.initializeStore(); applyLook('classic');
  const saved = app.store.getState().mealCheckIns[id]!;
  assert.deepEqual([saved.fullness, saved.energy, saved.date], [3, 1, today]);
  app.store.deleteMeal(id);
  assert.deepEqual(app.store.getState().mealCheckIns, {});
  for (const target of ['meals', 'all'] as const) {
    app.store.logMeal({ name: 'Soup', calories: 100, mealType: 'dinner', date: today });
    const next = app.store.getState().meals[0]!.id;
    app.store.saveMealCheckIn(next, { fullness: 2 });
    app.store.dismissCheckIn('other');
    app.store.deleteSelectedLocalData(target);
    assert.deepEqual([app.store.getState().mealCheckIns, app.store.getState().dismissedCheckInMealIds], [{}, []]);
  }
});

test('Home, the Diary, meal details and Insights show the check-in', async () => {
  const { renderDashboardScreen } = await import('../src/screens/DashboardScreen.ts');
  const { renderDiaryMeals } = await import('../src/components/Food/DiarySections.ts');
  const { renderMealDetailModal } = await import('../src/components/Modals/MealDetailModal.ts');
  const { renderInsightsScreen } = await import('../src/screens/InsightsScreen.ts');
  app.disposeStore();
  vault.privateStorage.setItem(APP_DATA, JSON.stringify({ schemaVersion: 9, meals: [], onboardingState: { status: 'completed', currentStep: 6 } }));
  app.initializeStore(); applyLook('classic');
  const today = formatLocalDateKey(new Date());
  app.store.logMeal({ name: 'Pad <kra> pao', calories: 500, mealType: 'lunch', date: today });
  const logged = app.store.getState().meals[0]!;
  const diary = () => renderDiaryMeals(app.store.getState().meals, today);
  assert.doesNotMatch(renderDashboardScreen(), /checkin-row/);
  logged.loggedAt = new Date(Date.now() - 60 * 60_000).toISOString();
  assert.match(renderDashboardScreen(), /How was lunch\? \(Pad &lt;kra&gt; pao/);
  assert.match(diary(), /diary-checkin-meal-/);
  assert.match(renderInsightsScreen(), /optional two-tap note/);

  app.store.updateUserPreferences({ mealCheckInPrompts: false });
  assert.doesNotMatch(renderDashboardScreen(), /checkin-row/);
  app.store.updateUserPreferences({ mealCheckInPrompts: true });

  app.store.saveMealCheckIn(logged.id, { fullness: 3 }, true);
  assert.match(renderDashboardScreen(), /id="home-checkin-fullness-3"[^>]*aria-checked="true"/);
  app.store.saveMealCheckIn(logged.id, { energy: 2 }, true);
  assert.match(renderDashboardScreen(), /Thanks, saved/);
  await new Promise(resolve => setTimeout(resolve, 2100));
  assert.doesNotMatch(renderDashboardScreen(), /checkin-row/);

  assert.match(diary(), /diary-checkin-chip">Just right · Normal</);
  assert.doesNotMatch(diary(), /id="diary-checkin-/);
  app.store.openMealDetail(logged.id);
  assert.match(renderMealDetailModal(), /How you felt[\s\S]*id="detail-checkin-clear"/);
  assert.match(renderInsightsScreen(), /7 more check-ins to see your patterns/);
});
