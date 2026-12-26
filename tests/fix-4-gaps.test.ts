import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import './support/app-modules.ts';
import type { ScannedFood, WorkoutHistoryEntry } from '../src/types/index.ts';
import { formatLocalDateKey, getTodayKey, parseLocalDateKey } from '../src/utils/dateUtils.ts';

function shiftDays(dateKey: string, delta: number): string {
  const date = parseLocalDateKey(dateKey);
  date.setDate(date.getDate() + delta);
  return formatLocalDateKey(date);
}

function makeScannedFood(scanId: string, overrides: Partial<ScannedFood> = {}): ScannedFood {
  return {
    scanId,
    source: 'ai_estimate',
    analyzedAt: new Date().toISOString(),
    name: 'Pad Kra Pao',
    subtitle: '1 plate',
    calories: 520,
    protein: 28,
    carbs: 55,
    fat: 20,
    confidence: 0.9,
    glycemicIndex: null,
    ingredients: [],
    suggestedMealType: 'lunch',
    servingWeightGrams: 300,
    cookingFat: null,
    warnings: [],
    ...overrides,
  };
}

function makeWorkout(id: string, overrides: Partial<WorkoutHistoryEntry> = {}): WorkoutHistoryEntry {
  const startedAt = overrides.startedAt ?? new Date(2026, 11, 20, 9, 0, 0).getTime();
  return {
    id,
    workoutTypeId: 'push-day',
    workoutTypeName: 'Push Day',
    startedAt,
    completedAt: startedAt + 30 * 60 * 1000,
    durationSeconds: 1800,
    totalVolumeKg: 1000,
    totalSets: 3,
    completedSets: 3,
    estimatedCalories: 250,
    exercises: [],
    ...overrides,
  };
}

async function setupVaultStore() {
  const plain = new Map<string, string>();
  if (!('indexedDB' in globalThis) || !globalThis.indexedDB) {
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  }
  const vault = await import('../src/services/privateStorage.ts');
  const app = await import('../src/store/appState.ts');
  if (!vault.isVaultUnlocked()) {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (name: string) => plain.get(name) ?? null,
        setItem: (name: string, value: string) => plain.set(name, value),
        removeItem: (name: string) => plain.delete(name),
      },
    });
    await vault.createPrivateVault('246810');
  }
  app.initializeStore();
  return { vault, app, store: app.store };
}

test('G1: deleting a workout or clearing workout history subtracts burned calories without going negative and persists state', async () => {
  const { app, store } = await setupVaultStore();
  const { loadPersistedAppData } = await import('../src/services/storagePersistence.ts');
  try {
    const scheduledDate = shiftDays(getTodayKey(), -2);
    const localDate = formatLocalDateKey(new Date(2026, 11, 18, 17, 30, 0));
    const startedAt = new Date(2026, 11, 18, 17, 30, 0).getTime();

    // Workout with scheduledDate
    store.getState().lastWorkoutSummary = makeWorkout('wo-sched-1', { scheduledDate, estimatedCalories: 300 });
    store.saveWorkoutSummary();
    assert.equal(store.getBurnedCalories(scheduledDate), 300);

    // Second workout on same scheduledDate
    store.getState().lastWorkoutSummary = makeWorkout('wo-sched-2', { scheduledDate, estimatedCalories: 150 });
    store.saveWorkoutSummary();
    assert.equal(store.getBurnedCalories(scheduledDate), 450);

    // Delete first workout: leaves second workout's burn intact and persists
    store.openDeleteModal('wo-sched-1');
    store.confirmDeleteWorkout();
    assert.equal(store.getBurnedCalories(scheduledDate), 150);
    assert.equal(loadPersistedAppData([]).burnedByDate?.[scheduledDate], 150);

    // Delete workout whose estimate exceeds current burnedByDate: clamps to 0 (no negative)
    store.getState().burnedByDate[scheduledDate] = 80;
    store.openDeleteModal('wo-sched-2');
    store.confirmDeleteWorkout();
    assert.equal(store.getBurnedCalories(scheduledDate), 0);
    assert.equal(store.getState().burnedByDate[scheduledDate], undefined);
    assert.equal(loadPersistedAppData([]).burnedByDate?.[scheduledDate], undefined);

    // Workout without scheduledDate falls back to local date of startedAt
    store.getState().lastWorkoutSummary = makeWorkout('wo-local-1', { scheduledDate: undefined, startedAt, estimatedCalories: 220 });
    store.saveWorkoutSummary();
    assert.equal(store.getBurnedCalories(localDate), 220);
    store.openDeleteModal('wo-local-1');
    store.confirmDeleteWorkout();
    assert.equal(store.getBurnedCalories(localDate), 0);
    assert.equal(loadPersistedAppData([]).burnedByDate?.[localDate], undefined);

    // Clearing all workout history subtracts all workouts across multiple days, clamps to 0, preserves non-workout burn, and persists
    const dayA = shiftDays(getTodayKey(), -3);
    const dayB = shiftDays(getTodayKey(), -4);
    store.getState().lastWorkoutSummary = makeWorkout('wo-clear-a', { scheduledDate: dayA, estimatedCalories: 200 });
    store.saveWorkoutSummary();
    store.getState().lastWorkoutSummary = makeWorkout('wo-clear-b', { scheduledDate: dayB, estimatedCalories: 400 });
    store.saveWorkoutSummary();
    store.getState().burnedByDate[dayA] = 275; // 75 extra non-workout burn
    store.getState().burnedByDate[dayB] = 100; // less than workout estimate, must clamp to 0

    store.deleteSelectedLocalData('workouts');
    assert.equal(store.getState().workoutHistory.length, 0);
    assert.equal(store.getBurnedCalories(dayA), 75);
    assert.equal(store.getBurnedCalories(dayB), 0);
    assert.equal(store.getState().burnedByDate[dayB], undefined);
    const reloaded = loadPersistedAppData([]);
    assert.equal(reloaded.burnedByDate?.[dayA], 75);
    assert.equal(reloaded.burnedByDate?.[dayB], undefined);
  } finally {
    app.disposeStore();
  }
});

