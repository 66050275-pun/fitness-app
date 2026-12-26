import { MEAL_EDIT_FIELDS } from '../utils/mealEdit.ts';
import { normalizeLook } from '../utils/look.ts';
import { offProductIds } from '../utils/offProductIds.ts';
import { safeOpenFoodFactsImageUrl } from '../utils/openFoodFactsImage.ts';
import { isDateKey, sanitizeDismissedCheckIns, sanitizeMealCheckIns } from './mealCheckInStorage.ts';
import { isMealPhotoId } from '../utils/mealPhotoId.ts';
import { sanitizeDayContextMap } from './dayContext.ts';
import { sanitizeWeeklyFocusMap } from './weeklyFocus.ts';
import { sanitizeActiveTrainingPlaceId, sanitizeTrainingPlaces } from './trainingPlaces.ts';
import { sanitizeMealPrepBatches, sanitizeMealPrepRef } from './mealPrepBatches.ts';
import { cleanPercent, cleanPicks } from '../utils/mealVariant.ts';
import { sanitizeSharedTableDraft, sanitizeSharedTableRef } from './sharedTableDraft.ts';
import { DEVICE_ONLY_KEYS, privateStorage } from './privateStorage.ts';
import { WORKOUT_DRAFT_KEY } from './workoutDraft.ts';
/**
 * Storage Persistence & Data Migration Service
 * 
 * Rules:
 * 1. Schema versioning in privateStorage ('nutriai_app_data_v2').
 * 2. Automatic migration of legacy MealItems without portion to legacy '1 serving'.
 * 3. Migration of legacy calories/macros into nutritionSnapshot while preserving micronutrients.
 * 4. Item-by-item sanitization so partial corruption never wipes the entire database.
 * 5. Strict safety against exceptions and JSON parsing failures.
 * 6. Schema v4: OnboardingState, OnboardingDraft, signed weeklyGoalRateKg, profileSetupCompleted.
 * 7. Schema v7: introduction plus four steps, explicit objective/age and special-program targets.
 * 8. Schema v8: encrypted phasic-tool preferences, cycles and cooking-fat estimate metadata.
 * 9. Schema v9: reviewed scan provenance and cooking-fat amounts included in meal totals.
 */

import type { 
  PersistedAppData, 
  MealItem, 
  FoodDefinition, 
  RecentFoodEntry, 
  LoggedFoodPortion, 
  NutritionValues,
  CalorieValueSource,
  UserProfile,
  UserPreferences,
  WeightEntry,
  EatingSchedule,
  NutritionGoals,
  PhasicCycle,
  PhasicToolsState,
  HiddenFatEstimateCounts,
  WorkoutHistoryEntry,
  OnboardingState,
  OnboardingDraft,
  FitnessObjective,
  WeeklyWeightRate,
  WeeklyProgramTemplate,
  ScheduledWorkout,
  PlannedWorkoutType,
  WeekdayNumber
} from '../types/index.ts';
import { calculateAge } from '../utils/goalCalculations.ts';
import { getPhaseCycleProgress, isValidCalendarKey } from './phasicRecompService.ts';
import { sanitizeScanMealAnalysis } from './foodScanService.ts';

export const APP_STORAGE_KEY = 'nutriai_app_data_v2';
export const LEGACY_MEALS_KEY = 'nutriai_meals';
export const CURRENT_SCHEMA_VERSION = 9;

const FITNESS_OBJECTIVES: FitnessObjective[] = ['lose_weight', 'build_muscle', 'maintain_weight', 'general_fitness', 'mini_cut', 'lean_bulk'];

function boundedNumber(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null;
}

function boundedInteger(value: unknown, min: number, max: number): number | null {
  const number = boundedNumber(value, min, max);
  return number !== null && Number.isInteger(number) ? number : null;
}

export function sanitizeHiddenFatEstimate(raw: unknown): HiddenFatEstimateCounts | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const oil = boundedInteger(record.oil, 0, 20);
  const coconut = boundedInteger(record.coconut, 0, 20);
  const dressing = boundedInteger(record.dressing, 0, 20);
  if (oil === null || coconut === null || dressing === null || oil + coconut + dressing === 0) return undefined;
  return { oil, coconut, dressing };
}

export function sanitizePhasicCycle(raw: unknown): PhasicCycle | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const program = record.program;
  if (program !== 'mini_cut' && program !== 'lean_bulk') return null;
  if (typeof record.startDate !== 'string' || !isValidCalendarKey(record.startDate)) return null;
  const lengthWeeks = boundedInteger(record.lengthWeeks, 3, program === 'mini_cut' ? 6 : 24);
  const refeedExtraCalories = boundedInteger(record.refeedExtraCalories, 300, 500);
  if (lengthWeeks === null || refeedExtraCalories === null) return null;
  const cycle: PhasicCycle = { program, startDate: record.startDate, lengthWeeks, refeedExtraCalories };
  try { getPhaseCycleProgress(cycle, cycle.startDate); }
  catch { return null; }
  return cycle;
}

export function sanitizePhasicTools(raw: unknown): PhasicToolsState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { proteinMealCount: 4, phaseCycle: null };
  const record = raw as Record<string, unknown>;
  return {
    proteinMealCount: record.proteinMealCount === 5 ? 5 : 4,
    phaseCycle: sanitizePhasicCycle(record.phaseCycle)
  };
}

function objectiveFromWeightGoal(value: unknown): FitnessObjective | null {
  return value === 'lose' ? 'lose_weight' : value === 'gain' ? 'build_muscle' : value === 'maintain' ? 'maintain_weight' : null;
}

const DEMO_MEAL_IDS = new Set([
  'meal-today-1',
  'meal-today-2',
  'meal-yest-1',
  'meal-yest-2'
]);

function sanitizeDailyNumberMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};

  const result: Record<string, number> = {};
  for (const [dateKey, value] of Object.entries(raw)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey) && typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      result[dateKey] = value;
    }
  }
  return result;
}

