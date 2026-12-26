import { isPlateLook } from '../utils/look.ts';
import { updateScanPlate } from '../components/FoodScan/ScanPlate.ts';
import { getLanguage, tr } from '../i18n/index.ts';
import { store } from '../store/appState.ts';
import { isVaultUnlocked } from '../services/privateStorage.ts';
import { adaptFoodAnalysisResultToScannedFood, isLibraryMeal, normalizeCompletedNutrients, normalizeFoodRecognitionChoices, withCompletedNutrients } from '../services/aiFoodAnalysisAdapter.ts';
import { getFoodAnalysisBackend, type FoodAnalysisBackend } from '../services/foodAnalysisBackend.ts';
import { clearFoodAnalysisAccessCode, FoodAnalysisServiceError, SCAN_LOST, ScanLostError, setFoodAnalysisAccessCode } from '../services/streamlitFoodAnalysis.ts';
import { forgetScanCredits, paysWithCredits, scanPrice } from '../services/scanCredits.ts';
import { prepareFoodPhoto } from '../services/foodPhotoService.ts';
import { changeCookingFat, createManualScannedFood, createScanReview, inputNumber, readReviewNumber, resolveCookingFatDraft, reviewedNutrition, SCAN_REVIEW_FIELDS, validateScanDate, validateScanReview } from '../services/foodScanService.ts';
import { getFatGauge } from '../services/phasicRecompService.ts';
import { getTodayKey } from '../utils/dateUtils.ts';
import { formatDisplayNumber } from '../utils/safeNumbers.ts';
import { foodScanProgressLabel, normalizeFoodScanProgress } from '../utils/foodScanProgress.ts';
import type { FoodScanItem, FoodScanNotice, FoodScanReviewField, FormScanSlot, MealType, ScannedFood } from '../types/index.ts';
import { isDetailedMode } from '../utils/displayMode.ts';
import { canChangeSidePhoto, countScanPhotos, createFoodScanItem, creditsAtStake, isFormScanOpen, MAX_SCAN_PHOTOS, scanActivityDetail, scanActivityLabel, scanQueuePercent, waitUnlessAborted } from '../utils/foodScanQueue.ts';
import { maxPortionGrams, portionBasis, portionStepGrams, readPortionGrams, rescaleReview, scaleLibraryMeal } from '../utils/libraryPortion.ts';
import { refreshFoodScanActivity } from '../components/FoodScan/FoodScanActivity.ts';
import { foodScanActivityLayout } from '../components/FoodScan/FoodScanActivityLayout.ts';
import { showScanReviewErrors } from '../components/FoodScan/FoodScanReviewForm.ts';
import { portionTexts, simpleOilText } from '../components/FoodScan/LibraryPortion.ts';
import { PICK_AGAIN } from '../components/FoodScan/FoodScanQueue.ts';
import { askBeforeCancel, cancelPaidScan, closeQuestion, connectPaidScans, endPaidScan, fetchLostScan, giveUpPaidScan, isLibraryMiss, lostScanItems, meansFor, NOTICES, passToAI, refreshCredits, refuse,
  refusedForCredits, say, sayFree, settleFailure, stopCheck, type Means } from './paidScans.ts';
import { countingDown, endPress, forgetPresses, leavePress, photosOf, pressOf, startPress, type ScanPress } from './scanPresses.ts';

declare global {
  interface Window {
    scanChoosePhoto: (camera: boolean) => void;
    scanSelectPhoto: (input: HTMLInputElement) => void;
    scanConsent: (accepted: boolean) => void;
    scanAIServiceCode: (value: string) => void;
    scanAnalyzePhoto: () => void;
    scanCancelAnalysis: () => void;
    scanDiscard: () => void;
    scanManualReview: (id?: string) => void;
    scanDishHint: (id: string, value: string) => void;
    scanChooseFood: (id: string, candidateId: string) => void;
    scanRetryPhoto: (id: string) => void;
    scanAnalyzeWithAI: (id: string) => void;
    scanRejectLibraryMeal: () => void;
    scanPortionStep: (step: number) => void;
    scanPortionGrams: (value: string) => void;
    scanPortionNudge: (grams: number) => void;
    scanSkipPhoto: (id: string) => void;
    scanReviewPhoto: (id: string) => void;
    scanOpenQueue: () => void;
    scanRecheckPortion: () => void;
    scanCompleteNutrients: () => void;
    scanChooseSidePhoto: (id: string, camera: boolean) => void;
    scanSelectSidePhoto: (id: string, input: HTMLInputElement) => void;
    scanRemoveSidePhoto: (id: string) => void;
    scanReviewInput: (field: FoodScanReviewField, value: string) => void;
    scanReviewDate: (value: string) => void;
    scanCookingDraft: (value: string) => void;
    scanCookingPreset: (level: 'less' | 'regular' | 'more') => void;
    scanReviewMeal: (type: MealType) => void;
    scanSaveReviewedMeal: () => void;
    scanOpenPendingReview: () => void;
    scanCancelCountdown: () => void;
    scanFetchResult: (id: string) => void;
    scanOpenCredits: () => void;
    scanCloseNotice: () => void;
    scanFormConsent: (slot: FormScanSlot, accepted: boolean) => void;
    scanFormPhoto: (slot: FormScanSlot) => void;
    scanFormWithAI: (slot: FormScanSlot) => void;
  }
}

const COUNTDOWN_CANCEL = 'scan-countdown-cancel';
let blocked = true;
let generation = 0;
const photos = new Map<string, Blob>();
/** Optional side views by item, kept and released together with the photo above. Never fingerprinted or saved. */
const sidePhotos = new Map<string, Blob>();
/** Items whose side photo was on screen when the user agreed to send it. */
const agreedSidePhotos = new Set<string>();
/** The library's answer while the AI re-checks its portion. It comes back if the AI does not answer. */
type LibraryAnswer = Pick<FoodScanItem, 'result' | 'review' | 'libraryMeal' | 'portionInput' | 'portionCorrections'>;
const rechecks = new Map<string, LibraryAnswer>();
let sessionItems: FoodScanItem[] = [];
let request: AbortController | null = null;
let worker: Promise<void> | null = null;
let lastImageAttempt = 0;
let consentedBackend: FoodAnalysisBackend | null = null;
/** The photos of New batch and Add a dish have a consent box of their own: the service on screen when it was ticked, and what each photo may go to. */
let formBackend: FoodAnalysisBackend | null = null;
const agreed = new Map<string, FoodAnalysisBackend>();
let saving = false;
let validatedReviewId: string | null = null;
/** "Not this dish" reports by photo, waiting for the queue: the bridge carries one request at a time. */
const rejectedMatches = new Map<string, string>();
/** Results whose missing nutrients wait for the queue in the same way, and the one the server works on. */
const nutrientRuns = new Set<string>();
let activeNutrientRun: string | null = null;
/** The server refuses image requests closer together than five seconds, and so it does two AI runs of the same choice or
 * for the same missing nutrients. */
const IMAGE_SPACING_MS = 5500;
/** When the AI last started on these choices or missing nutrients. */
const lastRuns = new WeakMap<object, number>();
const runDelay = (held: object) => IMAGE_SPACING_MS - (performance.now() - (lastRuns.get(held) ?? -Infinity));
/** An owner-key or service problem: it affects the whole queue. */
const SERVICE_PROBLEMS: readonly string[] = [
  'service_not_configured', 'configuration_invalid', 'key_invalid', 'key_rejected', 'billing_required', 'model_required',
  'access_denied', 'consent_required', 'session_rate_limit', 'daily_limit_reached', 'provider_rate_limit', 'service_busy', 'provider_unavailable'
];
const NEEDS_CONSENT = 'Confirm photo processing before analysis.';
const PHOTO_ERROR_MESSAGES = new Set([
  'Choose a JPEG, PNG or WebP photo.', 'Choose a photo smaller than 12 MB.',
  'This photo could not be opened. Try another image.', 'This photo is too large to process. Choose a smaller image.'
]);

function available(): boolean { return !blocked && isVaultUnlocked(); }
function isScanner(): boolean {
  return available() && store.getState().currentScreen === 'scanner' && store.getState().scannerMode === 'food';
}
function isReview(): boolean {
  return available() && !saving && store.getState().currentScreen === 'foodResult' && !!store.getState().foodScan.review;
}
function setText(id: string, value: string): void { const element = document.getElementById(id); if (element && element.textContent !== value) element.textContent = value; }
function reviewError(message: string): void { setText('scan-review-error', message ? tr(message) : ''); }
/** `tell`: the server forgets them too. */
function discardChoices(item: FoodScanItem, tell = true): void {
  if (item.choices && tell) (consentedBackend ?? getFoodAnalysisBackend())?.discardSelection?.(item.choices.selectionToken);
  item.choices = null; item.selectedCandidateId = null;
}
/** A pick that brought no result can be repeated: the server keeps the choices until their result is out. A `reason`
 * is something that another pick would not solve. */