test('G2: scanned meals remember selected date, reject future/invalid dates, render editable date input, and open Diary on saved date', async () => {
  const { app, store } = await setupVaultStore();
  const { createScanReview, validateScanDate, validateScanReview } = await import('../src/services/foodScanService.ts');
  const { renderFoodResultScreen } = await import('../src/screens/FoodResultScreen.ts');
  const { applyLook } = await import('../src/utils/look.ts');
  const { activateFoodScanner, bindFoodScanHandlers, deactivateFoodScanner } = await import('../src/screens/foodScanController.ts');

  const today = getTodayKey();
  const pastDate = shiftDays(today, -3);
  const editedDate = shiftDays(today, -5);
  const futureDate = shiftDays(today, 2);

  const prevDocument = (globalThis as { document?: unknown }).document;
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevInput = (globalThis as { HTMLInputElement?: unknown }).HTMLInputElement;
  try {
    // Validation rules
    assert.equal(validateScanDate(today, today), null);
    assert.equal(validateScanDate(pastDate, today), null);
    assert.equal(validateScanDate(futureDate, today), 'Future dates cannot be logged.');
    assert.equal(validateScanDate('2026-02-30', today), 'Choose a valid log date.');
    assert.equal(validateScanDate('not-a-date', today), 'Choose a valid log date.');

    const baseFood = makeScannedFood('scan-date-1');
    assert.equal(validateScanReview(createScanReview(baseFood, futureDate)), null); // createScanReview clamps future -> today
    assert.equal(createScanReview(baseFood, futureDate).date, today);
    assert.equal(validateScanReview({ ...createScanReview(baseFood, today), date: futureDate }), 'Future dates cannot be logged.');
    assert.equal(validateScanReview({ ...createScanReview(baseFood, today), date: '2026-02-30' }), 'Choose a valid log date.');

    // Opening scanner from Diary with past date remembers that date
    store.setScreen('diary');
    store.selectDate(pastDate);
    store.openScannerMode('food');
    assert.equal(store.getState().foodScan.targetDate, pastDate);
    store.setScannedFood(baseFood, false);
    assert.equal(store.getState().foodScan.review?.date, pastDate);

    // Opening scanner from Diary with future selectedDate clamps to today
    store.setScreen('diary');
    store.selectDate(futureDate);
    store.setScreen('scanner');
    assert.equal(store.getState().foodScan.targetDate, today);

    // Opening scanner from Dashboard with past selectedDate remembers it
    store.setScreen('dashboard');
    store.selectDate(pastDate);
    store.openScannerMode('food');
    assert.equal(store.getState().foodScan.targetDate, pastDate);

    // Opening scanner from another screen (coach/insights/fitness/profile) uses today even if selectedDate is past
    for (const other of ['coach', 'insights', 'fitness', 'profile'] as const) {
      store.setScreen(other);
      store.selectDate(pastDate);
      store.openScannerMode('food');
      assert.equal(store.getState().foodScan.targetDate, today, `expected today when opened from ${other}`);
    }

    // Both Plate and Classic review screens expose #scan-review-date visibly outside <details>
    store.setScreen('diary');
    store.selectDate(pastDate);
    store.openScannerMode('food');
    store.setScannedFood(baseFood, false);
    store.setScreen('foodResult');
    for (const look of ['classic', 'plate'] as const) {
      applyLook(look);
      const html = renderFoodResultScreen();
      assert.match(html, /id="scan-review-date"[^>]*type="date"/, look);
      assert.match(html, new RegExp(`max="${today}"`), look);
      assert.match(html, new RegExp(`value="${pastDate}"`), look);
      assert.match(html, /window\.scanReviewDate\(/, look);
      const withoutDetails = html.replace(/<details[\s\S]*?<\/details>/g, '');
      assert.match(withoutDetails, /id="scan-review-date"/, `${look}: date field must not be hidden inside <details>`);
    }

    // logReviewedScannedFood refuses future date
    store.updateFoodScanReview({ date: futureDate });
    assert.equal(store.logReviewedScannedFood(), false);
    assert.equal(store.getState().meals.some(m => m.scanAnalysis?.scanId === 'scan-date-1'), false);

    // scanSaveReviewedMeal refuses future date and logs valid edited past date, opening Diary on THAT date
    class FakeInput {
      value: string;
      constructor(value: string) {
        this.value = value;
      }
    }
    const fakeWindow: Record<string, unknown> = { addEventListener() {}, removeEventListener() {} };
    const dateInput = new FakeInput(editedDate);
    Object.defineProperty(globalThis, 'HTMLInputElement', { configurable: true, value: FakeInput });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        hidden: false,
        activeElement: null,
        documentElement: { lang: 'en', style: { removeProperty() {}, setProperty() {} } },
        addEventListener() {},
        removeEventListener() {},
        getElementById: (id: string) => (id === 'scan-review-date' ? dateInput : null),
        querySelectorAll: () => [],
      },
    });
    const reviewItem = {
      id: 'item-scan-date-1',
      photoUrl: null,
      dishHint: '',
      status: 'review' as const,
      progress: null,
      error: null,
      choices: null,
      selectedCandidateId: null,
      result: baseFood,
      review: createScanReview(baseFood, pastDate),
    };
    store.updateFoodScan({ items: [reviewItem], reviewItemId: reviewItem.id, review: reviewItem.review }, false);
    store.selectDate(today);
    bindFoodScanHandlers();
    activateFoodScanner();

    // Refuse future date on save
    dateInput.value = futureDate;
    (fakeWindow.scanReviewDate as (v: string) => void)(futureDate);
    assert.equal(store.getState().foodScan.review?.date, futureDate);
    (fakeWindow.scanSaveReviewedMeal as () => void)();
    assert.equal(store.getState().currentScreen, 'foodResult');
    assert.equal(store.getState().meals.some(m => m.scanAnalysis?.scanId === 'scan-date-1'), false);

    // Accept edited past date and open Diary on that saved date
    dateInput.value = editedDate;
    (fakeWindow.scanReviewDate as (v: string) => void)(editedDate);
    assert.equal(store.getState().foodScan.review?.date, editedDate);
    (fakeWindow.scanSaveReviewedMeal as () => void)();

    const savedMeal = store.getState().meals.find(m => m.scanAnalysis?.scanId === 'scan-date-1');
    assert.ok(savedMeal, 'scanned meal should be logged');
    assert.equal(savedMeal.date, editedDate);
    assert.equal(store.getState().currentScreen, 'diary');
    assert.equal(store.getState().selectedDate, editedDate);
  } finally {
    deactivateFoodScanner();
    applyLook(null);
    if (prevInput === undefined) Reflect.deleteProperty(globalThis, 'HTMLInputElement');
    else Object.defineProperty(globalThis, 'HTMLInputElement', { configurable: true, value: prevInput });
    if (prevDocument === undefined) Reflect.deleteProperty(globalThis, 'document');
    else Object.defineProperty(globalThis, 'document', { configurable: true, value: prevDocument });
    if (prevWindow === undefined) Reflect.deleteProperty(globalThis, 'window');
    else Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow });
    app.disposeStore();
  }
});