/**
 * Migrates a legacy meal item into the portion-aware MealItem format.
 */
export function migrateLegacyMealItem(raw: any): MealItem | null {
  if (!raw || typeof raw !== 'object') return null;

  try {
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id : `meal-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const date = typeof raw.date === 'string' ? raw.date : new Date().toISOString().split('T')[0];
    const time = typeof raw.time === 'string' ? raw.time : '12:00';
    const mealType = ['breakfast', 'lunch', 'dinner', 'snack'].includes(raw.mealType) ? raw.mealType : 'lunch';
    const foodName = typeof raw.name === 'string' && raw.name.trim() 
      ? raw.name 
      : (typeof raw.foodName === 'string' ? raw.foodName : 'Logged Food');

    const calNum = typeof raw.calories === 'number' && !isNaN(raw.calories) ? Math.max(0, Math.round(raw.calories)) : null;
    const proNum = typeof raw.protein === 'number' && !isNaN(raw.protein) ? Math.max(0, Math.round(raw.protein * 10) / 10) : null;
    const carbNum = typeof raw.carbs === 'number' && !isNaN(raw.carbs) ? Math.max(0, Math.round(raw.carbs * 10) / 10) : null;
    const fatNum = typeof raw.fat === 'number' && !isNaN(raw.fat) ? Math.max(0, Math.round(raw.fat * 10) / 10) : null;

    // Existing portion or legacy fallback
    let portion: LoggedFoodPortion;
    if (raw.portion && typeof raw.portion === 'object' && raw.portion.unit) {
      portion = {
        foodId: raw.portion.foodId || raw.foodId || id,
        quantity: typeof raw.portion.quantity === 'number' && raw.portion.quantity > 0 ? raw.portion.quantity : 1,
        unit: raw.portion.unit,
        baseAmount: typeof raw.portion.baseAmount === 'number' ? raw.portion.baseAmount : 1,
        baseUnit: raw.portion.baseUnit || 'serving',
        servingDescription: typeof raw.portion.servingDescription === 'string' ? raw.portion.servingDescription : '1 serving'
      };
    } else {
      portion = {
        foodId: raw.foodId || id,
        quantity: 1,
        unit: 'serving',
        baseAmount: 1,
        baseUnit: 'serving',
        servingDescription: typeof raw.category === 'string' && raw.category ? raw.category : '1 serving'
      };
    }

    // Existing nutritionSnapshot or legacy copy
    let nutritionSnapshot: NutritionValues;
    if (raw.nutritionSnapshot && typeof raw.nutritionSnapshot === 'object') {
      // An explicit unknown must survive reload; legacy totals use 0 only as
      // an aggregation fallback, never as evidence that a nutrient was measured.
      const snapshotValue = (key: string, fallback: number | null): number | null => {
        const value = raw.nutritionSnapshot[key];
        if (value === undefined) return fallback;
        return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
      };
      nutritionSnapshot = {
        calories: snapshotValue('calories', calNum),
        protein: snapshotValue('protein', proNum),
        carbs: snapshotValue('carbs', carbNum),
        fat: snapshotValue('fat', fatNum),
        fiber: typeof raw.nutritionSnapshot.fiber === 'number' ? raw.nutritionSnapshot.fiber : null,
        sugar: typeof raw.nutritionSnapshot.sugar === 'number' ? raw.nutritionSnapshot.sugar : null,
        sodium: typeof raw.nutritionSnapshot.sodium === 'number' ? raw.nutritionSnapshot.sodium : null,
        calorieSource: ['manual', 'calculated_from_macros', 'nutrition_label', 'database', 'ai_estimate', 'demo'].includes(raw.nutritionSnapshot.calorieSource)
          ? raw.nutritionSnapshot.calorieSource : undefined,
        micronutrients: raw.nutritionSnapshot.micronutrients || raw.micronutrients || undefined
      };
    } else {
      nutritionSnapshot = {
        calories: calNum,
        protein: proNum,
        carbs: carbNum,
        fat: fatNum,
        fiber: null,
        sugar: null,
        sodium: null,
        micronutrients: raw.micronutrients || undefined
      };
    }

    return {
      id,
      date,
      time,
      mealType,
      foodId: raw.foodId || portion.foodId,
      foodName,
      portion,
      nutritionSnapshot,
      foodSource: raw.foodSource || (raw.foodId ? 'built_in' : 'quick_log'),
      loggedAt: typeof raw.loggedAt === 'string' ? raw.loggedAt : new Date().toISOString(),
      editedAfterLogging: Array.isArray(raw.editedAfterLogging) ? MEAL_EDIT_FIELDS.filter(field => raw.editedAfterLogging.includes(field)) : undefined,

      // Backward-compatible properties
      name: foodName,
      category: typeof raw.category === 'string' ? raw.category : portion.servingDescription,
      calories: calNum !== null ? calNum : (nutritionSnapshot.calories || 0),
      protein: proNum !== null ? proNum : (nutritionSnapshot.protein || 0),
      carbs: carbNum !== null ? carbNum : (nutritionSnapshot.carbs || 0),
      fat: fatNum !== null ? fatNum : (nutritionSnapshot.fat || 0),
      icon: typeof raw.icon === 'string' ? raw.icon : 'restaurant',
      confidence: typeof raw.confidence === 'number' ? raw.confidence : undefined,
      ingredients: Array.isArray(raw.ingredients) ? raw.ingredients.filter((i: any) => typeof i === 'string') : [],
      imageUrl: typeof raw.imageUrl === 'string' ? raw.imageUrl : undefined,
      micronutrients: nutritionSnapshot.micronutrients,
      hiddenFatEstimate: sanitizeHiddenFatEstimate(raw.hiddenFatEstimate),
      scanAnalysis: sanitizeScanMealAnalysis(raw.scanAnalysis, nutritionSnapshot.fat),
      mealPrepRef: sanitizeMealPrepRef(raw.mealPrepRef),
      sharedTableRef: sanitizeSharedTableRef(raw.sharedTableRef),
      offProductIds: Array.isArray(raw.offProductIds) ? offProductIds(raw.offProductIds) : undefined,
      photoId: isMealPhotoId(raw.photoId) ? raw.photoId : undefined
    };
  } catch {
    console.warn('Invalid meal record was skipped.');
    return null;
  }
}

/**
 * Validates a FoodDefinition item from storage.
 */
export function sanitizeCustomFood(raw: any): FoodDefinition | null {
  if (!raw || typeof raw !== 'object' || !raw.id || !raw.name) return null;
  try {
    const validSources: CalorieValueSource[] = ['manual', 'calculated_from_macros', 'nutrition_label', 'database', 'ai_estimate', 'demo'];
    const rawCalorieSource = raw.calorieSource || raw.nutrition?.calorieSource;
    const calorieSource: CalorieValueSource = validSources.includes(rawCalorieSource) ? rawCalorieSource : 'manual';

    const nonNegativeOrNull = (value: unknown): number | null => typeof value === 'number' && isFinite(value) && value >= 0 ? value : null;
    // A product's picture that had not arrived yet.
    const pictureToLoad = isMealPhotoId(raw.photoId) ? undefined : safeOpenFoodFactsImageUrl(raw.previewImageUrl, String(raw.id).replace(/^off_/, ''));
    const variantOf = typeof raw.variantOf === 'string' && raw.variantOf ? raw.variantOf.slice(0, 200) : undefined;
    return {
      id: String(raw.id),
      name: String(raw.name),
      brand: raw.brand ? String(raw.brand) : undefined,
      category: raw.category ? String(raw.category) : 'Custom Food',
      barcode: raw.barcode ? String(raw.barcode).trim() : undefined,
      source: raw.source === 'database' && raw.dataProvenance?.provider === 'open_food_facts' ? 'database' : 'custom',
      calorieSource,
      searchAliases: Array.isArray(raw.searchAliases) ? raw.searchAliases.filter((value: unknown) => typeof value === 'string').slice(0, 12).map((value: string) => value.slice(0, 200)) : undefined,
      dataProvenance: raw.dataProvenance?.provider === 'open_food_facts' ? {
        provider: 'open_food_facts',
        url: typeof raw.dataProvenance.url === 'string' && /^https:\/\/(?:world|th|en)\.openfoodfacts\.org\/product\/\d{8,14}(?:\/[^?#]*)?$/.test(raw.dataProvenance.url)
          ? raw.dataProvenance.url : undefined,
        license: 'ODbL-1.0',
        modifiedLocally: raw.dataProvenance.modifiedLocally === true,
        retrievedAt: typeof raw.dataProvenance.retrievedAt === 'string' ? raw.dataProvenance.retrievedAt : undefined
      } : variantOf ? { provider: 'user_estimate', modifiedLocally: true } : undefined,
      nutritionBasis: {
        amount: typeof raw.nutritionBasis?.amount === 'number' && raw.nutritionBasis.amount > 0 ? raw.nutritionBasis.amount : 100,
        unit: ['g', 'ml', 'serving'].includes(raw.nutritionBasis?.unit) ? raw.nutritionBasis.unit : 'g',
        servingDescription: raw.nutritionBasis?.servingDescription ? String(raw.nutritionBasis.servingDescription) : undefined
      },
      nutrition: {
        calories: nonNegativeOrNull(raw.nutrition?.calories),
        protein: nonNegativeOrNull(raw.nutrition?.protein),
        carbs: nonNegativeOrNull(raw.nutrition?.carbs),
        fat: nonNegativeOrNull(raw.nutrition?.fat),
        fiber: nonNegativeOrNull(raw.nutrition?.fiber),
        sugar: nonNegativeOrNull(raw.nutrition?.sugar),
        sodium: nonNegativeOrNull(raw.nutrition?.sodium),
        micronutrients: raw.nutrition?.micronutrients || undefined,
        calorieSource
      },
      portionOptions: Array.isArray(raw.portionOptions) 
        ? raw.portionOptions.filter((opt: any) => opt && opt.id && opt.unit && opt.quantity > 0)
        : [],
      densityGramsPerMl: typeof raw.densityGramsPerMl === 'number' && raw.densityGramsPerMl > 0 ? raw.densityGramsPerMl : null,
      icon: raw.icon ? String(raw.icon) : 'restaurant',
      photoId: isMealPhotoId(raw.photoId) ? raw.photoId : undefined,
      ...(pictureToLoad ? { previewImageUrl: pictureToLoad } : {}),
      ...(variantOf ? { variantOf, variantPicks: cleanPicks(raw.variantPicks), variantPercent: cleanPercent(raw.variantPercent) } : {}),
      createdAt: raw.createdAt ? String(raw.createdAt) : new Date().toISOString(),
      updatedAt: raw.updatedAt ? String(raw.updatedAt) : new Date().toISOString()
    };
  } catch {
    return null;
  }
}

/**
 * Validates a RecentFoodEntry item from storage.
 */
export function sanitizeRecentFood(raw: any): RecentFoodEntry | null {
  if (!raw || typeof raw !== 'object' || !raw.foodId || !raw.lastPortion) return null;
  try {
    if (typeof raw.lastPortion.quantity !== 'number' || !isFinite(raw.lastPortion.quantity) || raw.lastPortion.quantity <= 0) return null;
    if (typeof raw.lastPortion.baseAmount !== 'number' || !isFinite(raw.lastPortion.baseAmount) || raw.lastPortion.baseAmount <= 0) return null;
    return {
      foodId: String(raw.foodId),
      lastUsedAt: typeof raw.lastUsedAt === 'string' ? raw.lastUsedAt : new Date().toISOString(),
      useCount: typeof raw.useCount === 'number' && raw.useCount > 0 ? raw.useCount : 1,
      lastPortion: {
        foodId: String(raw.foodId),
        quantity: raw.lastPortion.quantity,
        unit: raw.lastPortion.unit,
        baseAmount: raw.lastPortion.baseAmount,
        baseUnit: raw.lastPortion.baseUnit || 'serving',
        servingDescription: raw.lastPortion.servingDescription || '1 serving'
      },
      lastMealType: ['breakfast', 'lunch', 'dinner', 'snack'].includes(raw.lastMealType) ? raw.lastMealType : 'lunch'
    };
  } catch {
    return null;
  }
}

/**
 * Loads all persisted app data, performing migrations and item sanitization.
 */
/**
 * Sanitizes UserProfile data from storage.
 * v4 migration: converts legacy unsigned weeklyGoalRateKg to signed based on weightGoalType.
 */
export function sanitizeUserProfile(raw: any): UserProfile {
  if (!raw || typeof raw !== 'object') {
    return { displayName: '' };
  }
  const validSexes = ['female', 'male', 'other', 'prefer_not_to_say', null];
  const validGoals = ['lose', 'maintain', 'gain', null];
  const validActivities = ['sedentary', 'light', 'moderate', 'very_active', 'athlete', null];

  const dietProgram = raw.dietProgram === 'mini_cut' || raw.dietProgram === 'lean_bulk' ? raw.dietProgram
    : raw.dietProgram === undefined && (raw.primaryObjective === 'mini_cut' || raw.primaryObjective === 'lean_bulk')
      ? raw.primaryObjective : 'standard';
  const weightGoalType = dietProgram === 'mini_cut' ? 'lose' : dietProgram === 'lean_bulk' ? 'gain'
    : validGoals.includes(raw.weightGoalType) ? raw.weightGoalType : null;

  const primaryObjective: FitnessObjective | null = dietProgram !== 'standard' ? dietProgram
    : FITNESS_OBJECTIVES.includes(raw.primaryObjective) && raw.primaryObjective !== 'mini_cut' && raw.primaryObjective !== 'lean_bulk'
      ? raw.primaryObjective as FitnessObjective : objectiveFromWeightGoal(weightGoalType);
  const age = boundedNumber(raw.ageYears, 15, 100) ?? boundedNumber(calculateAge(raw.dateOfBirth), 15, 100);

  // --- weeklyGoalRateKg migration (v3→v4) ---
  // Legacy: stored as positive magnitude (e.g., 0.5 for both lose and gain)
  // v4: stored as signed (negative for lose, positive for gain, 0 for maintain)
  let weeklyGoalRateKg: number | null = null;
  if (typeof raw.weeklyGoalRateKg === 'number' && isFinite(raw.weeklyGoalRateKg) && !isNaN(raw.weeklyGoalRateKg)) {
    const absRate = Math.abs(raw.weeklyGoalRateKg);
    // Four-step profiles use continuous energy-derived rates; keep these precise.
    const hasModernObjective = FITNESS_OBJECTIVES.includes(raw.primaryObjective);
    // Snap to nearest valid discrete rate
    const validRates: WeeklyWeightRate[] = [-0.75, -0.50, -0.25, 0, 0.25, 0.50, 0.75];
    
    if (weightGoalType === 'lose') {
      // Legacy positive rate for lose → make negative
      const targetRate = -absRate;
      const closest = validRates.reduce((a, b) => Math.abs(b - targetRate) < Math.abs(a - targetRate) ? b : a);
      weeklyGoalRateKg = hasModernObjective ? targetRate : closest;
    } else if (weightGoalType === 'gain') {
      // Legacy positive rate for gain → keep positive
      const closest = validRates.reduce((a, b) => Math.abs(b - absRate) < Math.abs(a - absRate) ? b : a);
      weeklyGoalRateKg = hasModernObjective ? absRate : closest;
    } else if (weightGoalType === 'maintain') {
      weeklyGoalRateKg = 0;
    } else {
      // Direction unavailable or ambiguous → keep null, request review
      weeklyGoalRateKg = null;
    }
  }

  return {
    displayName: typeof raw.displayName === 'string' ? raw.displayName.trim() : '',
    primaryObjective,
    ageYears: age === null || !Number.isInteger(age) ? null : age,
    dateOfBirth: typeof raw.dateOfBirth === 'string' && raw.dateOfBirth.trim() ? raw.dateOfBirth : null,
    biologicalSex: validSexes.includes(raw.biologicalSex) ? raw.biologicalSex : null,
    heightCm: boundedNumber(raw.heightCm, 50, 300) === null ? null : Math.round(raw.heightCm),
    currentWeightKg: boundedNumber(raw.currentWeightKg, 15, 500) === null ? null : Math.round(raw.currentWeightKg * 10) / 10,
    weightGoalType,
    dietProgram,
    targetWeightKg: boundedNumber(raw.targetWeightKg, 20, 500) === null ? null : Math.round(raw.targetWeightKg * 10) / 10,
    targetDate: typeof raw.targetDate === 'string' && raw.targetDate.trim() ? raw.targetDate : null,
    weeklyGoalRateKg,
    activityLevel: validActivities.includes(raw.activityLevel) ? raw.activityLevel : null,
    profileSetupCompleted: typeof raw.profileSetupCompleted === 'boolean' ? raw.profileSetupCompleted : false
  };
}

/**
 * Sanitizes UserPreferences from storage.
 */
export function sanitizeUserPreferences(raw: any): UserPreferences {
  const defaultPrefs: UserPreferences = {
    theme: 'system',
    look: null,
    weightUnit: 'kg',
    heightUnit: 'cm',
    preferredMassUnit: 'g',
    preferredVolumeUnit: 'ml',
    weekStart: 'monday',
    language: 'en',
    reduceMotion: false,
    hapticFeedback: true,
    onDeviceFoodRecognition: true,
    detailedMode: false,
    mealCheckInPrompts: true,
    fillMyDaySuggestions: true,
    fullPhotoDays: 60,
    marketingConsent: false,
    marketingConsentUpdatedAt: null
  };

  if (!raw || typeof raw !== 'object') return defaultPrefs;

  return {
    theme: ['system', 'light', 'dark'].includes(raw.theme) ? raw.theme : 'system',
    look: normalizeLook(raw.look),
    weightUnit: ['kg', 'lb'].includes(raw.weightUnit) ? raw.weightUnit : 'kg',
    heightUnit: ['cm', 'ft_in'].includes(raw.heightUnit) ? raw.heightUnit : 'cm',
    preferredMassUnit: ['g', 'oz'].includes(raw.preferredMassUnit) ? raw.preferredMassUnit : 'g',
    preferredVolumeUnit: ['ml', 'cup'].includes(raw.preferredVolumeUnit) ? raw.preferredVolumeUnit : 'ml',
    weekStart: ['monday', 'sunday'].includes(raw.weekStart) ? raw.weekStart : 'monday',
    language: raw.language === 'th' ? 'th' : 'en',
    reduceMotion: typeof raw.reduceMotion === 'boolean' ? raw.reduceMotion : false,
    hapticFeedback: typeof raw.hapticFeedback === 'boolean' ? raw.hapticFeedback : true,
    onDeviceFoodRecognition: typeof raw.onDeviceFoodRecognition === 'boolean' ? raw.onDeviceFoodRecognition : true,
    // Preferences saved before this setting belong to someone who knows the detailed screens. A new user starts simple.
    detailedMode: typeof raw.detailedMode === 'boolean' ? raw.detailedMode : true,
    mealCheckInPrompts: typeof raw.mealCheckInPrompts === 'boolean' ? raw.mealCheckInPrompts : true,
    fillMyDaySuggestions: typeof raw.fillMyDaySuggestions === 'boolean' ? raw.fillMyDaySuggestions : true,
    fullPhotoDays: [30, 60, 90].includes(raw.fullPhotoDays) ? raw.fullPhotoDays : 60,
    marketingConsent: typeof raw.marketingConsent === 'boolean' ? raw.marketingConsent : false,
    marketingConsentUpdatedAt: typeof raw.marketingConsentUpdatedAt === 'string' ? raw.marketingConsentUpdatedAt : null
  };
}

/** What "Reset Preferences" sets. Marketing consent is a decision of its own and stays. */
export function resetPreferences(): Partial<UserPreferences> {
  const { marketingConsent: _consent, marketingConsentUpdatedAt: _date, ...defaults } = sanitizeUserPreferences(null);
  return defaults;
}

/**
 * Sanitizes a single WeightEntry item from storage.
 */
export function sanitizeWeightEntry(raw: any): WeightEntry | null {
  if (!raw || typeof raw !== 'object' || typeof raw.weightKg !== 'number' || isNaN(raw.weightKg) || raw.weightKg <= 0) {
    return null;
  }
  const id = typeof raw.id === 'string' && raw.id ? raw.id : `weight-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const date = typeof raw.date === 'string' ? raw.date : new Date().toISOString().split('T')[0];
  const time = typeof raw.time === 'string' ? raw.time : '08:00';
  const recordedAt = typeof raw.recordedAt === 'string' ? raw.recordedAt : new Date().toISOString();
  const note = typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim() : undefined;

  return {
    id,
    weightKg: Math.round(raw.weightKg * 10) / 10,
    date,
    time,
    recordedAt,
    note
  };
}

/**
 * Sanitizes EatingSchedule settings from storage.
 */
export function sanitizeEatingSchedule(raw: any): EatingSchedule {
  const defaultSchedule: EatingSchedule = {
    enabled: false,
    startTime: '12:00',
    endTime: '20:00',
    daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
    remindersEnabled: false
  };
  if (!raw || typeof raw !== 'object') return defaultSchedule;

  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : false,
    startTime: typeof raw.startTime === 'string' && raw.startTime.includes(':') ? raw.startTime : '12:00',
    endTime: typeof raw.endTime === 'string' && raw.endTime.includes(':') ? raw.endTime : '20:00',
    daysOfWeek: Array.isArray(raw.daysOfWeek) ? raw.daysOfWeek.filter((d: any) => typeof d === 'number' && d >= 1 && d <= 7) : [1, 2, 3, 4, 5, 6, 7],
    remindersEnabled: typeof raw.remindersEnabled === 'boolean' ? raw.remindersEnabled : false
  };
}