function returnToChoices(item: FoodScanItem, reason = PICK_AGAIN): void {
  item.status = 'needs_choice'; item.selectedCandidateId = null;
  if (item.paid) item.paid.wasFetchedForPick = undefined;
  item.progress = { percent: 30, stage: 'meal', completedBatches: 0, totalBatches: 6 };
  item.error = reason;
}
/** The server forgets the meal it keeps for the free run, like choices nobody will pick from. */
function discardMissingNutrients(item: FoodScanItem): void {
  const missing = item.result?.missingNutrients;
  if (missing) (consentedBackend ?? getFoodAnalysisBackend())?.discardSelection?.(missing.token);
}
function endNutrientRun(item: FoodScanItem, error?: string): void {
  nutrientRuns.delete(item.id);
  item.completingNutrients = undefined; item.nutrientsError = error;
}
function discardResult(item: FoodScanItem): void {
  // An answer that is still on its way has nothing to go to any more.
  if (activeNutrientRun === item.id) request?.abort();
  discardMissingNutrients(item); endNutrientRun(item);
  item.result = null; item.review = null; item.libraryMeal = undefined; item.portionInput = undefined; item.portionCorrections = undefined;
}
/** Ends an analysis that brought no result. A re-check gives the library's answer back, with the user's changes. */
function endWithoutResult(item: FoodScanItem, status: 'ready' | 'error'): void {
  item.creditsProblem = item.creditsNote = undefined;
  // Without its photo there is nothing to scan again.
  if (item.isResumed && status === 'ready') { item.status = 'skipped'; item.progress = null; return; }
  const answer = rechecks.get(item.id);
  rechecks.delete(item.id);
  // Another scan was asked for, and the choices have not been given up for it yet.
  if (item.choices) { returnToChoices(item); item.error = null; return; }
  if (!answer) { item.status = status; item.progress = null; return; }
  Object.assign(item, answer);
  item.skipLibrary = undefined; item.status = 'review';
  item.progress = { percent: 100, stage: 'complete', completedBatches: 0, totalBatches: 6 };
}
function releaseSidePhoto(item: FoodScanItem): void {
  sidePhotos.delete(item.id); agreedSidePhotos.delete(item.id);
  item.sidePhotoError = undefined;
  if (item.sidePhotoUrl) URL.revokeObjectURL(item.sidePhotoUrl);
  item.sidePhotoUrl = null;
}
function releaseItemPhoto(item: FoodScanItem): void {
  releaseSidePhoto(item);
  rechecks.delete(item.id); photos.delete(item.id); agreed.delete(item.id);
  if (item.photoUrl) URL.revokeObjectURL(item.photoUrl);
  item.photoUrl = null;
}
/** `lost`: the page goes away or locks. Nobody has canceled a scan with credits then, and its result can be fetched later. */
function releaseSession(lost = false): void {
  validatedReviewId = null; foodScanActivityLayout.reset();
  closeQuestion(); stopCheck(); forgetPresses();
  generation++;
  for (const item of sessionItems) if (!lost) giveUpPaidScan(item); else if (!item.paid?.isSent) endPaidScan(item);
  request?.abort(lost ? SCAN_LOST : undefined); request = null;
  for (const item of sessionItems) { if (!item.paid) { discardChoices(item); discardMissingNutrients(item); } releaseItemPhoto(item); }
  formBackend = null; agreed.clear();
  sessionItems = []; photos.clear(); sidePhotos.clear(); agreedSidePhotos.clear(); rechecks.clear(); rejectedMatches.clear(); nutrientRuns.clear(); consentedBackend = null;
}
function clearSession(notify = true, lost = false): void {
  releaseSession(lost);
  if (!isVaultUnlocked()) return;
  store.setScannedFood(null, false);
  store.updateFoodScan({ photoUrl: null, status: 'idle', consent: false, error: null, review: null, progress: null, countdown: null,
    items: [], activeItemId: null, reviewItemId: null, started: false, running: false, formConsent: null, ...(lost ? { notice: null, targetDate: null } : {}) }, notify);
}

function captureReview(): boolean {
  if (!isReview()) return false;
  for (const field of SCAN_REVIEW_FIELDS) {
    if (field === 'cookingFatGrams') continue;
    const input = document.getElementById(`scan-review-${field}`);
    if (input instanceof HTMLInputElement) store.updateFoodScanReview({ [field]: input.value });
  }
  const cooking = document.getElementById('scan-review-cookingFatGrams');
  if (cooking instanceof HTMLInputElement) store.updateFoodScanReview({ cookingFatInput: cooking.value });
  const dateInput = document.getElementById('scan-review-date');
  if (dateInput instanceof HTMLInputElement) store.updateFoodScanReview({ date: dateInput.value });
  return true;
}

/** Feedback-only updates keep the active input and its keyboard mounted. */
export function refreshFoodScanFeedback(): void {
  syncReviewControls();
  if (!isReview()) return;
  const draft = store.getState().foodScan.review!;
  if (validatedReviewId === store.getState().foodScan.reviewItemId) showScanReviewErrors(draft);
  const item = store.getState().foodScan.items.find(entry => entry.id === store.getState().foodScan.reviewItemId);
  if (item) showPortionError(item);
  const oil = simpleOilText(draft);
  setText('scan-cooking-simple', oil);
  setText('scan-plate-name', draft.name || tr('Food name'));
  const oilCard = document.getElementById('scan-cooking-card');
  oilCard?.classList.toggle('hidden', !oil && !oilCard.querySelector('button'));
  try {
    const review = resolveCookingFatDraft(draft);
    const nutrition = reviewedNutrition(review);
    for (const field of ['calories', 'protein', 'carbs', 'fat'] as const)
      setText(`scan-total-${field}`, formatDisplayNumber(nutrition[field], field === 'calories' ? 0 : 1));
    const effectiveDate = validateScanDate(draft.date) === null ? draft.date.trim() : getTodayKey();
    updateScanPlate(nutrition.calories, effectiveDate);
    const state = store.getState();
    const gauge = getFatGauge(store.getMealsForDate(effectiveDate), effectiveDate, store.getEffectiveNutritionGoals(effectiveDate).fatTarget,
      state.userProfile.dietProgram ?? 'standard', state.userProfile.currentWeightKg);
    const balance = nutrition.fat === null ? null : gauge.ceilingGrams - gauge.consumedKnownGrams - nutrition.fat;
    setText('scan-fat-balance', balance === null ? tr('Add total fat to preview today’s allowance.')
      : tr(balance < 0 ? '{0} g over the ceiling' : '{0} g remaining', formatDisplayNumber(Math.abs(balance))));
    const cooking = readReviewNumber(review.cookingFatGrams);
    setText('scan-cooking-total', cooking === null ? tr('Not estimated') : tr('{0} g included in total fat', formatDisplayNumber(cooking)));
    const macroCalories = nutrition.protein !== null && nutrition.carbs !== null && nutrition.fat !== null
      ? nutrition.protein * 4 + nutrition.carbs * 4 + nutrition.fat * 9 : null;
    const mismatch = nutrition.calories !== null && macroCalories !== null && Math.abs(nutrition.calories - macroCalories) > Math.max(50, macroCalories * 0.2);
    setText('scan-review-consistency', mismatch ? tr('Calories and macros differ considerably. Review the values before saving.') : '');
  } catch {
    for (const field of ['calories', 'protein', 'carbs', 'fat']) setText(`scan-total-${field}`, '—');
    updateScanPlate(null);
    setText('scan-fat-balance', '—');
    setText('scan-cooking-total', '—');
    setText('scan-review-consistency', '');
  }
}

