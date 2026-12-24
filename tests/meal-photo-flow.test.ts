import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { MealPhotoDrafts } from '../src/services/mealPhotoDrafts.ts';
import { sanitizeMealPrepBatches } from '../src/services/mealPrepBatches.ts';
import { cleanSharedDish } from '../src/services/sharedTableDraft.ts';
import { setLanguage } from '../src/i18n/index.ts';
import type { FoodDefinition } from '../src/types/index.ts';

setLanguage('en');
const APP_DATA = 'nutriai_app_data_v2';
const ID = '6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b';
const picture = (text = 'photo') => ({ full: new Blob([`full-${text}`]), thumb: new Blob([`thumb-${text}`]) });
let app: typeof import('../src/store/appState.ts');
let vault: typeof import('../src/services/privateStorage.ts');
let photos: typeof import('../src/services/mealPhotoStore.ts');
let storage: typeof import('../src/services/storagePersistence.ts');

/** Lets queued clean-ups and writes finish. */
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setTimeout(resolve, 15)); };
const meals = () => app.store.getState().meals;
const stored = async (id: string | undefined) => !!id && await photos.getPhotoInfo(id) !== null;

/** A form's picked photo, without a browser to resize it. */
async function pick(slot: 'portion' | 'quickLog' | 'sharedDish' | 'mealPrep', text?: string): Promise<string> {
  Object.assign(app.store.photoDrafts, { prepare: async () => picture(text) });
  await app.store.choosePhotoDraft(slot, new Blob(['file']));
  return app.store.photoDrafts.get(slot).photoId!;
}

before(async () => {
  const plain = new Map<string, string>();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (name: string) => plain.get(name) ?? null, setItem: (name: string, value: string) => plain.set(name, value), removeItem: (name: string) => plain.delete(name) } });
  vault = await import('../src/services/privateStorage.ts');
  app = await import('../src/store/appState.ts');
  photos = await import('../src/services/mealPhotoStore.ts');
  storage = await import('../src/services/storagePersistence.ts');
  await vault.createPrivateVault('135792');
});
beforeEach(async () => {
  try { app.disposeStore(); } catch { /* First test. */ }
  await photos.deleteAllMealPhotos();
  vault.privateStorage.setItem(APP_DATA, JSON.stringify({ schemaVersion: 9, meals: [], onboardingState: { status: 'completed', currentStep: 6 } }));
  app.initializeStore();
});
after(async () => { await settle(); app.disposeStore(); });

test('photo ids are kept only in UUID shape, and old data loads without them', () => {
  const meal = { id: 'm', name: 'Rice', calories: 1, mealType: 'lunch', date: '2026-12-24' };
  assert.equal(storage.migrateLegacyMealItem(meal)!.photoId, undefined);
  assert.equal(storage.migrateLegacyMealItem({ ...meal, photoId: ID })!.photoId, ID);
  for (const photoId of ['../x', 'blob:abc', 7, {}, `${ID}"onload`]) {
    assert.equal(storage.migrateLegacyMealItem({ ...meal, photoId })!.photoId, undefined);
    assert.equal(cleanSharedDish({ id: 'd', name: 'Soup', photoId })!.photoId, undefined);
  }
  assert.equal(cleanSharedDish({ id: 'd', name: 'Soup', photoId: ID })!.photoId, ID);
  const batch = { id: 'b', name: 'Curry', cookedOn: '2026-12-24', shares: [1, 1], ingredients: [{ id: 'i', name: 'Rice', nutrition: { calories: 1 } }] };
  assert.equal(sanitizeMealPrepBatches([{ ...batch, photoId: ID }])[0]!.photoId, ID);
  assert.equal(sanitizeMealPrepBatches([{ ...batch, photoId: 'x' }])[0]!.photoId, undefined);
  assert.equal(storage.sanitizeUserPreferences({ fullPhotoDays: 45 }).fullPhotoDays, 60);
  assert.equal(storage.sanitizeUserPreferences({ fullPhotoDays: 90 }).fullPhotoDays, 90);
});