/**
 * Sanitizes NutritionGoals from storage.
 */
export function sanitizeNutritionGoals(raw: any): NutritionGoals {
  const defaultGoals: NutritionGoals = {
    calorieTarget: 2100,
    proteinTarget: 145,
    carbsTarget: 220,
    fatTarget: 70,
    waterTarget: 2000
  };
  if (!raw || typeof raw !== 'object') return defaultGoals;

  return {
    calorieTarget: typeof raw.calorieTarget === 'number' && raw.calorieTarget > 0 ? Math.round(raw.calorieTarget) : 2100,
    proteinTarget: typeof raw.proteinTarget === 'number' && raw.proteinTarget > 0 ? Math.round(raw.proteinTarget) : 145,
    carbsTarget: typeof raw.carbsTarget === 'number' && raw.carbsTarget > 0 ? Math.round(raw.carbsTarget) : 220,
    fatTarget: typeof raw.fatTarget === 'number' && raw.fatTarget > 0 ? Math.round(raw.fatTarget) : 70,
    waterTarget: typeof raw.waterTarget === 'number' && raw.waterTarget > 0 ? Math.round(raw.waterTarget) : 2000
  };
}

/**
 * Creates a default onboarding draft.
 */
export function createDefaultOnboardingDraft(prefs?: UserPreferences): OnboardingDraft {
  return {
    primaryObjective: null,
    ageYears: null,
    calorieOverride: null,
    weightDirection: null,
    biologicalSex: null,
    heightCm: null,
    currentWeightKg: null,
    targetWeightKg: null,
    dateOfBirth: null,
    displayName: '',
    activityLevel: null,
    profileImageRef: null,
    heightUnit: prefs?.heightUnit || 'cm',
    weightUnit: prefs?.weightUnit || 'kg'
  };
}