function syncReviewControls(): void {
  const form = document.getElementById('scan-review-form');
  const completing = !!form && !!itemById(store.getState().foodScan.reviewItemId ?? '')?.completingNutrients;
  form?.setAttribute('aria-busy', String(saving));
  for (const control of form?.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input,button') ?? [])
    control.disabled = saving || blocked || (completing && control.id === 'scan-complete-nutrients');
  document.getElementById('scan-save-meal')?.setAttribute('aria-busy', String(saving));
}

function applyCookingFat(value: string): void {
  if (!isReview() || !store.isSpecialProgramUnlocked()) return;
  try {
    const patch = changeCookingFat(store.getState().foodScan.review!, value);
    store.updateFoodScanReview(patch);
    for (const [field, text] of Object.entries(patch)) {
      if (field === 'cookingFatInput') continue;
      const input = document.getElementById(`scan-review-${field}`);
      if (input instanceof HTMLInputElement) input.value = text;
    }
    reviewError(''); refreshFoodScanFeedback();
  } catch { reviewError('Enter a cooking-fat estimate within the total fat allowance.'); }
}

/** The grams field is the only one whose text can disagree with the totals, so saving checks it too. */
function showPortionError(item: FoodScanItem): boolean {
  const meal = item.libraryMeal;
  const invalid = !!meal && item.portionInput !== undefined && readPortionGrams(meal, item.portionInput) === null;
  setText('scan-portion-error', invalid ? tr('Enter a portion from 1 to {0} g.', formatDisplayNumber(maxPortionGrams(meal))) : '');
  document.getElementById('scan-portion-grams')?.setAttribute('aria-invalid', String(invalid));
  return invalid;
}

/** Updates the mounted form in place, because replacing the grams field would close the phone's keyboard. */
function applyPortion(item: FoodScanItem, grams: number | null, typed?: string): void {
  item.portionInput = typed;
  const review = store.getState().foodScan.review!;
  const scaled = item.libraryMeal && grams !== null ? scaleLibraryMeal(item.libraryMeal, grams) : null;
  if (scaled) {
    const previous = item.result!;
    const describedByUser = review.servingDescription.trim() !== previous.subtitle.trim();
    const { values, corrections } = rescaleReview(review, portionBasis(item.libraryMeal)!, previous, scaled, item.portionCorrections);
    item.result = scaled; item.portionCorrections = corrections;
    Object.assign(review, values, describedByUser ? {} : { servingDescription: scaled.subtitle });
    store.activateScanReview(item.id);
    for (const field of SCAN_REVIEW_FIELDS) {
      const input = document.getElementById(`scan-review-${field}`);
      if (input instanceof HTMLInputElement) input.value = review[field === 'cookingFatGrams' ? 'cookingFatInput' : field];
    }
    const field = document.getElementById('scan-portion-grams');
    if (typed === undefined && field instanceof HTMLInputElement) field.value = inputNumber(scaled.servingWeightGrams);
    document.querySelectorAll<HTMLElement>('[data-scan-portion]').forEach(chip =>
      chip.setAttribute('aria-pressed', String(portionStepGrams(item.libraryMeal, Number(chip.dataset.scanPortion)) === scaled.servingWeightGrams)));
    for (const [id, text] of Object.entries(portionTexts(scaled))) setText(id, text);
    reviewError('');
  }
  refreshFoodScanFeedback();
}

function itemById(id: string): FoodScanItem | undefined {
  return available() ? store.getState().foodScan.items.find(item => item.id === id) : undefined;
}

function focusQueueItem(id: string): void {
  if (isScanner()) (document.getElementById(`scan-item-${id}-title`) ?? document.getElementById('scan-choose-photos'))?.focus({ preventScroll: true });
}

/** The button that was pressed is replaced by its opposite, so the keyboard continues there. */
function focusSidePhoto(id: string): void {
  if (isScanner()) (document.getElementById(`scan-side-remove-${id}`) ?? document.getElementById(`scan-side-add-${id}`))?.focus();
}

function updateQueue(notify = true): void {
  if (!available()) return;
  const scan = store.getState().foodScan;
  dropFormItems(item => item.status === 'ready' || item.status === 'skipped');
  const active = scan.items.find(item => item.id === scan.activeItemId);
  const hadFocus = document.activeElement?.id === COUNTDOWN_CANCEL;
  store.updateFoodScan({ items: [...scan.items], progress: active?.progress ?? null,
    status: scan.status === 'preparing' ? 'preparing' : scan.running ? 'analyzing' : scan.items.length ? 'ready' : 'idle' }, notify);
  // The countdown is over, and with it the button that had the focus: go on at what became of it.
  if (hadFocus && notify && isScanner() && !document.getElementById(COUNTDOWN_CANCEL)) {
    if (scan.notice) document.getElementById('scan-notice')?.focus();
    else focusQueueItem(scan.activeItemId ?? scan.items.find(item => item.error)?.id ?? '');
  }
  if (hadFocus && notify && store.openFoodForm() && !document.getElementById(COUNTDOWN_CANCEL)) focusFormScan();
}

// ------------------------------------------------- the photo in New batch and Add a dish

function focusFormScan(): void { document.getElementById('form-scan-title')?.focus({ preventScroll: true }); }
/** The form is open, and this is still its photo. */
function isInForm(item: FoodScanItem): boolean {
  return available() && !!item.form && store.openFoodForm()?.form === item.form && store.photoDrafts.get(item.form).photoId === item.formPhotoId;
}
/** A button of this photo can only be pressed where the photo is. */
function isAtHand(item: FoodScanItem): boolean { return item.form ? isInForm(item) : isScanner(); }
/** The consent box of a form is for the one photo above it. */
function agreeInForm(item: FoodScanItem): boolean {
  const backend = getFoodAnalysisBackend();
  if (!backend || backend !== formBackend || store.getState().foodScan.formConsent !== item.formPhotoId) { store.updateFoodScan({ formConsent: null }); return false; }
  agreed.set(item.id, backend);
  return true;
}
const mayUpload = (item: FoodScanItem) => item.form ? agreeInForm(item) : !!canUpload([item]);
/** What this photo may go to: agreed to in its form, or in the box of the queue. */
function uploadTo(item: FoodScanItem): FoodAnalysisBackend | null {
  const backend = agreed.get(item.id);
  return !backend ? canUpload() : backend === getFoodAnalysisBackend() ? backend : null;
}
/** Items of a form leave the queue without a trace, unlike the photos of the scanner. */
function dropFormItems(isDone: (item: FoodScanItem) => boolean): void {
  const scan = store.getState().foodScan, done = scan.items.filter(item => item.form && isDone(item));
  if (!done.length) return;
  for (const item of done) { discardChoices(item); discardResult(item); releaseItemPhoto(item); rejectedMatches.delete(item.id); }
  sessionItems = scan.items.filter(item => !done.includes(item));
  store.updateFoodScan({ items: sessionItems, ...(sessionItems.length ? {} : { started: false }) }, false);
}
/** Stops the photo wherever it is. What has not gone out never will. */
function takeBack(item: FoodScanItem): void {
  const { id } = item, press = pressOf(id);
  // Not while the others of it go on, or another photo is with the AI: it would read as if they were canceled too.
  if (press && !item.paid && photosOf(press).length === 1 && !store.getState().foodScan.items.some(other => creditsAtStake(other) > 0)) sayFree();
  leavePress(id);
  giveUpPaidScan(item);
  if (store.getState().foodScan.activeItemId === id) request?.abort();
  discardChoices(item); releaseItemPhoto(item); item.status = 'skipped'; item.progress = null; discardResult(item);
}
/** Sends the photo of the open form through the queue of Scan Food. `again`: the same press, after the balance is known. */
function scanFormPhoto(slot: FormScanSlot, skipLibrary = false, again?: string): void {
  const { photoId, busy } = store.photoDrafts.get(slot), photo = store.photoDrafts.peek(slot);
  if (!available() || store.openFoodForm()?.form !== slot || !photo || !photoId || busy || (again && again !== photoId) || isFormScanOpen(store.formScanItem(slot))) return;
  const item: FoodScanItem = { ...createFoodScanItem(null), status: 'queued', form: slot, formPhotoId: photoId };
  if (!agreeInForm(item)) return;
  const means = meansFor(() => scanFormPhoto(slot, skipLibrary, photoId));
  if (!means) { agreed.delete(item.id); return; }
  // An earlier one of this form has failed. This one takes its place.
  dropFormItems(() => true);
  item.photoUrl = URL.createObjectURL(photo.full); photos.set(item.id, photo.full);
  if (skipLibrary) {
    item.skipLibrary = true;
    const wrong = store.formScanFill(slot);
    if (wrong?.photoId === photoId && wrong.matchToken) rejectedMatches.set(item.id, wrong.matchToken);
  }
  sessionItems = [...store.getState().foodScan.items, item];
  store.updateFoodScan({ items: sessionItems, started: true, error: null }, false);
  pressScan([item.id], means); updateQueue(); startQueue(); focusAfterPress(item.id);
}
/** The result fills the form that its photo is in. */
function answerForm(item: FoodScanItem): void {
  if (!item.form || item.status !== 'review' || !item.result || !isInForm(item)) return;
  store.fillFormFromScan(item.form, item.result, item.formPhotoId);
  // The user sees it now, so the server does not have to keep it.
  endPaidScan(item); dropFormItems(other => other === item);
}
/** After a form has closed: a photo that has not gone out stays here, and a scan that is paid for goes on in the queue. */
function settleClosedForms(): void {
  if (!available()) return;
  const left = store.getState().foodScan.items.filter(item => item.form && !isInForm(item));
  if (!left.length) return;
  for (const item of left) {
    if (item.paid?.isSent) { item.form = undefined; if (item.status !== 'queued' && item.status !== 'analyzing') agreed.delete(item.id); }
    else takeBack(item);
  }
  if (left.some(item => !item.form)) store.updateFoodScan({ started: true }, false);
  updateQueue();
}

function refreshQueueProgress(item: FoodScanItem): void {
  if (!available()) return;
  const progress = item.progress;
  if (progress) {
    const meter = document.getElementById(`scan-item-${item.id}-progress`);
    meter?.setAttribute('aria-valuenow', String(progress.percent));
    meter?.setAttribute('aria-valuetext', `${progress.percent}% · ${foodScanProgressLabel(progress, isDetailedMode())}`);
    const fill = document.getElementById(`scan-item-${item.id}-fill`);
    if (fill) fill.style.width = `${progress.percent}%`;
    setText(`scan-item-${item.id}-percent`, `${progress.percent}%`);
    setText(`scan-item-${item.id}-stage`, foodScanProgressLabel(progress, isDetailedMode()));
  }
  const scan = store.getState().foodScan;
  const percent = scanQueuePercent(scan);
  setText('scan-queue-percent', `${percent}%`);
  document.getElementById('scan-queue-progress')?.setAttribute('aria-valuenow', String(percent));
  const queueFill = document.getElementById('scan-queue-fill');
  if (queueFill) queueFill.style.width = `${percent}%`;
  setText('scan-queue-label', scanActivityLabel(scan));
  setText('scan-queue-detail', scanActivityDetail(scan));
  refreshFoodScanActivity();
}

/** The consent box covers what was on screen when it was ticked, so a side photo shown later needs a new tick. */
function canUpload(items: FoodScanItem[] = []): FoodAnalysisBackend | null {
  const backend = getFoodAnalysisBackend();
  if (!backend) { store.updateFoodScan({ error: 'AI analysis is awaiting backend setup.' }); return null; }
  const unseenSide = isDetailedMode() && items.some(item => sidePhotos.has(item.id) && !agreedSidePhotos.has(item.id));
  if (!store.getState().foodScan.consent || consentedBackend !== backend || unseenSide) {
    store.updateFoodScan({ consent: false, error: NEEDS_CONSENT }); return null;
  }
  return backend;
}

/** Best effort: an expired token, an error or a slow answer never holds up the next analysis. */
async function reportRejectedMatches(token: number): Promise<void> {
  for (const [id, matchToken] of rejectedMatches) {
    const backend = getFoodAnalysisBackend();
    if (!backend || (agreed.has(id) ? agreed.get(id) !== backend : backend !== consentedBackend || !store.getState().foodScan.consent)) return;
    rejectedMatches.delete(id);
    if (!backend.library) continue;
    const controller = new AbortController(); request = controller;
    try {
      await Promise.race([backend.library.rejectMatch(matchToken, { language: getLanguage(), signal: controller.signal }),
        waitUnlessAborted(4000, controller.signal)]);
    } catch { /* The photo is analyzed again either way. */ }
    finally { controller.abort(); if (request === controller) request = null; }
    if (!available() || token !== generation) return;
  }
}

function replaceResult(item: FoodScanItem, result: ScannedFood): void {
  item.result = result;
  if (store.getState().foodScan.reviewItemId === item.id) store.activateScanReview(item.id);
}

/** Asks for the nutrients that did not come with a result. The answer adds those and nothing else, so what the user
 * typed in the meantime stays. */
async function completeMissingNutrients(token: number): Promise<void> {
  for (const id of nutrientRuns) {
    nutrientRuns.delete(id);
    const item = itemById(id), missing = item?.result?.missingNutrients;
    if (!item || !missing) continue;
    const controller = new AbortController(); request = controller; activeNutrientRun = id;
    const outdated = () => token !== generation || !available() || item.result?.missingNutrients !== missing;
    let error: string | undefined;
    try {
      updateQueue();
      const backend = canUpload();
      if (!backend?.completeNutrients) throw new FoodAnalysisServiceError('consent_required');
      await waitUnlessAborted(Math.max(750, runDelay(missing)), controller.signal);
      lastRuns.set(missing, performance.now());
      const answer = normalizeCompletedNutrients(await Promise.race([
        backend.completeNutrients(missing.token, { language: getLanguage(), signal: controller.signal }),
        waitUnlessAborted(240_000, controller.signal).then(() => { throw new Error('No answer.'); })]));
      if (!outdated()) replaceResult(item, withCompletedNutrients(item.result!, answer));
    } catch (failure) {
      const code = failure instanceof FoodAnalysisServiceError ? failure.code : '';
      error = code === 'consent_required' ? NEEDS_CONSENT : 'That did not work. You can try again.';
      if (code === 'selection_expired' && !outdated()) {
        replaceResult(item, { ...item.result!, missingNutrients: undefined });
        error = 'The free analysis of the missing part has expired.';
      }
    } finally {
      controller.abort(); if (request === controller) request = null;
      activeNutrientRun = null;
    }
    if (token !== generation || !available()) return;
    if (item.status === 'review') endNutrientRun(item, error);
    const reading = document.activeElement?.id === 'scan-missing-title';
    updateQueue();
    if (reading && !document.getElementById('scan-missing-title')) document.getElementById('scan-food-title')?.focus({ preventScroll: true });
  }
}

/** What came back goes into the item. Throws when the app cannot use it. */
function takeAnswer(item: FoodScanItem, answer: unknown, confirming = false): void {
  const choices = normalizeFoodRecognitionChoices(answer);
  if (choices) {
    if (confirming || !getFoodAnalysisBackend()?.confirmSelection) throw new Error('Invalid food analysis response.');
    item.choices = choices; item.selectedCandidateId = null; item.status = 'needs_choice';
    item.progress = { percent: 30, stage: 'meal', completedBatches: 0, totalBatches: 6 };
  } else {
    const food = adaptFoodAnalysisResultToScannedFood(answer, item.id);
    rechecks.delete(item.id);
    discardChoices(item, !item.paid); discardResult(item); item.result = food; item.review = createScanReview(food, store.getState().foodScan.targetDate ?? getTodayKey());
    if (isLibraryMeal(food)) item.libraryMeal = food;
    item.status = 'review'; item.progress = { percent: 100, stage: 'complete',
      completedBatches: item.progress?.completedBatches ?? 0, totalBatches: 6 };
  }
  item.creditsProblem = item.creditsNote = undefined;
  // It was in the library after all, so nothing was paid for and nothing waits at the server.
  if (item.paid && (item.libraryMeal || choices?.source === 'library')) endPaidScan(item);
}

/** Asks for the answer of a scan with credits that did not come by itself. */
async function fetchResult(item: FoodScanItem, token: number): Promise<void> {
  const controller = new AbortController(); request = controller;
  const picked = item.selectedCandidateId;
  item.choices = null; item.selectedCandidateId = null;
  store.updateFoodScan({ activeItemId: item.id, running: true }, false);
  /** The pick that brought us here is made again, with the choices of this page. */
  const pickAgain = () => {
    if (item.status !== 'needs_choice' || !item.choices?.candidates.some(candidate => candidate.id === picked)) return;
    item.selectedCandidateId = picked; item.status = 'queued';
  };
  try { await fetchLostScan(item, controller.signal); }
  catch (error) { if (!controller.signal.aborted) throw error; }
  finally {
    controller.abort(); if (request === controller) request = null;
    if (available() && token === generation) {
      closeQuestion(item);
      pickAgain(); answerForm(item); if (!item.form && item.status !== 'queued') agreed.delete(item.id);
      store.updateFoodScan({ activeItemId: null }, false); updateQueue(); void refreshCredits();
    }
  }
}

async function runQueue(token: number): Promise<void> {
  while (available() && token === generation) {
    if (nutrientRuns.size) {
      await completeMissingNutrients(token);
      if (!available() || token !== generation) return;
    }
    if (rejectedMatches.size) {
      await reportRejectedMatches(token);
      if (!available() || token !== generation) return;
    }
    const waiting = store.getState().foodScan.items.filter(entry => entry.status === 'queued');
    // The server does one scan at a time, so a lost one comes first. It sends nothing, so it needs no consent.
    const item = waiting.find(entry => entry.paid?.isLost) ?? waiting[0];
    if (!item) break;
    if (item.paid?.isLost) { await fetchResult(item, token); continue; }
    const isAgreed = agreed.has(item.id), backend = uploadTo(item);
    if (!backend) {
      // The consent box of the queue is about all of its photos, and that of a form about one.
      for (const pending of store.getState().foodScan.items) if (isAgreed ? pending === item : pending.status === 'queued' && !agreed.has(pending.id)) {
        pending.selectedCandidateId = null; leavePress(pending.id);
        if (pending.choices) pending.status = 'needs_choice'; else endWithoutResult(pending, pending.form ? 'error' : 'ready');
        if (pending.form) pending.error = NEEDS_CONSENT;
      }
      agreed.delete(item.id); updateQueue();
      continue;
    }
    const controller = new AbortController(); request = controller;
    let timedOut = false;
    let timer = 0;
    let abortListener: (() => void) | null = null;
    let wasSent = false;
    const confirming = !!item.choices && !!item.selectedCandidateId;
    const press = confirming ? undefined : pressOf(item.id);
    const checksLibrary = !!backend.library && !item.skipLibrary && !item.dishHint.trim();
    item.status = 'analyzing'; item.error = null; item.creditsProblem = item.creditsNote = undefined;
    item.progress = confirming
      ? { percent: 30, stage: item.choices?.source === 'library' ? 'matching' : 'nutrients', completedBatches: 0, totalBatches: 6 }
      : { percent: 10, stage: checksLibrary ? 'preparing' : 'meal', completedBatches: 0, totalBatches: 6 };
    store.updateFoodScan({ activeItemId: item.id, running: true }, false); updateQueue();
    const imageDelay = () => IMAGE_SPACING_MS - (performance.now() - lastImageAttempt);
    const startTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { timedOut = true; controller.abort(item.paid?.isSent ? SCAN_LOST : undefined); }, 240_000);
    };
    const turn = async () => {
      await waitUnlessAborted(imageDelay(), controller.signal);
      lastImageAttempt = performance.now(); startTimer();
    };
    // With the library on, only a photo that is really uploaded waits its turn; a match needs no image request.
    const beforePhotoUpload = press ? (canBeInLibrary: boolean) => passToAI(item, { signal: controller.signal, canBeInLibrary, turn,
      sent: () => { wasSent = true; lastImageAttempt = performance.now(); updateQueue(); }, priceChanged: () => { stopPress(pressOf(item.id), NOTICES.price); void refreshCredits(); } }) : backend.library ? turn : undefined;
    try {
      // Cancellation delivery through Streamlit also needs time to clear the previous server job.
      await waitUnlessAborted(Math.max(750, confirming ? runDelay(item.choices!) : beforePhotoUpload ? 0 : imageDelay()), controller.signal);
      if (token !== generation || !available() || item.status !== 'analyzing') return;
      startTimer();
      const onProgress = (value: unknown) => {
        const progress = normalizeFoodScanProgress(value);
        if (!progress || token !== generation || !available() || controller.signal.aborted
          || item.status !== 'analyzing' || progress.percent < (item.progress?.percent ?? 0)) return;
        item.progress = progress; updateQueue(false); refreshQueueProgress(item);
      };
      let operation: Promise<unknown>;
      if (confirming) {
        if (!backend.confirmSelection) throw new FoodAnalysisServiceError('selection_expired');
        if (item.choices!.source !== 'library') lastRuns.set(item.choices!, performance.now());
        operation = backend.confirmSelection({ selectionToken: item.choices!.selectionToken, candidateId: item.selectedCandidateId!,
          language: getLanguage(), signal: controller.signal, onProgress });
      } else {
        const photo = photos.get(item.id);
        if (!photo) throw new FoodAnalysisServiceError('photo_invalid');
        const maySendSidePhoto = () => isDetailedMode() && agreedSidePhotos.has(item.id);
        const sidePhoto = maySendSidePhoto() ? sidePhotos.get(item.id) : undefined;
        if (!beforePhotoUpload) lastImageAttempt = performance.now();
        operation = backend.analyze({ photo, ...(sidePhoto ? { sidePhoto, maySendSidePhoto } : {}), dishHint: item.dishHint, language: getLanguage(), signal: controller.signal, onProgress,
          ...(beforePhotoUpload ? { beforePhotoUpload, skipLibrary: item.skipLibrary === true,
            recogniseOnDevice: store.getState().userPreferences.onDeviceFoodRecognition !== false } : {}),
          ...(press ? { costsCredits: true } : {}), ...(press?.problem ? { libraryOnly: true } : {}) });
      }
      const aborted = new Promise<never>((_, reject) => {
        abortListener = () => reject(new DOMException('Aborted', 'AbortError'));
        controller.signal.addEventListener('abort', abortListener, { once: true });
      });
      const result = await Promise.race([operation, aborted]);
      if (token !== generation || !available() || controller.signal.aborted || item.status !== 'analyzing') continue;
      if (press && isLibraryMiss(result)) refuse(item, pressOf(item.id)?.problem ?? 'service'); else takeAnswer(item, result, confirming);
    } catch (error) {
      if (token !== generation || !available()) return;
      // Skipping one photo cancels only its job; the remaining queue continues.
      const code = error instanceof FoodAnalysisServiceError ? error.code : '';
      const serviceProblem = SERVICE_PROBLEMS.includes(code);
      const paid = item.status === 'analyzing' && item.paid?.isSent ? item.paid : null;
      // The answer did not come, but the scan goes on or is finished. A new session of the server does not know the choices either.
      if (paid && (confirming ? code === 'selection_expired' && !paid.wasFetchedForPick : timedOut || error instanceof ScanLostError || code === 'resume_first')) {
        paid.isLost = true; paid.wasFetchedForPick = confirming; item.status = 'queued'; continue;
      }
      if (refusedForCredits(item, code)) continue;
      if (confirming && (code !== 'selection_expired' || paid) && item.status === 'analyzing')
        returnToChoices(item, serviceProblem ? (error as Error).message : undefined);
      else if (item.status === 'analyzing') {
        if (confirming) { discardChoices(item); endPaidScan(item); }
        endWithoutResult(item, 'error');
        if (press) settleFailure(item, error instanceof Error && error.message === 'Invalid food analysis response.');
        item.error = timedOut ? 'Analysis took too long. Retry or enter the meal manually.'
          : error instanceof FoodAnalysisServiceError ? error.message
            : error instanceof Error && error.message === 'Invalid food analysis response.'
              ? 'The analysis returned incomplete or invalid data. Retry or enter the meal manually.'
              : 'Food analysis failed. Retry or enter the meal manually.';
      }
      // Wait for an explicit user retry.
      if (serviceProblem) {
        for (const pending of store.getState().foodScan.items) if (pending.status === 'queued' && !pending.paid?.isLost) {
          leavePress(pending.id);
          if (pending.selectedCandidateId) pending.status = 'needs_choice'; else endWithoutResult(pending, pending.form ? 'error' : 'ready');
          if (pending.form) pending.error = (error as Error).message;
        }
        break;
      }
    } finally {
      window.clearTimeout(timer);
      if (abortListener) controller.signal.removeEventListener('abort', abortListener);
      if (request === controller) request = null;
      if (available() && token === generation) {
        // An answer without choices to pick from ends the countdown, when it was the last photo of its press.
        leavePress(item.id);
        closeQuestion(item);
        answerForm(item); if (!item.form && item.status !== 'queued') agreed.delete(item.id);
        if (wasSent) void refreshCredits();
        store.updateFoodScan({ activeItemId: null }, false); updateQueue();
      }
    }
  }
}