test('a form keeps its photo in memory, and a form opened again does not get the earlier one', async () => {
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const drafts = new MealPhotoDrafts(() => {}, async () => { await waiting; return picture(); });
  drafts.open('portion');
  const choosing = drafts.choose('portion', new Blob());
  assert.equal(drafts.get('portion').busy, true);
  drafts.open('portion');
  release();
  assert.equal(await choosing, false);
  assert.equal(drafts.get('portion').photoId, undefined);
  assert.equal(await drafts.choose('portion', new Blob()), true);
  assert.ok(drafts.get('portion').photoId && drafts.get('portion').previewUrl);
  drafts.remove('portion');
  assert.deepEqual([drafts.get('portion').photoId, drafts.get('portion').previewUrl, drafts.take('portion')], [undefined, undefined, null]);
  const failing = new MealPhotoDrafts(() => {}, async () => { throw new Error('internal detail'); });
  failing.open('portion', ID);
  assert.equal(await failing.choose('portion', new Blob()), false);
  assert.deepEqual([failing.get('portion').photoId, failing.get('portion').error], [ID, 'This photo could not be opened. Try another image.']);
});

test('every eaten dish of a shared table takes its photo to the diary, and the others leave theirs', async () => {
  const store = app.store;
  store.startSharedTable('lunch');
  const ids: string[] = [];
  for (const name of ['Soup', 'Fish']) {
    store.openSharedDishSheet();
    ids.push(await pick('sharedDish', name));
    store.updateSharedDishSheet({ manual: { name, amountLabel: '', calories: '400', protein: '', carbs: '', fat: '' } });
    assert.equal(store.saveManualSharedDish(), true);
  }
  await settle();
  const [soup, fish] = store.getState().sharedTableDraft!.dishes;
  assert.deepEqual([soup!.photoId, fish!.photoId], ids);
  assert.ok(await stored(ids[0]) && await stored(ids[1]));
  // Editing the dish or its share keeps the photo.
  store.openSharedDishSheet(soup!.id);
  assert.equal(store.photoDrafts.get('sharedDish').photoId, ids[0]);
  store.saveManualSharedDish();
  store.updateSharedDish(fish!.id, { choice: { kind: 'none' } });
  assert.equal(store.logSharedTable(), 1);
  assert.equal(meals()[0]!.photoId, ids[0]);
  await settle();
  assert.equal(await stored(ids[0]), true);
  assert.equal(await stored(ids[1]), false);
});

test('two boxes of a batch share its photo, and deleting one meal keeps it for the other', async () => {
  const store = app.store;
  store.openMealPrepEditor();
  store.updateMealPrepDraft({ name: 'Curry', dirty: false, ingredients: [{ id: 'i', name: 'Rice', amountLabel: '', nutrition: { calories: 800, protein: 20, carbs: 1, fat: 1 } }] });
  const id = await pick('mealPrep');
  assert.equal(store.getState().mealPrepDraft!.dirty, true);
  assert.equal(store.saveMealPrepDraft(), true);
  const batch = store.getState().mealPrepBatches[0]!;
  assert.equal(batch.photoId, id);
  assert.ok(store.logMealPrepBox(batch.id, 0, 'lunch') && store.logMealPrepBox(batch.id, 1, 'dinner'));
  assert.deepEqual(meals().map(meal => meal.photoId), [id, id]);
  store.deleteMealPrepBatch(batch.id);
  store.deleteMeal(meals()[0]!.id);
  await settle();
  assert.equal(await stored(id), true);
  store.deleteMeal(meals()[0]!.id);
  await settle();
  assert.equal(await stored(id), false);
});

test('a searched food is logged with its photo, and closing the sheet forgets it', async () => {
  const store = app.store;
  const food: FoodDefinition = { id: 'x', name: 'Noodles', source: 'custom', nutritionBasis: { amount: 1, unit: 'serving' },
    nutrition: { calories: 300, protein: 9, carbs: 40, fat: 8 }, portionOptions: [], createdAt: '', updatedAt: '' };
  store.openSetPortion(food);
  const dropped = await pick('portion');
  store.closeSetPortion();
  store.openSetPortion(food);
  assert.equal(store.photoDrafts.get('portion').photoId, undefined);
  const id = await pick('portion');
  const meal = store.addSelectedFoodToDiary()!;
  assert.equal(meal.photoId, id);
  await settle();
  assert.deepEqual([await stored(id), await stored(dropped)], [true, false]);
  // The photo survives a reload of the saved diary.
  app.disposeStore(); app.initializeStore();
  assert.equal(meals()[0]!.photoId, id);
});