/**
 * Sanitizes OnboardingDraft from storage.
 * Each field is individually validated; corrupt optional fields become null.
 */
export function sanitizeOnboardingDraft(raw: any, prefs?: UserPreferences, userProfile?: UserProfile): OnboardingDraft {
  const defaults = createDefaultOnboardingDraft(prefs);
  if (!raw || typeof raw !== 'object') return defaults;

  const validRates: number[] = [-0.75, -0.50, -0.25, 0, 0.25, 0.50, 0.75];
  const validSexes = ['female', 'male', 'other', 'prefer_not_to_say'];
  const validActivities = ['sedentary', 'light', 'moderate', 'very_active', 'athlete'];
  const direction = typeof raw.weightDirection === 'number' && validRates.includes(raw.weightDirection)
    ? raw.weightDirection as WeeklyWeightRate : null;
  const legacyObjective = direction === null ? userProfile?.primaryObjective ?? objectiveFromWeightGoal(userProfile?.weightGoalType)
    : direction < 0 ? 'lose_weight' : direction > 0 ? 'build_muscle' : 'maintain_weight';
  const primaryObjective: FitnessObjective | null = FITNESS_OBJECTIVES.includes(raw.primaryObjective)
    ? raw.primaryObjective as FitnessObjective : legacyObjective;
  const age = boundedNumber(raw.ageYears, 15, 100) ?? boundedNumber(calculateAge(raw.dateOfBirth), 15, 100);
  const height = boundedNumber(raw.heightCm, 100, 250);
  const currentWeight = boundedNumber(raw.currentWeightKg, 30, 250);
  const targetWeight = boundedNumber(raw.targetWeightKg, 30, 250);
  const calorieOverride = boundedNumber(raw.calorieOverride, 800, 10000);

  return {
    primaryObjective,
    ageYears: age === null || !Number.isInteger(age) ? null : age,
    calorieOverride: calorieOverride === null || !Number.isInteger(calorieOverride) ? null : calorieOverride,
    weightDirection: direction,
    biologicalSex: raw.biologicalSex === 'prefer_not_to_say' ? 'other'
      : typeof raw.biologicalSex === 'string' && validSexes.includes(raw.biologicalSex)
        ? raw.biologicalSex as OnboardingDraft['biologicalSex'] : null,
    heightCm: height === null ? null : Math.round(height * 10) / 10,
    currentWeightKg: currentWeight === null ? null : Math.round(currentWeight * 10) / 10,
    targetWeightKg: targetWeight === null ? null : Math.round(targetWeight * 10) / 10,
    dateOfBirth: typeof raw.dateOfBirth === 'string' && raw.dateOfBirth.trim() ? raw.dateOfBirth.trim() : null,
    displayName: typeof raw.displayName === 'string' ? raw.displayName.trim() : '',
    activityLevel: raw.activityLevel === 'athlete' ? 'very_active'
      : typeof raw.activityLevel === 'string' && validActivities.includes(raw.activityLevel)
        ? raw.activityLevel as OnboardingDraft['activityLevel'] : null,
    profileImageRef: typeof raw.profileImageRef === 'string' ? raw.profileImageRef : null,
    heightUnit: raw.heightUnit === 'ft_in' ? 'ft_in' : (prefs?.heightUnit || 'cm'),
    weightUnit: raw.weightUnit === 'lb' ? 'lb' : (prefs?.weightUnit || 'kg')
  };
}