function startQueue(): void {
  if (!available() || worker || !(nutrientRuns.size || store.getState().foodScan.items.some(item => item.status === 'queued'))) return;
  const token = generation;
  store.updateFoodScan({ running: true, started: true, error: null }, false);
  worker = runQueue(token).catch(() => {
    if (!available() || token !== generation) return;
    for (const item of store.getState().foodScan.items) if (item.status === 'queued' || item.status === 'analyzing') {
      if (item.choices) { returnToChoices(item); continue; }
      endWithoutResult(item, 'error');
      item.error = 'Food analysis failed. Retry or enter the meal manually.';
    }
  }).finally(() => {
    worker = null;
    if (!available()) return;
    if (token === generation) { store.updateFoodScan({ running: false, activeItemId: null }, false); updateQueue(); }
    // A new user action may have queued work while the previous cancellation settled.
    startQueue();
  });
}

/** `lost`: nobody has canceled anything, so a scan with credits goes on and its result is fetched. */
function stopQueue(notify = true, lost = false): void {
  if (!available()) return;
  if (!lost && store.getState().foodScan.items.some(item => pressOf(item.id) && !item.paid)) sayFree();
  closeQuestion(); stopCheck(); forgetPresses();
  generation++;
  const scan = store.getState().foodScan;
  for (const item of scan.items) if (item.status === 'analyzing' && item.paid && !item.choices) {
    if (!lost) cancelPaidScan(item);
    else if (!item.paid.isSent) endPaidScan(item);
    else { item.paid.isLost = true; item.status = 'queued'; }
  }
  request?.abort(lost ? SCAN_LOST : undefined); request = null;
  for (const item of scan.items) {
    if (item.completingNutrients) endNutrientRun(item);
    if (item.status === 'analyzing') {
      if (item.choices) returnToChoices(item); else endWithoutResult(item, 'ready');
    } else if (item.status === 'queued' && !item.paid?.isLost) {
      item.selectedCandidateId = null;
      if (item.choices) item.status = 'needs_choice'; else endWithoutResult(item, 'ready');
    }
  }
  store.updateFoodScan({ running: false, activeItemId: null, progress: null, error: null, countdown: null, status: scan.items.length ? 'ready' : 'idle' }, false);
  updateQueue(notify);
}