/** Runs `work` while the photo database refuses every write, as on a full device. */
async function withFullStorage(work: () => unknown): Promise<void> {
  const { IDBObjectStore } = await import('fake-indexeddb');
  await vault.flushPrivateStorage();
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
    if (this.name === 'photos') throw new DOMException('Test quota', 'QuotaExceededError');
    return put.apply(this, args);
  };
  try { await work(); await settle(); } finally { IDBObjectStore.prototype.put = put; }
}

test('a photo that cannot be stored leaves the meal without one', async () => {
  app.store.setScreen('quickLog');
  const id = await pick('quickLog');
  app.store.logMeal({ name: 'Rice', calories: 100, mealType: 'lunch', photoId: id });
  await withFullStorage(() => app.store.commitPhotoDraft('quickLog'));
  assert.deepEqual([meals().length, meals()[0]!.photoId], [1, undefined]);
});

test('a new photo that cannot be stored gives the old one back, and a stored one replaces it', async () => {
  const store = app.store;
  Object.assign(store.photoDrafts, { prepare: async () => picture('new') });
  store.logMeal({ name: 'Rice', calories: 100, mealType: 'lunch', photoId: ID });
  await photos.storeMealPhoto(ID, picture());
  const meal = meals()[0]!;
  store.openMealDetail(meal.id);
  await withFullStorage(() => store.changeMealPhoto(meal.id, new Blob()));
  assert.deepEqual([meal.photoId, await stored(ID), store.getState().mealPhotoEdit?.busy], [ID, true, false]);
  assert.match(store.getState().mealPhotoEdit!.error!, /Storage may be full/);
  store.closeMealDetail();
  assert.equal(store.getState().mealPhotoEdit, null);
  await store.changeMealPhoto(meal.id, new Blob());
  await settle();
  assert.notEqual(meal.photoId, ID);
  assert.deepEqual([await stored(meal.photoId), await stored(ID)], [true, false]);

  store.startSharedTable('lunch');
  store.openSharedDishSheet();
  const first = await pick('sharedDish');
  store.updateSharedDishSheet({ manual: { name: 'Soup', amountLabel: '', calories: '400', protein: '', carbs: '', fat: '' } });
  store.saveManualSharedDish();
  await settle();
  store.openSharedDishSheet(store.getState().sharedTableDraft!.dishes[0]!.id);
  await pick('sharedDish', 'other');
  await withFullStorage(() => store.saveManualSharedDish());
  assert.deepEqual([store.getState().sharedTableDraft!.dishes[0]!.photoId, await stored(first)], [first, true]);
});

test('unlocking clears photos of a shared table that has expired, unless the diary could not be read', async () => {
  const photoDay = Date.now() - 3 * 86_400_000;
  const reopen = async (data: string) => {
    app.disposeStore();
    vault.privateStorage.setItem(APP_DATA, data);
    app.initializeStore();
    app.store.startPhotoMaintenance();
    await settle();
  };
  const table = JSON.stringify({ schemaVersion: 9, meals: [], onboardingState: { status: 'completed', currentStep: 6 }, sharedTableDraft: {
    id: 't', people: 2, mealType: 'lunch', date: '2026-12-01', updatedAt: new Date(photoDay).toISOString(), dishes: [{ id: 'd', name: 'Soup', photoId: ID }] } });
  await photos.storeMealPhoto(ID, picture(), photoDay);
  await reopen('{broken');
  assert.equal(await stored(ID), true);
  await reopen(table);
  assert.equal(app.store.getState().sharedTableDraft, null);
  assert.equal(await stored(ID), false);
});