/**
 * Sanitizes OnboardingState from storage.
 *
 * Migration logic for existing users (v3→v4):
 * - If profileSetupCompleted === true → 'completed' (user explicitly set up profile)
 * - If profileSetupCompleted is false/missing but profile has data → show review flow (not_started)
 * - Fresh install → 'not_started'
 *
 * IMPORTANT: Demo/default profile data (e.g., "Alex", placeholder values) does NOT
 * automatically qualify as 'completed'. Only the explicit profileSetupCompleted marker
 * set during onboarding or profile editing confirms real user data.
 */
export function sanitizeOnboardingState(raw: any, userProfile?: UserProfile): OnboardingState {
  if (raw && typeof raw === 'object') {
    const validStatuses = ['not_started', 'in_progress', 'completed'];
    const status: OnboardingState['status'] = raw.status === 'completed' || raw.isCompleted === true ? 'completed'
      : validStatuses.includes(raw.status) ? raw.status : 'not_started';
    const hasFourSteps = raw.flowVersion === 2 || raw.flowVersion === 3;
    const savedStep = boundedNumber(raw.currentStep, raw.flowVersion === 3 ? 0 : 1, hasFourSteps ? 4 : 6);
    const oldStep = savedStep === null ? 0 : Math.floor(savedStep);
    const currentStep = status === 'completed' ? 4 : status === 'not_started' ? 0 : hasFourSteps ? oldStep
      : oldStep <= 2 ? 1 : oldStep === 3 ? 2 : oldStep === 4 ? 3 : 4;
    const completedAt = typeof raw.completedAt === 'string' ? raw.completedAt : null;
    const completionId = typeof raw.completionId === 'string' ? raw.completionId : null;
    return { status, isCompleted: status === 'completed', flowVersion: 3, currentStep, completedAt, completionId };
  }

  // Only explicit profile completion lets legacy users skip first-time setup.
  if (userProfile?.profileSetupCompleted === true) {
    return { status: 'completed', isCompleted: true, flowVersion: 3, currentStep: 4, completedAt: null, completionId: null };
  }
  return { status: 'not_started', isCompleted: false, flowVersion: 3, currentStep: 0 };
}