/** With credits the photos of a press wait for its countdown, and the user stays here to see it. Without credits there are no presses. */
function pressScan(ids: string[], { pays, problem }: Means, goHome = false): void {
  if (!pays) return;
  say(null);
  startPress(ids, { feature: 'food_scan', price: scanPrice() ?? 0, problem, goHome, onOver: countdownEnded });
}
function countdownEnded(press: ScanPress): void {
  store.updateFoodScan({ countdown: null }, false);
  if (press.goHome && isScanner()) { store.setScreen('dashboard'); return; }
  updateQueue();
}
/** The button that was pressed makes room for the countdown, and its Cancel is what the user may need now. */
function focusAfterPress(id: string): void {
  const cancel = (isScanner() || store.openFoodForm()) && countingDown() ? document.getElementById(COUNTDOWN_CANCEL) : null;
  if (!cancel) { if (store.openFoodForm()) focusFormScan(); else focusQueueItem(id); return; }
  cancel.focus({ preventScroll: true });
  document.getElementById('scan-countdown')?.scrollIntoView({ block: 'center', behavior: 'instant' });
}
/** Nothing of this press has gone out for the photos that it still has, and nothing will. */
function stopPress(press: ScanPress | null | undefined, notice: FoodScanNotice): void {
  if (!press || !available()) return;
  const { activeItemId } = store.getState().foodScan;
  for (const id of endPress(press, 'stopped')) {
    const item = itemById(id);
    if (!item || !['queued', 'analyzing'].includes(item.status)) continue;
    if (id === activeItemId) { request?.abort(); if (!item.choices) endPaidScan(item); }
    endWithoutResult(item, 'ready');
  }
  if (notice === NOTICES.free) sayFree(); else say(notice);
  updateQueue();
}
/** Cancels in the 3 seconds. Other work of the queue goes on. */
function cancelCountdown(notice: FoodScanNotice = NOTICES.free): void {
  const press = countingDown(), pressed = document.activeElement?.id;
  if (!press) return;
  stopPress(press, notice);
  if (pressed === 'scan-activity-stop') document.getElementById('scan-activity-open')?.focus({ preventScroll: true });
}

