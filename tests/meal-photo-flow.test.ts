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
    assert.match(html, new RegExp(`data-meal-photo-thumb="${ID}" alt="" (loading="lazy" )?decoding="async"`));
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

// ------------------------------------------------- the picture of a packaged product

const PRODUCT = { id: 'off_8850123456789', name: 'Mama', barcode: '8850123456789', category: 'Packaged Foods', source: 'database', icon: 'nutrition',
  dataProvenance: { provider: 'open_food_facts', url: 'https://world.openfoodfacts.org/product/8850123456789' }, nutritionBasis: { amount: 100, unit: 'g' },
  nutrition: { calories: 450, protein: 9, carbs: 60, fat: 20 }, createdAt: '2026-12-25T00:00:00.000Z', updatedAt: '2026-12-25T00:00:00.000Z',
  portionOptions: [{ id: 'piece', label: '1 piece (55 g)', unit: 'piece', dimension: 'count', quantity: 1, equivalentBaseAmount: 55, equivalentBaseUnit: 'g' }],
  previewImageUrl: 'https://images.openfoodfacts.org/images/products/885/012/345/6789/front_th.12.200.jpg' } as FoodDefinition;
const loaded: string[] = [];
const web = (answer: () => Promise<ReturnType<typeof picture>> = async () => picture('product')) => {
  loaded.length = 0;
  Object.assign(app.store, { loadPicture: (address: string, barcode: string) => { loaded.push(`${barcode} ${address}`); return answer(); } });
};
const logProduct = (food = app.store.getFoodDefinitionById(PRODUCT.id) ?? PRODUCT) => { app.store.openSetPortion(food); return app.store.addSelectedFoodToDiary()!; };
const savedFood = () => app.store.getState().customFoods.find(food => food.id === PRODUCT.id)!;

test('a logged product brings its picture along, and it is loaded only once', async () => {
  web();
  const first = logProduct();
  // Until the picture is stored nothing points to it, so nothing shows a gap. Its address is kept for another try.
  assert.deepEqual([first.photoId, savedFood().photoId, savedFood().previewImageUrl], [undefined, undefined, PRODUCT.previewImageUrl]);
  await settle();
  assert.ok(first.photoId && savedFood().photoId === first.photoId && await stored(first.photoId));
  assert.deepEqual(loaded, [`${PRODUCT.barcode} ${PRODUCT.previewImageUrl}`]);
  assert.equal(savedFood().previewImageUrl, undefined);
  const second = logProduct();
  assert.equal(second.photoId, first.photoId); assert.equal(loaded.length, 1);
  const { renderMealThumbnail } = await import('../src/components/Food/MealPhoto.ts');
  const { renderFoodThumbnail } = await import('../src/components/Food/FoodThumbnail.ts');
  for (const html of [renderMealThumbnail(first, 'Mama', 'x'), renderFoodThumbnail(savedFood())]) assert.ok(html.includes(`data-meal-photo-thumb="${first.photoId}"`));
  // It stays as long as a meal or My Foods has it.
  app.store.deleteMeal(first.id); app.store.deleteMeal(second.id); await settle();
  assert.equal(await stored(first.photoId), true);
  app.store.deleteCustomFood(PRODUCT.id); await settle();
  assert.equal(await stored(first.photoId), false);
});

test('a product picture that does not load leaves nothing behind and is tried again', async () => {
  web(async () => { throw new Error('offline'); });
  const meal = logProduct(); await settle();
  assert.deepEqual([meals()[0]!.photoId, savedFood().photoId], [undefined, undefined]);
  web();
  // From Recent, with no search on the screen.
  const next = logProduct(savedFood()); await settle();
  assert.equal(await stored(next.photoId), true);
  // The meal from before has none of its own, so it gets this one.
  assert.equal(app.store.getState().meals.find(item => item.id === meal.id)!.photoId, next.photoId);
});

/** What closing the app and opening it again does. */
async function reopen(): Promise<void> {
  await vault.flushPrivateStorage();
  const data = vault.privateStorage.getItem(APP_DATA)!;
  app.disposeStore(); vault.privateStorage.setItem(APP_DATA, data); app.initializeStore();
}

test('a picture that had not arrived when the app was closed is loaded at the next start', async () => {
  let arrive = (_: ReturnType<typeof picture>) => {};
  web(() => new Promise(resolve => { arrive = resolve; }));
  logProduct(); await settle();
  await reopen();
  arrive(picture('too late')); await settle();
  assert.deepEqual([meals()[0]!.photoId, savedFood().photoId, (await photos.mealPhotoIds()).length], [undefined, undefined, 0]);
  web(); app.store.startPhotoMaintenance(); await settle();
  assert.equal(loaded.length, 1);
  assert.ok(await stored(meals()[0]!.photoId) && savedFood().photoId === meals()[0]!.photoId);
  await reopen(); web(); app.store.startPhotoMaintenance(); await settle();
  assert.deepEqual([loaded, await stored(savedFood().photoId)], [[], true]);
});

test('two quick meals of a product load its picture once, and share it', async () => {
  web();
  const [first, second] = [logProduct(), logProduct()]; await settle();
  assert.ok(first.photoId && first.photoId === second.photoId); assert.equal(loaded.length, 1);
});