/**
 * Sanitizes a WeeklyProgramTemplate from persistence.
 */
export function sanitizeWeeklyProgramTemplate(raw: unknown): WeeklyProgramTemplate | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as any;
  if (typeof t.id !== 'string' || !t.id) return null;
  const name = typeof t.name === 'string' && t.name.trim() ? t.name.trim() : 'My Weekly Routine';
  const createdAt = typeof t.createdAt === 'string' ? t.createdAt : new Date().toISOString();
  const updatedAt = typeof t.updatedAt === 'string' ? t.updatedAt : new Date().toISOString();

  const days: Partial<Record<WeekdayNumber, PlannedWorkoutType>> = {};
  if (t.days && typeof t.days === 'object') {
    for (let i = 1; i <= 7; i++) {
      const d = t.days[i];
      if (d && typeof d === 'object') {
        if (d.type === 'rest') {
          days[i as WeekdayNumber] = { type: 'rest' };
        } else if (d.type === 'preset' && typeof d.presetId === 'string' && d.presetId.trim()) {
          days[i as WeekdayNumber] = { type: 'preset', presetId: d.presetId.trim() };
        }
      }
    }
  }

  return {
    id: t.id,
    name,
    days,
    createdAt,
    updatedAt
  };
}

/**
 * Sanitizes the ScheduledWorkout map from persistence.
 */
