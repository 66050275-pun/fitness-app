import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { sanitizeScanMealAnalysis } from '../src/services/foodScanService.ts';
import { normalizeFoodAnalysisResult } from '../src/services/aiFoodAnalysisAdapter.ts';
import { setLanguage } from '../src/i18n/index.ts';

const APP_DATA = 'nutriai_app_data_v2';
let app: typeof import('../src/store/appState.ts');
let vault: typeof import('../src/services/privateStorage.ts');
let loadPersistedAppData: typeof import('../src/services/storagePersistence.ts').loadPersistedAppData;
let sanitizeUserPreferences: typeof import('../src/services/storagePersistence.ts').sanitizeUserPreferences;
let isDetailedMode: () => boolean;
let renderAppSettingsScreen: () => string;

before(async () => {
  const plain = new Map<string, string>();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (name: string) => plain.get(name) ?? null, setItem: (name: string, value: string) => plain.set(name, value), removeItem: (name: string) => plain.delete(name) } });
  vault = await import('../src/services/privateStorage.ts');
  app = await import('../src/store/appState.ts');
  ({ loadPersistedAppData, sanitizeUserPreferences } = await import('../src/services/storagePersistence.ts'));
  ({ isDetailedMode } = await import('../src/utils/displayMode.ts'));
  ({ renderAppSettingsScreen } = await import('../src/screens/profile/AppSettingsScreen.ts'));
  await vault.createPrivateVault('135792');
});
after(() => { if (app?.store?.getState()) app.disposeStore(); });

test('preferences saved before the setting keep the detailed screens, a new user starts simple', () => {
  assert.equal(sanitizeUserPreferences({ theme: 'dark' }).detailedMode, true);
  assert.equal(sanitizeUserPreferences({ detailedMode: 'yes' }).detailedMode, true);
  assert.equal(sanitizeUserPreferences({ detailedMode: false }).detailedMode, false);
  assert.equal(sanitizeUserPreferences(null).detailedMode, false);
});

test('a fresh install starts simple and stays simple after the first save and a reload', () => {
  vault.privateStorage.removeItem(APP_DATA);
  app.initializeStore();
  assert.equal(isDetailedMode(), false);
  app.store.updateUserPreferences({ theme: 'dark' });
  app.disposeStore(); app.initializeStore();
  assert.equal(isDetailedMode(), false);
  app.disposeStore();
});

test('an existing profile starts detailed, even one without any saved preferences', () => {
  for (const data of [{ userPreferences: { theme: 'light', language: 'en' } }, {}]) {
    vault.privateStorage.setItem(APP_DATA, JSON.stringify({ schemaVersion: 9, onboardingState: { status: 'completed', currentStep: 6 }, ...data }));
    assert.equal(loadPersistedAppData().userPreferences!.detailedMode, true);
    app.initializeStore();
    assert.equal(isDetailedMode(), true);
    app.disposeStore();
  }
});

test('the settings switch shows the mode, first on the screen', () => {
  setLanguage('en');
  app.initializeStore();
  for (const on of [true, false]) {
    app.store.updateUserPreferences({ detailedMode: on });
    const html = renderAppSettingsScreen();
    assert.match(html, new RegExp(`id="settings-detailed-mode" role="switch" aria-checked="${on}"`));
    assert.ok(html.indexOf('settings-detailed-mode') < html.indexOf('settings-theme-system'));
  }
});

test('the switch turns the mode over, and Reset Preferences goes back to simple without touching marketing consent', async () => {
  const { toggleDetailedMode } = await import('../src/utils/displayMode.ts');
  const { resetPreferences } = await import('../src/services/storagePersistence.ts');
  assert.match(renderAppSettingsScreen(), /id="settings-detailed-mode"[^>]*onclick="window\.toggleDetailedMode\(\)"/);
  app.store.updateUserPreferences({ detailedMode: false, theme: 'dark', marketingConsent: true });
  toggleDetailedMode(); assert.equal(isDetailedMode(), true);
  app.store.updateUserPreferences(resetPreferences());
  const { detailedMode, theme, marketingConsent, onDeviceFoodRecognition } = app.store.getState().userPreferences;
  assert.deepEqual([detailedMode, theme, marketingConsent, onDeviceFoodRecognition], [false, 'system', true, true]);
});

test('which photos were analyzed is kept with the meal, and anything else is ignored', () => {
  const result = { foodName: 'Meal', servingDescription: 'Plate' };
  assert.equal(normalizeFoodAnalysisResult({ ...result, views: 'top_side' }).views, 'top_side');
  for (const views of [undefined, null, 'side', 1]) assert.equal('views' in normalizeFoodAnalysisResult({ ...result, views }), false);
  const saved = { version: 1, scanId: 'a', source: 'ai_estimate', analyzedAt: '2026-12-23T00:00:00Z', originalFoodName: 'Meal', originalServingDescription: 'Plate', originalNutrition: {} };
  assert.equal(sanitizeScanMealAnalysis({ ...saved, views: 'top_side' }, null)!.views, 'top_side');
  assert.equal('views' in sanitizeScanMealAnalysis(saved, null)!, false);
});