/** `again`: the photos of a press that waited for the balance. The user may be on another screen by now, and that is no cancel. */
function analyzePhotos(again?: string[]): void {
  if (!(again ? available() : isScanner()) || store.getState().foodScan.status === 'preparing') return;
  const ready = store.getState().foodScan.items.filter(item => item.status === 'ready' && !item.form && photos.has(item.id) && (!again || again.includes(item.id)));
  if (!canUpload(ready) || !ready.length) return;
  const means = meansFor(() => analyzePhotos(ready.map(item => item.id)));
  if (!means) return;
  for (const item of ready) { item.status = 'queued'; item.error = null; }
  store.updateFoodScan({ started: true, error: null }, false);
  if (means.pays) { pressScan(ready.map(item => item.id), means, true); updateQueue(); } else store.setScreen('dashboard');
  startQueue();
  if (means.pays) focusAfterPress(ready[0]!.id);
}

/** Scans from before a lock or a reload: they are paid for, so their results come back. */
function fetchLostScans(): void {
  if (!available()) return;
  const scan = store.getState().foodScan, lost = lostScanItems(scan.items);
  if (!lost.length) return;
  scan.items.push(...lost); sessionItems = scan.items;
  store.updateFoodScan({ started: true }, false); updateQueue(); startQueue();
}

async function selectPhotos(files: File[]): Promise<void> {
  if (!isScanner() || store.getState().foodScan.running || store.getState().foodScan.status === 'preparing') return;
  const scan = store.getState().foodScan;
  const slots = MAX_SCAN_PHOTOS - countScanPhotos(scan.items);
  if (files.length > slots) { store.updateFoodScan({ error: 'Choose up to 5 photos per scan. Clear this queue to start another.' }); return; }
  const token = generation;
  say(null);
  store.updateFoodScan({ status: 'preparing', error: null, consent: false }); consentedBackend = null;
  try {
    for (const file of files) {
      if (token !== generation || !available()) return;
      let prepared: Blob;
      try { prepared = await prepareFoodPhoto(file); }
      catch (error) {
        if (token !== generation || !available()) return;
        store.updateFoodScan({ error: error instanceof Error && PHOTO_ERROR_MESSAGES.has(error.message)
          ? error.message : 'This photo could not be opened. Try another image.' });
        continue;
      }
      if (token !== generation || !available()) return;
      const item = createFoodScanItem(URL.createObjectURL(prepared));
      photos.set(item.id, prepared); scan.items.push(item); sessionItems = scan.items;
      updateQueue();
    }
  } finally {
    if (token === generation && available()) { store.updateFoodScan({ status: scan.items.length ? 'ready' : 'idle' }, false); updateQueue(); }
  }
}

async function selectSidePhoto(id: string, file: File): Promise<void> {
  const editable = () => {
    const item = itemById(id);
    return isDetailedMode() && item && canChangeSidePhoto(item) ? item : null;
  };
  const target = editable();
  if (!isScanner() || !target || store.getState().foodScan.running || store.getState().foodScan.status === 'preparing') return;
  const token = generation;
  // A photo waiting for its analysis needs a new agreement, like any added photo. On a library result nothing is
  // sent until the user presses a button that says it sends both.
  const waiting = target.status !== 'review';
  if (waiting) consentedBackend = null;
  target.sidePhotoError = undefined;
  store.updateFoodScan({ status: 'preparing', error: null, ...(waiting ? { consent: false } : {}) });
  try {
    const prepared = await prepareFoodPhoto(file);
    const item = token === generation ? editable() : null;
    if (item) {
      releaseSidePhoto(item);
      sidePhotos.set(id, prepared); item.sidePhotoUrl = URL.createObjectURL(prepared);
    }
  } catch (error) {
    if (token === generation && available()) target.sidePhotoError = error instanceof Error && PHOTO_ERROR_MESSAGES.has(error.message)
      ? error.message : 'This photo could not be opened. Try another image.';
  } finally {
    if (token === generation && available()) { store.updateFoodScan({ status: 'ready' }, false); updateQueue(); focusSidePhoto(id); }
  }
}

function openReview(id: string): void {
  if (!available()) return;
  if (isReview() && !captureReview()) return;
  if (!store.activateScanReview(id)) return;
  store.setScreen('foodResult');
  const item = itemById(id);
  if (item) endPaidScan(item);
}