export function sanitizeScheduledWorkoutsMap(raw: unknown): Record<string, ScheduledWorkout> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, ScheduledWorkout> = {};

  for (const [dateKey, item] of Object.entries(raw)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    if (!item || typeof item !== 'object') continue;

    const i = item as any;
    let workout: PlannedWorkoutType | null = null;
    if (i.workout && typeof i.workout === 'object') {
      if (i.workout.type === 'rest') {
        workout = { type: 'rest' };
      } else if (i.workout.type === 'preset' && typeof i.workout.presetId === 'string' && i.workout.presetId.trim()) {
        workout = { type: 'preset', presetId: i.workout.presetId.trim() };
      }
    }

    if (workout) {
      result[dateKey] = {
        dateKey,
        workout,
        source: i.source === 'manual_override' ? 'manual_override' : 'weekly_repeat',
        templateId: typeof i.templateId === 'string' ? i.templateId : undefined,
        notes: typeof i.notes === 'string' ? i.notes : undefined
      };
    }
  }

  return result;
}

/**
 * Loads all persisted app data, performing migrations and item sanitization.
 */
export function loadPersistedAppData(_initialDefaultMeals: MealItem[] = []): PersistedAppData {
  try {
    if (typeof privateStorage === 'undefined') {
      return {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        customFoods: [],
        recentFoods: [],
        meals: [],
        waterByDate: {},
        burnedByDate: {},
        userProfile: { displayName: '' },
        userPreferences: sanitizeUserPreferences(null),
        weightHistory: [],
        eatingSchedule: sanitizeEatingSchedule(null),
        nutritionGoals: sanitizeNutritionGoals(null),
        phasicTools: sanitizePhasicTools(null),
        onboardingState: { status: 'not_started', isCompleted: false, flowVersion: 3, currentStep: 0 },
        onboardingDraft: createDefaultOnboardingDraft(sanitizeUserPreferences(null))
      };
    }

    const raw = privateStorage.getItem(APP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const customFoods: FoodDefinition[] = Array.isArray(parsed.customFoods)
          ? parsed.customFoods.map(sanitizeCustomFood).filter((f: any): f is FoodDefinition => f !== null)
          : [];

        const recentFoods: RecentFoodEntry[] = Array.isArray(parsed.recentFoods)
          ? parsed.recentFoods.map(sanitizeRecentFood).filter((r: any): r is RecentFoodEntry => r !== null)
          : [];

        const meals: MealItem[] = Array.isArray(parsed.meals)
          ? parsed.meals
              .map(migrateLegacyMealItem)
              .filter((m: any): m is MealItem => m !== null && !DEMO_MEAL_IDS.has(m.id))
          : [];

        const userProfile = sanitizeUserProfile(parsed.userProfile);
        const userPreferences = sanitizeUserPreferences(parsed.userPreferences ?? {});
        const weightHistory: WeightEntry[] = Array.isArray(parsed.weightHistory)
          ? parsed.weightHistory.map(sanitizeWeightEntry).filter((w: any): w is WeightEntry => w !== null)
          : [];
        const eatingSchedule = sanitizeEatingSchedule(parsed.eatingSchedule);
        const nutritionGoals = sanitizeNutritionGoals(parsed.nutritionGoals);
        const trainingPlaces = sanitizeTrainingPlaces(parsed.trainingPlaces);

        // Migrate workout history from separate key if present
        let workoutHistory: WorkoutHistoryEntry[] | undefined = Array.isArray(parsed.workoutHistory) ? parsed.workoutHistory : undefined;
        if (!workoutHistory) {
          try {
            const rawWorkouts = privateStorage.getItem('nutriai_workout_history');
            if (rawWorkouts) {
              const parsedWorkouts = JSON.parse(rawWorkouts);
              if (Array.isArray(parsedWorkouts)) {
                workoutHistory = parsedWorkouts;
              }
            }
          } catch {}
        }

        return {
          schemaVersion: CURRENT_SCHEMA_VERSION,
          customFoods,
          recentFoods,
          meals,
          waterByDate: sanitizeDailyNumberMap(parsed.waterByDate),
          burnedByDate: sanitizeDailyNumberMap(parsed.burnedByDate),
          dayContextByDate: sanitizeDayContextMap(parsed.dayContextByDate),
          weeklyFocusByWeekStart: sanitizeWeeklyFocusMap(parsed.weeklyFocusByWeekStart),
          userProfile,
          userPreferences,
          weightHistory,
          eatingSchedule,
          nutritionGoals,
          phasicTools: sanitizePhasicTools(parsed.phasicTools),
          workoutHistory,
          onboardingState: sanitizeOnboardingState(parsed.onboardingState, userProfile),
          onboardingDraft: sanitizeOnboardingDraft(parsed.onboardingDraft, userPreferences, userProfile),
          weeklyFitnessTemplate: sanitizeWeeklyProgramTemplate(parsed.weeklyFitnessTemplate),
          scheduledWorkouts: sanitizeScheduledWorkoutsMap(parsed.scheduledWorkouts),
          trainingPlaces,
          activeTrainingPlaceId: sanitizeActiveTrainingPlaceId(parsed.activeTrainingPlaceId, trainingPlaces),
          mealPrepBatches: sanitizeMealPrepBatches(parsed.mealPrepBatches),
          sharedTableDraft: sanitizeSharedTableDraft(parsed.sharedTableDraft),
          mealCheckIns: sanitizeMealCheckIns(parsed.mealCheckIns),
          dismissedCheckInMealIds: sanitizeDismissedCheckIns(parsed.dismissedCheckInMealIds),
          fillMyDayDismissedOn: isDateKey(parsed.fillMyDayDismissedOn) ? parsed.fillMyDayDismissedOn : null
        };
      }
    }

    // Fallback: Check for legacy meals key
    const rawLegacy = privateStorage.getItem(LEGACY_MEALS_KEY);
    let legacyMeals: MealItem[] = [];
    if (rawLegacy) {
      try {
        const parsedLegacy = JSON.parse(rawLegacy);
        if (Array.isArray(parsedLegacy)) {
          legacyMeals = parsedLegacy.map(migrateLegacyMealItem).filter((m): m is MealItem => m !== null);
        }
      } catch {}
    }

    const finalMeals = legacyMeals.filter(meal => !DEMO_MEAL_IDS.has(meal.id));

    const initialData: PersistedAppData = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      customFoods: [],
      recentFoods: [],
      meals: finalMeals,
      waterByDate: {},
      burnedByDate: {},
      userProfile: { displayName: '' },
      userPreferences: sanitizeUserPreferences(null),
      weightHistory: [],
      eatingSchedule: sanitizeEatingSchedule(null),
      nutritionGoals: sanitizeNutritionGoals(null),
      phasicTools: sanitizePhasicTools(null),
      onboardingState: { status: 'not_started', isCompleted: false, flowVersion: 3, currentStep: 0 },
      onboardingDraft: createDefaultOnboardingDraft(sanitizeUserPreferences(null)),
      weeklyFitnessTemplate: null,
      scheduledWorkouts: {}
    };

    savePersistedAppData(initialData);
    return initialData;

  } catch {
    console.warn('App data could not be loaded.');
    return {
      loadFailed: true,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      customFoods: [],
      recentFoods: [],
      meals: [],
      waterByDate: {},
      burnedByDate: {},
      userProfile: { displayName: '' },
      userPreferences: sanitizeUserPreferences(null),
      weightHistory: [],
      eatingSchedule: sanitizeEatingSchedule(null),
      nutritionGoals: sanitizeNutritionGoals(null),
      phasicTools: sanitizePhasicTools(null),
      onboardingState: { status: 'not_started', isCompleted: false, flowVersion: 3, currentStep: 0 },
      onboardingDraft: createDefaultOnboardingDraft(sanitizeUserPreferences(null)),
      weeklyFitnessTemplate: null,
      scheduledWorkouts: {}
    };
  }
}