test('G3: eating window reminder switch is hidden in both looks while saved preference is kept', async () => {
  const { app, store } = await setupVaultStore();
  const { renderEatingScheduleScreen } = await import('../src/screens/profile/EatingScheduleScreen.ts');
  const { sanitizeEatingSchedule } = await import('../src/services/storagePersistence.ts');
  const { applyLook } = await import('../src/utils/look.ts');
  try {
    store.updateEatingSchedule({ enabled: true, startTime: '08:00', endTime: '18:00', remindersEnabled: true });
    for (const look of ['classic', 'plate'] as const) {
      applyLook(look);
      const html = renderEatingScheduleScreen();
      assert.doesNotMatch(html, /toggleEatingReminders/, look);
      assert.doesNotMatch(html, /Window Reminder Notifications/, look);
    }
    // Saving schedule updates times while preserving saved remindersEnabled
    store.updateEatingSchedule({ startTime: '09:00', endTime: '19:00' });
    assert.equal(store.getState().eatingSchedule.remindersEnabled, true);
    assert.equal(sanitizeEatingSchedule(store.getState().eatingSchedule).remindersEnabled, true);
  } finally {
    applyLook(null);
    app.disposeStore();
  }
});

test('G5: food screens remember origin screen, preserve it across food transitions, fall back to Home, and wire back controls', async () => {
  const { app, store } = await setupVaultStore();
  const { renderFoodSearchScreen } = await import('../src/screens/FoodSearchScreen.ts');
  const { renderQuickLogScreen } = await import('../src/screens/QuickLogScreen.ts');
  const { renderMealPrepScreen } = await import('../src/screens/MealPrepScreen.ts');
  const { renderSharedTableScreen } = await import('../src/screens/SharedTableScreen.ts');
  const { renderScannerScreen } = await import('../src/screens/ScannerScreen.ts');
  const { renderFoodResultScreen } = await import('../src/screens/FoodResultScreen.ts');
  const { createScanReview } = await import('../src/services/foodScanService.ts');
  const { applyLook } = await import('../src/utils/look.ts');
  try {
    // Unknown origin falls back to dashboard
    assert.equal(store.getFoodReturnScreen(), 'dashboard');
    store.setScreen('onboarding');
    store.setScreen('foodSearch');
    assert.equal(store.getFoodReturnScreen(), 'dashboard');

    // Entering each food screen from non-food origins remembers origin
    const origins = ['diary', 'coach', 'insights', 'fitness', 'profile'] as const;
    for (const origin of origins) {
      for (const foodScreen of ['foodSearch', 'quickLog', 'mealPrep', 'sharedTable', 'scanner'] as const) {
        store.setScreen(origin);
        if (foodScreen === 'scanner') store.openScannerMode('food');
        else store.setScreen(foodScreen);
        assert.equal(store.getFoodReturnScreen(), origin, `${origin} -> ${foodScreen}`);
      }
    }

    // Food-to-food transitions and dishVariant preserve origin
    store.setScreen('diary');
    store.openScannerMode('food');
    store.openScannerMode('barcode');
    assert.equal(store.getFoodReturnScreen(), 'diary');
    store.setScreen('foodResult');
    assert.equal(store.getFoodReturnScreen(), 'diary');
    store.setScreen('foodSearch');
    assert.equal(store.getFoodReturnScreen(), 'diary');
    store.setScreen('dishVariant');
    store.setScreen('foodSearch');
    assert.equal(store.getFoodReturnScreen(), 'diary');

    // Leaving to non-food screen clears foodReturnScreen
    store.setScreen('coach');
    assert.equal(store.getFoodReturnScreen(), 'dashboard');

    // All food entry/scanner/quick-log back controls call window.goBackFromScreen() in both looks
    const sampleFood = makeScannedFood('scan-back-1');
    store.startSharedTable(2, getTodayKey());
    store.setScannedFood(sampleFood, false);
    store.updateFoodScan({ review: createScanReview(sampleFood, getTodayKey()) }, false);
    for (const look of ['classic', 'plate'] as const) {
      applyLook(look);
      assert.match(renderFoodSearchScreen(), /id="food-entry-back"[^>]*window\.goBackFromScreen\(\)/, `foodSearch ${look}`);
      assert.match(renderMealPrepScreen(), /id="food-entry-back"[^>]*window\.goBackFromScreen\(\)/, `mealPrep ${look}`);
      assert.match(renderSharedTableScreen(), /id="food-entry-back"[^>]*window\.goBackFromScreen\(\)/, `sharedTable ${look}`);
      assert.match(renderScannerScreen(), /id="scan-page-back"[^>]*window\.goBackFromScreen\(\)/, `scanner ${look}`);
      assert.match(renderQuickLogScreen(), /id="food-entry-back"[^>]*window\.goBackFromScreen\(\)/, `quickLog header ${look}`);
      assert.match(renderQuickLogScreen(), /id="quicklog-cancel"[^>]*window\.goBackFromScreen\(\)/, `quickLog cancel ${look}`);
      // Review screen's header back still returns to the photo queue
      assert.match(renderFoodResultScreen(), /id="scan-page-back"[^>]*window\.scanOpenQueue\(\)/, `foodResult queue back ${look}`);
    }

    // main.ts wires goBackFromScreen for UI, Escape, and Android backbutton
    const mainSource = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    assert.match(mainSource, /window\.goBackFromScreen\s*=\s*\(\)\s*=>\s*\{\s*goBackFromScreen\(\);\s*\};/);
    assert.match(mainSource, /store\.setScreen\(store\.getFoodReturnScreen\(\)\);/);
    assert.match(mainSource, /if \(e\.key === 'Escape'\)[\s\S]*?goBackFromScreen\(\)/);
    assert.match(mainSource, /addEventListener\('backbutton'[\s\S]*?goBackFromScreen\(\)/);
  } finally {
    applyLook(null);
    app.disposeStore();
  }
});