test('deleting photos or the diary takes product pictures too, also one on its way, and the next log loads again', async () => {
  for (const erase of [() => app.store.deleteAllPhotos(), () => app.store.deleteSelectedLocalData('meals')]) {
    web(); logProduct(PRODUCT); await settle();
    assert.ok(await stored(savedFood().photoId));
    await erase(); await settle();
    assert.deepEqual([savedFood().photoId, (await photos.mealPhotoIds()).length], [undefined, 0]);
    // Not of its own accord: the user has just deleted it.
    app.store.startPhotoMaintenance(); await settle(); assert.equal(loaded.length, 1);
    let arrive = (_: ReturnType<typeof picture>) => {};
    web(() => new Promise(resolve => { arrive = resolve; }));
    logProduct(PRODUCT); await settle(); await erase(); arrive(picture('late')); await settle();
    assert.deepEqual([savedFood().photoId, (await photos.mealPhotoIds()).length], [undefined, 0]);
    web(); const meal = logProduct(PRODUCT); await settle();
    assert.ok(await stored(meal.photoId) && loaded.length === 1);
    app.store.deleteCustomFood(PRODUCT.id);
  }
});

test('a product saved without the address of its picture asks for it by barcode', async () => {
  web();
  const asked: string[] = [];
  Object.assign(app.store, { findPictureAddress: async (id: string) => { asked.push(id); return PRODUCT.previewImageUrl; } });
  const { previewImageUrl: _, ...old } = PRODUCT;
  app.store.getState().customFoods.push(structuredClone(old));
  const meal = logProduct(); await settle();
  assert.ok(await stored(meal.photoId)); assert.deepEqual(asked, [PRODUCT.id]);
  // One that has no picture at Open Food Facts is not asked for.
  app.store.deleteCustomFood(PRODUCT.id); app.store.getState().externalFoodResults = [old];
  logProduct(old); await settle(); assert.equal(asked.length, 1);
  app.store.getState().externalFoodResults = [];
  // The user's own food with a barcode is none of these.
  app.store.getState().customFoods.push({ ...structuredClone(old), id: 'custom-food-1', source: 'custom', dataProvenance: undefined });
  const own = logProduct(app.store.getFoodDefinitionById('custom-food-1')!); await settle();
  assert.equal(own.photoId, undefined); assert.equal(asked.length, 1);
});

test('a product picture does not get old, a photo of a meal does', async () => {
  web(); logProduct(); await settle();
  const later = Date.now() + 100 * 86_400_000;
  await photos.storeMealPhoto(ID, picture());
  await photos.expireFullPhotos(60, later, [savedFood().photoId!]);
  assert.deepEqual([(await photos.getPhotoInfo(savedFood().photoId!))?.full, (await photos.getPhotoInfo(ID))?.full], [true, false]);
});

test('a food card works without its picture, a photo button does not', async t => {
  const { hydrateMealPhotos } = await import('../src/ui/mealPhotoHydration.ts');
  const image = (button: object, isPhotoButton: boolean) => ({ dataset: { mealPhotoThumb: ID } as Record<string, string>, isConnected: true, hidden: false,
    getAttribute: () => null, closest: (selector: string) => selector.includes('.meal-photo-button') && !isPhotoButton ? null : button });
  const [card, photo] = [{ disabled: false }, { disabled: false }];
  const images = [image(card, false), image(photo, true)];
  const before = globalThis.document;
  Object.assign(globalThis, { document: { querySelectorAll: (selector: string) => selector.startsWith('img') ? images : [], querySelector: () => null } });
  t.after(() => { globalThis.document = before; });
  hydrateMealPhotos(); await settle();
  assert.deepEqual([card.disabled, photo.disabled, images[0]!.hidden], [false, true, true]);
});

test('the photo a user takes wins over the product picture', async () => {
  web();
  app.store.openSetPortion(PRODUCT);
  const own = await pick('portion', 'own');
  const meal = app.store.addSelectedFoodToDiary()!; await settle();
  assert.equal(meal.photoId, own); assert.ok(savedFood().photoId && savedFood().photoId !== own);
  assert.ok(await stored(own) && await stored(savedFood().photoId));
  // A removed photo stays removed, also when the product is logged again.
  app.store.removeMealPhoto(meal.id);
  const again = logProduct();
  assert.equal(again.photoId, savedFood().photoId);
  assert.equal(app.store.getState().meals.find(item => item.id === meal.id)!.photoId, undefined);
});

test('the picture survives saving, loading and an edit, and goes with a share of the product', async () => {
  web();
  const meal = logProduct(); await settle();
  const { photoId } = meal;
  assert.equal(storage.sanitizeCustomFood(structuredClone(savedFood()))!.photoId, photoId);
  assert.equal(storage.sanitizeCustomFood({ ...savedFood(), photoId: '../x' })!.photoId, undefined);
  for (const [address, kept] of [[PRODUCT.previewImageUrl, PRODUCT.previewImageUrl], ['https://evil.example/x.jpg', undefined], [PRODUCT.previewImageUrl!.replace('6789/', '6780/'), undefined]])
    assert.equal(storage.sanitizeCustomFood({ ...savedFood(), photoId: undefined, previewImageUrl: address })!.previewImageUrl, kept);
  app.store.startSharedTable('dinner'); app.store.openSharedDishSheet(); app.store.openSetPortion(savedFood());
  app.store.addSelectedFoodToSharedTable();
  assert.equal(app.store.logSharedTable(), 1);
  assert.equal(meals()[0]!.photoId, photoId);
  app.store.openCreateCustomFoodModal(PRODUCT.id);
  app.store.updateCustomFoodDraft({ name: 'My noodles' });
  assert.equal(app.store.saveCustomFoodDraft().success, true);
  assert.deepEqual([savedFood().name, savedFood().photoId], ['My noodles', photoId]);
});

test('only a real product picture is loaded', async () => {
  const { loadProductPhoto } = await import('../src/services/productPhoto.ts');
  for (const address of ['https://evil.example/x.jpg', PRODUCT.previewImageUrl!.replace('6789/', '6780/'), 'javascript:1', ''])
    await assert.rejects(loadProductPhoto(address, PRODUCT.barcode!), /Not a product picture/);
});