/**
 * Saves persisted app data safely to privateStorage.
 */
export function savePersistedAppData(data: PersistedAppData): boolean {
  try {
    if (typeof privateStorage === 'undefined') return false;
    privateStorage.setItem(APP_STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    console.warn('Private app data could not be saved.');
    return false;
  }
}

/**
 * Granularly deletes specific NutriAI data without clearing other application storage.
 */
export function deleteNutriAILocalData(target: 'meals' | 'workouts' | 'weights' | 'all'): void {
  try {
    if (typeof privateStorage === 'undefined') return;

    if (target === 'all') {
      privateStorage.removeItem(APP_STORAGE_KEY);
      privateStorage.removeItem(LEGACY_MEALS_KEY);
      privateStorage.removeItem('nutriai_workout_history');
      privateStorage.removeItem(WORKOUT_DRAFT_KEY);
      privateStorage.removeItem('nutriai_recent_food_searches');
      privateStorage.removeItem('nutriai_insight_range');
      privateStorage.removeItem('nutriai_dashboard_layout');
      privateStorage.removeItem('nutriai_feedback_draft');
      for (const name of DEVICE_ONLY_KEYS) privateStorage.removeItem(name);
      // Note: IndexedDB profile image deletion is handled by the caller (Store)
      return;
    }

    const raw = privateStorage.getItem(APP_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;

    if (target === 'meals') {
      parsed.meals = [];
      parsed.recentFoods = [];
      parsed.mealPrepBatches = [];
      parsed.sharedTableDraft = null;
      parsed.mealCheckIns = {};
      parsed.dismissedCheckInMealIds = [];
      privateStorage.setItem(APP_STORAGE_KEY, JSON.stringify(parsed));
      privateStorage.removeItem(LEGACY_MEALS_KEY);
      privateStorage.removeItem('nutriai_recent_food_searches');
    } else if (target === 'workouts') {
      parsed.workoutHistory = [];
      parsed.scheduledWorkouts = {};
      parsed.weeklyFitnessTemplate = null;
      privateStorage.setItem(APP_STORAGE_KEY, JSON.stringify(parsed));
      privateStorage.removeItem('nutriai_workout_history');
    } else if (target === 'weights') {
      parsed.weightHistory = [];
      privateStorage.setItem(APP_STORAGE_KEY, JSON.stringify(parsed));
    }
  } catch {
    console.warn('Private app data could not be deleted.');
  }
}