export function bindFoodScanHandlers(): void {
  connectPaidScans({ isOpen: available, redraw: () => updateQueue(), end: endWithoutResult, take: takeAnswer, replace: item => { endPaidScan(item); discardChoices(item); } });
  document.addEventListener('nutriai:lock-start', () => { clearSession(false, true); blocked = true; forgetScanCredits(); syncReviewControls(); });
  document.addEventListener('nutriai:lock-end', () => { blocked = false; if (isVaultUnlocked()) store.updateFoodScan({}); });
  window.addEventListener('pagehide', () => { if (available()) clearSession(false, true); else releaseSession(true); });
  // Nobody would see the seconds, and a photo that cannot be sent needs no countdown. It never starts again by itself.
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelCountdown(NOTICES.hidden); });
  window.addEventListener('offline', () => cancelCountdown(NOTICES.offline));
  document.addEventListener('nutriai:billing-change', () => { forgetScanCredits(); isOnScanner = false; openForm = null; if (available()) store.updateFoodScan({}); });
  document.addEventListener('nutriai:food-backend-change', () => {
    if (!available()) return;
    stopQueue(false, true);
    for (const item of store.getState().foodScan.items) {
      // The choices and the free run of a paid scan belong to the old settings. The server gives them again for the new ones.
      if (item.paid?.isSent && (item.status === 'needs_choice' || (item.status === 'error' && item.paid.isLost) || (item.status === 'review' && item.result?.missingNutrients))) {
        item.result = null; item.review = null; item.nutrientsError = undefined;
        discardChoices(item, false); item.paid.isLost = true; item.status = 'queued'; item.error = null;
      }
      if (item.status === 'needs_choice') { discardChoices(item); endWithoutResult(item, 'ready'); item.error = null; }
      // The server refuses the results it gave under the old settings.
      if (item.result?.missingNutrients) {
        discardMissingNutrients(item);
        replaceResult(item, { ...item.result, missingNutrients: undefined });
        endNutrientRun(item, 'The free analysis of the missing part has expired.');
      }
    }
    consentedBackend = formBackend = null; store.updateFoodScan({ consent: false, formConsent: null }, false); updateQueue();
    fetchLostScans(); startQueue();
  });
  window.scanChoosePhoto = camera => {
    if (!isScanner() || store.getState().foodScan.running || store.getState().foodScan.status === 'preparing') return;
    const input = document.getElementById(camera ? 'scan-camera-input' : 'scan-gallery-input');
    if (input instanceof HTMLInputElement) input.click();
  };
  window.scanSelectPhoto = input => {
    const files = Array.from(input.files ?? []); input.value = '';
    if (files.length) void selectPhotos(files);
  };
  window.scanDishHint = (id, value) => {
    if (!isScanner()) return;
    const item = itemById(id);
    if (item && ['ready', 'error', 'needs_choice'].includes(item.status)) item.dishHint = value.slice(0, 160);
  };
  window.scanConsent = accepted => {
    if (!isScanner() || store.getState().foodScan.running) return;
    consentedBackend = accepted ? getFoodAnalysisBackend() : null;
    if (consentedBackend) for (const item of store.getState().foodScan.items) if (item.nutrientsError === NEEDS_CONSENT) item.nutrientsError = undefined;
    agreedSidePhotos.clear();
    if (accepted && isDetailedMode()) for (const id of sidePhotos.keys()) agreedSidePhotos.add(id);
    store.updateFoodScan({ consent: accepted && !!consentedBackend, error: null });
  };
  window.scanAIServiceCode = value => { if ((isScanner() || (available() && store.openFoodForm())) && !store.getState().foodScan.running) setFoodAnalysisAccessCode(value); };
  window.scanAnalyzePhoto = () => analyzePhotos();
  window.scanFormConsent = (slot, accepted) => {
    if (!available() || store.openFoodForm()?.form !== slot) return;
    formBackend = accepted ? getFoodAnalysisBackend() : null;
    store.updateFoodScan({ formConsent: formBackend ? store.photoDrafts.get(slot).photoId ?? null : null });
  };
  window.scanFormPhoto = slot => scanFormPhoto(slot);
  window.scanFormWithAI = slot => scanFormPhoto(slot, true);
  const activeItem = () => itemById(store.getState().foodScan.activeItemId ?? '');
  window.scanCancelAnalysis = () => {
    const fromScannerButton = document.activeElement?.id === 'scan-stop-analysis';
    askBeforeCancel([activeItem()], () => {
      stopQueue();
      if (fromScannerButton) document.getElementById('scan-queue-title')?.focus({ preventScroll: true });
    });
  };
  window.scanCancelCountdown = () => cancelCountdown();
  window.scanCloseNotice = () => { say(null); updateQueue(); (document.getElementById('scan-queue-title') ?? document.getElementById('form-scan-title') ?? document.getElementById('scan-activity-open'))?.focus({ preventScroll: true }); };
  window.scanOpenCredits = () => { if (available()) { store.setScreen('profile'); window.openProfileSubpage('ai_credits'); } };
  window.scanFetchResult = id => {
    const item = itemById(id);
    if (!item || !isAtHand(item) || item.status !== 'error' || !item.paid?.isLost) return;
    item.status = 'queued'; item.error = null; item.progress = null;
    store.updateFoodScan({ started: true }, false); updateQueue(); startQueue(); if (item.form) focusFormScan(); else focusQueueItem(id);
  };
  window.scanDiscard = () => askBeforeCancel(available() ? store.getState().foodScan.items : [], () => {
    if (!available()) return;
    say(null);
    clearSession();
    if (store.getState().currentScreen === 'foodResult') store.openScannerMode('food');
    else document.getElementById('scan-choose-photos')?.focus({ preventScroll: true });
  });
  window.scanOpenQueue = () => { if (available()) store.openScannerMode('food'); };
  window.scanChooseFood = (id, candidateId) => {
    const item = itemById(id);
    if (!item || !isAtHand(item)) return;
    const picked = item.choices?.candidates.find(candidate => candidate.id === candidateId);
    if (item.status !== 'needs_choice' || !item.choices || !picked || !(item.form ? agreeInForm(item) : canUpload())) return;
    // The name of an earlier pick makes room for this one. A clue in the user's own words stays.
    const ownHint = item.dishHint && item.dishHint !== item.hintFromPick;
    // A library name is not something the user told us: as a hint it would skip the library and steer the AI.
    if (!ownHint && item.choices.source !== 'library') item.dishHint = item.hintFromPick = picked.name.slice(0, 160);
    item.selectedCandidateId = candidateId; item.status = 'queued'; item.error = null;
    store.updateFoodScan({ started: true }, false); updateQueue(); startQueue(); if (item.form) focusFormScan(); else focusQueueItem(id);
  };
  const retryPhoto = (id: string, skipLibrary = false, again = false) => {
    const item = itemById(id);
    if (!item || !(isAtHand(item) || (again && !item.form)) || !['error', 'needs_choice'].includes(item.status) || !photos.has(id) || item.paid?.isLost || !mayUpload(item)) return;
    const means = meansFor(() => retryPhoto(id, skipLibrary, true));
    if (!means) return;
    if (skipLibrary) item.skipLibrary = true;
    // With credits the choices stay until the photo goes out: a cancel gives them back.
    if (!means.pays) { endPaidScan(item); discardChoices(item); }
    item.status = 'queued'; item.error = null; item.progress = null;
    pressScan([id], means);
    store.updateFoodScan({ started: true }, false); updateQueue(); startQueue(); focusAfterPress(id);
  };
  window.scanRetryPhoto = id => retryPhoto(id);
  window.scanAnalyzeWithAI = id => retryPhoto(id, true);
  /** Sends the photo of a library result to the AI. Only a wrong dish is reported to the library. */
  const analyzeLibraryItemAgain = (item: FoodScanItem, wrongDish: boolean, means: Means) => {
    // In detailed mode the pressed button says that it sends both photos.
    if (isDetailedMode() && sidePhotos.has(item.id)) agreedSidePhotos.add(item.id);
    if (wrongDish && item.libraryMeal?.cacheMatch) rejectedMatches.set(item.id, item.libraryMeal.cacheMatch.token);
    if (!wrongDish) {
      // The dish is right, so its values are kept until the AI has better ones.
      if (!canUpload()) { store.openScannerMode('food'); return; }
      const { result, review, libraryMeal, portionInput, portionCorrections } = item;
      rechecks.set(item.id, { result, review: review && { ...review }, libraryMeal, portionInput, portionCorrections });
    }
    discardResult(item); item.skipLibrary = true; item.status = 'ready'; item.progress = null; item.error = null;
    if (validatedReviewId === item.id) validatedReviewId = null;
    store.setScannedFood(null, false); store.updateFoodScan({ photoUrl: null, reviewItemId: null }, false);
    store.openScannerMode('food');
    // Without a current consent the photo waits in the queue, next to the consent box.
    if (canUpload()) { item.status = 'queued'; pressScan([item.id], means); store.updateFoodScan({ started: true, error: null }, false); }
    updateQueue(); startQueue(); focusAfterPress(item.id);
  };
  const reviewedLibraryItem = () => {
    const item = isReview() ? itemById(store.getState().foodScan.reviewItemId ?? '') : undefined;
    return item?.libraryMeal && item.status === 'review' && photos.has(item.id) ? item : null;
  };
  /** `id`: the press waited for the balance, and it is still about that dish. */
  const rejectLibraryMeal = (id?: string) => {
    const item = reviewedLibraryItem();
    if (!item || (id && item.id !== id)) return;
    const means = meansFor(() => rejectLibraryMeal(item.id));
    if (means) analyzeLibraryItemAgain(item, true, means);
  };
  const recheckPortion = (id?: string) => {
    const item = reviewedLibraryItem();
    if (!item || (id && item.id !== id) || !isDetailedMode() || !sidePhotos.has(item.id) || !captureReview()) return;
    const means = meansFor(() => recheckPortion(item.id));
    if (means) analyzeLibraryItemAgain(item, false, means);
  };
  window.scanRejectLibraryMeal = () => rejectLibraryMeal();
  window.scanRecheckPortion = () => recheckPortion();
  window.scanCompleteNutrients = () => {
    const item = isReview() ? itemById(store.getState().foodScan.reviewItemId ?? '') : undefined;
    if (!item?.result?.missingNutrients || item.completingNutrients) return;
    item.nutrientsError = undefined; item.completingNutrients = true; nutrientRuns.add(item.id);
    // It may have to wait for a photo first.
    updateQueue(); startQueue();
    document.getElementById('scan-missing-title')?.focus({ preventScroll: true });
  };
  window.scanChooseSidePhoto = (id, camera) => {
    if (!isScanner() || store.getState().foodScan.running || store.getState().foodScan.status === 'preparing') return;
    const input = document.getElementById(`scan-side-${camera ? 'camera' : 'gallery'}-${id}`);
    if (input instanceof HTMLInputElement) input.click();
  };
  window.scanSelectSidePhoto = (id, input) => {
    const file = input.files?.[0]; input.value = '';
    if (file) void selectSidePhoto(id, file);
  };
  window.scanRemoveSidePhoto = id => {
    const item = itemById(id);
    if (!isScanner() || !item || !canChangeSidePhoto(item) || store.getState().foodScan.running || store.getState().foodScan.status === 'preparing') return;
    releaseSidePhoto(item); updateQueue(); focusSidePhoto(id);
  };
  window.scanSkipPhoto = id => {
    if (!available()) return;
    const item = itemById(id); if (!item || item.status === 'saved' || item.status === 'skipped') return;
    askBeforeCancel([item], () => skipPhoto(item));
  };
  const skipPhoto = (item: FoodScanItem) => {
    const { id, form } = item;
    takeBack(item);
    if (store.getState().foodScan.reviewItemId === id) {
      store.setScannedFood(null, false); store.updateFoodScan({ photoUrl: null, reviewItemId: null }, false);
      if (store.getState().currentScreen === 'foodResult') store.openScannerMode('food');
    }
    updateQueue();
    if (form) focusFormScan(); else focusQueueItem(id);
  };
  window.scanReviewPhoto = openReview;
  window.scanManualReview = id => {
    if (!isScanner() || store.getState().foodScan.status === 'preparing') return;
    const scan = store.getState().foodScan;
    // A result that can still be fetched is only given up by its own button.
    const item = id ? itemById(id) : scan.items.find(entry => ['ready', 'error', 'needs_choice'].includes(entry.status) && !entry.paid?.isLost);
    if (item && !['ready', 'error', 'needs_choice'].includes(item.status)) return;
    askBeforeCancel([item], () => enterManually(item));
  };
  const enterManually = (given: FoodScanItem | undefined) => {
    const scan = store.getState().foodScan;
    let item = given;
    if (!item) {
      if (countScanPhotos(scan.items) >= MAX_SCAN_PHOTOS) { store.updateFoodScan({ error: 'Choose up to 5 photos per scan. Clear this queue to start another.' }); return; }
      item = createFoodScanItem(null); scan.items.push(item); sessionItems = scan.items;
    }
    rechecks.delete(item.id); giveUpPaidScan(item);
    discardChoices(item); discardResult(item); item.result = createManualScannedFood(); item.result.scanId = item.id; item.result.name = item.dishHint;
    item.review = createScanReview(item.result, store.getState().foodScan.targetDate ?? getTodayKey()); item.status = 'review'; item.error = null;
    updateQueue(false); openReview(item.id);
  };
  window.scanReviewInput = (field, value) => {
    if (!isReview() || !SCAN_REVIEW_FIELDS.includes(field)) return;
    if (field === 'cookingFatGrams') { applyCookingFat(value); return; }
    store.updateFoodScanReview({ [field]: value }); reviewError(''); refreshFoodScanFeedback();
  };
  window.scanReviewDate = value => {
    if (!isReview()) return;
    store.updateFoodScanReview({ date: value }); reviewError(''); refreshFoodScanFeedback();
  };
  window.scanCookingDraft = value => {
    if (!isReview() || !store.isSpecialProgramUnlocked()) return;
    store.updateFoodScanReview({ cookingFatInput: value }); reviewError(''); refreshFoodScanFeedback();
  };
  window.scanCookingPreset = level => {
    if (!isReview() || !['less', 'regular', 'more'].includes(level)) return;
    const estimate = store.getState().lastScannedFood?.cookingFat;
    if (estimate?.estimatedGrams === null || !estimate) return;
    const value = level === 'less' ? estimate.rangeMinGrams ?? estimate.estimatedGrams * 0.7
      : level === 'more' ? estimate.rangeMaxGrams ?? estimate.estimatedGrams * 1.3 : estimate.estimatedGrams;
    applyCookingFat(inputNumber(value));
  };
  window.scanPortionStep = step => {
    if (!isReview()) return;
    const item = itemById(store.getState().foodScan.reviewItemId ?? '');
    const grams = portionStepGrams(item?.libraryMeal, step);
    if (item && grams !== null) applyPortion(item, grams);
  };
  window.scanPortionGrams = value => {
    if (!isReview()) return;
    const item = itemById(store.getState().foodScan.reviewItemId ?? '');
    if (!item?.libraryMeal || portionBasis(item.libraryMeal) === null) return;
    applyPortion(item, readPortionGrams(item.libraryMeal, value), value);
  };
  window.scanPortionNudge = change => {
    const item = itemById(store.getState().foodScan.reviewItemId ?? '');
    const meal = item?.libraryMeal; const grams = item?.result?.servingWeightGrams;
    if (!captureReview() || !item || !meal || !grams) return;
    applyPortion(item, Math.min(maxPortionGrams(meal), Math.max(10, Math.round(grams) + change)));
  };
  window.scanReviewMeal = type => {
    if (!isReview() || !['breakfast', 'lunch', 'dinner', 'snack'].includes(type)) return;
    store.updateFoodScanReview({ mealType: type });
    document.querySelectorAll<HTMLElement>('[data-scan-meal]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.scanMeal === type)));
    if (isPlateLook()) setText('scan-save-meal', tr(`plate-save-${type}`));
  };
  window.scanSaveReviewedMeal = () => {
    if (!captureReview()) return;
    const scan = store.getState().foodScan;
    const item = scan.items.find(entry => entry.id === scan.reviewItemId && entry.status === 'review');
    if (!item) return;
    validatedReviewId = item.id;
    if (showPortionError(item)) { document.getElementById('scan-portion-grams')?.focus(); return; }
    if (showScanReviewErrors(scan.review!, true)) return;
    const error = validateScanReview(scan.review!);
    if (error) { reviewError(error); document.getElementById('scan-review-error')?.focus(); return; }
    const savedDate = scan.review!.date.trim();
    saving = true; syncReviewControls();
    const photo = photos.get(item.id);
    const photoId = photo && crypto.randomUUID();
    let accepted = false;
    try { accepted = store.logReviewedScannedFood(photoId); }
    finally { saving = false; syncReviewControls(); }
    if (!accepted) { reviewError('The change could not be queued. Keep this tab open and retry.'); return; }
    if (photo && photoId) store.keepScanPhoto(photoId, photo);
    item.status = 'saved'; discardResult(item); releaseItemPhoto(item);
    store.updateFoodScan({ photoUrl: null, reviewItemId: null }, false);
    // Consume only this draft; other photos and their results remain available in the activity widget.
    updateQueue(false); store.selectDate(savedDate); store.setScreen('diary');
  };
  window.scanOpenPendingReview = () => {
    if (!available()) return;
    const scan = store.getState().foodScan;
    const item = scan.items.find(entry => entry.id === scan.reviewItemId && entry.status === 'review')
      ?? scan.items.find(entry => entry.status === 'review');
    if (item) openReview(item.id);
  };
}