test('every built-in food can get a photo in meal details', async () => {
  const { BUILT_IN_FOOD_DEFINITIONS } = await import('../src/data/foodDefinitions.ts');
  const { renderMealDetailModal } = await import('../src/components/Modals/MealDetailModal.ts');
  for (const food of BUILT_IN_FOOD_DEFINITIONS.filter(item => item.source === 'built_in')) {
    app.store.openSetPortion(food);
    app.store.openMealDetail(app.store.addSelectedFoodToDiary()!.id);
    assert.match(renderMealDetailModal(), /id="meal-photo-detail-camera"/, food.id);
  }
});

test('removing a photo changes one meal; deleting all photos keeps the meals', async () => {
  const store = app.store;
  for (const name of ['A', 'B']) store.logMeal({ name, calories: 100, mealType: 'lunch', photoId: ID });
  await photos.storeMealPhoto(ID, picture());
  store.removeMealPhoto(meals()[0]!.id);
  await settle();
  assert.deepEqual([meals().map(meal => meal.photoId), await stored(ID)], [[undefined, ID], true]);
  await store.deleteAllPhotos();
  assert.deepEqual([meals().map(meal => meal.photoId), await stored(ID)], [[undefined, undefined], false]);
  store.logMeal({ name: 'C', calories: 100, mealType: 'lunch', photoId: ID });
  await photos.storeMealPhoto(ID, picture());
  store.deleteSelectedLocalData('workouts');
  await settle();
  assert.equal(await stored(ID), true);
  for (const target of ['meals', 'all'] as const) {
    await photos.storeMealPhoto(ID, picture());
    store.deleteSelectedLocalData(target);
    await settle();
    assert.equal(await stored(ID), false, target);
  }
});

test('rows, details, forms and settings show photos, with names escaped', async () => {
  const { renderDashboardScreen } = await import('../src/screens/DashboardScreen.ts');
  const { renderDiaryMeals } = await import('../src/components/Food/DiarySections.ts');
  const { renderMealDetailModal } = await import('../src/components/Modals/MealDetailModal.ts');
  const { renderMealPhotoViewer } = await import('../src/components/Food/MealPhoto.ts');
  const { renderAppSettingsScreen } = await import('../src/screens/profile/AppSettingsScreen.ts');
  const { renderDataPrivacyScreen } = await import('../src/screens/profile/DataPrivacyScreen.ts');
  const { renderQuickLogScreen } = await import('../src/screens/QuickLogScreen.ts');
  const { renderProfileScreen } = await import('../src/screens/ProfileScreen.ts');
  const store = app.store;
  store.logMeal({ name: 'Plain rice', calories: 100, mealType: 'lunch' });
  assert.doesNotMatch(renderDiaryMeals(meals(), meals()[0]!.date), /data-meal-photo-thumb/);
  store.logMeal({ name: '<b>Pad</b> "thai"', calories: 100, mealType: 'lunch', photoId: ID });
  const meal = meals()[0]!;
  for (const html of [renderDiaryMeals(meals(), meal.date), renderDashboardScreen()]) {
    assert.match(html, new RegExp(`data-meal-photo-thumb="${ID}" alt="" loading="lazy" decoding="async"`));
    assert.doesNotMatch(html, /<b>Pad/);
  }
  store.openMealDetail(meal.id);
  assert.match(renderMealDetailModal(), new RegExp(`data-meal-photo-full="${ID}"`));
  assert.match(renderMealDetailModal(), /capture="environment"/);
  assert.equal(renderMealPhotoViewer(), '');
  store.openMealPhotoViewer(ID, meal.name);
  assert.match(renderMealPhotoViewer(), /&lt;b&gt;Pad/);
  store.closeMealPhotoViewer();
  store.setScreen('quickLog');
  assert.match(renderQuickLogScreen(), /id="meal-photo-quickLog-camera"[^>]*capture="environment"/);
  assert.match(renderAppSettingsScreen(), /data-meal-photo-meals="1"/);
  assert.match(renderDataPrivacyScreen(), /id="backup-full-photos" type="checkbox"/);
  assert.match(renderProfileScreen(), /Contains data from <a href="https:\/\/world\.openfoodfacts\.org"[^>]*>Open Food Facts<\/a>, available under the <a href="https:\/\/opendatacommons\.org\/licenses\/odbl\/1-0\/"/);
});