export function activateFoodScanner(): void { blocked = false; saving = false; fetchLostScans(); }
export function deactivateFoodScanner(): void { blocked = true; saving = false; releaseSession(true); forgetScanCredits(); clearFoodAnalysisAccessCode(); }

let isOnScanner = false;
/** With credits: the price is there when the user comes to the scanner, and what was said there is done with when they leave. */
function noticeScanner(now: boolean): void {
  const before = isOnScanner;
  isOnScanner = now;
  if (before && !now && !store.getState().foodScan.countdown) say(null);
  // Not at once: the app is drawing right now.
  if (now && !before && paysWithCredits()) queueMicrotask(() => { fetchLostScans(); void refreshCredits(true); });
}
let openForm: FormScanSlot | null = null;
/** The same for a form that can scan its photo. What was said on the screen before does not belong to it. */
function noticeForm(now: FormScanSlot | null): void {
  const before = openForm;
  openForm = now;
  if (now === before) return;
  if (!store.getState().foodScan.countdown) say(null);
  if (now && paysWithCredits() && getFoodAnalysisBackend()) queueMicrotask(() => { void refreshCredits(true); });
}
/** Navigation preserves the in-memory queue. Lock/discard/pagehide is the privacy boundary. */
export function syncFoodScanLifecycle(): void {
  if (!available()) return;
  const scan = store.getState().foodScan;
  noticeScanner(isScanner()); noticeForm(store.openFoodForm()?.form ?? null);
  if (scan.items.some(item => item.form && !isInForm(item))) queueMicrotask(settleClosedForms);
  if (scan.items.length && scan.items.every(item => item.status === 'saved' || item.status === 'skipped')) clearSession(false);
}
