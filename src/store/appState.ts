import { canEditMeal, createMealEditDraft, editLoggedMeal, EDITABLE_MEAL_NUTRIENTS, foodForMealEdit, previewMealEdit } from '../utils/mealEdit.ts';
import { applyLook } from '../utils/look.ts';
import { calculateProfileTargets, type ProfileTargetIssue } from '../utils/profileTargets.ts';
import { MAX_MEAL_PREP_BATCHES, MAX_MEAL_PREP_NAME, buildMealPrepBatch, sanitizeMealPrepBatches, type MealPrepBatchInput } from '../services/mealPrepBatches.ts';
import { boxNutrition, nextOpenBox, validateShares } from '../utils/mealPrep.ts';
import { MAX_DISH_NAME, myShare, shareFraction, shareLabel, shortShare, validateDraft } from '../utils/sharedTable.ts';
import { MAX_AMOUNT_LABEL, MAX_SHARED_DISHES, cleanSharedDish, clampPeople, sanitizeSharedTableDraft } from '../services/sharedTableDraft.ts';
import { amountOf, knowsFood, matchParsedItem, parseMealSentence, toMealDraft, type SentenceItem } from '../utils/mealSentence.ts';
import type { SharedDish, SharedDishSheet, SharedTableDraft, TypeMealRow } from '../types/index.ts';
import { MAX_DISMISSED_CHECK_INS, sanitizeDismissedCheckIns, sanitizeMealCheckIns } from '../services/mealCheckInStorage.ts';
import { MealPhotoDrafts, photoErrorText, type PhotoSlot } from '../services/mealPhotoDrafts.ts';
import type { PreparedMealPhoto } from '../services/mealPhotoImage.ts';
import { collectUnused, deleteAllMealPhotos, deleteFullPhotos, expireFullPhotos, PHOTO_STORAGE_FAILED, savePhoto, storeMealPhoto } from '../services/mealPhotoStore.ts';
import { rememberOffProducts } from '../services/streamlitFoodAnalysis.ts';
import { FoodPickerSearch } from '../services/foodPickerSearch.ts';
import { PackagedProductSearch } from '../services/packagedProductSearch.ts';
import { offProductIds } from '../utils/offProductIds.ts';
import { loadProductPhoto } from '../services/productPhoto.ts';
import { pendingCheckIn } from '../utils/mealCheckIn.ts';
import { getFatGauge } from '../services/phasicRecompService.ts';
import { findRepeatableSets, toRepeatDraft, type RepeatSet } from '../utils/repeatMeals.ts';
import { roomLeft, suggestFill, type FillRoom, type FillSuggestion } from '../utils/fillMyDay.ts';
import { THAI_SINGLE_DISH_CATALOG } from '../data/thaiFoodCatalog.ts';
import { mergeWidgetOrder, sanitizeDayContextMap, withDayContext } from '../services/dayContext.ts';
import { sanitizeWeeklyFocusMap, withWeeklyFocus } from '../services/weeklyFocus.ts';
import { MAX_TRAINING_PLACES, activeTrainingPlace, sanitizeActiveTrainingPlaceId, sanitizeTrainingPlaces } from '../services/trainingPlaces.ts';
import { WORKOUT_DRAFT_KEY, WORKOUT_DRAFT_VERSION, sanitizeWorkoutDraft } from '../services/workoutDraft.ts';
import { FOCUS_LABELS, findDraftSwap, recommendWorkout } from '../utils/trainingRecommendation.ts';
import { catalogExerciseById, tracksWeight } from '../data/exerciseCatalog.ts';
import { foodLabel, mealLabel } from '../i18n/foodLabels.ts';
import { getMealMicronutrientsForDisplay, getMealNutrientForDisplay } from '../utils/mealNutritionDisplay.ts';
import { tr, getLanguage, hasLanguageChoice, setLanguage, getLocale } from '../i18n/index.ts';
import { privateStorage, flushPrivateStorage, retryPrivateStorage, isVaultUnlocked } from '../services/privateStorage.ts';
import type { 
  AppState, 
  ActiveWorkoutSessionState,
  MealItem, 
  EditableMealNutrient,
  ScannedFood, 
  FoodScanState,
  FoodScanReview,
  ChatMessage, 
  ActiveScreen, 
  WorkoutExercise, 
  ExerciseSet,
  WorkoutHistoryEntry,
  WorkoutDraft,
  CompletedExercise,
  PersonalRecord,
  ExerciseHistoryOccurrence,
  FitnessSubView,
  CatalogFoodItem,
  MealType,
  ActiveNutrientModalSource,
  MicronutrientProfile,
  NutrientValue,
  MeasurementDimension,
  FoodDefinition,
  DishVariantDraft,
  FormScanSlot,
  FormScanFill,
  MealPrepIngredient,
  FoodScanItem,
  FoodUnit,
  LoggedFoodPortion,
  RecentFoodEntry, 
  NutritionValues,
  CustomFoodDraft,
  FoodPortionOption,
  UserProfile,
  WeightGoalDraft,
  SpecialProgramToolId,
  UserPreferences,
  WeightEntry,
  EatingSchedule,
  NutritionGoals,
  PhasicCycle,
  HiddenFatEstimateCounts,
  ProfileSubpage,
  ProfileConfirmModalState,
  ThemePreference,
  WeightUnit,
  ActivityLevel,
  OnboardingDraft,
  FitnessObjective,
  FitnessPlannerMode,
  WeeklyProgramTemplate,
  PlannedWorkoutType,
  WeekdayNumber
} from '../types/index.ts';
import type { DashboardWidgetId, DayContextId, WeeklyFocusId } from '../types/index.ts';
import type { EquipmentId, RecommendationFocus, TrainingPlace, TrainingPlaceKind } from '../types/index.ts';
import type { MealPrepBatch, MealPrepDraft } from '../types/index.ts';
import type { EnergyLevel, FullnessLevel } from '../types/index.ts';
import { expandWeeklyTemplateToMonth, expandWeeklyTemplateToWeek, resetFitnessPlannerState } from '../utils/fitnessPlannerCalculations.ts';
import { FOOD_CATEGORIES } from '../data/foodCategories';
import { 
  getTodayKey, 
  mealTypeForTime, 
  addDays,
  formatLocalDateKey, 
  parseLocalDateKey, 
  getStartOfWeek, 
  addWeeks 
} from '../utils/dateUtils';
import { WORKOUT_PRESETS, createWorkoutExercisesFromPreset } from '../data/workoutPresets';
import { scaleMicronutrientProfile } from '../utils/nutrientCalculations';
import { LOCAL_FOOD_CATALOG } from '../data/foodCatalog';
import { BUILT_IN_FOOD_DEFINITIONS, findBuiltInFood } from '../data/foodDefinitions';
import { ThaiFoodService } from '../services/thaiFoodService';
import { searchFoodDefinitions } from '../utils/foodSearch.ts';
import { ProgressiveOverloadService } from '../services/progressiveOverloadService';
import { 
  calculatePortionMultiplier, 
  scaleNutritionForPortion, 
  formatPortionLabel,
  resolvePortionToBaseAmount 
} from '../utils/portionCalculations';
import {
  areMacrosCompleteAndValid,
  calculateCaloriesFromMacros,
  checkCalorieConsistency
} from '../utils/calorieCalculations';
import { 
  loadPersistedAppData, 
  savePersistedAppData, 
  CURRENT_SCHEMA_VERSION,
  deleteNutriAILocalData,
  sanitizeUserPreferences,
  sanitizeEatingSchedule,
  sanitizeNutritionGoals,
  sanitizePhasicTools,
  sanitizePhasicCycle,
  sanitizeHiddenFatEstimate,
  createDefaultOnboardingDraft
} from '../services/storagePersistence';
import { lbToKg } from '../utils/unitConversions';
import { loadProfileImageBlob, deleteProfileImageDB } from '../utils/profileImageStorage';
import { clampNonNegative, safeFiniteNumber, formatDisplayNumber } from '../utils/safeNumbers';
import { createWeightGoalDraft, isSpecialProgramUnlocked } from '../utils/dietPrograms';
import { SPECIAL_PROGRAM_ACTIONS } from '../components/BottomSheets/specialProgramActions';
import { calculateAge } from '../utils/goalCalculations';
import { estimateHiddenFat, getPhaseCycleProgress } from '../services/phasicRecompService';
import { getOnboardingTargets, validateOnboardingDraft } from '../utils/onboardingGoals';
import { buildVariantFood, canHaveVariant, cleanPercent, cleanPicks, MAX_VARIANT_NAME } from '../utils/mealVariant.ts';
import { fillFields, formNutrition, isStillScanned, scanFill } from '../services/formScan.ts';
import { isFormScanOpen } from '../utils/foodScanQueue.ts';
import { buildScanMealAnalysis, clampScanDate, createScanReview, resolveCookingFatDraft, reviewedNutrition, sanitizeScanMealAnalysis, validateScanReview } from '../services/foodScanService.ts';

const SCAN_NOT_FINISHED = 'The scan is not finished. Wait for it, or cancel it first.';
const FOOD_SCREENS = new Set<ActiveScreen>(['foodSearch', 'quickLog', 'mealPrep', 'sharedTable', 'scanner', 'foodResult', 'typeMeal']);
const RETURNABLE_NON_FOOD_SCREENS = new Set<ActiveScreen>(['dashboard', 'diary', 'fitness', 'coach', 'profile', 'insights']);

/** What saving a goal or activity level did to the daily targets. */
export type TargetUpdate =
  | { status: 'updated'; previous: NutritionGoals; next: NutritionGoals; maintenance: number; adjustment: number }
  | { status: 'unchanged' | ProfileTargetIssue };

const today = getTodayKey();
const WORKOUT_HISTORY_STORAGE_KEY = 'nutriai_workout_history';
const RECENT_SEARCHES_STORAGE_KEY = 'nutriai_recent_food_searches';
const INSIGHT_RANGE_STORAGE_KEY = 'nutriai_insight_range';
const DASHBOARD_LAYOUT_STORAGE_KEY = 'nutriai_dashboard_layout';
const DEFAULT_DASHBOARD_WIDGET_ORDER: DashboardWidgetId[] = ['energy', 'dayContext', 'macros', 'hydration', 'coach', 'meals'];

function loadDashboardWidgetLayout(): { order: DashboardWidgetId[]; hidden: DashboardWidgetId[] } {
  try {
    const raw = privateStorage.getItem(DASHBOARD_LAYOUT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const valid = new Set<DashboardWidgetId>(DEFAULT_DASHBOARD_WIDGET_ORDER);
      const order = mergeWidgetOrder(parsed.order, DEFAULT_DASHBOARD_WIDGET_ORDER);
      const hidden: DashboardWidgetId[] = Array.isArray(parsed.hidden)
        ? [...new Set<DashboardWidgetId>((parsed.hidden as unknown[]).filter((id: unknown): id is DashboardWidgetId => typeof id === 'string' && valid.has(id as DashboardWidgetId)))]
        : [];
      return { order, hidden };
    }
  } catch {}
  return { order: [...DEFAULT_DASHBOARD_WIDGET_ORDER], hidden: [] };
}

function loadRecentFoodSearches(): string[] {
  try {
    const raw = privateStorage.getItem(RECENT_SEARCHES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed.slice(0, 10);
    }
  } catch {}
  return [];
}

function loadSavedInsightRange(): 7 | 30 | 90 {
  try {
    const raw = privateStorage.getItem(INSIGHT_RANGE_STORAGE_KEY);
    if (raw === '7' || raw === '30' || raw === '90') {
      return parseInt(raw, 10) as 7 | 30 | 90;
    }
  } catch {}
  return 7;
}

function getDefaultWorkoutHistory(): WorkoutHistoryEntry[] {
  // A fresh account must not receive sample activity as real user history.
  return [];
  /*
  const d1 = new Date();
  d1.setDate(d1.getDate() - 2);
  const d1Str = d1.toISOString();

  const d2 = new Date();
  d2.setDate(d2.getDate() - 1);
  const d2Str = d2.toISOString();

  return [
    {
      id: 'history-push-yesterday',
      name: 'Push Day Hypertrophy',
      workoutType: 'Push Day',
      status: 'completed',
      startedAt: d2Str,
      finishedAt: new Date(d2.getTime() + 52 * 60 * 1000).toISOString(),
      durationSeconds: 3120, // 52 min
      completedSetCount: 17,
      totalVolume: 5120,
      estimatedCalories: 310,
      exercises: [
        {
          exerciseId: 'push-bench',
          exerciseName: 'Barbell Bench Press',
          muscleGroups: 'Chest & Triceps',
          sets: [
            { setNumber: 1, weightKg: 85, reps: 8, completed: true, restSeconds: 90 },
            { setNumber: 2, weightKg: 95, reps: 8, completed: true, restSeconds: 90 },
            { setNumber: 3, weightKg: 100, reps: 6, completed: true, restSeconds: 90 },
            { setNumber: 4, weightKg: 105, reps: 5, completed: true, restSeconds: 90, isPersonalRecord: true }
          ]
        },
        {
          exerciseId: 'push-incline',
          exerciseName: 'Incline Dumbbell Press',
          muscleGroups: 'Upper Chest',
          sets: [
            { setNumber: 1, weightKg: 28, reps: 10, completed: true, restSeconds: 75 },
            { setNumber: 2, weightKg: 30, reps: 10, completed: true, restSeconds: 75 },
            { setNumber: 3, weightKg: 32, reps: 8, completed: true, restSeconds: 75 }
          ]
        },
        {
          exerciseId: 'push-ohp',
          exerciseName: 'Overhead Press',
          muscleGroups: 'Shoulders',
          sets: [
            { setNumber: 1, weightKg: 50, reps: 8, completed: true, restSeconds: 75 },
            { setNumber: 2, weightKg: 55, reps: 8, completed: true, restSeconds: 75 },
            { setNumber: 3, weightKg: 55, reps: 7, completed: true, restSeconds: 75 }
          ]
        },
        {
          exerciseId: 'push-latraise',
          exerciseName: 'Lateral Raise',
          muscleGroups: 'Lateral Deltoids',
          sets: [
            { setNumber: 1, weightKg: 12, reps: 12, completed: true, restSeconds: 60 },
            { setNumber: 2, weightKg: 14, reps: 12, completed: true, restSeconds: 60 },
            { setNumber: 3, weightKg: 14, reps: 10, completed: true, restSeconds: 60 }
          ]
        },
        {
          exerciseId: 'push-triceps',
          exerciseName: 'Triceps Pushdown',
          muscleGroups: 'Triceps',
          sets: [
            { setNumber: 1, weightKg: 30, reps: 12, completed: true, restSeconds: 60 },
            { setNumber: 2, weightKg: 35, reps: 12, completed: true, restSeconds: 60 },
            { setNumber: 3, weightKg: 35, reps: 11, completed: true, restSeconds: 60 },
            { setNumber: 4, weightKg: 40, reps: 10, completed: true, restSeconds: 60 }
          ]
        }
      ]
    },
    {
      id: 'history-leg-baseline',
      name: 'Leg Day Strength',
      workoutType: 'Leg Day',
      status: 'completed',
      startedAt: d1Str,
      finishedAt: new Date(d1.getTime() + 55 * 60 * 1000).toISOString(),
      durationSeconds: 3300, // 55 min
      completedSetCount: 16,
      totalVolume: 6250,
      estimatedCalories: 345,
      exercises: [
        {
          exerciseId: 'leg-squat',
          exerciseName: 'Barbell Squat',
          muscleGroups: 'Quads & Glutes',
          sets: [
            { setNumber: 1, weightKg: 100, reps: 8, completed: true, restSeconds: 90 },
            { setNumber: 2, weightKg: 115, reps: 8, completed: true, restSeconds: 90 },
            { setNumber: 3, weightKg: 120, reps: 6, completed: true, restSeconds: 90 },
            { setNumber: 4, weightKg: 125, reps: 5, completed: true, restSeconds: 90, isPersonalRecord: true }
          ]
        },
        {
          exerciseId: 'leg-rdl',
          exerciseName: 'Romanian Deadlift',
          muscleGroups: 'Hamstrings & Glutes',
          sets: [
            { setNumber: 1, weightKg: 90, reps: 10, completed: true, restSeconds: 90 },
            { setNumber: 2, weightKg: 100, reps: 10, completed: true, restSeconds: 90 },
            { setNumber: 3, weightKg: 100, reps: 8, completed: true, restSeconds: 90 }
          ]
        },
        {
          exerciseId: 'leg-press',
          exerciseName: 'Leg Press',
          muscleGroups: 'Quads',
          sets: [
            { setNumber: 1, weightKg: 180, reps: 12, completed: true, restSeconds: 75 },
            { setNumber: 2, weightKg: 200, reps: 12, completed: true, restSeconds: 75 },
            { setNumber: 3, weightKg: 220, reps: 10, completed: true, restSeconds: 75 }
          ]
        },
        {
          exerciseId: 'leg-curl',
          exerciseName: 'Leg Curl',
          muscleGroups: 'Hamstrings',
          sets: [
            { setNumber: 1, weightKg: 45, reps: 12, completed: true, restSeconds: 60 },
            { setNumber: 2, weightKg: 50, reps: 12, completed: true, restSeconds: 60 },
            { setNumber: 3, weightKg: 50, reps: 10, completed: true, restSeconds: 60 }
          ]
        },
        {
          exerciseId: 'leg-calf',
          exerciseName: 'Standing Calf Raise',
          muscleGroups: 'Calves',
          sets: [
            { setNumber: 1, weightKg: 60, reps: 15, completed: true, restSeconds: 45 },
            { setNumber: 2, weightKg: 70, reps: 15, completed: true, restSeconds: 45 },
            { setNumber: 3, weightKg: 70, reps: 14, completed: true, restSeconds: 45 }
          ]
        }
      ]
    }
  ];
  */
}

/** The workout to ask about after unlocking. What cannot be read, or is in the history by now, leaves with the next save. */
function loadUnfinishedWorkout(history: WorkoutHistoryEntry[]): WorkoutDraft | null {
  try {
    const raw = privateStorage.getItem(WORKOUT_DRAFT_KEY);
    if (raw === null) return null;
    let draft: WorkoutDraft | null = null;
    try { draft = sanitizeWorkoutDraft(JSON.parse(raw)); } catch { /* Not JSON. */ }
    if (draft && !history.some(entry => entry.id === draft.summary?.id)) return draft;
    privateStorage.setUnsaved(WORKOUT_DRAFT_KEY, null);
  } catch { /* The app opens without it. */ }
  return null;
}

/** Null when there is too little to go by. Saving and loading share the rule, so that a delete only takes away what was added. */
function estimateWorkoutCalories(completedSets: number, totalVolume: number, durationSeconds: number): number | null {
  return completedSets > 0 && totalVolume > 0 && durationSeconds >= 30
    ? Math.round((durationSeconds / 60) * 5.5 + totalVolume * 0.02)
    : null;
}

function loadSavedWorkoutHistory(): WorkoutHistoryEntry[] {
  try {
    const raw = privateStorage.getItem(WORKOUT_HISTORY_STORAGE_KEY);
  if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      // Migrate or clean up entries
      return parsed.filter((entry: any) => !['history-push-yesterday', 'history-leg-baseline'].includes(entry?.id)).map((entry: any) => {
        const completedCount = entry.completedSetCount ?? (entry.totalSetsCompleted || 0);
        const volume = clampNonNegative(safeFiniteNumber(entry.totalVolume ?? entry.totalVolumeKg));
        const dur = clampNonNegative(safeFiniteNumber(entry.durationSeconds));
        const status = entry.status || (completedCount > 0 ? 'completed' : 'incomplete');
        const estimate = estimateWorkoutCalories(completedCount, volume, dur);
        
        return {
          id: entry.id || `workout-${Date.now()}`,
          name: entry.name || entry.title || 'Workout Session',
          workoutType: entry.workoutType || 'Strength',
          status,
          startedAt: entry.startedAt || new Date().toISOString(),
          finishedAt: entry.finishedAt || entry.startedAt || new Date().toISOString(),
          durationSeconds: dur,
          exercises: Array.isArray(entry.exercises) ? entry.exercises : (entry.exerciseLogs || []).map((l: any, idx: number) => ({
            exerciseId: `ex-${idx}`,
            exerciseName: l.name || 'Exercise',
            muscleGroups: l.muscleGroup || 'Full Body',
            sets: Array.isArray(l.sets) ? l.sets.map((s: any) => ({
              setNumber: s.setNumber || 1,
              weightKg: clampNonNegative(safeFiniteNumber(s.weightKg)),
              reps: Math.floor(clampNonNegative(safeFiniteNumber(s.actualReps ?? s.reps))),
              completed: !!s.completed,
              restSeconds: s.restSeconds || 60,
              isPersonalRecord: !!s.isPersonalRecord
            })) : []
          })),
          completedSetCount: completedCount,
          totalVolume: volume,
          // Null was saved for a workout that added no calories; only an old entry has no answer at all.
          estimatedCalories: estimate === null || entry.estimatedCalories === undefined ? estimate : entry.estimatedCalories,
          // The day that got the calories, when it is not the day of the workout.
          ...(/^\d{4}-\d{2}-\d{2}$/.test(entry.scheduledDate) ? { scheduledDate: entry.scheduledDate } : {})
        };
      });
    }
    return getDefaultWorkoutHistory();
  } catch {
  return [];
}
}

const INITIAL_MEALS: MealItem[] = [];

const INITIAL_CHAT: ChatMessage[] = [];

export function createEmptyCustomFoodDraft(): CustomFoodDraft {
  return {
    name: '',
    brand: '',
    category: '',
    barcode: '',
    basisType: 'per_100g',
    basisAmount: 100,
    basisUnit: 'g',
    servingDescription: '',
    servingQuantity: 1,
    servingUnit: 'serving',
    servingEquivalentAmount: null,
    servingEquivalentUnit: 'g',
    calories: null,
    protein: null,
    carbs: null,
    fat: null,
    fiber: null,
    sugar: null,
    sodium: null,
    calorieSource: 'manual',
    caloriesSyncedWithMacros: false,
    calorieWarningAcknowledged: false,
    vitaminC: null,
    vitaminD: null,
    calcium: null,
    iron: null,
    potassium: null,
    magnesium: null,
    isMicronutrientsExpanded: false,
    portionOptions: []
  };
}

export function getUnitDimension(unit: FoodUnit): MeasurementDimension {
  if (unit === 'g' || unit === 'kg' || unit === 'oz' || unit === 'lb') return 'mass';
  if (unit === 'ml' || unit === 'l') return 'volume';
  if (unit === 'serving') return 'serving';
  return 'count';
}

export function foodDefinitionToDraft(food: FoodDefinition): CustomFoodDraft {
  const isPerServing = food.nutritionBasis.unit === 'serving';
  const isPer100ml = food.nutritionBasis.unit === 'ml';
  const basisType = isPerServing ? 'per_serving' : (isPer100ml ? 'per_100ml' : 'per_100g');

  const matchedCat = FOOD_CATEGORIES.find(
    c => c.value === food.category || c.label.toLowerCase() === (food.category || '').toLowerCase()
  );
  const categoryKey = matchedCat ? matchedCat.value : (food.category || 'other');

  const micros = food.nutrition.micronutrients;
  const findNutrientAmount = (key: string): number | null => {
    if (!micros) return null;
    const all = [...(micros.vitamins || []), ...(micros.minerals || []), ...(micros.otherNutrients || [])];
    const found = all.find(n => n.key === key);
    return found && found.amount !== null && found.amount !== undefined ? found.amount : null;
  };

  const vitaminC = findNutrientAmount('vitamin_c');
  const vitaminD = findNutrientAmount('vitamin_d');
  const calcium = findNutrientAmount('calcium');
  const iron = findNutrientAmount('iron');
  const potassium = findNutrientAmount('potassium');
  const magnesium = findNutrientAmount('magnesium');

  const hasMicros = [vitaminC, vitaminD, calcium, iron, potassium, magnesium].some(v => v !== null);
  const rawCalorieSource = food.calorieSource || food.nutrition.calorieSource;
  const calorieSource = rawCalorieSource || 'manual';

  return {
    name: food.name || '',
    brand: food.brand || '',
    category: categoryKey,
    barcode: food.barcode || '',
    basisType,
    basisAmount: food.nutritionBasis.amount || (isPerServing ? 1 : 100),
    basisUnit: food.nutritionBasis.unit || 'g',
    servingDescription: food.nutritionBasis.servingDescription || '',
    servingQuantity: isPerServing ? (food.nutritionBasis.amount || 1) : 1,
    servingUnit: 'serving',
    servingEquivalentAmount: null,
    servingEquivalentUnit: 'g',
    calories: food.nutrition.calories ?? null,
    protein: food.nutrition.protein ?? null,
    carbs: food.nutrition.carbs ?? null,
    fat: food.nutrition.fat ?? null,
    fiber: food.nutrition.fiber ?? null,
    sugar: food.nutrition.sugar ?? null,
    sodium: food.nutrition.sodium ?? null,
    calorieSource,
    caloriesSyncedWithMacros: calorieSource === 'calculated_from_macros',
    calorieWarningAcknowledged: false,
    vitaminC,
    vitaminD,
    calcium,
    iron,
    potassium,
    magnesium,
    isMicronutrientsExpanded: hasMicros,
    portionOptions: food.portionOptions ? JSON.parse(JSON.stringify(food.portionOptions)) : []
  };
}

class Store {
  private state: AppState;
  private disposed = false;
  private lastDeviceDateKey = getTodayKey();
  private listeners: Set<() => void> = new Set();
  private workoutTimerInterval: ReturnType<typeof setInterval> | null = null;
  private workoutTimerLastTick: number | null = null;
  private workoutTimerListeners = new Set<(workout: ActiveWorkoutSessionState) => void>();
  private sharedTableLogging = false;
  private externalFoodSearchController: AbortController | null = null;
  private foodSearchListeners = new Set<() => void>();
  /** Results from our server's copy of Open Food Facts, for the food search screen only. */
  /** Packaged products for the search in New batch and Add a dish. */
  public readonly foodPicker = new FoodPickerSearch(() => {
    if (this.disposed) return;
    this.adoptPortions(this.foodPicker.foods);
    this.foodPickerListeners.forEach(listener => listener());
  });
  private foodPickerListeners = new Set<() => void>();
  public subscribeFoodPicker(listener: () => void): void { this.foodPickerListeners.add(listener); }
  /** The form on the screen that food is added to, and what its search field says. */
  public openFoodForm(): { form: 'mealPrep' | 'sharedDish'; query: string } | null {
    const { mealPrepDraft, sharedDishSheet } = this.state;
    return mealPrepDraft ? { form: 'mealPrep', query: mealPrepDraft.query } : sharedDishSheet ? { form: 'sharedDish', query: sharedDishSheet.query } : null;
  }
  public readonly packagedProducts = new PackagedProductSearch(() => {
    this.adoptPortions(this.packagedProducts.foods);
    this.foodSearchListeners.forEach(listener => listener());
  });
  /** What the vault's draft holds, so that only a changed set or exercise is saved again. Empty: there is none, or it waits for an answer. */
  private savedWorkoutDraft = '';
  private isLocking = false;
  private automaticSetAdjustments = new Map<string, {
    nextSetIndex: number;
    previous: Pick<ExerciseSet, 'weightKg' | 'targetReps' | 'actualReps' | 'isUserEdited'>;
    applied: Pick<ExerciseSet, 'weightKg' | 'targetReps' | 'actualReps'>;
  }>();

  dispose() {
    if (this.checkInTimer !== null) clearTimeout(this.checkInTimer);
    this.disposed = true;
    clearInterval(this.photoTimer); this.photoDrafts.clear();
    this.externalFoodSearchController?.abort();
    this.externalFoodSearchController = null;
    this.packagedProducts.reset(); this.foodPicker.reset();
    this.listeners.clear(); this.foodSearchListeners.clear(); this.workoutTimerListeners.clear();
    this.stopWorkoutTimers(); this.setProfileImageUrl(null); this.state = null!;
  }

  constructor() {
    const persisted = loadPersistedAppData(INITIAL_MEALS);
    this.diaryLoaded = !persisted.loadFailed;
    const dashboardLayout = loadDashboardWidgetLayout();
    const trainingPlaces = sanitizeTrainingPlaces(persisted.trainingPlaces);
    const workoutHistory = loadSavedWorkoutHistory();

    this.state = {
      currentScreen: 'dashboard',
      foodReturnScreen: null,
      theme: 'light',
      streakDays: 0,
      selectedDate: today,
      waterTarget: 8,
      calorieTarget: 2100,
      waterByDate: persisted.waterByDate || {},
      burnedByDate: persisted.burnedByDate || {},
      dayContextByDate: sanitizeDayContextMap(persisted.dayContextByDate),
      weeklyFocusByWeekStart: sanitizeWeeklyFocusMap(persisted.weeklyFocusByWeekStart),
      meals: persisted.meals,
      chatHistory: INITIAL_CHAT,
      lastScannedFood: null,
      foodScan: { status: 'idle', photoUrl: null, consent: false, error: null, review: null, progress: null,
        items: [], activeItemId: null, reviewItemId: null, started: false, running: false, targetDate: null },
      quickAddOpen: false,
      quickAddView: 'primary',
      selectedSpecialProgramTool: null,
      specialProgramToolError: false,
      dashboardWidgetOrder: dashboardLayout.order,
      hiddenDashboardWidgets: dashboardLayout.hidden,
      dashboardWidgetDrawerOpen: false,
      scannerMode: 'food',

      // Fitness State
      fitnessSubView: 'home',
      fitnessPlannerMode: (persisted.weeklyFitnessTemplate || (persisted.scheduledWorkouts && Object.keys(persisted.scheduledWorkouts).length > 0)) ? 'program' : 'workouts',
      weeklyFitnessTemplate: persisted.weeklyFitnessTemplate || null,
      scheduledWorkouts: persisted.scheduledWorkouts || {},
      plannerCalendarYear: new Date().getFullYear(),
      plannerCalendarMonth: new Date().getMonth() + 1,
      selectedPlannerDate: null,
      plannerDetailModalOpen: false,
      plannerWeeklyEditorOpen: false,
      plannerConfirmOverwriteMonth: null,
      plannerToastMessage: null,
      selectedPresetId: null,
      draftWorkout: null,
      draftWorkoutTitle: null,
      activeWorkout: null,
      lastWorkoutSummary: null,
      unfinishedWorkout: loadUnfinishedWorkout(workoutHistory),
      workoutHistory,
      trainingPlaces,
      activeTrainingPlaceId: sanitizeActiveTrainingPlaceId(persisted.activeTrainingPlaceId, trainingPlaces),
      mealPrepBatches: sanitizeMealPrepBatches(persisted.mealPrepBatches),
      mealPrepDraft: null,
      mealPrepLogTarget: null,
      sharedTableDraft: sanitizeSharedTableDraft(persisted.sharedTableDraft),
      sharedDishSheet: null,
      dishVariantDraft: null,
      typeMealDraft: null,
      sharedTableToast: null,
      repeatSheet: null,
      mealCheckIns: sanitizeMealCheckIns(persisted.mealCheckIns),
      dismissedCheckInMealIds: sanitizeDismissedCheckIns(persisted.dismissedCheckInMealIds),
      fillMyDayDismissedOn: persisted.fillMyDayDismissedOn ?? null,
      fillMyDayOpen: false,
      homeCheckIn: null,
      mealPhotoViewer: null,
      foodInfo: null,
      mealPhotoEdit: null,
      trainingPlaceEditorOpen: false,
      editingTrainingPlaceId: null,
      recommendationFocus: 'full_body',
      recommendationVariant: 0,

      // Detail navigation state
      selectedWorkoutHistoryId: null,
      selectedPersonalRecordExerciseId: null,
      deleteConfirmationWorkoutId: null,

      // Insights & Search State
      selectedInsightRange: loadSavedInsightRange(),
      selectedInsightTab: 'calories',
      recentFoodSearches: loadRecentFoodSearches(),
      selectedFoodForSearch: null,
      foodSearchServingMultiplier: 1,
      foodSearchMealType: 'lunch',

      // Micronutrients & Modals State
      selectedMealDetailId: null,
      activeNutrientModalSource: null,
      nutrientModalCategoryFilter: 'all',
      selectedInsightNutrientCategory: 'all',

      // Custom Foods, Recent Foods & Portion Management
      customFoods: persisted.customFoods,
      recentFoods: persisted.recentFoods,
      foodSearchTab: 'recent',
      foodSearchQuery: '',
      externalFoodSearchState: 'idle',
      externalFoodSearchQuery: '',
      externalFoodResults: [],
      isSetPortionOpen: false,
      mealEditDraft: null,
      activePortionFood: null,
      activePortionQuantity: 100,
      activePortionUnit: 'g',
      activePortionMealType: 'lunch',
      activePortionDate: today,
      activePortionTime: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }),
      isCustomFoodModalOpen: false,
      editingCustomFoodId: null,

      // Custom Food 4-Step Wizard State
      customFoodStep: 1,
      customFoodDraft: createEmptyCustomFoodDraft(),
      customFoodValidationErrors: {},
      customFoodDraftDirty: false,
      customFoodShowDiscardConfirm: false,
      customFoodDuplicateWarning: null,
      customFoodIsSaving: false,

      // Diary Date & Calendar Navigation State
      diaryCalendarOpen: false,
      diaryCalendarDraftDate: today,
      visibleDiaryWeekStart: formatLocalDateKey(getStartOfWeek(parseLocalDateKey(today), 1)),
      calendarViewYear: new Date().getFullYear(),
      calendarViewMonth: new Date().getMonth() + 1,
      calendarPickerMode: 'days',

      // Profile & Settings State
      profileSubpage: null,
      userProfile: persisted.userProfile || { displayName: '' },
      weightGoalDraft: null,
      weightGoalReturnScreen: null,
      userPreferences: persisted.userPreferences || sanitizeUserPreferences(null),
      weightHistory: persisted.weightHistory || [],
      eatingSchedule: persisted.eatingSchedule || sanitizeEatingSchedule(null),
      nutritionGoals: persisted.nutritionGoals || sanitizeNutritionGoals(null),
      phasicTools: persisted.phasicTools || sanitizePhasicTools(null),
      profileConfirmModal: null,
      weightModalOpen: false,
      editingWeightEntry: null,

      // Onboarding State
      onboardingState: persisted.onboardingState || { status: 'not_started' as const, isCompleted: false, flowVersion: 3 as const, currentStep: 0 },
      onboardingDraft: persisted.onboardingDraft || createDefaultOnboardingDraft(persisted.userPreferences),
      profileImageUrl: null
    };

    this.clearIncompatiblePhasicCycle();

    // A choice made at the lock screen takes precedence over the encrypted preference.
    this.state.userPreferences.language = setLanguage(hasLanguageChoice() ? getLanguage() : this.state.userPreferences.language);

    // Route to onboarding if not completed
    if (this.state.onboardingState.status !== 'completed') {
      this.state.currentScreen = 'onboarding';
      // Old review-step drafts may lack fields introduced by this wizard.
      for (let step = 1; step < this.state.onboardingState.currentStep; step++) {
        if (validateOnboardingDraft(this.state.onboardingDraft, step).length) {
          this.state.onboardingState.currentStep = step;
          break;
        }
      }
    }

    // Synchronize calorie & water targets from nutrition goals
    if (this.state.nutritionGoals) {
      this.state.calorieTarget = this.state.nutritionGoals.calorieTarget;
      this.state.waterTarget = Math.round(this.state.nutritionGoals.waterTarget / 250);
    }

    // Apply persisted theme preference
    this.applyThemePreference();
    applyLook(this.state.userPreferences.look);

    // Calculate and annotate PR flags on loaded history
    this.calculatePersonalRecords();

    // Load profile image from IndexedDB (async — sets state when ready)
    this.loadProfileImageAsync();
  }

  public getState(): AppState {
    return this.state;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public subscribeWorkoutTimer(listener: (workout: ActiveWorkoutSessionState) => void): () => void {
    this.workoutTimerListeners.add(listener);
    return () => this.workoutTimerListeners.delete(listener);
  }

  public subscribeFoodSearch(listener: () => void): () => void {
    this.foodSearchListeners.add(listener);
    return () => this.foodSearchListeners.delete(listener);
  }

  private notify() {
    if (this.disposed) return;
    this.saveWorkoutDraft();
    this.listeners.forEach(cb => cb());
  }

  private hasActiveScanQueue(): boolean {
    return this.state.foodScan.items.some(item => !item.form && item.status !== 'saved' && item.status !== 'skipped');
  }

  private isValidFoodOrigin(screen: ActiveScreen | null | undefined): screen is ActiveScreen {
    if (!screen) return false;
    if (RETURNABLE_NON_FOOD_SCREENS.has(screen)) return true;
    if (screen === 'workoutDetail') return !!this.state.selectedWorkoutHistoryId;
    if (screen === 'personalRecordDetail') return !!this.state.selectedPersonalRecordExerciseId;
    return false;
  }

  private onScreenTransition(prev: ActiveScreen, next: ActiveScreen): void {
    if (next === 'scanner' && prev !== 'scanner' && prev !== 'foodResult' && !this.hasActiveScanQueue()) {
      this.state.foodScan.targetDate = prev === 'diary' || prev === 'dashboard'
        ? clampScanDate(this.state.selectedDate)
        : getTodayKey();
    }
    if (FOOD_SCREENS.has(next)) {
      if (!FOOD_SCREENS.has(prev) && prev !== 'dishVariant') {
        this.state.foodReturnScreen = this.isValidFoodOrigin(prev) ? prev : null;
      }
    } else if (next !== 'dishVariant') {
      this.state.foodReturnScreen = null;
    }
  }

  public getFoodReturnScreen(): ActiveScreen {
    if (this.state.typeMealDraft?.handedOver && this.state.currentScreen !== 'typeMeal') return 'typeMeal';
    return this.isValidFoodOrigin(this.state.foodReturnScreen) ? this.state.foodReturnScreen : 'dashboard';
  }

  public setScreen(screen: ActiveScreen) {
    this.onScreenTransition(this.state.currentScreen, screen);
    if (screen === 'foodSearch') this.packagedProducts.update(this.state.foodSearchQuery);
    else { this.resetExternalFoodSearch(); this.packagedProducts.reset(); }
    this.state.currentScreen = screen;
    this.state.quickAddOpen = false;
    this.state.quickAddView = 'primary';
    this.state.selectedSpecialProgramTool = null;
    this.state.specialProgramToolError = false;
    this.state.weightGoalDraft = null;
    this.state.weightGoalReturnScreen = null;
    this.state.selectedMealDetailId = null;
    this.state.activeNutrientModalSource = null;
    this.state.mealEditDraft = null;
    this.state.isSetPortionOpen = false;
    this.state.isCustomFoodModalOpen = false;
    this.state.customFoodShowDiscardConfirm = false;
    this.state.dashboardWidgetDrawerOpen = false;
    this.state.diaryCalendarOpen = false;
    this.state.weightModalOpen = false;
    this.state.plannerWeeklyEditorOpen = false;
    this.state.plannerDetailModalOpen = false;
    this.state.plannerConfirmOverwriteMonth = null;
    this.state.trainingPlaceEditorOpen = false;
    this.state.editingTrainingPlaceId = null;
    this.state.mealPrepDraft = null;
    this.state.mealPrepLogTarget = null;
    this.state.sharedDishSheet = null;
    this.foodPicker.reset();
    if (screen !== 'dishVariant') this.state.dishVariantDraft = null;
    if (this.state.typeMealDraft && !['foodSearch', 'quickLog', 'dishVariant'].includes(screen)) this.state.typeMealDraft.handedOver = null;
    this.state.sharedTableToast = null;
    this.state.repeatSheet = null;
    this.state.foodInfo = null;
    this.state.mealPhotoViewer = null;
    this.state.mealPhotoEdit = null;
    this.photoDrafts.clear();
    if (screen === 'quickLog') this.photoDrafts.open('quickLog');
    this.state.profileConfirmModal = null;
    this.state.deleteConfirmationWorkoutId = null;
    if (this.state.activeWorkout) this.state.activeWorkout.restTimerOpen = false;
    this.notify();
  }

  public toggleTheme() {
    const next = this.state.theme === 'light' ? 'dark' : 'light';
    this.setThemePreference(next);
  }

  public setThemePreference(pref: ThemePreference) {
    this.state.userPreferences.theme = pref;
    this.applyThemePreference(pref);
    this.persistState();
    this.notify();
  }

  public applyThemePreference(pref?: ThemePreference) {
    const p = pref || this.state.userPreferences?.theme || 'system';
    let isDark = false;
    if (p === 'dark') {
      isDark = true;
    } else if (p === 'light') {
      isDark = false;
    } else if (typeof window !== 'undefined' && window.matchMedia) {
      isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    this.state.theme = isDark ? 'dark' : 'light';
    if (typeof document !== 'undefined') {
      const root = document.documentElement;
      if (isDark) {
        root.classList.add('dark');
        root.classList.remove('light');
      } else {
        root.classList.add('light');
        root.classList.remove('dark');
      }
    }
  }

  // --- Profile & Subpage Navigation ---
  public setProfileSubpage(subpage: ProfileSubpage | null) {
    this.state.profileSubpage = subpage;
    this.state.weightGoalDraft = subpage === 'weight_goal' ? createWeightGoalDraft(this.state.userProfile) : null;
    this.state.weightGoalReturnScreen = null;
    this.notify();
  }

  public goBackFromProfileSubpage() {
    const returnScreen = this.state.weightGoalReturnScreen;
    this.state.profileSubpage = null;
    this.state.weightGoalDraft = null;
    this.state.weightGoalReturnScreen = null;
    if (returnScreen) {
      this.state.currentScreen = returnScreen;
      this.state.quickAddOpen = true;
      this.state.quickAddView = 'special';
    }
    this.notify();
  }

  public openSpecialProgramGoalSettings() {
    const returnScreen = this.state.currentScreen;
    this.state.currentScreen = 'profile';
    this.state.profileSubpage = 'weight_goal';
    this.state.weightGoalDraft = createWeightGoalDraft(this.state.userProfile);
    this.state.weightGoalReturnScreen = returnScreen;
    this.state.quickAddOpen = false;
    this.state.quickAddView = 'primary';
    this.state.selectedSpecialProgramTool = null;
    this.state.specialProgramToolError = false;
    this.notify();
  }

  public updateWeightGoalDraft(goal: Partial<WeightGoalDraft>, notify = true) {
    if (this.state.currentScreen !== 'profile' || this.state.profileSubpage !== 'weight_goal') return;
    this.state.weightGoalDraft = createWeightGoalDraft({
      ...(this.state.weightGoalDraft ?? this.state.userProfile), ...goal,
    });
    if (notify) this.notify();
  }

  /** Saves the goal and brings the daily targets in line with it. */
  public saveWeightGoalDraft(): TargetUpdate | null {
    if (!this.state.weightGoalDraft || this.state.profileSubpage !== 'weight_goal') return null;
    const goal = createWeightGoalDraft(this.state.weightGoalDraft);
    this.state.userProfile = {
      ...this.state.userProfile,
      ...goal,
      primaryObjective: goal.dietProgram !== 'standard' ? goal.dietProgram : goal.weightGoalType === 'lose' ? 'lose_weight' : goal.weightGoalType === 'gain' ? 'build_muscle'
        : this.state.userProfile.primaryObjective === 'general_fitness' ? 'general_fitness' : 'maintain_weight'
    };
    this.clearIncompatiblePhasicCycle();
    this.persistState();
    const update = this.recalculateNutritionTargets();
    // Goal Settings entered through More returns to that menu after saving.
    this.goBackFromProfileSubpage();
    return update;
  }

  public updateUserProfile(profile: Partial<UserProfile>) {
    const previousDateOfBirth = this.state.userProfile.dateOfBirth;
    this.state.userProfile = {
      ...this.state.userProfile,
      ...profile,
      profileSetupCompleted: true
    };
    if (profile.dateOfBirth !== undefined && (profile.dateOfBirth || previousDateOfBirth)) {
      const age = calculateAge(profile.dateOfBirth);
      this.state.userProfile.ageYears = age !== null && age >= 15 && age <= 100 ? age : null;
    }
    if (typeof this.state.userProfile.heightCm === 'number') {
      const height = safeFiniteNumber(this.state.userProfile.heightCm, -1);
      this.state.userProfile.heightCm = height > 0 ? Math.round(height) : null;
    }
    if (typeof this.state.userProfile.currentWeightKg === 'number') {
      const weight = safeFiniteNumber(this.state.userProfile.currentWeightKg, -1);
      this.state.userProfile.currentWeightKg = weight > 0 ? Math.round(weight * 10) / 10 : null;
    }
    this.clearIncompatiblePhasicCycle();
    this.persistState();
    this.notify();
  }

  public updateWeightGoal(goal: Partial<UserProfile>) {
    const normalized = createWeightGoalDraft({
      ...this.state.userProfile, ...goal,
      dietProgram: goal.dietProgram ?? (goal.weightGoalType ? 'standard' : this.state.userProfile.dietProgram),
    });
    this.state.userProfile = {
      ...this.state.userProfile,
      ...normalized,
      primaryObjective: normalized.dietProgram !== 'standard' ? normalized.dietProgram : normalized.weightGoalType === 'lose' ? 'lose_weight' : normalized.weightGoalType === 'gain' ? 'build_muscle'
        : this.state.userProfile.primaryObjective === 'general_fitness' ? 'general_fitness' : 'maintain_weight'
    };
    this.clearIncompatiblePhasicCycle();
    this.persistState();
    this.notify();
  }

  public updateNutritionGoals(goals: Partial<NutritionGoals>) {
    this.state.nutritionGoals = {
      ...this.state.nutritionGoals,
      ...goals
    };
    this.state.calorieTarget = this.state.nutritionGoals.calorieTarget;
    this.state.waterTarget = Math.round(this.state.nutritionGoals.waterTarget / 250);
    this.persistState();
    this.notify();
  }

  /** A refeed changes the view for that calendar day; saved baseline goals stay intact. */
  public getEffectiveNutritionGoals(dateKey: string = getTodayKey()): NutritionGoals {
    const goals = { ...this.state.nutritionGoals };
    const cycle = this.state.phasicTools.phaseCycle;
    if (this.state.userProfile.dietProgram !== 'mini_cut' || cycle?.program !== 'mini_cut') return goals;
    try {
      const progress = getPhaseCycleProgress(cycle, dateKey, goals.calorieTarget);
      if (progress.active && progress.isRefeedDay) {
        goals.calorieTarget += progress.extraCalories;
        goals.carbsTarget += progress.extraCarbsGrams;
      }
    } catch {
      // Invalid legacy/imported dates must never alter the user's baseline targets.
    }
    return goals;
  }

  public getEffectiveCalorieTarget(dateKey: string = getTodayKey()): number {
    return this.getEffectiveNutritionGoals(dateKey).calorieTarget;
  }

  public refreshPhasicDay(previousDay: string): void {
    if (this.disposed || !isVaultUnlocked()) return;
    const currentDay = getTodayKey();
    this.lastDeviceDateKey = currentDay;
    if (this.state.selectedDate === previousDay) { this.selectDate(currentDay); return; }
    this.notify();
  }

  private clearIncompatiblePhasicCycle(): void {
    const cycle = this.state.phasicTools.phaseCycle;
    if (cycle && cycle.program !== this.state.userProfile.dietProgram) {
      this.state.phasicTools = { ...this.state.phasicTools, phaseCycle: null };
    }
  }

  public setProteinMealCount(count: 4 | 5): boolean {
    if (this.disposed || !isVaultUnlocked() || !this.isSpecialProgramUnlocked() || (count !== 4 && count !== 5)) return false;
    const previous = this.state.phasicTools;
    this.state.phasicTools = { ...previous, proteinMealCount: count };
    const queued = this.persistState();
    if (!queued) this.state.phasicTools = previous;
    this.notify();
    return queued;
  }

  public savePhasicCycle(cycle: PhasicCycle): boolean {
    if (this.disposed || !isVaultUnlocked() || !this.isSpecialProgramUnlocked()) return false;
    const sanitized = sanitizePhasicCycle(cycle);
    if (!sanitized || sanitized.program !== this.state.userProfile.dietProgram) return false;
    try {
      getPhaseCycleProgress(sanitized, getTodayKey());
    } catch {
      return false;
    }
    const previous = this.state.phasicTools;
    this.state.phasicTools = { ...previous, phaseCycle: sanitized };
    const queued = this.persistState();
    if (!queued) this.state.phasicTools = previous;
    this.notify();
    return queued;
  }

  public clearPhasicCycle(): boolean {
    if (this.disposed || !isVaultUnlocked() || !this.isSpecialProgramUnlocked()) return false;
    const previous = this.state.phasicTools;
    this.state.phasicTools = { ...previous, phaseCycle: null };
    const queued = this.persistState();
    if (!queued) this.state.phasicTools = previous;
    this.notify();
    return queued;
  }

  /** Log an explicit estimate once; later persistence retries must retry the vault write. */
  public logHiddenFatEstimate(counts: HiddenFatEstimateCounts, mealType: MealType): boolean {
    if (this.disposed || !isVaultUnlocked() || !this.isSpecialProgramUnlocked()
      || !['breakfast', 'lunch', 'dinner', 'snack'].includes(mealType)) return false;
    const sanitized = sanitizeHiddenFatEstimate(counts);
    if (!sanitized) return false;
    try {
      const estimate = estimateHiddenFat(sanitized);
      const previousMeals = [...this.state.meals];
      const queued = this.logMeal({
        name: 'Hidden cooking fat estimate',
        category: 'Cooking fat estimate',
        mealType,
        date: getTodayKey(),
        calories: estimate.calories,
        protein: 0,
        carbs: 0,
        fat: estimate.fatGrams,
        nutritionSnapshot: {
          calories: estimate.calories,
          protein: 0,
          carbs: 0,
          fat: estimate.fatGrams,
          fiber: null,
          sugar: null,
          sodium: null,
          calorieSource: 'manual'
        },
        foodSource: 'quick_log',
        icon: 'oil_barrel',
        ingredients: [],
        hiddenFatEstimate: sanitized
      });
      if (!queued) {
        this.state.meals = previousMeals;
        this.notify();
      }
      return queued;
    } catch {
      return false;
    }
  }

  public setActivityLevel(level: ActivityLevel) {
    this.state.userProfile.activityLevel = level;
    this.persistState();
    this.notify();
  }

  /**
   * Recalculates the daily targets from the saved goal and activity level (or the one passed in).
   * Nothing changes when they cannot be calculated; the status says why.
   */
  public recalculateNutritionTargets(activityLevel?: ActivityLevel): TargetUpdate {
    const profile = this.state.userProfile;
    const targets = calculateProfileTargets(activityLevel ? { ...profile, activityLevel } : profile);
    if ('issue' in targets) return { status: targets.issue };
    const previous = { ...this.state.nutritionGoals };
    const changed = (Object.keys(targets.goals) as (keyof NutritionGoals)[]).some(key => targets.goals[key] !== previous[key]);
    if (!changed) return { status: 'unchanged' };
    this.updateNutritionGoals(targets.goals);
    return { status: 'updated', previous, next: { ...this.state.nutritionGoals },
      maintenance: targets.maintenance, adjustment: targets.adjustment };
  }

  public addWeightEntry(weight: number, unit: WeightUnit, date: string, time: string, note?: string) {
    const safeWeight = safeFiniteNumber(weight, -1);
    if (safeWeight <= 0) return;
    const weightKg = unit === 'lb' ? lbToKg(safeWeight) : Math.round(safeWeight * 10) / 10;
    const entry: WeightEntry = {
      id: `weight-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      weightKg,
      date: date || new Date().toISOString().split('T')[0],
      time: time || '08:00',
      recordedAt: new Date().toISOString(),
      note: note && note.trim() ? note.trim() : undefined
    };

    const updated = [entry, ...this.state.weightHistory].sort((a, b) => {
      const cmp = b.date.localeCompare(a.date);
      if (cmp !== 0) return cmp;
      return b.time.localeCompare(a.time);
    });

    this.state.weightHistory = updated;
    this.state.userProfile.currentWeightKg = updated[0].weightKg;
    this.persistState();
    this.notify();
  }

  public updateWeightEntry(id: string, weight: number, unit: WeightUnit, date: string, time: string, note?: string) {
    const safeWeight = safeFiniteNumber(weight, -1);
    if (safeWeight <= 0) return;
    const weightKg = unit === 'lb' ? lbToKg(safeWeight) : Math.round(safeWeight * 10) / 10;

    const updated = this.state.weightHistory.map(entry => {
      if (entry.id !== id) return entry;
      return {
        ...entry,
        weightKg,
        date: date || entry.date,
        time: time || entry.time,
        note: note && note.trim() ? note.trim() : undefined
      };
    }).sort((a, b) => {
      const cmp = b.date.localeCompare(a.date);
      if (cmp !== 0) return cmp;
      return b.time.localeCompare(a.time);
    });

    this.state.weightHistory = updated;
    if (updated.length > 0) {
      this.state.userProfile.currentWeightKg = updated[0].weightKg;
    }
    this.persistState();
    this.notify();
  }

  public deleteWeightEntry(id: string) {
    const updated = this.state.weightHistory.filter(w => w.id !== id);
    this.state.weightHistory = updated;
    this.state.userProfile.currentWeightKg = updated.length > 0 ? updated[0].weightKg : null;
    this.persistState();
    this.notify();
  }

  public updateEatingSchedule(schedule: Partial<EatingSchedule>) {
    this.state.eatingSchedule = {
      ...this.state.eatingSchedule,
      ...schedule
    };
    this.persistState();
    this.notify();
  }

  public updateUserPreferences(preferences: Partial<UserPreferences>) {
    if (preferences.language !== undefined) preferences = { ...preferences, language: setLanguage(preferences.language) };
    this.state.userPreferences = {
      ...this.state.userPreferences,
      ...preferences
    };
    if (preferences.language !== undefined) this.calculatePersonalRecords();
    if (preferences.theme) {
      this.applyThemePreference(preferences.theme);
    }
    if (preferences.look !== undefined) applyLook(preferences.look);
    this.persistState();
    this.notify();
  }

  public openProfileConfirmModal(modal: ProfileConfirmModalState) {
    this.state.profileConfirmModal = modal;
    this.notify();
  }

  public closeProfileConfirmModal() {
    this.state.profileConfirmModal = null;
    this.notify();
  }

  // --- Onboarding Methods ---

  /**
   * Loads profile image from IndexedDB and creates a single object URL.
   * Called once at startup. The URL is stored in state and reused across renders.
   */
  private async loadProfileImageAsync() {
    try {
      const blob = await loadProfileImageBlob();
      if (blob && !this.disposed) {
        // Revoke any previous URL to prevent leaks
        if (this.state.profileImageUrl) {
          URL.revokeObjectURL(this.state.profileImageUrl);
        }
        this.state.profileImageUrl = URL.createObjectURL(blob);
        this.notify();
      }
    } catch {
      // IndexedDB unavailable — no profile image
    }
  }

  /**
   * Sets the profile image URL in state.
   * Revokes the previous URL before setting the new one.
   */
  public setProfileImageUrl(url: string | null) {
    if (this.state.profileImageUrl && this.state.profileImageUrl !== url) {
      URL.revokeObjectURL(this.state.profileImageUrl);
    }
    this.state.profileImageUrl = url;
    this.notify();
  }

  /** Draft changes are durable, but never alter the confirmed profile or targets. */
  public setOnboardingStep(step: number) {
    if (this.state.currentScreen === 'onboarding' && this.state.onboardingState.status === 'completed') return;
    const clamped = Number.isFinite(step) ? Math.max(0, Math.min(4, Math.floor(step))) : 0;
    this.state.onboardingState = {
      ...this.state.onboardingState,
      status: 'in_progress',
      isCompleted: false,
      flowVersion: 3,
      currentStep: clamped
    };
    this.persistState();
    this.notify();
  }

  /** Suppress notification while editing an input so rendering cannot steal focus. */
  public updateOnboardingDraft(partial: Partial<OnboardingDraft>, notify = true) {
    if (this.state.currentScreen === 'onboarding' && this.state.onboardingState.status === 'completed') return;
    const next = { ...this.state.onboardingDraft, ...partial };
    if (partial.ageYears !== undefined && partial.ageYears !== calculateAge(next.dateOfBirth)) {
      // Keep an existing, accurate DOB; never invent a birthday from an age.
      next.dateOfBirth = null;
    }
    this.state.onboardingDraft = next;
    this.persistState();
    if (notify) this.notify();
  }

  /**
   * Validate and derive targets again at commit time. A stale UI preview cannot
   * inject inconsistent goals. The optional argument keeps older callers compatible.
   */
  public async completeOnboarding(_confirmedGoals?: NutritionGoals, skipWeightEntry = false): Promise<boolean> {
    if (this.disposed || !isVaultUnlocked()) return false;
    if (this.state.onboardingState.status === 'completed') {
      if (this.state.currentScreen !== 'onboarding') return true;
      // A failed write keeps the wizard and draft visible. Retry the same snapshot.
      if (!this.persistState()) throw new Error('Private app data could not be saved.');
      await retryPrivateStorage();
      if (this.disposed) return false;
      this.finishOnboardingNavigation();
      return true;
    }
    const draft = this.state.onboardingDraft;
    if (validateOnboardingDraft(draft).length > 0) return false;
    const preview = getOnboardingTargets(draft);
    if (!preview) return false;
    const goals = preview.goals;
    const isRestart = this.state.userProfile.profileSetupCompleted === true;
    const objective = draft.primaryObjective;
    const weightGoalType = objective === 'lose_weight' || objective === 'mini_cut' ? 'lose'
      : objective === 'build_muscle' || objective === 'lean_bulk' ? 'gain' : 'maintain';
    const adjustment = preview.calorieAdjustment;
    const directionMatches = adjustment !== null && (weightGoalType === 'lose' ? adjustment < 0
      : weightGoalType === 'gain' ? adjustment > 0 : Math.abs(adjustment) <= 1);
    // This remains a rough energy-equivalence estimate, never a guessed rate for a manual profile.
    const weeklyRate = directionMatches ? weightGoalType === 'maintain' ? 0 : adjustment! * 7 / 7700 : null;
    const completionId = this.state.onboardingState.completionId
      || `onboarding-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    this.state.userProfile = {
      ...this.state.userProfile,
      displayName: draft.displayName.trim() || this.state.userProfile.displayName,
      primaryObjective: objective,
      ageYears: draft.ageYears,
      biologicalSex: draft.biologicalSex,
      heightCm: draft.heightCm,
      currentWeightKg: draft.currentWeightKg,
      targetWeightKg: draft.targetWeightKg,
      dateOfBirth: draft.dateOfBirth,
      activityLevel: draft.activityLevel,
      weightGoalType,
      dietProgram: objective === 'mini_cut' || objective === 'lean_bulk' ? objective : 'standard',
      targetDate: null,
      weeklyGoalRateKg: weeklyRate,
      profileSetupCompleted: true
    };
    this.clearIncompatiblePhasicCycle();
    this.state.nutritionGoals = { ...goals };
    this.state.calorieTarget = goals.calorieTarget;
    this.state.waterTarget = Math.round(goals.waterTarget / 250);

    // Initial weight is recorded once, using the user's local calendar day.
    if (!skipWeightEntry && !isRestart && draft.currentWeightKg !== null
      && !this.state.weightHistory.some(entry => entry.note === `onboarding:${completionId}`)) {
      const now = new Date();
      this.state.weightHistory = [{
        id: `weight-${completionId}`,
        weightKg: Math.round(draft.currentWeightKg * 10) / 10,
        date: getTodayKey(),
        time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
        recordedAt: now.toISOString(),
        note: `onboarding:${completionId}`
      }, ...this.state.weightHistory].sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time));
    }

    this.state.onboardingState = {
      status: 'completed',
      isCompleted: true,
      flowVersion: 3,
      currentStep: 4,
      completedAt: new Date().toISOString(),
      completionId
    };
    if (!this.persistState()) throw new Error('Private app data could not be saved.');
    await flushPrivateStorage();
    if (this.disposed) return false;
    this.finishOnboardingNavigation();
    return true;
  }

  /** Durable completion is the only path from the final review to the dashboard. */
  private finishOnboardingNavigation() {
    this.state.onboardingDraft = createDefaultOnboardingDraft(this.state.userPreferences);
    this.state.profileSubpage = null;
    this.state.profileConfirmModal = null;
    this.state.weightGoalDraft = null;
    this.state.weightGoalReturnScreen = null;
    this.state.quickAddOpen = false;
    this.state.quickAddView = 'primary';
    this.state.selectedSpecialProgramTool = null;
    this.state.specialProgramToolError = false;
    this.state.currentScreen = 'dashboard';
    this.notify();
  }

  /** Existing users can review new targets without losing history or saved goals. */
  public restartGoalSetup() {
    const profile = this.state.userProfile;
    const prefs = this.state.userPreferences;
    const primaryObjective: FitnessObjective | null = profile.dietProgram === 'mini_cut' || profile.dietProgram === 'lean_bulk' ? profile.dietProgram : profile.primaryObjective
      ?? (profile.weightGoalType === 'lose' ? 'lose_weight' : profile.weightGoalType === 'gain' ? 'build_muscle'
        : profile.weightGoalType === 'maintain' ? 'maintain_weight' : null);
    const currentAge = calculateAge(profile.dateOfBirth) ?? profile.ageYears ?? null;
    this.state.onboardingDraft = {
      ...createDefaultOnboardingDraft(prefs),
      primaryObjective,
      ageYears: currentAge,
      calorieOverride: null,
      weightDirection: profile.weeklyGoalRateKg === 0 ? 0
        : profile.weightGoalType === 'lose' ? -0.5 : profile.weightGoalType === 'gain' ? 0.25 : null,
      biologicalSex: profile.biologicalSex === 'prefer_not_to_say' ? 'other' : profile.biologicalSex ?? null,
      heightCm: profile.heightCm ?? null,
      currentWeightKg: profile.currentWeightKg ?? null,
      targetWeightKg: profile.targetWeightKg ?? null,
      dateOfBirth: profile.dateOfBirth ?? null,
      displayName: profile.displayName || '',
      activityLevel: profile.activityLevel === 'athlete' ? 'very_active' : profile.activityLevel ?? null,
      profileImageRef: this.state.profileImageUrl ? 'current_profile_photo' : null
    };
    // Keep the previous completion metadata so cancel also works after a reload.
    this.state.onboardingState = {
      ...this.state.onboardingState,
      status: 'in_progress',
      isCompleted: false,
      flowVersion: 3,
      currentStep: 0
    };
    this.state.profileConfirmModal = null;
    this.state.quickAddOpen = false;
    this.state.quickAddView = 'primary';
    this.state.selectedSpecialProgramTool = null;
    this.state.specialProgramToolError = false;
    this.state.currentScreen = 'onboarding';
    this.persistState();
    this.notify();
  }

  /** Fresh accounts must finish setup; returning users may discard draft edits. */
  public cancelGoalSetup(): boolean {
    if (!this.state.userProfile.profileSetupCompleted) return false;
    if (this.state.onboardingState.status === 'completed' && this.state.currentScreen === 'onboarding') return false;
    this.state.onboardingState = {
      ...this.state.onboardingState,
      status: 'completed',
      isCompleted: true,
      flowVersion: 3,
      currentStep: 4
    };
    this.state.onboardingDraft = createDefaultOnboardingDraft(this.state.userPreferences);
    this.state.currentScreen = 'profile';
    this.state.profileSubpage = 'data_privacy';
    this.state.profileConfirmModal = null;
    this.state.weightGoalDraft = null;
    this.state.weightGoalReturnScreen = null;
    this.state.quickAddOpen = false;
    this.state.quickAddView = 'primary';
    this.state.selectedSpecialProgramTool = null;
    this.state.specialProgramToolError = false;
    this.persistState();
    this.notify();
    return true;
  }


  public openWeightModal(entryToEdit?: WeightEntry | null) {
    this.state.weightModalOpen = true;
    this.state.editingWeightEntry = entryToEdit || null;
    this.notify();
  }

  public closeWeightModal() {
    this.state.weightModalOpen = false;
    this.state.editingWeightEntry = null;
    this.notify();
  }

  public deleteSelectedLocalData(target: 'meals' | 'workouts' | 'weights' | 'all') {
    deleteNutriAILocalData(target);
    if (target === 'meals') {
      this.state.meals = [];
      this.state.recentFoods = [];
      this.state.mealPrepBatches = [];
      this.state.sharedTableDraft = null;
      this.state.sharedDishSheet = null;
      this.state.typeMealDraft = null;
      this.state.repeatSheet = null;
      this.clearAllCheckIns();
      this.state.fillMyDayDismissedOn = null;
      this.state.fillMyDayOpen = false;
      void this.erasePhotos();
    } else if (target === 'workouts') {
      this.subtractWorkoutBurn(this.state.workoutHistory);
      this.state.workoutHistory = [];
      this.calculatePersonalRecords();
    } else if (target === 'weights') {
      this.state.weightHistory = [];
      this.state.userProfile.currentWeightKg = null;
    } else if (target === 'all') {
      this.state.meals = [];
      this.state.mealPrepBatches = [];
      this.state.mealPrepDraft = null;
      this.state.mealPrepLogTarget = null;
      this.state.sharedTableDraft = null;
      this.state.sharedDishSheet = null;
      this.state.sharedTableToast = null;
      this.state.typeMealDraft = null;
      this.state.repeatSheet = null;
      this.clearAllCheckIns();
      void this.erasePhotos();
      this.state.waterByDate = {};
      this.state.burnedByDate = {};
      this.state.dayContextByDate = {};
      this.state.weeklyFocusByWeekStart = {};
      this.state.recentFoods = [];
      this.state.customFoods = [];
      this.state.workoutHistory = [];
      this.stopWorkoutTimers();
      this.state.activeWorkout = null;
      this.state.lastWorkoutSummary = null;
      this.state.unfinishedWorkout = null;
      this.state.fitnessSubView = 'home';
      this.state.trainingPlaces = [];
      this.state.activeTrainingPlaceId = null;
      this.state.draftWorkoutTitle = null;
      this.state.weightHistory = [];
      this.state.userProfile = { displayName: '' };
      this.state.weightGoalDraft = null;
      this.state.weightGoalReturnScreen = null;
      this.state.foodReturnScreen = null;
      this.state.foodScan.targetDate = null;
      this.state.quickAddOpen = false;
      this.state.quickAddView = 'primary';
      this.state.selectedSpecialProgramTool = null;
      this.state.specialProgramToolError = false;
      this.state.userPreferences = sanitizeUserPreferences(null);
      this.state.userPreferences.language = getLanguage();
      this.state.eatingSchedule = sanitizeEatingSchedule(null);
      this.state.nutritionGoals = sanitizeNutritionGoals(null);
      this.state.phasicTools = sanitizePhasicTools(null);
      this.state.calorieTarget = 2100;
      this.state.waterTarget = 8;
      this.state.onboardingState = { status: 'not_started', isCompleted: false, flowVersion: 3, currentStep: 0 };
      this.state.onboardingDraft = createDefaultOnboardingDraft(this.state.userPreferences);
      this.state.currentScreen = 'onboarding';
      if (this.state.profileImageUrl) {
        URL.revokeObjectURL(this.state.profileImageUrl);
        this.state.profileImageUrl = null;
      }
      void deleteProfileImageDB().catch(() => { /* Save-status banner reports persistence errors. */ });
    }
    this.persistState();
    this.notify();
  }

  public selectDate(dateKey: string) {
    this.state.selectedDate = dateKey;
    const d = parseLocalDateKey(dateKey);
    const startDay = this.state.userPreferences?.weekStart === 'sunday' ? 0 : 1;
    this.state.visibleDiaryWeekStart = formatLocalDateKey(getStartOfWeek(d, startDay));
    this.notify();
  }

  public syncToCurrentDate() {
    const currentDate = getTodayKey();
    const previousDate = this.lastDeviceDateKey;
    if (currentDate === previousDate) return;

    this.lastDeviceDateKey = currentDate;
    if (this.state.selectedDate === previousDate) {
      this.selectDate(currentDate);
    }
  }

  public openDiaryCalendar() {
    this.state.diaryCalendarOpen = true;
    this.state.diaryCalendarDraftDate = this.state.selectedDate;
    const d = parseLocalDateKey(this.state.selectedDate);
    this.state.calendarViewYear = d.getFullYear();
    this.state.calendarViewMonth = d.getMonth() + 1;
    this.state.calendarPickerMode = 'days';
    this.notify();
  }

  public closeDiaryCalendar() {
    this.state.diaryCalendarOpen = false;
    this.notify();
  }

  public setDiaryCalendarDraftDate(dateKey: string) {
    this.state.diaryCalendarDraftDate = dateKey;
    const d = parseLocalDateKey(dateKey);
    this.state.calendarViewYear = d.getFullYear();
    this.state.calendarViewMonth = d.getMonth() + 1;
    this.notify();
  }

  public applyDiaryCalendarDate(overrideDateKey?: string) {
    const target = overrideDateKey || this.state.diaryCalendarDraftDate || this.state.selectedDate;
    this.selectDate(target);
    this.closeDiaryCalendar();
  }

  public goToToday() {
    this.selectDate(getTodayKey());
    this.closeDiaryCalendar();
  }

  public goToPreviousWeek() {
    const cur = parseLocalDateKey(this.state.visibleDiaryWeekStart);
    this.state.visibleDiaryWeekStart = formatLocalDateKey(addWeeks(cur, -1));
    this.notify();
  }

  public goToNextWeek() {
    const cur = parseLocalDateKey(this.state.visibleDiaryWeekStart);
    this.state.visibleDiaryWeekStart = formatLocalDateKey(addWeeks(cur, 1));
    this.notify();
  }

  public setCalendarViewMonth(year: number, month: number) {
    this.state.calendarViewYear = year;
    this.state.calendarViewMonth = Math.max(1, Math.min(12, month));
    this.state.calendarPickerMode = 'days';
    this.notify();
  }

  public setCalendarViewYear(year: number) {
    this.state.calendarViewYear = year;
    this.notify();
  }

  public changeCalendarMonth(deltaMonths: number) {
    let y = this.state.calendarViewYear;
    let m = this.state.calendarViewMonth + deltaMonths;
    while (m > 12) {
      m -= 12;
      y += 1;
    }
    while (m < 1) {
      m += 12;
      y -= 1;
    }
    this.state.calendarViewYear = y;
    this.state.calendarViewMonth = m;
    this.notify();
  }

  public setCalendarPickerMode(mode: 'days' | 'monthYear') {
    this.state.calendarPickerMode = mode;
    this.notify();
  }

  public getDailyCalorieTotals(dateKeys: string[]): Record<string, number> {
    const keySet = new Set(dateKeys);
    const totals: Record<string, number> = {};
    for (const k of dateKeys) {
      totals[k] = 0;
    }
    for (const m of this.state.meals) {
      if (m.date && keySet.has(m.date)) {
        totals[m.date] = (totals[m.date] || 0) + (getMealNutrientForDisplay(m, 'calories') ?? 0);
      }
    }
    return totals;
  }

  public getSelectedDate(): string {
    return this.state.selectedDate;
  }

  public getWaterGlasses(dateKey: string = this.state.selectedDate): number {
    return clampNonNegative(safeFiniteNumber(this.state.waterByDate[dateKey]));
  }

  public addWater(dateKey: string = this.state.selectedDate) {
    const current = this.getWaterGlasses(dateKey);
    // A saved hydration target is a reference, not a ceiling on recorded intake.
    this.state.waterByDate[dateKey] = current + 1;
    this.persistState();
    this.notify();
  }

  public removeWater(dateKey: string = this.state.selectedDate) {
    const current = this.getWaterGlasses(dateKey);
    if (current > 0) {
      this.state.waterByDate[dateKey] = current - 1;
      this.persistState();
      this.notify();
    }
  }

  public getBurnedCalories(dateKey: string = this.state.selectedDate): number {
    return clampNonNegative(safeFiniteNumber(this.state.burnedByDate[dateKey]));
  }

  public getMealsForDate(dateKey: string = this.state.selectedDate): MealItem[] {
    return this.state.meals.filter(m => m.date === dateKey);
  }

  public getConsumedCalories(dateKey: string = this.state.selectedDate): number {
    const meals = this.getMealsForDate(dateKey);
    return meals.reduce((sum, m) => sum + (getMealNutrientForDisplay(m, 'calories') ?? 0), 0);
  }

  public getNetRemainingCalories(dateKey: string = this.state.selectedDate): number {
    const consumed = this.getConsumedCalories(dateKey);
    const burned = this.getBurnedCalories(dateKey);
    const net = this.getEffectiveCalorieTarget(dateKey) - consumed + burned;
    return safeFiniteNumber(net);
  }

  public getTotals(dateKey: string = this.state.selectedDate) {
    const meals = this.getMealsForDate(dateKey);
    return meals.reduce(
      (acc, m) => {
        acc.protein += getMealNutrientForDisplay(m, 'protein') ?? 0;
        acc.carbs += getMealNutrientForDisplay(m, 'carbs') ?? 0;
        acc.fat += getMealNutrientForDisplay(m, 'fat') ?? 0;
        return acc;
      },
      { protein: 0, carbs: 0, fat: 0 }
    );
  }

  private persistState() {
    return savePersistedAppData({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      customFoods: this.state.customFoods,
      recentFoods: this.state.recentFoods,
      meals: this.state.meals,
      waterByDate: this.state.waterByDate,
      burnedByDate: this.state.burnedByDate,
      dayContextByDate: this.state.dayContextByDate,
      weeklyFocusByWeekStart: this.state.weeklyFocusByWeekStart,
      userProfile: this.state.userProfile,
      userPreferences: this.state.userPreferences,
      weightHistory: this.state.weightHistory,
      eatingSchedule: this.state.eatingSchedule,
      nutritionGoals: this.state.nutritionGoals,
      phasicTools: this.state.phasicTools,
      workoutHistory: this.state.workoutHistory,
      onboardingState: this.state.onboardingState,
      onboardingDraft: this.state.onboardingState.status === 'completed' ? undefined : this.state.onboardingDraft,
      weeklyFitnessTemplate: this.state.weeklyFitnessTemplate,
      scheduledWorkouts: this.state.scheduledWorkouts,
      trainingPlaces: this.state.trainingPlaces,
      activeTrainingPlaceId: this.state.activeTrainingPlaceId,
      mealPrepBatches: this.state.mealPrepBatches,
      sharedTableDraft: this.state.sharedTableDraft,
      mealCheckIns: this.state.mealCheckIns,
      dismissedCheckInMealIds: this.state.dismissedCheckInMealIds,
      fillMyDayDismissedOn: this.state.fillMyDayDismissedOn
    });
  }

  public logMeal(meal: Partial<MealItem> & { name: string; calories: number; mealType: MealType; date?: string }): boolean {
    const targetDate = meal.date || this.state.selectedDate;
    const foodName = meal.name;
    const time = meal.time || new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
    const id = `meal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const portion: LoggedFoodPortion = meal.portion || {
      foodId: meal.foodId || id,
      quantity: 1,
      unit: 'serving',
      baseAmount: 1,
      baseUnit: 'serving',
      servingDescription: meal.category || '1 serving'
    };

    const nutritionSnapshot: NutritionValues = meal.nutritionSnapshot || {
      calories: clampNonNegative(safeFiniteNumber(meal.calories)),
      protein: meal.protein === null || meal.protein === undefined ? null : clampNonNegative(safeFiniteNumber(meal.protein)),
      carbs: meal.carbs === null || meal.carbs === undefined ? null : clampNonNegative(safeFiniteNumber(meal.carbs)),
      fat: meal.fat === null || meal.fat === undefined ? null : clampNonNegative(safeFiniteNumber(meal.fat)),
      fiber: null,
      sugar: null,
      sodium: null,
      micronutrients: meal.micronutrients
    };

    const safeCalories = clampNonNegative(safeFiniteNumber(meal.calories));
    const safeProtein = clampNonNegative(safeFiniteNumber(meal.protein));
    const safeCarbs = clampNonNegative(safeFiniteNumber(meal.carbs));
    const safeFat = clampNonNegative(safeFiniteNumber(meal.fat));
    const newMeal: MealItem = {
      id,
      date: targetDate,
      time,
      mealType: meal.mealType,
      foodId: meal.foodId,
      foodName,
      portion,
      nutritionSnapshot,
      foodSource: meal.foodSource || (meal.foodId ? 'built_in' : 'quick_log'),
      loggedAt: new Date().toISOString(),

      name: foodName,
      category: meal.category || portion.servingDescription,
      calories: safeCalories,
      protein: safeProtein,
      carbs: safeCarbs,
      fat: safeFat,
      icon: meal.icon || 'restaurant',
      confidence: meal.confidence,
      ingredients: meal.ingredients || [],
      imageUrl: meal.imageUrl,
      micronutrients: meal.micronutrients,
      hiddenFatEstimate: sanitizeHiddenFatEstimate(meal.hiddenFatEstimate),
      scanAnalysis: sanitizeScanMealAnalysis(meal.scanAnalysis, nutritionSnapshot.fat),
      photoId: meal.photoId,
      ...(meal.offProductIds ? { offProductIds: meal.offProductIds } : {})
    };

    this.state.meals.unshift(newMeal);
    if (meal.foodId) {
      this.updateRecentFood(portion, meal.mealType);
    }
    const queued = this.persistState();
    this.notify();
    return queued;
  }

  public deleteMeal(id: string) {
    if (this.state.meals.some(meal => meal.id === id && meal.photoId)) this.cleanUpPhotos();
    this.state.meals = this.state.meals.filter(m => m.id !== id);
    // A deleted box meal means that box is back in the fridge.
    this.state.mealPrepBatches = this.state.mealPrepBatches.map(batch => batch.loggedMealIds.includes(id)
      ? { ...batch, loggedMealIds: batch.loggedMealIds.map(mealId => mealId === id ? null : mealId), updatedAt: new Date().toISOString() }
      : batch);
    const { [id]: _removed, ...checkIns } = this.state.mealCheckIns;
    this.state.mealCheckIns = checkIns;
    this.state.dismissedCheckInMealIds = this.state.dismissedCheckInMealIds.filter(mealId => mealId !== id);
    if (this.state.homeCheckIn?.mealId === id) this.closeHomeCheckIn();
    this.persistState();
    this.notify();
  }

  // --- Meal photos: ids live here, the encrypted pictures in their own store ---

  public readonly photoDrafts = new MealPhotoDrafts(() => { if (!this.disposed) this.notify(); });
  private photoTimer: ReturnType<typeof setInterval> | undefined;
  private readonly diaryLoaded: boolean;
  private photoCleanUpQueued = false;

  private photoOwners(): { photoId?: string }[] {
    return [...this.state.meals, ...(this.state.sharedTableDraft?.dishes ?? []), ...this.state.mealPrepBatches, ...this.state.customFoods];
  }

  /** New photo id -> the photo it takes over from, which is needed until the new one is stored. */
  private replacedPhotos = new Map<string, string>();
  /** Product -> the id its picture gets once it is stored. Until then nothing points to it. */
  private loadingPictures = new Map<string, string>();

  private photosInUse(): string[] {
    return [...this.photoOwners().flatMap(owner => owner.photoId ?? []), ...this.replacedPhotos.values(), ...this.loadingPictures.values()];
  }

  /** The item already points to `id`. If that picture cannot be kept, the item gets `replaced` back, or stays without one. */
  private async keepPhoto(id: string, stored: Promise<unknown>, replaced?: string): Promise<boolean> {
    if (replaced) this.replacedPhotos.set(id, replaced);
    const kept = await stored.then(() => true, () => false);
    if (this.disposed) return kept;
    if (!kept) this.changePhotos(photoId => photoId === id, replaced);
    if (this.replacedPhotos.delete(id)) this.cleanUpPhotos();
    return kept;
  }

  private changePhotos(matches: (id: string) => boolean, instead?: string): void {
    for (const owner of this.photoOwners()) if (owner.photoId && matches(owner.photoId)) owner.photoId = instead;
    this.persistState();
    this.notify();
  }

  /** Deletes pictures nothing points to any more, once the change that dropped them is safely saved. */
  private cleanUpPhotos(): void {
    if (this.photoCleanUpQueued) return;
    this.photoCleanUpQueued = true;
    setTimeout(async () => {
      this.photoCleanUpQueued = false;
      try {
        if (!this.disposed) await collectUnused(this.photosInUse());
      } catch { /* The next clean-up tries again. */ }
    }, 0);
  }

  /** After unlock and once a day while the app stays open. */
  public startPhotoMaintenance(): void {
    const day = 86_400_000;
    // Product pictures are small, public and shared by all meals of the product, so they do not get old.
    const expire = async () => {
      if (!this.disposed) await expireFullPhotos(this.state.userPreferences.fullPhotoDays, Date.now(), this.state.customFoods.flatMap(food => food.photoId ?? []));
    };
    let last = Date.now();
    // An hour's grace: another tab may have just logged a meal this one has not seen. A diary that could not be read
    // still needs its photos.
    void (this.diaryLoaded ? collectUnused(this.photosInUse(), { minAgeMs: 3_600_000 }) : Promise.resolve(0)).then(expire, expire).catch(() => {});
    // Those that did not arrive before the app was closed.
    for (const food of this.state.customFoods) if (food.previewImageUrl) void this.keepProductPhoto(food);
    clearInterval(this.photoTimer);
    this.photoTimer = setInterval(() => {
      if (Date.now() - last < day) return;
      last = Date.now();
      void expire().catch(() => {});
    }, 3_600_000);
  }

  /** Stores the photo picked in a form, now that its item is saved. */
  public commitPhotoDraft(slot: PhotoSlot): void {
    const { photoId, original } = this.photoDrafts.get(slot);
    const photo = this.photoDrafts.take(slot);
    if (photo && photoId) void this.keepPhoto(photoId, storeMealPhoto(photoId, photo), original);
    this.photoDrafts.close(slot);
  }

  /** The photo of a form stays while the AI reads it. */
  public isPhotoInScan(slot: PhotoSlot): boolean { return (slot === 'mealPrep' || slot === 'sharedDish') && isFormScanOpen(this.formScanItem(slot)); }

  public async choosePhotoDraft(slot: PhotoSlot, file: Blob): Promise<void> {
    if (this.isPhotoInScan(slot)) return;
    if (await this.photoDrafts.choose(slot, file) && slot === 'mealPrep' && !this.disposed) this.updateMealPrepDraft({});
  }

  public removePhotoDraft(slot: PhotoSlot): void {
    if (this.isPhotoInScan(slot)) return;
    this.photoDrafts.remove(slot);
    if (slot === 'mealPrep') this.updateMealPrepDraft({});
  }

  /** The scan's top photo, for the meal just logged with this id. */
  public keepScanPhoto(photoId: string, photo: Blob): void {
    void this.keepPhoto(photoId, savePhoto(photo, photoId));
  }

  private readonly loadPicture = loadProductPhoto;
  private readonly findPictureAddress = (id: string) => this.packagedProducts.lookUpPicture(id);

  /** The picture of a product that is being logged. It is loaded once: the saved food keeps it for the next time. Its meals
   * without a picture get it too. Nothing points to it before it is stored, so a lost connection leaves no gap behind. */
  private async keepProductPhoto({ id, previewImageUrl }: FoodDefinition): Promise<void> {
    const saved = this.state.customFoods.find(item => item.id === id);
    if (!saved || !offProductIds([id]) || saved.photoId || this.loadingPictures.has(id)) return;
    const photoId = crypto.randomUUID();
    const isWanted = () => !this.disposed && this.loadingPictures.get(id) === photoId;
    this.loadingPictures.set(id, photoId);
    const listed = this.findProduct(id);
    const known = previewImageUrl ?? listed?.previewImageUrl ?? saved.previewImageUrl;
    // Kept with the saved food until the picture is here, for another try after a restart.
    if (known) saved.previewImageUrl = known;
    try {
      // One from the list on the screen that has no address has no picture either.
      const address = known ?? (listed ? undefined : await this.findPictureAddress(id));
      if (!address || !isWanted()) return;
      const photo = await this.loadPicture(address, id.slice('off_'.length));
      if (!isWanted()) return;
      await storeMealPhoto(photoId, photo);
      if (!isWanted()) return;
      for (const food of this.state.customFoods) if (food.id === id) { food.photoId = photoId; delete food.previewImageUrl; }
      for (const meal of this.state.meals) if (meal.foodId === id) meal.photoId ??= photoId;
      this.persistState();
      // A form somewhere else is left alone. That screen shows the picture when it is drawn next.
      if (this.state.currentScreen === 'foodSearch') this.foodSearchListeners.forEach(listener => listener());
      else if (['dashboard', 'diary'].includes(this.state.currentScreen)) this.notify();
    } catch { /* Tried again after a restart, and when the product is logged again. */ } finally {
      if (this.loadingPictures.get(id) === photoId) this.loadingPictures.delete(id);
    }
  }

  /** Adds or replaces the photo of a meal that is already in the diary. */
  public async changeMealPhoto(mealId: string, file: Blob): Promise<void> {
    if (this.state.mealPhotoEdit?.busy || !this.state.meals.some(meal => meal.id === mealId)) return;
    const edit = { mealId, busy: true, error: null as string | null };
    this.state.mealPhotoEdit = edit;
    this.notify();
    let photo: PreparedMealPhoto | null = null;
    try { photo = await this.photoDrafts.prepare(file); }
    catch (error) { edit.error = photoErrorText(error); }
    if (this.disposed) return;
    const meal = photo && this.state.meals.find(item => item.id === mealId);
    if (photo && meal) {
      const photoId = crypto.randomUUID();
      const replaced = meal.photoId;
      meal.photoId = photoId;
      this.persistState();
      if (!await this.keepPhoto(photoId, storeMealPhoto(photoId, photo), replaced)) edit.error = PHOTO_STORAGE_FAILED;
      if (this.disposed) return;
    }
    edit.busy = false;
    this.notify();
  }

  public removeMealPhoto(mealId: string): void {
    const meal = this.state.meals.find(item => item.id === mealId);
    if (!meal?.photoId || this.state.mealPhotoEdit?.busy) return;
    meal.photoId = undefined;
    this.state.mealPhotoEdit = null;
    this.persistState();
    this.cleanUpPhotos();
    this.notify();
  }

  public openMealPhotoViewer(photoId: string, name: string): void {
    this.state.mealPhotoViewer = { photoId, name };
    this.notify();
  }

  public closeMealPhotoViewer(): void {
    this.state.mealPhotoViewer = null;
    this.notify();
  }

  public async deleteFullMealPhotos(): Promise<void> {
    try { await deleteFullPhotos(); } catch { /* The amount shown in settings stays, so it can be tried again. */ }
  }

  public async deleteAllPhotos(): Promise<void> {
    const gone = this.erasePhotos();
    this.changePhotos(() => true);
    await gone;
  }

  private async erasePhotos(): Promise<void> {
    this.photoDrafts.clear();
    this.loadingPictures.clear();
    for (const food of this.state.customFoods) { food.photoId = undefined; delete food.previewImageUrl; }
    this.state.mealPhotoViewer = null;
    try { await deleteAllMealPhotos(); } catch { if (!this.disposed) this.cleanUpPhotos(); }
  }

  // Meal check-ins (N04). They never change meals, goals, water or burned calories.
  private checkInTimer: ReturnType<typeof setTimeout> | null = null;

  private closeHomeCheckIn() {
    if (this.checkInTimer !== null) clearTimeout(this.checkInTimer);
    this.checkInTimer = null;
    this.state.homeCheckIn = null;
  }

  private clearAllCheckIns() {
    this.closeHomeCheckIn();
    this.state.mealCheckIns = {};
    this.state.dismissedCheckInMealIds = [];
  }

  /** Merges, so one question can be answered now and the other later. */
  public saveMealCheckIn(mealId: string, answers: { fullness?: FullnessLevel; energy?: EnergyLevel }, fromHome = false): boolean {
    const meal = this.state.meals.find(item => item.id === mealId);
    if (!meal) return false;
    const previous = this.state.mealCheckIns[mealId];
    const next = sanitizeMealCheckIns({ ...this.state.mealCheckIns, [mealId]: {
      mealId, date: meal.date, checkedAt: new Date().toISOString(),
      fullness: answers.fullness ?? previous?.fullness ?? null,
      energy: answers.energy ?? previous?.energy ?? null,
    } });
    const saved = next[mealId];
    if (!saved) return false;
    this.state.mealCheckIns = next;
    if (fromHome) {
      this.closeHomeCheckIn();
      const done = saved.fullness !== null && saved.energy !== null;
      this.state.homeCheckIn = { mealId, done };
      if (done) this.checkInTimer = setTimeout(() => { this.closeHomeCheckIn(); this.notify(); }, 2000);
    }
    this.persistState();
    this.notify();
    return true;
  }

  public clearMealCheckIn(mealId: string) {
    const { [mealId]: _removed, ...checkIns } = this.state.mealCheckIns;
    this.state.mealCheckIns = checkIns;
    if (this.state.homeCheckIn?.mealId === mealId) this.closeHomeCheckIn();
    this.persistState();
    this.notify();
  }

  public dismissCheckIn(mealId: string) {
    this.state.dismissedCheckInMealIds = [...this.state.dismissedCheckInMealIds.filter(id => id !== mealId), mealId].slice(-MAX_DISMISSED_CHECK_INS);
    if (this.state.homeCheckIn?.mealId === mealId) this.closeHomeCheckIn();
    this.persistState();
    this.notify();
  }

  public getPendingCheckIn(now = new Date()): MealItem | null {
    return pendingCheckIn(this.state.meals, this.state.mealCheckIns, this.state.dismissedCheckInMealIds, now);
  }

  // "Fill my day". It never changes meals, goals or targets.
  public getFillRoom(dateKey: string = getTodayKey()): FillRoom {
    const goals = this.getEffectiveNutritionGoals(dateKey);
    const meals = this.getMealsForDate(dateKey);
    // One unknown value leaves that total unknown.
    const total = (key: 'calories' | 'protein' | 'fat') => meals.reduce<number | null>((sum, meal) => {
      const value = getMealNutrientForDisplay(meal, key);
      return sum === null || value === null ? null : sum + value;
    }, 0);
    // The same fat figure the macros card shows, which in a Mini Cut is the ceiling.
    const gauge = Number.isFinite(goals.fatTarget) && goals.fatTarget > 0
      ? getFatGauge(meals, dateKey, goals.fatTarget, this.state.userProfile.dietProgram ?? 'standard', this.state.userProfile.currentWeightKg)
      : null;
    return roomLeft({ ...goals, fatTarget: gauge?.ceilingGrams ?? goals.fatTarget },
      { calories: total('calories'), protein: total('protein'), fat: total('fat') }, this.getBurnedCalories(dateKey));
  }

  public getFillSuggestions(now = new Date()): FillSuggestion[] {
    const dateKey = formatLocalDateKey(now);
    const recent = this.state.recentFoods.map(entry => this.getFoodDefinitionById(entry.foodId))
      .filter((food): food is FoodDefinition => !!food && !THAI_SINGLE_DISH_CATALOG.some(item => item.id === food.id));
    // An edited copy of a catalog dish takes the place of the built-in one.
    const catalog = THAI_SINGLE_DISH_CATALOG.map(food => this.getFoodDefinitionById(food.id) ?? food);
    return suggestFill({
      room: this.getFillRoom(dateKey), recentFoods: this.state.recentFoods, foods: [...recent, ...catalog],
      mealPrepBatches: this.state.mealPrepBatches, meals: this.state.meals, dateKey, now,
      limit: this.state.userPreferences.detailedMode ? 3 : 2,
    });
  }

  public dismissFillMyDay(dateKey: string) {
    this.state.fillMyDayDismissedOn = dateKey;
    this.state.fillMyDayOpen = false;
    this.persistState();
    this.notify();
  }

  public setFillMyDayOpen(open: boolean) {
    this.state.fillMyDayOpen = open;
    this.notify();
  }

  public setScannedFood(food: ScannedFood | null, notify = true) {
    if (this.disposed || !isVaultUnlocked()) return;
    this.state.lastScannedFood = food;
    this.state.foodScan.review = food ? createScanReview(food, this.state.foodScan.targetDate ?? getTodayKey()) : null;
    if (notify) this.notify();
  }

  public updateFoodScan(patch: Partial<FoodScanState>, notify = true): void {
    if (this.disposed || !isVaultUnlocked()) return;
    Object.assign(this.state.foodScan, patch);
    if (notify) this.notify();
  }

  /** Unsaved strings stay in memory and preserve focused fields during rerenders. */
  public updateFoodScanReview(patch: Partial<FoodScanReview>): void {
    if (this.disposed || !isVaultUnlocked() || !this.state.foodScan.review) return;
    Object.assign(this.state.foodScan.review, patch);
  }

  /** Point the existing review screen at one queued result, keeping each item's unfinished edits. */
  public activateScanReview(itemId: string): boolean {
    if (this.disposed || !isVaultUnlocked()) return false;
    const item = this.state.foodScan.items.find(entry => entry.id === itemId && entry.status === 'review');
    if (!item?.result || !item.review) return false;
    this.state.lastScannedFood = item.result;
    Object.assign(this.state.foodScan, { review: item.review, reviewItemId: item.id, photoUrl: item.photoUrl });
    return true;
  }

  /** `photoId` is where the caller keeps the scan's top photo. */
  public logReviewedScannedFood(photoId?: string): boolean {
    if (this.disposed || !isVaultUnlocked() || this.state.currentScreen !== 'foodResult') return false;
    const food = this.state.lastScannedFood;
    const draft = this.state.foodScan.review;
    if (!food || !draft || validateScanReview(draft)) return false;
    const review = resolveCookingFatDraft(draft);
    if (this.state.meals.some(meal => meal.scanAnalysis?.scanId === food.scanId)) return false;
    const nutrition = reviewedNutrition(review);
    const analysis = buildScanMealAnalysis(food, review);
    if (!sanitizeScanMealAnalysis(analysis, nutrition.fat)) return false;
    const previousMeals = [...this.state.meals];
    const accepted = this.logMeal({
      name: review.name.trim().slice(0, 200), category: review.servingDescription.trim().slice(0, 300),
      date: review.date.trim(), mealType: review.mealType,
      calories: nutrition.calories ?? 0, protein: nutrition.protein ?? 0, carbs: nutrition.carbs ?? 0, fat: nutrition.fat ?? 0,
      nutritionSnapshot: { ...nutrition, calorieSource: food.source === 'manual' || analysis.editedFields.includes('calories') ? 'manual' : food.source,
        micronutrients: food.micronutrients },
      portion: { foodId: `scan-${food.scanId}`, quantity: 1, unit: 'serving', baseAmount: 1, baseUnit: 'serving',
        servingDescription: review.servingDescription.trim().slice(0, 300) },
      foodSource: food.source === 'manual' ? 'quick_log' : food.source, confidence: food.confidence ?? undefined,
      ingredients: food.ingredients, micronutrients: food.micronutrients, scanAnalysis: analysis, icon: 'restaurant',
      // Photo bytes and transient object URLs never enter the main vault.
      photoId,
    });
    if (!accepted) {
      this.state.meals = previousMeals;
      this.notify();
      return false;
    }
    this.state.lastScannedFood = null;
    this.state.foodScan.review = null;
    return true;
  }

  public sendChatMessage(text: string) {
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: 'user',
      text,
      time: 'Just now'
    };
    this.state.chatHistory.push(userMsg);
    this.notify();

    setTimeout(() => {
      if (this.disposed) return;
      let reply = "Keep focus on progressive overload and adequate post-workout nutrition.";
      const lower = text.toLowerCase();
      if (['protein', 'dinner', 'โปรตีน', 'มื้อเย็น'].some(word => lower.includes(word))) {
        reply = "For dinner after heavy resistance training, aim for 40-50g protein like wild salmon or chicken breast with complex carbohydrates to replenish glycogen.";
      } else if (['workout', 'volume', 'ออกกำลัง', 'ฝึก', 'ปริมาณ'].some(word => lower.includes(word))) {
        reply = "Track your total tonnage across sets. Progressive volume increase week over week is the primary driver for hypertrophy.";
      }
      this.state.chatHistory.push({
        id: `coach-${Date.now()}`,
        sender: 'coach',
        text: reply,
        time: 'Just now',
        actionChips: ['Check workout routines', 'Review personal records', 'Ask another question']
      });
      this.notify();
    }, 600);
  }

  public toggleQuickActions(open?: boolean) {
    this.toggleQuickAdd(open);
  }

  public toggleDashboardWidgetDrawer(open?: boolean) {
    this.state.dashboardWidgetDrawerOpen = open ?? !this.state.dashboardWidgetDrawerOpen;
    this.notify();
  }

  public moveDashboardWidget(widgetId: DashboardWidgetId, direction: -1 | 1) {
    const index = this.state.dashboardWidgetOrder.indexOf(widgetId);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= this.state.dashboardWidgetOrder.length) return;
    const order = [...this.state.dashboardWidgetOrder];
    [order[index], order[nextIndex]] = [order[nextIndex], order[index]];
    this.state.dashboardWidgetOrder = order;
    this.persistDashboardWidgetLayout();
    this.notify();
  }

  public getDayContext(dateKey: string = this.state.selectedDate): DayContextId | null {
    return this.state.dayContextByDate[dateKey] ?? null;
  }

  /** Records the day's context only. Goals, meals, water and burned calories are never touched. */
  public setDayContext(dateKey: string, id: DayContextId | null) {
    this.state.dayContextByDate = withDayContext(this.state.dayContextByDate, dateKey, id);
    this.persistState();
    this.notify();
  }

  public getWeeklyFocus(weekStartKey: string): WeeklyFocusId | null {
    return this.state.weeklyFocusByWeekStart[weekStartKey] ?? null;
  }

  /** Records this week's chosen focus only. Goals, meals, water, burned calories and day contexts are never touched. */
  public setWeeklyFocus(weekStartKey: string, id: WeeklyFocusId | null) {
    this.state.weeklyFocusByWeekStart = withWeeklyFocus(this.state.weeklyFocusByWeekStart, weekStartKey, id);
    this.persistState();
    this.notify();
  }

  public toggleDashboardWidget(widgetId: DashboardWidgetId) {
    const hidden = new Set(this.state.hiddenDashboardWidgets);
    if (hidden.has(widgetId)) hidden.delete(widgetId);
    else hidden.add(widgetId);
    this.state.hiddenDashboardWidgets = this.state.dashboardWidgetOrder.filter(id => hidden.has(id));
    this.persistDashboardWidgetLayout();
    this.notify();
  }

  private persistDashboardWidgetLayout() {
    try {
      privateStorage.setItem(DASHBOARD_LAYOUT_STORAGE_KEY, JSON.stringify({
        order: this.state.dashboardWidgetOrder,
        hidden: this.state.hiddenDashboardWidgets
      }));
    } catch {}
  }

  public toggleQuickAdd(open?: boolean) {
    const nextOpen = typeof open === 'boolean' ? open : !this.state.quickAddOpen;
    if (!nextOpen || !this.state.quickAddOpen) {
      this.state.quickAddView = 'primary';
      this.state.selectedSpecialProgramTool = null;
      this.state.specialProgramToolError = false;
    }
    this.state.quickAddOpen = nextOpen;
    this.notify();
  }

  public openQuickAdd() {
    this.toggleQuickAdd(true);
  }

  public closeQuickAdd() {
    this.toggleQuickAdd(false);
  }

  public isSpecialProgramUnlocked(): boolean {
    return isSpecialProgramUnlocked(this.state.userProfile);
  }

  public openQuickAddView(view: AppState['quickAddView'], toolId: SpecialProgramToolId | null = null, toolError = false) {
    if (this.disposed) return;
    const validTool = SPECIAL_PROGRAM_ACTIONS.some(action => action.id === toolId);
    const allowTool = view === 'tool' && this.isSpecialProgramUnlocked() && validTool;
    this.state.quickAddOpen = true;
    this.state.quickAddView = view === 'tool' ? allowTool ? 'tool' : 'special' : view === 'special' ? 'special' : 'primary';
    this.state.selectedSpecialProgramTool = allowTool ? toolId : null;
    this.state.specialProgramToolError = allowTool && toolError;
    this.notify();
  }

  public setInsightRange(range: 7 | 30 | 90) {
    this.state.selectedInsightRange = range;
    try {
      privateStorage.setItem(INSIGHT_RANGE_STORAGE_KEY, String(range));
    } catch {}
    this.notify();
  }

  public setInsightTab(tab: 'calories' | 'macros') {
    this.state.selectedInsightTab = tab;
    this.notify();
  }

  public openScannerMode(mode: 'food' | 'barcode') {
    this.onScreenTransition(this.state.currentScreen, 'scanner');
    this.state.scannerMode = mode;
    this.state.currentScreen = 'scanner';
    this.state.quickAddOpen = false;
    this.notify();
  }

  public addRecentFoodSearch(query: string) {
    const trimmed = query.trim();
    if (!trimmed) return;
    const existing = this.state.recentFoodSearches.filter(q => q.toLowerCase() !== trimmed.toLowerCase());
    this.state.recentFoodSearches = [trimmed, ...existing].slice(0, 10);
    try {
      privateStorage.setItem(RECENT_SEARCHES_STORAGE_KEY, JSON.stringify(this.state.recentFoodSearches));
    } catch {}
    this.notify();
  }

  public clearRecentFoodSearches() {
    this.state.recentFoodSearches = [];
    try {
      privateStorage.removeItem(RECENT_SEARCHES_STORAGE_KEY);
    } catch {}
    this.notify();
  }

  public selectFoodForSearch(food: CatalogFoodItem | null) {
    this.state.selectedFoodForSearch = food;
    this.state.foodSearchServingMultiplier = 1;
    if (food) {
      this.state.foodSearchMealType = food.suggestedMealType;
    }
    this.notify();
  }

  public updateFoodSearchServingMultiplier(delta: number) {
    const current = this.state.foodSearchServingMultiplier;
    const updated = Math.max(0.25, Math.min(10, Math.round((current + delta) * 100) / 100));
    this.state.foodSearchServingMultiplier = updated;
    this.notify();
  }

  public setFoodSearchMealType(mealType: MealType) {
    this.state.foodSearchMealType = mealType;
    this.notify();
  }

  // ==========================================
  // FITNESS WORKOUT FLOW METHODS
  // ==========================================

  public setFitnessSubView(view: FitnessSubView) {
    this.state.fitnessSubView = view;
    if (view !== 'active' && this.state.activeWorkout) this.state.activeWorkout.restTimerOpen = false;
    this.notify();
  }

  public setFitnessPlannerMode(mode: FitnessPlannerMode) {
    this.state.fitnessPlannerMode = mode;
    this.notify();
  }

  public setPlannerCalendarMonth(year: number, month: number) {
    this.state.plannerCalendarYear = year;
    this.state.plannerCalendarMonth = month;
    this.notify();
  }

  public nextPlannerMonth() {
    let year = this.state.plannerCalendarYear;
    let month = this.state.plannerCalendarMonth + 1;
    if (month > 12) {
      month = 1;
      year++;
    }
    this.setPlannerCalendarMonth(year, month);
  }

  public prevPlannerMonth() {
    let year = this.state.plannerCalendarYear;
    let month = this.state.plannerCalendarMonth - 1;
    if (month < 1) {
      month = 12;
      year--;
    }
    this.setPlannerCalendarMonth(year, month);
  }

  public goToPlannerCurrentMonth() {
    const now = new Date();
    this.setPlannerCalendarMonth(now.getFullYear(), now.getMonth() + 1);
  }

  public openPlannerDateDetail(dateKey: string) {
    this.state.selectedPlannerDate = dateKey;
    this.state.plannerDetailModalOpen = true;
    this.notify();
  }

  public closePlannerDateDetail() {
    this.state.plannerDetailModalOpen = false;
    this.notify();
  }

  public openWeeklyProgramEditor() {
    this.state.plannerWeeklyEditorOpen = true;
    this.notify();
  }

  public closeWeeklyProgramEditor() {
    this.state.plannerWeeklyEditorOpen = false;
    this.notify();
  }

  public saveWeeklyProgramTemplate(days: Partial<Record<WeekdayNumber, PlannedWorkoutType>>, name?: string) {
    const existing = this.state.weeklyFitnessTemplate;
    const template: WeeklyProgramTemplate = {
      id: existing?.id || `template-${Date.now()}`,
      name: name || existing?.name || 'My Weekly Program',
      days,
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    this.state.weeklyFitnessTemplate = template;
    this.persistState();
    this.showPlannerToast('Weekly program saved');
    this.notify();
  }

  public checkMonthHasExistingSchedule(year: number, month: number): boolean {
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}-`;
    return Object.keys(this.state.scheduledWorkouts).some(k => k.startsWith(monthPrefix));
  }

  public applyWeeklyTemplateToMonth(year: number, month: number, forceOverwrite = false) {
    const template = this.state.weeklyFitnessTemplate;
    if (!template) {
      this.showPlannerToast('Please configure a weekly routine first');
      return;
    }

    if (!forceOverwrite && this.checkMonthHasExistingSchedule(year, month)) {
      this.state.plannerConfirmOverwriteMonth = { year, month };
      this.notify();
      return;
    }

    const newScheduled = expandWeeklyTemplateToMonth(
      template,
      year,
      month,
      forceOverwrite ? {} : this.state.scheduledWorkouts
    );

    this.state.scheduledWorkouts = {
      ...this.state.scheduledWorkouts,
      ...newScheduled
    };

    this.state.plannerConfirmOverwriteMonth = null;
    this.state.plannerWeeklyEditorOpen = false;
    this.persistState();

    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    this.showPlannerToast(tr('Applied to {0} {1}', tr(monthNames[month - 1]), year));
    this.notify();
  }

  public cancelPlannerConfirmOverwrite() {
    this.state.plannerConfirmOverwriteMonth = null;
    this.notify();
  }

  public applyWeeklyTemplateToCurrentWeek() {
    const template = this.state.weeklyFitnessTemplate;
    if (!template) {
      this.showPlannerToast('Please configure a weekly routine first');
      return;
    }

    const newScheduled = expandWeeklyTemplateToWeek(
      template,
      new Date(),
      this.state.scheduledWorkouts
    );

    this.state.scheduledWorkouts = {
      ...this.state.scheduledWorkouts,
      ...newScheduled
    };

    this.state.plannerWeeklyEditorOpen = false;
    this.persistState();
    this.showPlannerToast('Applied routine to this week');
    this.notify();
  }

  public setScheduledWorkoutForDate(dateKey: string, workout: PlannedWorkoutType) {
    this.state.scheduledWorkouts[dateKey] = {
      dateKey,
      workout,
      source: 'manual_override'
    };
    this.persistState();
    const actionLabel = workout.type === 'rest' ? 'Rest day scheduled' : 'Workout changed for this date';
    this.showPlannerToast(actionLabel);
    this.notify();
  }

  public removeScheduledWorkoutForDate(dateKey: string) {
    if (this.state.scheduledWorkouts[dateKey]) {
      delete this.state.scheduledWorkouts[dateKey];
      this.persistState();
      this.showPlannerToast('Removed from plan');
      this.notify();
    }
  }

  public startWorkoutFromPlan(dateKey: string, presetId: string) {
    const preset = WORKOUT_PRESETS.find(p => p.id === presetId);
    if (!preset) return;

    this.state.selectedPresetId = presetId;
    this.state.draftWorkout = createWorkoutExercisesFromPreset(preset);
    this.state.draftWorkoutTitle = null;
    this.state.selectedPlannerDate = dateKey;
    this.state.plannerDetailModalOpen = false;
    this.state.fitnessSubView = 'setup';
    this.notify();
  }

  public resetAllFitnessPrograms() {
    resetFitnessPlannerState(this.state);
    this.persistState();
    this.showPlannerToast('All fitness programs have been reset');
    this.notify();
  }

  public showPlannerToast(message: string) {
    this.state.plannerToastMessage = tr(message);
    this.notify();
    setTimeout(() => {
      if (this.disposed) return;
      if (this.state.plannerToastMessage === tr(message)) {
        this.state.plannerToastMessage = null;
        this.notify();
      }
    }, 2800);
  }

  public selectWorkoutType(presetId: string) {
    const preset = WORKOUT_PRESETS.find(p => p.id === presetId);
    if (!preset) return;
    this.state.selectedPresetId = presetId;
    this.state.draftWorkout = createWorkoutExercisesFromPreset(preset);
    this.state.draftWorkoutTitle = null;
    this.prepareStartingLoads(this.state.draftWorkout);
    this.state.fitnessSubView = 'setup';
    this.notify();
  }

  // --- Meal prep batches ---

  private saveMealPrepBatches(batches: MealPrepBatch[]) {
    this.state.mealPrepBatches = batches;
    this.persistState();
    this.notify();
  }

  /** Returns the new batch id, or null when the input is unusable or 30 batches already exist. */
  public createMealPrepBatch(input: MealPrepBatchInput): string | null {
    if (this.state.mealPrepBatches.length >= MAX_MEAL_PREP_BATCHES) return null;
    const batch = buildMealPrepBatch(`prep-${crypto.randomUUID()}`, input);
    if (!batch) return null;
    this.saveMealPrepBatches([batch, ...this.state.mealPrepBatches]);
    return batch.id;
  }

  /** False when the batch is gone, the patch is unusable, or it changes box sizes after a box was logged. */
  public updateMealPrepBatch(id: string, patch: Partial<MealPrepBatchInput>): boolean {
    const current = this.state.mealPrepBatches.find(batch => batch.id === id);
    if (!current) return false;
    const shares = patch.shares ?? current.shares;
    const sharesChanged = shares.length !== current.shares.length || shares.some((share, i) => share !== current.shares[i]);
    if (sharesChanged && current.loggedMealIds.some(mealId => mealId !== null)) return false;
    const next = buildMealPrepBatch(id, { ...current, ...patch }, current);
    if (!next) return false;
    this.saveMealPrepBatches(this.state.mealPrepBatches.map(batch => batch.id === id ? next : batch));
    return true;
  }

  public archiveMealPrepBatch(id: string): void {
    this.saveMealPrepBatches(this.state.mealPrepBatches.map(batch => batch.id === id
      ? { ...batch, archived: true, updatedAt: new Date().toISOString() } : batch));
  }

  /** Meals already logged from the batch stay in the diary. */
  public deleteMealPrepBatch(id: string): void {
    this.cleanUpPhotos();
    this.saveMealPrepBatches(this.state.mealPrepBatches.filter(batch => batch.id !== id));
  }

  public cookMealPrepBatchAgain(id: string): string | null {
    const source = this.state.mealPrepBatches.find(batch => batch.id === id);
    if (!source) return null;
    return this.createMealPrepBatch({ name: source.name, cookedOn: getTodayKey(),
      ingredients: structuredClone(source.ingredients), shares: [...source.shares], photoId: source.photoId });
  }

  /** False, with nothing logged, when the box is already logged or does not exist. */
  public logMealPrepBox(batchId: string, boxIndex: number, mealType: MealType, date?: string): boolean {
    const batch = this.state.mealPrepBatches.find(item => item.id === batchId);
    if (!batch || batch.archived || batch.loggedMealIds[boxIndex] !== null) return false;
    const nutrition = boxNutrition(batch, boxIndex);
    const name = tr('{0} · box {1} of {2}', batch.name, boxIndex + 1, batch.shares.length);
    const mealCount = this.state.meals.length;
    this.logMeal({
      name, mealType, date,
      calories: nutrition.calories ?? 0,
      protein: nutrition.protein ?? undefined,
      carbs: nutrition.carbs ?? undefined,
      fat: nutrition.fat ?? undefined,
      nutritionSnapshot: nutrition,
      foodSource: 'meal_prep',
      category: tr('Meal prep'),
      icon: 'kitchen',
      photoId: batch.photoId,
    });
    if (this.state.meals.length === mealCount) return false;
    const meal = this.state.meals[0]!;
    meal.mealPrepRef = { batchId, boxIndex };
    meal.offProductIds = offProductIds(batch.ingredients.map(item => item.foodId));
    this.saveMealPrepBatches(this.state.mealPrepBatches.map(item => item.id === batchId
      ? { ...item, loggedMealIds: item.loggedMealIds.map((mealId, i) => i === boxIndex ? meal.id : mealId), updatedAt: new Date().toISOString() }
      : item));
    return true;
  }

  public openMealPrepLog(batchId: string, mealType: MealType): void {
    const batch = this.state.mealPrepBatches.find(item => item.id === batchId);
    const boxIndex = batch && !batch.archived ? nextOpenBox(batch) : null;
    if (boxIndex === null) return;
    this.state.mealPrepLogTarget = { batchId, boxIndex, mealType };
    this.notify();
  }

  public setMealPrepLogMealType(mealType: MealType): void {
    if (!this.state.mealPrepLogTarget) return;
    this.state.mealPrepLogTarget = { ...this.state.mealPrepLogTarget, mealType };
    this.notify();
  }

  public closeMealPrepLog(): void {
    this.state.mealPrepLogTarget = null;
    this.notify();
  }

  public openMealPrepEditor(batchId?: string): void {
    const batch = this.state.mealPrepBatches.find(item => item.id === batchId);
    this.photoDrafts.open('mealPrep', batch?.photoId);
    this.state.mealPrepDraft = {
      batchId: batch?.id ?? null,
      name: batch?.name ?? '',
      cookedOn: batch?.cookedOn ?? getTodayKey(),
      ingredients: structuredClone(batch?.ingredients ?? []),
      shares: [...(batch?.shares ?? [1, 1, 1, 1])],
      equalShares: batch ? batch.shares.every(share => share === batch.shares[0]) : true,
      sharesLocked: !!batch?.loggedMealIds.some(mealId => mealId !== null),
      query: '',
      manual: { name: '', calories: '', protein: '', carbs: '', fat: '' },
      manualOpen: false,
      dirty: false,
      error: null,
    };
    this.notify();
  }

  public closeMealPrepEditor(): void {
    this.photoDrafts.close('mealPrep');
    this.foodPicker.reset();
    this.state.mealPrepDraft = null;
    this.state.isSetPortionOpen = false;
    this.state.activePortionFood = null;
    this.notify();
  }

  /** Typing changes the draft quietly so focus stays put; structural changes redraw. */
  public updateMealPrepDraft(patch: Partial<MealPrepDraft>, redraw = true): void {
    if (!this.state.mealPrepDraft) return;
    Object.assign(this.state.mealPrepDraft, { dirty: true, error: null }, patch);
    if (redraw) this.notify();
  }

  public saveMealPrepDraft(): boolean {
    const draft = this.state.mealPrepDraft;
    if (!draft) return false;
    const shares = draft.equalShares && !draft.sharesLocked ? draft.shares.map(() => 1) : draft.shares;
    const ingredients = this.mealPrepIngredients();
    const error = isFormScanOpen(this.formScanItem('mealPrep')) ? SCAN_NOT_FINISHED : !draft.name.trim() ? 'Give this dish a name first.'
      : !draft.cookedOn ? 'Choose the day you cooked it.'
        : ingredients.length === 0 ? 'Add at least one ingredient.'
          : validateShares(shares);
    const { photoId, busy } = this.photoDrafts.get('mealPrep');
    if (busy) return false;
    const input = { name: draft.name, cookedOn: draft.cookedOn, ingredients, shares, photoId };
    const saved = !error && (draft.batchId ? this.updateMealPrepBatch(draft.batchId, input) : this.createMealPrepBatch(input) !== null);
    if (!saved) {
      draft.error = error ?? (!draft.batchId && this.state.mealPrepBatches.length >= MAX_MEAL_PREP_BATCHES
        ? 'You can keep up to 30 batches. Delete an old one first.' : 'This batch could not be saved.');
      this.notify();
      return false;
    }
    this.commitPhotoDraft('mealPrep');
    this.cleanUpPhotos();
    this.closeMealPrepEditor();
    return true;
  }

  /** Takes the food and amount chosen in the portion sheet as an ingredient of the draft. */
  public addSelectedFoodToMealPrepDraft(): boolean {
    const draft = this.state.mealPrepDraft;
    const food = this.state.activePortionFood;
    const calc = this.calculateSelectedPortionNutrition();
    if (!draft || !food || !calc || calc.error || calc.multiplier <= 0) return false;
    const { micronutrients: _omitted, ...nutrition } = calc.nutrition;
    this.state.isSetPortionOpen = false;
    this.state.activePortionFood = null;
    this.foodPicker.reset();
    this.updateMealPrepDraft({ query: '', ingredients: [...draft.ingredients, {
      id: `ingredient-${crypto.randomUUID()}`, foodId: food.id, name: foodLabel(food, food.name),
      amountLabel: `${formatDisplayNumber(this.state.activePortionQuantity)} ${tr(this.state.activePortionUnit)}`,
      nutrition,
    }] });
    return true;
  }

  // --- A photo scanned in a form ---

  /** The scan of the photo in this form, while it is under way or has failed. */
  public formScanItem(form: FormScanSlot): FoodScanItem | undefined {
    return this.state.foodScan.items.find(item => item.form === form);
  }

  /** What the last scan has filled into the open form. */
  public formScanFill(form: FormScanSlot): FormScanFill | undefined { return (form === 'mealPrep' ? this.state.mealPrepDraft : this.state.sharedDishSheet)?.scan; }

  /** Fills the open form from a scan of its photo. False when the form is closed. The queue draws the page. */
  public fillFormFromScan(form: FormScanSlot, food: ScannedFood, photoId: string | undefined): boolean {
    if (form === 'sharedDish') {
      const sheet = this.state.sharedDishSheet;
      if (!sheet) return false;
      const scan = scanFill(food, photoId, { name: MAX_DISH_NAME, amountLabel: MAX_AMOUNT_LABEL });
      this.updateSharedDishSheet({ manual: fillFields(sheet.manual, scan, sheet.scan), scan });
      return true;
    }
    const draft = this.state.mealPrepDraft;
    if (!draft) return false;
    const scan = scanFill(food, photoId, { name: MAX_MEAL_PREP_NAME, amountLabel: MAX_MEAL_PREP_NAME });
    // The photo is of the finished dish: its name is the batch's name, and its numbers are an ingredient typed by hand.
    this.updateMealPrepDraft({ name: !draft.name.trim() || draft.name === draft.scan?.fields.name ? scan.fields.name : draft.name,
      manual: fillFields(draft.manual, scan, draft.scan), scan, manualOpen: true }, false);
    return true;
  }

  /** The by-hand ingredient as it is saved, or null without a name. */
  public manualMealPrepIngredient(): MealPrepIngredient | null {
    const draft = this.state.mealPrepDraft;
    const name = draft?.manual.name.trim();
    if (!draft || !name) return null;
    return { id: `ingredient-${crypto.randomUUID()}`, name,
      amountLabel: isStillScanned(draft.manual, draft.scan) ? draft.scan.fields.amountLabel : '', nutrition: formNutrition(draft.manual, draft.scan) };
  }

  /** What a save takes. The scan of the finished dish is the batch, unless there are ingredients already: then nothing is counted twice unseen. */
  public mealPrepIngredients(): MealPrepIngredient[] {
    const draft = this.state.mealPrepDraft;
    const scanned = draft?.scan && !draft.ingredients.length ? this.manualMealPrepIngredient() : null;
    return scanned ? [scanned] : draft?.ingredients ?? [];
  }

  // --- Shared dishes ---

  private saveSharedTable(table: SharedTableDraft | null) {
    this.state.sharedTableDraft = table ? { ...table, updatedAt: new Date().toISOString() } : null;
    this.persistState();
    this.notify();
  }

  public startSharedTable(mealType: MealType = mealTypeForTime(), date: string = getTodayKey()): void {
    if (this.state.sharedTableDraft) this.cleanUpPhotos();
    this.saveSharedTable({ id: `table-${crypto.randomUUID()}`, people: 2, mealType, date, dishes: [], updatedAt: '' });
  }

  /** Resumes the unlogged table, or starts one. `date` moves it to that day. */
  public openSharedTable(date?: string): void {
    const table = this.state.sharedTableDraft;
    if (!table) this.startSharedTable(undefined, date);
    else if (date && table.date !== date) this.saveSharedTable({ ...table, date });
    this.setScreen('sharedTable');
  }

  public updateSharedTable(patch: Partial<Pick<SharedTableDraft, 'people' | 'mealType' | 'date'>>): void {
    const table = this.state.sharedTableDraft;
    if (!table) return;
    const next = { ...table, ...patch };
    this.saveSharedTable({ ...next, people: clampPeople(next.people) });
  }

  /** False when there is no table, it is full, or the dish has no usable name. */
  public addSharedDish(dish: SharedDish): boolean {
    const table = this.state.sharedTableDraft;
    const clean = cleanSharedDish(dish);
    if (!table || !clean || table.dishes.length >= MAX_SHARED_DISHES) return false;
    this.saveSharedTable({ ...table, dishes: [...table.dishes, clean] });
    return true;
  }

  public updateSharedDish(id: string, patch: Partial<Omit<SharedDish, 'id'>>): boolean {
    const table = this.state.sharedTableDraft;
    const current = table?.dishes.find(dish => dish.id === id);
    const clean = current && cleanSharedDish({ ...current, ...patch });
    if (!table || !clean) return false;
    this.saveSharedTable({ ...table, dishes: table.dishes.map(dish => dish.id === id ? clean : dish) });
    return true;
  }

  public removeSharedDish(id: string): void {
    const table = this.state.sharedTableDraft;
    if (!table) return;
    this.saveSharedTable({ ...table, dishes: table.dishes.filter(dish => dish.id !== id) });
    this.cleanUpPhotos();
  }

  public clearSharedTable(): void {
    this.state.sharedDishSheet = null;
    this.saveSharedTable(null);
    this.cleanUpPhotos();
  }

  /** Logs the user's share of each eaten dish. Returns how many meals were added. */
  public logSharedTable(): number {
    const table = this.state.sharedTableDraft;
    if (this.sharedTableLogging || !table || validateDraft(table)) return 0;
    this.sharedTableLogging = true;
    try {
      // Cleared first: a second tap finds no table to log again.
      this.state.sharedTableDraft = null;
      const language = getLanguage();
      let logged = 0;
      for (const dish of table.dishes) {
        const fraction = shareFraction(dish.choice, table.people);
        if (fraction <= 0) continue;
        const nutrition = myShare(dish, table.people);
        const name = tr('{0} · my share ({1})', dish.name, shortShare(dish.choice, table.people, language));
        const before = this.state.meals.length;
        this.logMeal({
          name, mealType: table.mealType, date: table.date,
          calories: nutrition.calories ?? 0,
          protein: nutrition.protein ?? undefined,
          carbs: nutrition.carbs ?? undefined,
          fat: nutrition.fat ?? undefined,
          micronutrients: nutrition.micronutrients,
          nutritionSnapshot: nutrition,
          portion: { foodId: dish.id, quantity: 1, unit: 'serving', baseAmount: fraction, baseUnit: 'serving',
            servingDescription: shareLabel(dish.choice, table.people, language) },
          foodSource: 'shared_table',
          category: dish.amountLabel || tr('Shared dishes'),
          icon: 'groups',
          photoId: dish.photoId ?? (dish.foodId ? this.getFoodDefinitionById(dish.foodId)?.photoId : undefined),
        });
        if (this.state.meals.length === before) continue;
        this.state.meals[0]!.sharedTableRef = { tableId: table.id, fraction, ...(dish.amountLabel ? { amountLabel: dish.amountLabel } : {}) };
        this.state.meals[0]!.offProductIds = offProductIds([dish.foodId]);
        logged++;
      }
      this.persistState();
      // Dishes nobody here ate leave their photos behind.
      this.cleanUpPhotos();
      this.notify();
      return logged;
    } finally {
      this.sharedTableLogging = false;
    }
  }

  public openSharedDishSheet(dishId?: string): void {
    const dish = this.state.sharedTableDraft?.dishes.find(item => item.id === dishId);
    const text = (value: number | null | undefined) => typeof value === 'number' ? String(value) : '';
    this.photoDrafts.open('sharedDish', dish?.photoId);
    this.state.sharedDishSheet = {
      editingId: dish?.id ?? null, query: '', error: null,
      manual: { name: dish?.name ?? '', amountLabel: dish?.amountLabel ?? '',
        calories: text(dish?.totalNutrition.calories), protein: text(dish?.totalNutrition.protein),
        carbs: text(dish?.totalNutrition.carbs), fat: text(dish?.totalNutrition.fat) },
    };
    this.notify();
  }

  public closeSharedDishSheet(): void {
    this.photoDrafts.close('sharedDish');
    this.foodPicker.reset();
    this.state.sharedDishSheet = null;
    this.state.isSetPortionOpen = false;
    this.state.activePortionFood = null;
    this.notify();
  }

  /** Typing changes the sheet quietly so focus stays put. */
  public updateSharedDishSheet(patch: Partial<SharedDishSheet>, redraw = false): void {
    if (!this.state.sharedDishSheet) return;
    Object.assign(this.state.sharedDishSheet, { error: null }, patch);
    if (redraw) this.notify();
  }

  public saveManualSharedDish(): boolean {
    const sheet = this.state.sharedDishSheet;
    if (!sheet) return false;
    if (isFormScanOpen(this.formScanItem('sharedDish'))) { this.updateSharedDishSheet({ error: SCAN_NOT_FINISHED }, true); return false; }
    const { name, amountLabel } = sheet.manual;
    const macros = formNutrition(sheet.manual, sheet.scan);
    // The vitamins and minerals of the scan belong to its own numbers only.
    const micronutrients = isStillScanned(sheet.manual, sheet.scan) ? sheet.scan.micronutrients : undefined;
    const current = this.state.sharedTableDraft?.dishes.find(dish => dish.id === sheet.editingId);
    const { photoId, busy } = this.photoDrafts.get('sharedDish');
    if (busy) return false;
    let saved = false;
    if (current) {
      // Changed numbers no longer match the database food's other nutrients.
      const same = (['calories', 'protein', 'carbs', 'fat'] as const).every(key => current.totalNutrition[key] === macros[key]);
      saved = this.updateSharedDish(current.id, { name, amountLabel, photoId,
        totalNutrition: same && !micronutrients ? current.totalNutrition : macros, micronutrients: micronutrients ?? (same ? current.micronutrients : undefined) });
    } else {
      saved = this.addSharedDish({ id: `dish-${crypto.randomUUID()}`, name, amountLabel, totalNutrition: macros, micronutrients, choice: { kind: 'equal' }, photoId });
    }
    if (!saved) {
      this.updateSharedDishSheet({ error: name.trim() ? 'A table can hold up to 12 dishes.' : 'Give the dish a name first.' }, true);
      return false;
    }
    this.commitPhotoDraft('sharedDish');
    if (current) this.cleanUpPhotos();
    this.closeSharedDishSheet();
    return true;
  }

  /** Takes the food and amount chosen in the portion sheet as a whole dish on the table. */
  public addSelectedFoodToSharedTable(): boolean {
    const food = this.state.activePortionFood;
    const calc = this.calculateSelectedPortionNutrition();
    const { photoId, busy } = this.photoDrafts.get('sharedDish');
    if (!this.state.sharedDishSheet || busy || !food || !calc || calc.error || calc.multiplier <= 0) return false;
    const { micronutrients, ...totalNutrition } = calc.nutrition;
    const added = this.addSharedDish({
      id: `dish-${crypto.randomUUID()}`, foodId: food.id, name: foodLabel(food, food.name),
      amountLabel: `${formatDisplayNumber(this.state.activePortionQuantity)} ${tr(this.state.activePortionUnit)}`,
      totalNutrition, micronutrients, choice: { kind: 'equal' }, photoId,
    });
    if (added) { this.commitPhotoDraft('sharedDish'); this.closeSharedDishSheet(); }
    return added;
  }

  public showSharedTableToast(toast: AppState['sharedTableToast']): void {
    this.state.sharedTableToast = toast;
    this.notify();
  }

  // --- Type how you ate: the whole meal as one sentence, read on this device ---

  /** Goes on with the text that was left, if there is one. */
  public openTypeMeal(): void {
    this.state.typeMealDraft ??= { text: '', readText: '', refused: null, rows: [], removed: [], chosen: {}, mealType: null, sentenceMeal: null,
      date: null, dayOffset: 0, editing: null, handedOver: null, error: null };
    this.setScreen('typeMeal');
  }

  /** The user's own foods first, then what they log often. */
  private typeMealFoods(): { all: FoodDefinition[]; preferred: FoodDefinition[] } {
    const often = [...this.state.recentFoods].sort((a, b) => b.useCount - a.useCount).flatMap(entry => this.getFoodDefinitionById(entry.foodId) ?? []);
    const byUse = new Map(often.map((food, index) => [food.id, index]));
    const mine = [...this.state.customFoods].sort((a, b) => (byUse.get(a.id) ?? Infinity) - (byUse.get(b.id) ?? Infinity) || 0);
    const preferred = [...new Map([...mine, ...often].map(food => [food.id, food])).values()];
    return { preferred, all: [...preferred, ...BUILT_IN_FOOD_DEFINITIONS.filter(food => !preferred.some(item => item.id === food.id))] };
  }

  /** Without a notification, so that drawing the page again never takes a letter away. */
  public setTypeMealText(text: string): void {
    if (this.state.typeMealDraft) this.state.typeMealDraft.text = text;
  }

  /** Makes the rows. What was chosen or removed for a food that is still in the text stays. */
  public readTypeMeal(): void {
    const draft = this.state.typeMealDraft;
    if (!draft || draft.readText === draft.text) return;
    const { all, preferred } = this.typeMealFoods();
    const parsed = parseMealSentence(draft.text, knowsFood(all));
    const seen = new Map<string, number>();
    const rows = parsed.items.map((item): TypeMealRow => {
      const words = JSON.stringify([item.text, item.quantity, item.unit, item.vague]);
      const count = (seen.get(words) ?? 0) + 1;
      seen.set(words, count);
      const key = `${words}#${count}`;
      const match = matchParsedItem(item, all, preferred);
      const chosen = draft.chosen[key] ?? { foodId: match.food?.id ?? null, amount: match.food ? amountOf(item, match.food) : null };
      return { key, item, alternativeIds: match.alternatives.map(food => food.id), ...chosen };
    });
    const isHere = (key: string) => rows.some(row => row.key === key);
    const removed = draft.removed.filter(isHere);
    this.state.typeMealDraft = { ...draft, readText: draft.text, refused: parsed.refused, sentenceMeal: parsed.mealType, dayOffset: parsed.dayOffset, removed, error: null,
      chosen: Object.fromEntries(Object.entries(draft.chosen).filter(([key]) => isHere(key))),
      rows: rows.filter(row => !removed.includes(row.key)), editing: draft.editing && isHere(draft.editing.key) ? draft.editing : null };
  }

  /** The food or the amount the user picked for a row. Another food starts with the amount of the sentence, if it fits. */
  public chooseTypeMeal(key: string, choice: { foodId?: string; amount?: TypeMealRow['amount'] }, notify = true): void {
    const draft = this.state.typeMealDraft, row = draft?.rows.find(item => item.key === key);
    if (!draft || !row) return;
    if (choice.foodId && choice.foodId !== row.foodId) {
      const food = this.getFoodDefinitionById(choice.foodId);
      if (!food) return;
      if (row.foodId) row.alternativeIds = [row.foodId, ...row.alternativeIds.filter(id => id !== food.id && id !== row.foodId)].slice(0, 3);
      row.foodId = food.id;
      row.amount = amountOf(row.item, food);
      draft.editing = null;
    }
    if (choice.amount !== undefined) row.amount = choice.amount;
    draft.chosen[key] = { foodId: row.foodId, amount: row.amount };
    draft.error = null;
    if (notify) this.notify();
  }

  public editTypeMealRow(key: string | null, query = ''): void {
    const draft = this.state.typeMealDraft;
    if (!draft) return;
    draft.editing = key === null ? null : { key, query };
    this.notify();
  }

  /** Without a notification: only the results below the field are drawn again. */
  public searchTypeMealFood(query: string): void {
    const editing = this.state.typeMealDraft?.editing;
    if (editing) editing.query = query.slice(0, 120);
  }

  public removeTypeMealRow(key: string): void {
    const draft = this.state.typeMealDraft;
    if (!draft) return;
    draft.rows = draft.rows.filter(row => row.key !== key);
    if (!draft.removed.includes(key)) draft.removed.push(key);
    if (draft.editing?.key === key) draft.editing = null;
    draft.error = null;
    this.notify();
  }

  public setTypeMealWhen(patch: { mealType?: MealType; date?: string }): void {
    if (!this.state.typeMealDraft) return;
    Object.assign(this.state.typeMealDraft, patch);
    this.notify();
  }

  public getTypeMealWhen(): { mealType: MealType; date: string } {
    const draft = this.state.typeMealDraft;
    return { mealType: draft?.mealType ?? draft?.sentenceMeal ?? mealTypeForTime(),
      date: draft?.date ?? formatLocalDateKey(addDays(parseLocalDateKey(this.state.selectedDate), draft?.dayOffset ?? 0)) };
  }

  /** A food the app does not know is found or typed in on the usual page, for the same meal and day. */
  public handOverTypeMealRow(key: string, screen: 'foodSearch' | 'quickLog'): void {
    const draft = this.state.typeMealDraft, row = draft?.rows.find(item => item.key === key);
    if (!draft || !row) return;
    const { mealType, date } = this.getTypeMealWhen();
    // The day is kept as it is now: "yesterday" must not be counted again from the day chosen here.
    draft.mealType = mealType; draft.date = date;
    this.selectDate(date);
    this.state.foodSearchMealType = mealType;
    if (screen === 'foodSearch') this.setFoodSearchQuery(row.item.text);
    draft.handedOver = key;
    this.setScreen(screen);
  }

  public getTypeMealHandOver(): { name: string; mealType: MealType } | null {
    const draft = this.state.typeMealDraft, row = draft?.handedOver ? draft.rows.find(item => item.key === draft.handedOver) : undefined;
    return row ? { name: row.item.text, mealType: this.getTypeMealWhen().mealType } : null;
  }

  /** After a food was logged: the diary, or the rest of the typed meal it came from. */
  public showLoggedMeal(): void {
    const draft = this.state.typeMealDraft;
    if (!draft?.handedOver) { this.setScreen('diary'); return; }
    draft.removed.push(draft.handedOver);
    draft.rows = draft.rows.filter(row => row.key !== draft.handedOver);
    if (!draft.rows.length) this.state.typeMealDraft = null;
    this.setScreen(draft.rows.length ? 'typeMeal' : 'diary');
  }

  private loggedSentenceItems = new WeakSet<object>();
  private isLoggingSentence = false;

  /** Logs each food once, however often it is called with the same items. Stops at the first one that cannot be saved. */
  public logSentenceItems(items: readonly SentenceItem[], mealType: MealType, date: string): { logged: number; saved: string[]; failed: string | null } {
    const saved: string[] = [];
    if (this.isLoggingSentence || this.disposed) return { logged: 0, saved, failed: null };
    this.isLoggingSentence = true;
    try {
      for (const item of items) {
        if (this.loggedSentenceItems.has(item)) continue;
        const { food } = item;
        const draft = toMealDraft(food, item.amount);
        const before = { meals: this.state.meals, recentFoods: this.state.recentFoods };
        // Copies, so that a meal that could not be saved leaves nothing behind.
        this.state.meals = [...before.meals]; this.state.recentFoods = [...before.recentFoods];
        let isSaved = false;
        try {
          isSaved = !!draft && this.logMeal({ date, mealType, foodId: food.id, name: food.name, portion: draft.portion, nutritionSnapshot: draft.nutrition, foodSource: food.source,
            category: food.brand ? `${food.brand} • ${draft.portion.servingDescription}` : draft.portion.servingDescription,
            calories: draft.nutrition.calories ?? 0, protein: draft.nutrition.protein ?? undefined, carbs: draft.nutrition.carbs ?? undefined, fat: draft.nutrition.fat ?? undefined,
            icon: food.icon, micronutrients: draft.nutrition.micronutrients, photoId: food.photoId, offProductIds: food.variantOf ? offProductIds([food.variantOf]) : undefined });
        } catch { /* Counts as not saved. */ }
        if (!isSaved) {
          Object.assign(this.state, before);
          this.persistState();
          this.notify();
          return { logged: saved.length, saved, failed: food.name };
        }
        this.loggedSentenceItems.add(item);
        saved.push(food.name);
      }
      return { logged: saved.length, saved, failed: null };
    } finally {
      this.isLoggingSentence = false;
    }
  }

  /** Null when something is still missing, or nothing is left to save. */
  public saveTypeMeal(): { logged: number; failed: string | null } | null {
    const draft = this.state.typeMealDraft;
    if (!draft || this.isLoggingSentence) return null;
    // Words typed a moment ago were not reviewed yet: they are shown first.
    if (draft.text !== draft.readText) { this.readTypeMeal(); this.notify(); return null; }
    if (!draft.rows.length) return null;
    const items = draft.rows.flatMap(({ foodId, amount }) => {
      const food = foodId ? this.getFoodDefinitionById(foodId) : undefined;
      return food && amount && toMealDraft(food, amount) ? [{ food, amount }] : [];
    });
    if (items.length !== draft.rows.length) return null;
    const { mealType, date } = this.getTypeMealWhen();
    const { logged, saved, failed } = this.logSentenceItems(items, mealType, date);
    if (failed !== null) {
      const done = draft.rows.slice(0, logged).map(row => row.key);
      draft.removed.push(...done);
      draft.rows = draft.rows.slice(logged);
      draft.mealType = mealType; draft.date = date;
      const label = (name: string) => foodLabel(items.find(item => item.food.name === name)!.food, name);
      draft.error = saved.length ? tr('Saved: {0}. Could not save {1}. Try again.', saved.map(label).join(', '), label(failed)) : tr('Could not save {0}. Try again.', label(failed));
      this.notify();
      return { logged, failed };
    }
    this.state.typeMealDraft = null;
    this.selectDate(date);
    this.setScreen('diary');
    this.showSharedTableToast({ count: logged, mealType, date, typed: true });
    return { logged, failed };
  }

  // --- Same as before ---

  /** Items already copied since the sheet was opened, so that a second press adds nothing. */
  private loggedRepeats = new Set<string>();
  private isLoggingRepeat = false;
  /** "date:mealType" of the Home chips closed today. Memory only. */
  private hiddenRepeatChips = new Set<string>();

  public getRepeatableSets(mealType: MealType, date: string): RepeatSet[] {
    return findRepeatableSets(this.state.meals, date, mealType);
  }

  public openRepeatSheet(mealType: MealType, date: string, openKey: string | null = null): void {
    if (this.disposed || !this.getRepeatableSets(mealType, date).length) return;
    this.loggedRepeats.clear();
    this.state.repeatSheet = { date, sourceMealType: mealType, mealType, openKey, unticked: [], error: null };
    this.notify();
  }

  public closeRepeatSheet(): void {
    this.state.repeatSheet = null;
    this.notify();
  }

  public toggleRepeatSet(key: string): void {
    const sheet = this.state.repeatSheet;
    if (!sheet) return;
    this.state.repeatSheet = { ...sheet, openKey: sheet.openKey === key ? null : key, unticked: [], error: null };
    this.notify();
  }

  public toggleRepeatItem(id: string): void {
    const sheet = this.state.repeatSheet;
    if (!sheet) return;
    sheet.unticked = sheet.unticked.includes(id) ? sheet.unticked.filter(item => item !== id) : [...sheet.unticked, id];
    this.notify();
  }

  public setRepeatMealType(mealType: MealType): void {
    if (!this.state.repeatSheet) return;
    this.state.repeatSheet.mealType = mealType;
    this.notify();
  }

  /** Copies the chosen meals of one set. Stops at the first one that cannot be saved. */
  public logRepeatSet(sourceKey: string, itemIds: readonly string[], mealType: MealType, date: string): { logged: number; saved: string[]; failed: string | null } {
    const saved: string[] = [];
    if (this.isLoggingRepeat || this.disposed) return { logged: 0, saved, failed: null };
    this.isLoggingRepeat = true;
    try {
      const [sourceDate, sourceMeal] = sourceKey.split(':');
      // Taken before the first copy, so that the copies never join what is being copied.
      const items = this.state.meals.filter(meal => meal.date === sourceDate && meal.mealType === sourceMeal && meal.foodSource !== 'demo')
        .reverse().sort((a, b) => (a.loggedAt ?? '').localeCompare(b.loggedAt ?? ''));
      for (const item of items) {
        const once = [item.id, mealType, date].join('|');
        if (!itemIds.includes(item.id) || this.loggedRepeats.has(once)) continue;
        const before = { meals: this.state.meals, recentFoods: this.state.recentFoods };
        // Copies, so that a meal that could not be saved leaves nothing behind.
        this.state.meals = [...before.meals]; this.state.recentFoods = [...before.recentFoods];
        let isSaved = false;
        try {
          isSaved = this.logMeal(toRepeatDraft(item, date, mealType, new Date()));
        } catch { /* Counts as not saved. */ }
        if (!isSaved) {
          Object.assign(this.state, before);
          this.persistState();
          this.notify();
          return { logged: saved.length, saved, failed: item.name };
        }
        this.loggedRepeats.add(once);
        saved.push(item.name);
      }
      return { logged: saved.length, saved, failed: null };
    } finally {
      this.isLoggingRepeat = false;
    }
  }

  /** The sheet's button. Null when there is nothing to save. */
  public saveRepeatMeal(): { logged: number; failed: string | null } | null {
    const sheet = this.state.repeatSheet;
    if (!sheet?.openKey) return null;
    const set = this.getRepeatableSets(sheet.sourceMealType, sheet.date).find(entry => entry.key === sheet.openKey);
    const ids = set?.items.filter(item => !sheet.unticked.includes(item.id)).map(item => item.id) ?? [];
    if (!ids.length) return null;
    const { mealType, date } = sheet;
    const { logged, saved, failed } = this.logRepeatSet(sheet.openKey, ids, mealType, date);
    if (failed !== null) {
      // What was saved is unticked, so that trying again adds only the rest.
      sheet.unticked = [...sheet.unticked, ...ids.slice(0, logged)];
      sheet.error = saved.length ? tr('Saved: {0}. Could not save {1}. Try again.', saved.join(', '), failed) : tr('Could not save {0}. Try again.', failed);
      this.notify();
      return { logged, failed };
    }
    this.state.repeatSheet = null;
    this.selectDate(date);
    this.setScreen('diary');
    this.showSharedTableToast({ count: logged, mealType, date, typed: true });
    return { logged, failed };
  }

  public isRepeatChipHidden(mealType: MealType): boolean {
    return this.hiddenRepeatChips.has(`${getTodayKey()}:${mealType}`);
  }

  public hideRepeatChip(mealType: MealType): void {
    this.hiddenRepeatChips.add(`${getTodayKey()}:${mealType}`);
    this.notify();
  }

  // --- Training places ---

  private saveTrainingPlaces(places: TrainingPlace[], activeId: string | null) {
    this.state.trainingPlaces = places;
    this.state.activeTrainingPlaceId = sanitizeActiveTrainingPlaceId(activeId, places);
    this.state.recommendationVariant = 0;
    this.persistState();
    this.notify();
  }

  /** The new place becomes the active one. False when the name is empty or all eight places are taken. */
  public addTrainingPlace(name: string, kind: TrainingPlaceKind, equipment: EquipmentId[]): boolean {
    const now = new Date().toISOString();
    const [place] = sanitizeTrainingPlaces([{ id: `place-${crypto.randomUUID()}`, name, kind, equipment, createdAt: now, updatedAt: now }]);
    if (!place || this.state.trainingPlaces.length >= MAX_TRAINING_PLACES) return false;
    this.saveTrainingPlaces([...this.state.trainingPlaces, place], place.id);
    return true;
  }

  public updateTrainingPlace(id: string, patch: Partial<Pick<TrainingPlace, 'name' | 'kind' | 'equipment'>>): boolean {
    const current = this.state.trainingPlaces.find(place => place.id === id);
    const [next] = current ? sanitizeTrainingPlaces([{ ...current, ...patch, id, updatedAt: new Date().toISOString() }]) : [];
    if (!next) return false;
    this.saveTrainingPlaces(this.state.trainingPlaces.map(place => place.id === id ? next : place), this.state.activeTrainingPlaceId);
    return true;
  }

  public deleteTrainingPlace(id: string) {
    this.saveTrainingPlaces(this.state.trainingPlaces.filter(place => place.id !== id), this.state.activeTrainingPlaceId);
  }

  public setActiveTrainingPlace(id: string | null) {
    this.saveTrainingPlaces(this.state.trainingPlaces, id);
  }

  /** Opens the form for a saved place, or for a new one when no id is given. */
  public openTrainingPlaceEditor(id: string | null = null) {
    if (!id && this.state.trainingPlaces.length >= MAX_TRAINING_PLACES) {
      this.showPlannerToast(tr('You can save up to {0} places. Delete one to add another.', MAX_TRAINING_PLACES));
      return;
    }
    this.state.trainingPlaceEditorOpen = true;
    this.state.editingTrainingPlaceId = id;
    this.notify();
  }

  public closeTrainingPlaceEditor() {
    this.state.trainingPlaceEditorOpen = false;
    this.state.editingTrainingPlaceId = null;
    this.notify();
  }

  public setRecommendationFocus(focus: RecommendationFocus) {
    this.state.recommendationFocus = focus;
    this.state.recommendationVariant = 0;
    this.notify();
  }

  public showOtherRecommendation() {
    this.state.recommendationVariant += 1;
    this.notify();
  }

  public startRecommendedWorkout(focus: RecommendationFocus, variant: number) {
    const place = activeTrainingPlace(this.state);
    if (!place) return;
    const { exercises } = recommendWorkout({ place, focus, variant, workoutHistory: this.state.workoutHistory });
    this.state.draftWorkout = createWorkoutExercisesFromPreset({
      id: `place-${focus}`,
      exercises: exercises.map(({ exerciseId, sets, reps, restSeconds }) => {
        const { name, muscleGroup } = catalogExerciseById(exerciseId)!;
        return { name, muscleGroup, defaultSets: sets, defaultReps: reps, restSeconds };
      })
    });
    this.prepareStartingLoads(this.state.draftWorkout);
    this.state.draftWorkoutTitle = `${FOCUS_LABELS[focus]} · ${place.name}`;
    this.state.selectedPresetId = null;
    this.state.selectedPlannerDate = null; // a date left over from the planner is not when this workout happens
    this.state.fitnessSubView = 'setup';
    this.notify();
  }

  /** Replaces an exercise the active place lacks equipment for. Sets, reps and rest stay as they are on screen. */
  public swapDraftExercise(exerciseIndex: number) {
    const draft = this.state.draftWorkout;
    const current = draft?.[exerciseIndex];
    const place = activeTrainingPlace(this.state);
    if (!draft || !current || !place) return;
    const swap = findDraftSwap(draft, exerciseIndex, place);
    if (!swap) return;
    const [next] = createWorkoutExercisesFromPreset({
      id: `swap-${crypto.randomUUID()}`,
      exercises: [{ name: swap.name, muscleGroup: swap.muscleGroup, defaultSets: current.targetSets, defaultReps: current.measurement === 'duration' ? swap.defaultReps : current.targetReps, restSeconds: current.restSeconds }]
    });
    this.prepareStartingLoads([next]);
    // That may also raise the rep target; a swap only takes the weight from it.
    const reps = current.measurement === 'duration' ? swap.defaultReps : current.targetReps;
    next.targetReps = reps;
    if (next.progressionHint) next.progressionHint.targetReps = reps;
    for (const set of next.sets) {
      set.targetReps = reps;
      set.actualReps = reps;
    }
    draft[exerciseIndex] = next;
    this.notify();
  }

  private prepareStartingLoads(exercises: WorkoutExercise[], history = this.state.workoutHistory) {
    const identity = (name: string) => name.trim().toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ')
      .replace(/^barbell bench press$/, 'bench press').replace(/^lat pull down$/, 'lat pulldown');
    const recent = [...history].sort((a, b) =>
      (Date.parse(b.finishedAt || b.startedAt) || 0) - (Date.parse(a.finishedAt || a.startedAt) || 0));
    for (const exercise of exercises) {
      if (!ProgressiveOverloadService.isSupportedExercise(exercise)) continue;
      exercise.repRange ??= { minRepTarget: exercise.targetReps, maxRepTarget: Math.min(100, exercise.targetReps + 2) };
      const previous = recent.flatMap(workout => workout.exercises
        .filter(item => item.measurement !== 'duration' && identity(item.exerciseName) === identity(exercise.name))).find(item => item.sets.some(set =>
          set.completed && Number.isFinite(set.weightKg) && set.weightKg > 0 && Number.isInteger(set.reps) && set.reps > 0));
      if (!previous) continue;
      const previousSets = previous.sets.map(set => ({
        setNumber: set.setNumber,
        weightKg: set.weightKg,
        targetReps: set.targetReps ?? exercise.repRange!.minRepTarget,
        actualReps: set.reps,
        completed: set.completed
      }));
      const step = ProgressiveOverloadService.getWeightStepKg(exercise);
      const recommendation = ProgressiveOverloadService.getNextSessionStartingLoad(previousSets,
        exercise.repRange.minRepTarget, exercise.repRange.maxRepTarget, step);
      if (recommendation.nextWeightKg <= 0) continue;
      const previousWeightKg = Math.min(...previousSets.filter(set => set.completed && Number.isFinite(set.weightKg) && set.weightKg > 0).map(set => set.weightKg));
      // A changed set count does not establish completion of this prescription.
      if (previousSets.length !== exercise.sets.length) {
        recommendation.nextWeightKg = previousWeightKg;
        recommendation.targetReps = exercise.repRange.minRepTarget;
        recommendation.progressionTriggered = false;
      }
      exercise.targetReps = recommendation.targetReps;
      exercise.progressionHint = { previousWeightKg, startingWeightKg: recommendation.nextWeightKg,
        targetReps: recommendation.targetReps, progressionTriggered: recommendation.progressionTriggered };
      for (const set of exercise.sets) {
        set.weightKg = recommendation.nextWeightKg;
        set.targetReps = recommendation.targetReps;
        set.actualReps = recommendation.targetReps;
      }
    }
  }

  public cancelWorkoutSetup() {
    this.state.selectedPresetId = null;
    this.state.draftWorkout = null;
    this.state.draftWorkoutTitle = null;
    this.state.fitnessSubView = 'home';
    this.notify();
  }

  public updateDraftSets(exerciseIndex: number, delta: number) {
    if (!this.state.draftWorkout || !this.state.draftWorkout[exerciseIndex]) return;
    const ex = this.state.draftWorkout[exerciseIndex];
    const newSetsCount = Math.max(1, Math.min(10, ex.targetSets + delta));
    ex.targetSets = newSetsCount;

    if (ex.sets.length < newSetsCount) {
      for (let i = ex.sets.length; i < newSetsCount; i++) {
        ex.sets.push({
          setNumber: i + 1,
          targetReps: ex.targetReps,
          actualReps: ex.targetReps,
          ...(ex.measurement === 'duration' ? { targetDurationSeconds: ex.targetDurationSeconds ?? 45, actualDurationSeconds: 0 } : {}),
          weightKg: ex.sets[i - 1]?.weightKg || 0,
          completed: false
        });
      }
    } else if (ex.sets.length > newSetsCount) {
      ex.sets = ex.sets.slice(0, newSetsCount);
    }
    if (ex.progressionHint) this.prepareStartingLoads([ex]);
    this.notify();
  }

  public updateDraftReps(exerciseIndex: number, delta: number) {
    if (!this.state.draftWorkout || !this.state.draftWorkout[exerciseIndex]) return;
    const ex = this.state.draftWorkout[exerciseIndex];
    if (ex.measurement === 'duration') return;
    const newReps = Math.max(1, Math.min(100, ex.targetReps + delta));
    ex.targetReps = newReps;
    ex.repRange = { minRepTarget: newReps, maxRepTarget: Math.min(100, newReps + 2) };
    delete ex.progressionHint;
    ex.sets.forEach(s => {
      s.targetReps = newReps;
      if (!s.completed && s.actualReps === s.targetReps - delta) {
        s.actualReps = newReps;
      }
    });
    this.notify();
  }

  public updateDraftDuration(exerciseIndex: number, deltaSeconds: number) {
    const ex = this.state.draftWorkout?.[exerciseIndex];
    if (!ex || ex.measurement !== 'duration' || !Number.isFinite(deltaSeconds)) return;
    const target = Math.max(5, Math.min(600, Math.round((ex.targetDurationSeconds ?? 45) + deltaSeconds)));
    ex.targetDurationSeconds = target;
    ex.sets.forEach(set => { set.targetDurationSeconds = target; });
    this.notify();
  }

  public removeDraftExercise(exerciseIndex: number) {
    if (!this.state.draftWorkout || this.state.draftWorkout.length <= 1) return;
    this.state.draftWorkout.splice(exerciseIndex, 1);
    this.notify();
  }

  public addExerciseToDraft(name: string, muscleGroup: string, sets = 3, reps = 10, restSeconds = 60) {
    if (!this.state.draftWorkout) return;
    const timed = name.trim().toLowerCase() === 'plank';
    const newEx: WorkoutExercise = {
      id: `ex-custom-${crypto.randomUUID()}`,
      name,
      muscleGroup,
      targetSets: sets,
      targetReps: timed ? 0 : reps,
      measurement: timed ? 'duration' : 'reps',
      ...(timed ? { targetDurationSeconds: 45 } : {}),
      restSeconds,
      sets: Array.from({ length: sets }, (_, i) => ({
        setNumber: i + 1,
        targetReps: timed ? 0 : reps,
        actualReps: timed ? 0 : reps,
        ...(timed ? { targetDurationSeconds: 45, actualDurationSeconds: 0 } : {}),
        weightKg: 0,
        completed: false
      }))
    };
    this.prepareStartingLoads([newEx]);
    this.state.draftWorkout.push(newEx);
    this.notify();
  }

  public startWorkout() {
    if (!this.state.draftWorkout || this.state.draftWorkout.length === 0) return;
    const preset = WORKOUT_PRESETS.find(p => p.id === this.state.selectedPresetId);
    
    this.stopWorkoutTimers();

    this.state.activeWorkout = {
      presetId: this.state.selectedPresetId || 'custom',
      presetTitle: preset ? preset.title : this.state.draftWorkoutTitle ?? 'Custom Routine',
      startTime: Date.now(),
      startedAt: new Date().toISOString(),
      elapsedSeconds: 0,
      awayMs: 0,
      isPaused: false,
      currentExerciseIndex: 0,
      exercises: JSON.parse(JSON.stringify(this.state.draftWorkout)),
      restTimerSeconds: null,
      restTimerTotal: 60,
      restTimerPaused: false,
      restTimerOpen: false,
      restTimerEndsAt: null,
      holdTimer: null,
      overloadSuggestion: null,
      scheduledDate: this.state.selectedPlannerDate || undefined
    };

    this.state.fitnessSubView = 'active';
    this.startWorkoutTimerInterval();
    this.notify();
  }

  /**
   * Keeps a workout that is not finished, or a summary that is not saved, in the vault, and removes it when there is neither.
   * Called on every change, and writes only when a set, an exercise or the current exercise is another one: the clocks
   * change every second and are saved along with those, and at the lock.
   */
  private saveWorkoutDraft() {
    if (this.isLocking) return;
    const { activeWorkout: workout, lastWorkoutSummary } = this.state;
    const summary = workout ? null : lastWorkoutSummary;
    const content = workout ? JSON.stringify([workout.startedAt, workout.currentExerciseIndex, workout.exercises]) : summary?.id ?? '';
    if (content === this.savedWorkoutDraft) return;
    try {
      if (content) this.writeWorkoutDraft({ savedAt: Date.now(), workout, summary });
      else privateStorage.removeItem(WORKOUT_DRAFT_KEY);
      this.savedWorkoutDraft = content;
    } catch { /* Save-status banner reports persistence errors. */ }
  }

  private writeWorkoutDraft(draft: WorkoutDraft) {
    privateStorage.setItem(WORKOUT_DRAFT_KEY, JSON.stringify({ version: WORKOUT_DRAFT_VERSION, ...draft }));
  }

  /**
   * The last save before the app locks. `at` is when it should have locked: a phone that slept can be hours late, and its
   * clock may have run on already. Nothing is written after this, because the key can be gone at any moment.
   */
  public holdWorkoutForLock(at = Date.now()) {
    const active = this.state.activeWorkout;
    if (active) {
      this.settleHoldTimer(at);
      this.settleRestTimer(at);
      const uncounted = active.isPaused || this.workoutTimerLastTick === null ? 0 : Math.floor((at - this.workoutTimerLastTick) / 1000);
      try {
        this.writeWorkoutDraft({ savedAt: at, workout: { ...active, elapsedSeconds: Math.max(0, active.elapsedSeconds + uncounted) }, summary: null });
      } catch { /* Save-status banner reports persistence errors. */ }
    }
    this.isLocking = true;
  }

  /** The app could not lock, so the workout goes on. */
  public releaseWorkoutAfterLock() {
    this.isLocking = false;
    this.notify();
  }

  /** "Continue": the same exercises and sets again, with the rest and the hold stopped, or the summary to save. */
  public resumeUnfinishedWorkout() {
    const draft = this.state.unfinishedWorkout;
    if (!draft) return;
    this.state.unfinishedWorkout = null;
    if (draft.workout) {
      this.state.activeWorkout = { ...draft.workout, awayMs: (draft.workout.awayMs ?? 0) + Math.max(0, Date.now() - draft.savedAt) };
      this.startWorkoutTimerInterval();
    } else this.state.lastWorkoutSummary = draft.summary;
    this.state.fitnessSubView = draft.workout ? 'active' : 'summary';
    this.setScreen('fitness');
  }

  public discardUnfinishedWorkout() {
    if (!this.state.unfinishedWorkout) return;
    this.state.unfinishedWorkout = null;
    this.savedWorkoutDraft = 'discarded'; // The vault still has it, so the next save removes it.
    this.notify();
  }

  private startWorkoutTimerInterval() {
    this.stopWorkoutTimers();
    this.workoutTimerLastTick = Date.now();
    this.workoutTimerInterval = setInterval(() => {
      const active = this.state.activeWorkout;
      if (!active) return;
      const now = Date.now();
      this.settleWorkoutElapsed(now);
      const holdExpired = this.settleHoldTimer(now);
      const restExpired = this.settleRestTimer(now);
      const timerEl = typeof document === 'undefined' ? null : document.getElementById('active-workout-timer-display');
      if (timerEl) timerEl.textContent = this.formatTimerString(active.elapsedSeconds);
      const holdEl = typeof document === 'undefined' ? null : document.getElementById('active-hold-countdown');
      if (holdEl && active.holdTimer) holdEl.textContent = this.formatTimerString(Math.ceil(active.holdTimer.remainingMs / 1000));
      this.workoutTimerListeners.forEach(listener => listener(active));
      if (holdExpired || restExpired) this.notify();
    }, 1000);
  }

  private settleWorkoutElapsed(now: number) {
    const active = this.state.activeWorkout;
    if (!active || active.isPaused || this.workoutTimerLastTick === null) {
      this.workoutTimerLastTick = now;
      return;
    }
    const seconds = Math.max(0, Math.floor((now - this.workoutTimerLastTick) / 1000));
    active.elapsedSeconds += seconds;
    this.workoutTimerLastTick += seconds * 1000;
  }

  private clearRestTimer() {
    const active = this.state.activeWorkout;
    if (!active) return;
    active.restTimerSeconds = null;
    active.restTimerPaused = false;
    active.restTimerOpen = false;
    active.restTimerEndsAt = null;
  }

  /** Use the deadline so delayed browser callbacks do not lengthen a rest. */
  private settleRestTimer(now = Date.now()): boolean {
    const active = this.state.activeWorkout;
    if (!active || active.restTimerSeconds === null || active.restTimerPaused || active.isPaused) return false;
    active.restTimerEndsAt ??= now + active.restTimerSeconds * 1000;
    active.restTimerSeconds = Math.max(0, Math.ceil((active.restTimerEndsAt - now) / 1000));
    if (active.restTimerSeconds > 0) return false;
    this.clearRestTimer();
    return true;
  }

  /** A hold measures elapsed wall-clock time while running; pause freezes the exact remainder. */
  private settleHoldTimer(now = Date.now()): boolean {
    const active = this.state.activeWorkout;
    const timer = active?.holdTimer;
    if (!active || !timer || timer.endsAt === null || active.isPaused || timer.paused) return false;
    timer.remainingMs = Math.max(0, timer.endsAt - now);
    if (timer.remainingMs > 0) return false;
    this.finishHold(timer.totalMs / 1000, timer.endsAt);
    return true;
  }

  private finishHold(seconds: number, restStartedAt: number) {
    const active = this.state.activeWorkout;
    const timer = active?.holdTimer;
    const exercise = timer && active?.exercises[timer.exerciseIndex];
    const set = timer && exercise?.sets[timer.setIndex];
    if (!active || !timer || !exercise || !set || exercise.measurement !== 'duration') return;
    active.holdTimer = null;
    const held = Math.floor(Math.max(0, Math.min(timer.totalMs / 1000, seconds)));
    if (held < 1) return;
    set.actualDurationSeconds = held;
    set.actualReps = 0;
    set.weightKg = 0;
    set.completed = true;
    active.overloadSuggestion = null;
    const rest = Math.min(3600, Math.max(1, Math.ceil(safeFiniteNumber(exercise.restSeconds, 60) || 60)));
    active.restTimerSeconds = rest;
    active.restTimerTotal = rest;
    active.restTimerPaused = false;
    active.restTimerOpen = false;
    active.restTimerEndsAt = active.isPaused ? null : restStartedAt + rest * 1000;
  }

  public startTimedSet(exerciseIndex: number, setIndex: number) {
    const active = this.state.activeWorkout;
    const exercise = active?.exercises[exerciseIndex];
    const set = exercise?.sets[setIndex];
    if (!active || !exercise || !set || active.isPaused || active.holdTimer
      || active.currentExerciseIndex !== exerciseIndex || exercise.measurement !== 'duration'
      || set.completed || exercise.sets.findIndex(s => !s.completed) !== setIndex) return;
    this.settleRestTimer();
    if (active.restTimerSeconds !== null) return;
    const seconds = Math.max(5, Math.min(600, Math.round(safeFiniteNumber(set.targetDurationSeconds ?? exercise.targetDurationSeconds, 45))));
    const totalMs = seconds * 1000;
    active.holdTimer = { exerciseIndex, setIndex, totalMs, remainingMs: totalMs, endsAt: Date.now() + totalMs, paused: false };
    this.notify();
  }

  public toggleTimedSetPause() {
    const active = this.state.activeWorkout;
    if (!active?.holdTimer || active.isPaused) return;
    const now = Date.now();
    if (this.settleHoldTimer(now)) { this.settleRestTimer(now); this.notify(); return; }
    const timer = active.holdTimer;
    timer.paused = !timer.paused;
    timer.endsAt = timer.paused ? null : now + timer.remainingMs;
    this.notify();
  }

  public finishTimedSet() {
    const active = this.state.activeWorkout;
    if (!active?.holdTimer) return;
    const now = Date.now();
    if (this.settleHoldTimer(now)) { this.settleRestTimer(now); this.notify(); return; }
    const timer = active.holdTimer;
    const held = Math.floor((timer.totalMs - timer.remainingMs) / 1000);
    if (held < 1) return;
    this.finishHold(held, now);
    this.notify();
  }

  public resetTimedSet() {
    const active = this.state.activeWorkout;
    if (!active?.holdTimer) return;
    const now = Date.now();
    if (this.settleHoldTimer(now)) { this.settleRestTimer(now); this.notify(); return; }
    active.holdTimer = null;
    this.notify();
  }

  private stopWorkoutTimers() {
    this.automaticSetAdjustments.clear();
    if (this.workoutTimerInterval) {
      clearInterval(this.workoutTimerInterval);
      this.workoutTimerInterval = null;
    }
    this.workoutTimerLastTick = null;
  }

  public formatTimerString(seconds: number): string {
    const safeSeconds = Math.floor(clampNonNegative(safeFiniteNumber(seconds)));
    const mins = Math.floor(safeSeconds / 60);
    const secs = safeSeconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  public togglePauseActiveWorkout() {
    const active = this.state.activeWorkout;
    if (!active) return;
    const now = Date.now();
    this.settleWorkoutElapsed(now);
    this.settleHoldTimer(now);
    this.settleRestTimer(now);
    active.isPaused = !active.isPaused;
    if (active.holdTimer) active.holdTimer.endsAt = active.isPaused || active.holdTimer.paused
      ? null : now + active.holdTimer.remainingMs;
    this.workoutTimerLastTick = now;
    active.restTimerEndsAt = active.restTimerSeconds !== null && !active.isPaused && !active.restTimerPaused
      ? now + active.restTimerSeconds * 1000 : null;
    this.notify();
  }

  public updateActiveSetData(exerciseIndex: number, setIndex: number, weightKg: number, actualReps: number) {
    if (!this.state.activeWorkout) return;
    const ex = this.state.activeWorkout.exercises[exerciseIndex];
    if (!ex || !ex.sets[setIndex] || ex.measurement === 'duration') return;
    ex.sets[setIndex].weightKg = tracksWeight(ex.name) ? clampNonNegative(safeFiniteNumber(weightKg)) : 0;
    ex.sets[setIndex].actualReps = Math.floor(clampNonNegative(safeFiniteNumber(actualReps)));
    ex.sets[setIndex].isUserEdited = true;
    const suggestion = this.state.activeWorkout.overloadSuggestion;
    if (suggestion?.exerciseIndex === exerciseIndex && (suggestion.nextSetIndex === setIndex || suggestion.completedSetIndex === setIndex)) {
      suggestion.applied = false;
    }
    this.saveWorkoutDraft(); // The page is not drawn again for this.
  }

  private applyCurrentOverloadSuggestion(): boolean {
    const active = this.state.activeWorkout;
    const suggestion = active?.overloadSuggestion;
    if (!active || !suggestion || suggestion.exerciseIndex !== active.currentExerciseIndex) return false;
    const exercise = active.exercises[suggestion.exerciseIndex];
    const next = exercise?.sets[suggestion.nextSetIndex];
    if (!exercise || !next || next.completed) return false;
    const recommendation = ProgressiveOverloadService.getNextSetRecommendation(exercise, suggestion.completedSetIndex);
    if (!recommendation) return false;
    const adjustmentKey = `${suggestion.exerciseIndex}:${suggestion.completedSetIndex}`;
    const existing = this.automaticSetAdjustments.get(adjustmentKey);
    const previous = existing && !next.isUserEdited && next.weightKg === existing.applied.weightKg
      && next.targetReps === existing.applied.targetReps && next.actualReps === existing.applied.actualReps
      ? existing.previous : { weightKg: next.weightKg, targetReps: next.targetReps, actualReps: next.actualReps, isUserEdited: next.isUserEdited };
    next.weightKg = recommendation.suggestedWeightKg;
    next.targetReps = recommendation.suggestedTargetReps;
    next.actualReps = recommendation.suggestedTargetReps;
    next.isUserEdited = false;
    this.automaticSetAdjustments.set(adjustmentKey, { nextSetIndex: suggestion.nextSetIndex, previous,
      applied: { weightKg: next.weightKg, targetReps: next.targetReps, actualReps: next.actualReps } });
    suggestion.applied = true;
    return true;
  }

  public applyOverloadSuggestion() {
    if (this.applyCurrentOverloadSuggestion()) this.notify();
  }

  private restoreSuggestedNextSet(exerciseIndex: number, completedSetIndex: number) {
    const active = this.state.activeWorkout;
    const key = `${exerciseIndex}:${completedSetIndex}`;
    const adjustment = this.automaticSetAdjustments.get(key);
    if (!active || !adjustment) return;
    const next = active.exercises[exerciseIndex]?.sets[adjustment.nextSetIndex];
    const before = adjustment.previous;
    const applied = adjustment.applied;
    if (next && !next.completed && !next.isUserEdited && before && applied
      && next.weightKg === applied.weightKg && next.targetReps === applied.targetReps && next.actualReps === applied.actualReps) {
      Object.assign(next, before);
    }
    this.automaticSetAdjustments.delete(key);
  }

  public completeActiveSet(exerciseIndex: number, setIndex: number) {
    if (!this.state.activeWorkout) return;
    const ex = this.state.activeWorkout.exercises[exerciseIndex];
    if (!ex || !ex.sets[setIndex]) return;

    const currentStatus = ex.sets[setIndex].completed;
    // A timed set must be measured by its clock. A completed set may be undone.
    if (this.state.activeWorkout.holdTimer || (ex.measurement === 'duration' && !currentStatus)) return;
    if (ex.measurement === 'duration' && currentStatus) ex.sets[setIndex].actualDurationSeconds = 0;
    if (currentStatus) this.restoreSuggestedNextSet(exerciseIndex, setIndex);
    ex.sets[setIndex].completed = !currentStatus;
    this.state.activeWorkout.overloadSuggestion = null;

    if (!currentStatus) {
      const restTime = Math.min(3600, Math.max(1, Math.ceil(safeFiniteNumber(ex.restSeconds, 60) || 60)));
      const active = this.state.activeWorkout;
      active.restTimerSeconds = restTime;
      active.restTimerTotal = restTime;
      active.restTimerPaused = false;
      active.restTimerOpen = true;
      active.restTimerEndsAt = active.isPaused ? null : Date.now() + restTime * 1000;
      const next = ex.sets[setIndex + 1];
      if (next && !next.completed && ProgressiveOverloadService.getNextSetRecommendation(ex, setIndex)) {
        active.overloadSuggestion = { exerciseIndex, completedSetIndex: setIndex, nextSetIndex: setIndex + 1, applied: false };
        if (!next.isUserEdited) this.applyCurrentOverloadSuggestion();
      }
    } else {
      this.clearRestTimer();
    }

    this.notify();
  }

  public skipRestTimer() {
    if (!this.state.activeWorkout) return;
    this.clearRestTimer();
    this.notify();
  }

  public openRestTimer() {
    const active = this.state.activeWorkout;
    if (!active) return;
    this.settleRestTimer();
    if (active.restTimerSeconds !== null) active.restTimerOpen = true;
    this.notify();
  }

  public closeRestTimer() {
    const active = this.state.activeWorkout;
    if (!active) return;
    this.settleRestTimer();
    active.restTimerOpen = false;
    this.notify();
  }

  public toggleRestTimerPause() {
    const active = this.state.activeWorkout;
    if (!active || active.restTimerSeconds === null) return;
    if (active.isPaused) {
      this.togglePauseActiveWorkout();
      return;
    }
    const now = Date.now();
    this.settleRestTimer(now);
    if (active.restTimerSeconds !== null) {
      active.restTimerPaused = !active.restTimerPaused;
      active.restTimerEndsAt = active.restTimerPaused ? null : now + active.restTimerSeconds * 1000;
    }
    this.notify();
  }

  public addRestTimerSeconds(seconds: number) {
    const active = this.state.activeWorkout;
    if (!active || !Number.isFinite(seconds) || seconds <= 0) return;
    const now = Date.now();
    this.settleRestTimer(now);
    if (active.restTimerSeconds !== null) {
      const extra = Math.min(3600 - active.restTimerSeconds, Math.floor(seconds));
      if (extra > 0) {
        active.restTimerSeconds += extra;
        active.restTimerTotal += extra;
        if (active.restTimerEndsAt !== null) active.restTimerEndsAt += extra * 1000;
      }
    }
    this.notify();
  }

  public nextActiveExercise() {
    if (!this.state.activeWorkout || this.state.activeWorkout.holdTimer) return;
    if (this.state.activeWorkout.currentExerciseIndex < this.state.activeWorkout.exercises.length - 1) {
      this.state.activeWorkout.currentExerciseIndex += 1;
      this.clearRestTimer();
      this.notify();
    }
  }

  public prevActiveExercise() {
    if (!this.state.activeWorkout || this.state.activeWorkout.holdTimer) return;
    if (this.state.activeWorkout.currentExerciseIndex > 0) {
      this.state.activeWorkout.currentExerciseIndex -= 1;
      this.clearRestTimer();
      this.notify();
    }
  }

  public finishActiveWorkout() {
    if (!this.state.activeWorkout || this.state.activeWorkout.holdTimer) return;
    this.stopWorkoutTimers();

    const active = this.state.activeWorkout;
    const now = new Date();
    const finishedAt = now.toISOString();

    const startedTime = new Date(active.startedAt).getTime();
    const finishedTime = now.getTime();
    const durationSeconds = Math.max(0, Math.floor((finishedTime - startedTime - (active.awayMs ?? 0)) / 1000));

    let completedSetsCount = 0;
    let totalVolume = 0;

    const completedExercises: CompletedExercise[] = active.exercises.map(ex => {
      const sets = ex.sets.map(s => {
        if (s.completed) {
          completedSetsCount += 1;
          if (ex.measurement !== 'duration') totalVolume += (s.weightKg * s.actualReps);
        }
        return {
          setNumber: s.setNumber,
          weightKg: s.weightKg,
          reps: s.actualReps,
          completed: s.completed,
          targetReps: s.targetReps,
          ...(ex.measurement === 'duration' ? {
            targetDurationSeconds: s.targetDurationSeconds,
            actualDurationSeconds: s.completed ? s.actualDurationSeconds : undefined,
          } : {}),
          restSeconds: ex.restSeconds,
          completedAt: s.completed ? finishedAt : undefined
        };
      });

      return {
        exerciseId: ex.id,
        exerciseName: ex.name,
        muscleGroups: ex.muscleGroup,
        measurement: ex.measurement ?? 'reps',
        repRange: ex.repRange,
        sets
      };
    });

    const isComplete = completedSetsCount > 0;
    const estimatedCalories = estimateWorkoutCalories(completedSetsCount, totalVolume, durationSeconds);

    this.state.lastWorkoutSummary = {
      id: `workout-${Date.now()}`,
      name: active.presetTitle,
      workoutType: active.presetTitle,
      status: isComplete ? 'completed' : 'incomplete',
      startedAt: active.startedAt,
      finishedAt,
      durationSeconds,
      exercises: completedExercises,
      completedSetCount: completedSetsCount,
      totalVolume,
      estimatedCalories,
      scheduledDate: active.scheduledDate
    };

    this.state.activeWorkout = null;
    this.state.selectedPlannerDate = null;
    this.state.fitnessSubView = 'summary';
    this.notify();
  }

  public saveWorkoutSummary() {
    if (!this.state.lastWorkoutSummary) {
      this.state.fitnessSubView = 'home';
      this.notify();
      return;
    }

    const summary = this.state.lastWorkoutSummary;
    this.state.workoutHistory.unshift(summary);

    // Save to privateStorage safely
    this.persistWorkoutHistory();

    // Re-calculate PRs based on newly added workout
    this.calculatePersonalRecords();

    // Add burned calories if available
    if (summary.estimatedCalories && summary.estimatedCalories > 0) {
      const workoutDate = summary.scheduledDate || formatLocalDateKey(new Date(summary.startedAt));
      const curBurn = this.state.burnedByDate[workoutDate] || 0;
      this.state.burnedByDate[workoutDate] = curBurn + summary.estimatedCalories;
    }

    this.persistState();

    this.state.lastWorkoutSummary = null;
    this.state.selectedPlannerDate = null;
    this.state.fitnessSubView = 'home';
    this.notify();
  }

  public discardWorkoutSummary() {
    this.state.lastWorkoutSummary = null;
    this.state.fitnessSubView = 'home';
    this.notify();
  }

  public cancelActiveWorkout(force = false) {
    if (!this.state.activeWorkout) {
      this.state.fitnessSubView = 'home';
      this.notify();
      return;
    }

    const hasAnyCompleted = this.state.activeWorkout.exercises.some(e => e.sets.some(s => s.completed));
    if (hasAnyCompleted && !force) {
      this.openDeleteModal('active_workout_cancel');
      return;
    }

    this.stopWorkoutTimers();
    this.state.activeWorkout = null;
    this.state.fitnessSubView = 'home';
    this.notify();
  }

  private persistWorkoutHistory() {
    try {
      privateStorage.setItem(WORKOUT_HISTORY_STORAGE_KEY, JSON.stringify(this.state.workoutHistory));
    } catch {
      // Ignore storage quota
    }
  }

  // ==========================================
  // DETAIL & INSPECTION NAVIGATION METHODS
  // ==========================================

  public openWorkoutDetail(workoutId: string) {
    this.state.selectedWorkoutHistoryId = workoutId;
    this.state.currentScreen = 'workoutDetail';
    this.notify();
  }

  public closeWorkoutDetail() {
    this.state.selectedWorkoutHistoryId = null;
    this.state.currentScreen = 'fitness';
    this.notify();
  }

  public openPersonalRecordDetail(exerciseIdOrName: string) {
    this.state.selectedPersonalRecordExerciseId = exerciseIdOrName;
    this.state.currentScreen = 'personalRecordDetail';
    this.notify();
  }

  public closePersonalRecordDetail() {
    this.state.selectedPersonalRecordExerciseId = null;
    this.state.currentScreen = 'fitness';
    this.notify();
  }

  public getWorkoutById(workoutId: string): WorkoutHistoryEntry | undefined {
    return this.state.workoutHistory.find(w => w.id === workoutId);
  }

  public repeatWorkout(workoutId: string) {
    const workout = this.getWorkoutById(workoutId);
    if (!workout) return;

    this.state.draftWorkout = workout.exercises.map((ex, exIdx) => {
      const targetSets = Math.max(1, ex.sets.length);
      // Old Plank records retain reps in history. Only the new prescription uses a known default hold.
      const timed = ex.measurement === 'duration' || ex.exerciseName.trim().toLowerCase() === 'plank';
      const targetDurationSeconds = ex.measurement === 'duration'
        ? Math.max(5, Math.min(600, Math.round(safeFiniteNumber(ex.sets[0]?.targetDurationSeconds, 45)))) : 45;
      const targetReps = timed ? 0 : ex.repRange?.minRepTarget || ex.sets[0]?.targetReps || ex.sets[0]?.reps || 10;
      const restSec = ex.sets[0]?.restSeconds || 60;

      return {
        id: `repeat-${exIdx}-${Date.now()}`,
        name: ex.exerciseName,
        muscleGroup: ex.muscleGroups,
        targetSets,
        targetReps,
        measurement: timed ? 'duration' : 'reps',
        ...(timed ? { targetDurationSeconds } : {}),
        restSeconds: restSec,
        repRange: timed ? undefined : ex.repRange,
        sets: Array.from({ length: targetSets }, (_, sIdx) => ({
          setNumber: sIdx + 1,
          targetReps,
          actualReps: targetReps,
          ...(timed ? { targetDurationSeconds, actualDurationSeconds: 0 } : {}),
          weightKg: 0,
          completed: false
        }))
      };
    });

    this.prepareStartingLoads(this.state.draftWorkout, [workout]);
    this.state.draftWorkoutTitle = null;
    this.state.selectedPresetId = null;
    this.state.fitnessSubView = 'setup';
    this.state.currentScreen = 'fitness';
    this.notify();
  }

  public openDeleteModal(workoutId: string) {
    this.state.deleteConfirmationWorkoutId = workoutId;
    this.notify();
  }

  public closeDeleteModal() {
    this.state.deleteConfirmationWorkoutId = null;
    this.notify();
  }

  private workoutBurnDate(workout: Pick<WorkoutHistoryEntry, 'scheduledDate' | 'startedAt'>): string | null {
    if (workout.scheduledDate) return workout.scheduledDate;
    const started = new Date(workout.startedAt);
    return Number.isFinite(started.getTime()) ? formatLocalDateKey(started) : null;
  }

  private subtractWorkoutBurn(workouts: readonly Pick<WorkoutHistoryEntry, 'scheduledDate' | 'startedAt' | 'estimatedCalories'>[]): void {
    for (const workout of workouts) {
      if (!workout.estimatedCalories || workout.estimatedCalories <= 0) continue;
      const workoutDate = this.workoutBurnDate(workout);
      if (!workoutDate) continue;
      const nextBurn = Math.max(0, (this.state.burnedByDate[workoutDate] || 0) - workout.estimatedCalories);
      if (nextBurn === 0) delete this.state.burnedByDate[workoutDate];
      else this.state.burnedByDate[workoutDate] = nextBurn;
    }
  }

  public confirmDeleteWorkout() {
    const targetId = this.state.deleteConfirmationWorkoutId;
    if (!targetId) return;

    if (targetId === 'active_workout_cancel') {
      this.stopWorkoutTimers();
      this.state.activeWorkout = null;
      this.state.fitnessSubView = 'home';
      this.state.deleteConfirmationWorkoutId = null;
      this.notify();
      return;
    }

    const deleted = this.state.workoutHistory.find(w => w.id === targetId);
    this.state.workoutHistory = this.state.workoutHistory.filter(w => w.id !== targetId);
    if (deleted) this.subtractWorkoutBurn([deleted]);
    this.persistWorkoutHistory();
    this.calculatePersonalRecords();
    this.persistState();

    this.state.deleteConfirmationWorkoutId = null;
    if (this.state.currentScreen === 'workoutDetail') {
      this.state.currentScreen = 'fitness';
      this.state.selectedWorkoutHistoryId = null;
    }
    this.notify();
  }

  // ==========================================
  // PERSONAL RECORDS CALCULATION ENGINE
  // ==========================================

  public calculatePersonalRecords(): PersonalRecord[] {
    // Sort all workouts chronologically (oldest to newest) to trace progression
    const sortedWorkouts = [...this.state.workoutHistory].sort((a, b) => {
      return new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime();
    });

    const prMap = new Map<string, {
      exerciseName: string;
      muscleGroup: string;
      maxWeight: number;
      maxRepsAtWeight: number;
      previousWeight: number;
      achievedAt: string;
      previousAchievedAt?: string;
      workoutId: string;
      workoutName: string;
      timesPerformed: number;
    }>();

    sortedWorkouts.forEach(workout => {
      workout.exercises.forEach(ex => {
        if (ex.measurement === 'duration') {
          ex.sets.forEach(set => { set.isPersonalRecord = false; });
          return;
        }
        const normName = ex.exerciseName.trim();
        const currentPR = prMap.get(normName) || {
          exerciseName: ex.exerciseName,
          muscleGroup: ex.muscleGroups,
          maxWeight: 0,
          maxRepsAtWeight: 0,
          previousWeight: 0,
          achievedAt: workout.startedAt,
          workoutId: workout.id,
          workoutName: workout.name,
          timesPerformed: 0
        };

        currentPR.timesPerformed += 1;

        ex.sets.forEach(s => {
          s.isPersonalRecord = false; // reset flag before evaluating
          if (s.completed && s.weightKg > 0 && s.reps > 0) {
            const isNewMaxWeight = s.weightKg > currentPR.maxWeight;
            const isTieWithMoreReps = s.weightKg === currentPR.maxWeight && s.reps > currentPR.maxRepsAtWeight;

            if (isNewMaxWeight || isTieWithMoreReps) {
              if (isNewMaxWeight && currentPR.maxWeight > 0) {
                currentPR.previousWeight = currentPR.maxWeight;
                currentPR.previousAchievedAt = currentPR.achievedAt;
              }
              currentPR.maxWeight = s.weightKg;
              currentPR.maxRepsAtWeight = s.reps;
              currentPR.achievedAt = s.completedAt || workout.startedAt;
              currentPR.workoutId = workout.id;
              currentPR.workoutName = workout.name;
              s.isPersonalRecord = true;
            }
          }
        });

        prMap.set(normName, currentPR);
      });
    });

    const records: PersonalRecord[] = [];
    prMap.forEach((data, name) => {
      if (data.maxWeight > 0 && data.maxRepsAtWeight > 0) {
        const epley1RM = Math.round(data.maxWeight * (1 + data.maxRepsAtWeight / 30));
        const dateObj = new Date(data.achievedAt);
        const achievedDateFormatted = dateObj.toLocaleDateString(getLocale(), {
          month: 'short',
          day: 'numeric',
          year: 'numeric'
        });

        records.push({
          id: `pr-${name.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
          exerciseId: name,
          exerciseName: data.exerciseName,
          muscleGroup: data.muscleGroup,
          weightKg: data.maxWeight,
          reps: data.maxRepsAtWeight,
          estimatedOneRepMax: epley1RM,
          achievedAt: achievedDateFormatted,
          workoutId: data.workoutId,
          workoutName: data.workoutName,
          previousRecordValue: data.previousWeight > 0 ? data.previousWeight : undefined,
          previousAchievedAt: data.previousAchievedAt,
          totalTimesPerformed: data.timesPerformed
        });
      }
    });

    // Sort by estimated 1RM descending
    return records.sort((a, b) => b.estimatedOneRepMax - a.estimatedOneRepMax);
  }

  public getExerciseHistory(exerciseName: string): ExerciseHistoryOccurrence[] {
    const norm = exerciseName.trim().toLowerCase();
    const occurrences: ExerciseHistoryOccurrence[] = [];

    // Order workouts newest to oldest
    const descWorkouts = [...this.state.workoutHistory].sort((a, b) => {
      return new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime();
    });

    descWorkouts.forEach(w => {
      const match = w.exercises.find(e => e.exerciseName.trim().toLowerCase() === norm);
      if (match && match.measurement !== 'duration') {
        const completedSets = match.sets.filter(s => s.completed);
        let totalVol = 0;
        let bestWeight = 0;
        let bestReps = 0;
        let hasPR = false;

        completedSets.forEach(s => {
          totalVol += (s.weightKg * s.reps);
          if (s.weightKg > bestWeight || (s.weightKg === bestWeight && s.reps > bestReps)) {
            bestWeight = s.weightKg;
            bestReps = s.reps;
          }
          if (s.isPersonalRecord) {
            hasPR = true;
          }
        });

        const dObj = new Date(w.startedAt);
        const dateStr = dObj.toLocaleDateString(getLocale(), {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        });

        occurrences.push({
          workoutId: w.id,
          workoutName: w.name,
          date: dateStr,
          completedSetsCount: completedSets.length,
          totalExerciseVolume: totalVol,
          bestSet: {
            weightKg: bestWeight,
            reps: bestReps
          },
          sets: match.sets,
          hasPR
        });
      }
    });

    return occurrences;
  }

  // ==========================================
  // MICRONUTRIENTS & MEAL DETAIL METHODS
  // ==========================================

  public openMealDetail(mealId: string) {
    this.state.selectedMealDetailId = mealId;
    this.notify();
  }

  public closeMealDetail() {
    this.state.selectedMealDetailId = null;
    if (!this.state.mealPhotoEdit?.busy) this.state.mealPhotoEdit = null;
    this.notify();
  }

  public openNutrientModal(source: ActiveNutrientModalSource) {
    this.state.activeNutrientModalSource = source;
    this.state.nutrientModalCategoryFilter = 'all';
    this.notify();
  }

  public closeNutrientModal() {
    this.state.activeNutrientModalSource = null;
    this.notify();
  }

  public setNutrientModalCategoryFilter(cat: 'all' | 'vitamins' | 'minerals' | 'other') {
    this.state.nutrientModalCategoryFilter = cat;
    this.notify();
  }

  public setSelectedInsightNutrientCategory(cat: 'all' | 'vitamins' | 'minerals' | 'other') {
    this.state.selectedInsightNutrientCategory = cat;
    this.notify();
  }

  public getSelectedMealDetail(): MealItem | null {
    if (!this.state.selectedMealDetailId) return null;
    return this.state.meals.find(m => m.id === this.state.selectedMealDetailId) || null;
  }

  // ==========================================
  // CUSTOM FOODS & PORTION MANAGEMENT
  // ==========================================

  public getCustomFoods(): FoodDefinition[] {
    return this.state.customFoods;
  }

  public getRecentFoods(): RecentFoodEntry[] {
    return this.state.recentFoods;
  }

  public getFrequentlyUsedFoods(): { food: FoodDefinition; entry: RecentFoodEntry }[] {
    if (this.state.recentFoods.length < 2) return [];

    const sorted = [...this.state.recentFoods]
      .sort((a, b) => {
        if (b.useCount !== a.useCount) return b.useCount - a.useCount;
        return new Date(b.lastUsedAt).getTime() - new Date(a.lastUsedAt).getTime();
      })
      .filter(r => r.useCount >= 1);

    const result: { food: FoodDefinition; entry: RecentFoodEntry }[] = [];
    for (const entry of sorted) {
      const food = this.getFoodDefinitionById(entry.foodId);
      if (food) {
        result.push({ food, entry });
      }
      if (result.length >= 6) break;
    }
    return result;
  }

  public getFoodDefinitionById(id: string): FoodDefinition | undefined {
    const custom = this.state.customFoods.find(f => f.id === id);
    if (custom) return custom;
    return findBuiltInFood(id) || this.findProduct(id);
  }

  /** A product that was logged before its package size was known gets the portions it has now. One the user edited stays. */
  private adoptPortions(products: readonly FoodDefinition[]): void {
    let isChanged = false;
    for (const saved of this.state.customFoods) {
      const product = saved.source === 'database' ? products.find(food => food.id === saved.id) : undefined;
      if (!product || product.nutritionBasis.unit !== saved.nutritionBasis.unit || product.portionOptions.length <= saved.portionOptions.length) continue;
      const before = saved.portionOptions;
      const first = product.portionOptions[0]!;
      saved.portionOptions = structuredClone(product.portionOptions);
      // 100 g was the only choice, so nobody chose it.
      const recent = this.state.recentFoods.find(entry => entry.foodId === saved.id);
      if (recent && before.length === 1 && recent.lastPortion.quantity === 100 && recent.lastPortion.unit === saved.nutritionBasis.unit) {
        recent.lastPortion = { foodId: saved.id, quantity: first.quantity, unit: first.unit, baseAmount: first.equivalentBaseAmount,
          baseUnit: first.equivalentBaseUnit, servingDescription: first.label };
      }
      isChanged = true;
    }
    if (isChanged) this.persistState();
  }

  /** A product in the search results on the screen. */
  private findProduct(id: string): FoodDefinition | undefined {
    return this.state.externalFoodResults.find(food => food.id === id) || this.packagedProducts.find(id) || this.foodPicker.find(id);
  }

  /** Where a food comes from. An empty id: the list of products as a whole. */
  public openFoodInfo(foodId: string): void {
    const food = foodId ? this.getFoodDefinitionById(foodId) : undefined;
    this.state.foodInfo = { name: food ? foodLabel(food, food.name) : null, productIds: offProductIds([foodId]) ?? offProductIds([food?.variantOf]) ?? [], isEdited: food?.dataProvenance?.modifiedLocally === true };
    this.notify();
  }

  public openMealInfo(mealId: string): void {
    const meal = this.state.meals.find(item => item.id === mealId);
    if (!meal) return;
    this.state.foodInfo = { name: mealLabel(meal, meal.name), productIds: offProductIds([meal.foodId]) ?? offProductIds(meal.offProductIds ?? []) ?? [], isEdited: meal.foodSource === 'custom' || !!meal.editedAfterLogging?.some(field => ['calories', 'protein', 'carbs', 'fat'].includes(field)) };
    this.notify();
  }

  public closeFoodInfo(): void {
    this.state.foodInfo = null;
    this.notify();
  }

  private resetExternalFoodSearch() {
    this.externalFoodSearchController?.abort();
    this.externalFoodSearchController = null;
    this.state.externalFoodResults = [];
    this.state.externalFoodSearchQuery = '';
    this.state.externalFoodSearchState = 'idle';
  }

  public setFoodSearchQuery(query: string) {
    const next = query.slice(0, 120);
    if (next.trim() !== this.state.foodSearchQuery.trim()) this.resetExternalFoodSearch();
    this.state.foodSearchQuery = next;
    if (this.state.currentScreen === 'foodSearch') this.packagedProducts.update(next);
  }

  /** The server's copy of Open Food Facts came, went or was renewed. */
  public refreshOffCopy(): void {
    if (this.disposed) return;
    if (this.state.currentScreen === 'foodSearch') {
      this.packagedProducts.update(this.state.foodSearchQuery);
      this.foodSearchListeners.forEach(listener => listener());
    } else if (this.state.currentScreen === 'profile') this.notify();
    const open = this.openFoodForm();
    if (open?.query) { this.foodPicker.update(open.query); this.foodPickerListeners.forEach(listener => listener()); }
  }

  public async searchThaiFoodOnline(): Promise<void> {
    const query = this.state.foodSearchQuery.trim();
    if (query.length < 2 || this.state.currentScreen !== 'foodSearch') return;
    this.resetExternalFoodSearch();
    const controller = new AbortController();
    this.externalFoodSearchController = controller;
    this.state.externalFoodSearchState = 'loading';
    this.state.externalFoodSearchQuery = query;
    this.foodSearchListeners.forEach(listener => listener());
    try {
      const foods = await ThaiFoodService.searchOpenFoodFactsThailand(query, controller.signal);
      if (this.disposed || this.externalFoodSearchController !== controller) return;
      this.state.externalFoodResults = foods;
      this.adoptPortions(foods);
      this.state.externalFoodSearchState = 'loaded';
      rememberOffProducts(foods.flatMap(food => food.barcode ?? []));
    } catch {
      if (this.disposed || this.externalFoodSearchController !== controller) return;
      this.state.externalFoodSearchState = 'error';
    }
    if (this.disposed || this.externalFoodSearchController !== controller) return;
    this.externalFoodSearchController = null;
    this.foodSearchListeners.forEach(listener => listener());
  }

  public setFoodSearchTab(tab: 'recent' | 'myFoods' | 'allFoods') {
    this.state.foodSearchTab = tab;
    this.notify();
  }

  public searchFoods(query: string, category?: string, tab?: 'recent' | 'myFoods' | 'allFoods'): FoodDefinition[] {
    const activeTab = tab || this.state.foodSearchTab;

    let pool: FoodDefinition[] = [];

    if (activeTab === 'myFoods') {
      pool = [...this.state.customFoods];
    } else if (activeTab === 'recent') {
      pool = [];
      for (const r of this.state.recentFoods) {
        const f = this.getFoodDefinitionById(r.foodId);
        if (f) pool.push(f);
      }
    } else {
      // allFoods: built-in + custom
      pool = [...this.state.customFoods, ...BUILT_IN_FOOD_DEFINITIONS];
    }

    const filtered = pool.filter(food => !category || category === 'all' || food.category === category);
    return searchFoodDefinitions(filtered, query || '');
  }

  public openCreateCustomFoodModal(editingFoodId?: string) {
    if (editingFoodId) {
      const food = this.getFoodDefinitionById(editingFoodId);
      if (food) {
        this.state.customFoodDraft = foodDefinitionToDraft(food);
        this.state.editingCustomFoodId = editingFoodId;
      } else {
        this.state.customFoodDraft = createEmptyCustomFoodDraft();
        this.state.editingCustomFoodId = null;
      }
    } else {
      this.state.customFoodDraft = createEmptyCustomFoodDraft();
      this.state.editingCustomFoodId = null;
    }
    this.state.customFoodStep = 1;
    this.state.customFoodValidationErrors = {};
    this.state.customFoodDraftDirty = false;
    this.state.customFoodShowDiscardConfirm = false;
    this.state.customFoodDuplicateWarning = null;
    this.state.customFoodIsSaving = false;
    this.state.isCustomFoodModalOpen = true;
    this.notify();
  }

  public closeCreateCustomFoodModal(force = false) {
    if (!force && this.state.customFoodDraftDirty) {
      this.state.customFoodShowDiscardConfirm = true;
      this.notify();
      return;
    }
    this.state.isCustomFoodModalOpen = false;
    this.state.editingCustomFoodId = null;
    this.state.customFoodDraft = createEmptyCustomFoodDraft();
    this.state.customFoodStep = 1;
    this.state.customFoodValidationErrors = {};
    this.state.customFoodDraftDirty = false;
    this.state.customFoodShowDiscardConfirm = false;
    this.state.customFoodDuplicateWarning = null;
    this.state.customFoodIsSaving = false;
    this.notify();
  }

  public cancelDiscardCustomFood() {
    this.state.customFoodShowDiscardConfirm = false;
    this.notify();
  }

  public confirmDiscardCustomFood() {
    this.closeCreateCustomFoodModal(true);
  }

  public updateCustomFoodDraft(partial: Partial<CustomFoodDraft>, markDirty = true, shouldNotify = false) {
    const draft = this.state.customFoodDraft;

    // Check if any macro changed value
    const proteinChanged = 'protein' in partial && partial.protein !== draft.protein;
    const carbsChanged = 'carbs' in partial && partial.carbs !== draft.carbs;
    const fatChanged = 'fat' in partial && partial.fat !== draft.fat;

    if (proteinChanged || carbsChanged || fatChanged) {
      draft.caloriesSyncedWithMacros = false;
      draft.calorieWarningAcknowledged = false;
      delete this.state.customFoodValidationErrors.macros;
      delete this.state.customFoodValidationErrors.calorieConsistency;
    }

    // Check if calories changed directly by user
    if ('calories' in partial && partial.calories !== draft.calories) {
      if (!('calorieSource' in partial)) {
        draft.calorieSource = 'manual';
      }
      draft.caloriesSyncedWithMacros = false;
      draft.calorieWarningAcknowledged = false;
      delete this.state.customFoodValidationErrors.calorieConsistency;
    }

    Object.assign(draft, partial);
    if (markDirty) {
      this.state.customFoodDraftDirty = true;
    }
    if (shouldNotify) {
      this.notify();
    }
  }

  public calculateCustomFoodCalories(): { success: boolean; calories?: number; error?: string } {
    const draft = this.state.customFoodDraft;
    const macros = { protein: draft.protein, carbs: draft.carbs, fat: draft.fat };

    if (!areMacrosCompleteAndValid(macros)) {
      this.state.customFoodValidationErrors.macros = 'Enter protein, carbohydrates, and fat before calculating.';
      this.notify();
      return { success: false, error: tr("Enter protein, carbohydrates, and fat before calculating.") };
    }

    const breakdown = calculateCaloriesFromMacros(macros);
    if (!breakdown) {
      return { success: false, error: tr("Could not calculate calories.") };
    }

    const roundedCalories = Math.round(breakdown.totalCalories);
    draft.calories = roundedCalories;
    draft.calorieSource = 'calculated_from_macros';
    draft.caloriesSyncedWithMacros = true;
    draft.calorieWarningAcknowledged = false;

    delete this.state.customFoodValidationErrors.calories;
    delete this.state.customFoodValidationErrors.macros;
    delete this.state.customFoodValidationErrors.calorieConsistency;

    this.state.customFoodDraftDirty = true;
    this.notify();
    return { success: true, calories: roundedCalories };
  }

  public useCalculatedCustomFoodCalories(): boolean {
    const draft = this.state.customFoodDraft;
    const macros = { protein: draft.protein, carbs: draft.carbs, fat: draft.fat };
    const breakdown = calculateCaloriesFromMacros(macros);
    if (!breakdown) return false;

    const roundedCalories = Math.round(breakdown.totalCalories);
    draft.calories = roundedCalories;
    draft.calorieSource = 'calculated_from_macros';
    draft.caloriesSyncedWithMacros = true;
    draft.calorieWarningAcknowledged = false;

    delete this.state.customFoodValidationErrors.calories;
    delete this.state.customFoodValidationErrors.calorieConsistency;

    this.state.customFoodDraftDirty = true;
    this.notify();
    return true;
  }

  public keepEnteredCustomFoodCalories(): boolean {
    const draft = this.state.customFoodDraft;
    draft.calorieWarningAcknowledged = true;
    draft.calorieSource = 'manual';
    draft.caloriesSyncedWithMacros = false;

    delete this.state.customFoodValidationErrors.calorieConsistency;

    this.state.customFoodDraftDirty = true;
    this.notify();
    return true;
  }

  public validateCustomFoodStep(step: 1 | 2 | 3 | 4): boolean {
    const errors: Record<string, string> = {};
    const draft = this.state.customFoodDraft;

    if (step === 1) {
      if (!draft.name || !draft.name.trim()) {
        errors.name = 'Food name is required';
      }
      if (!draft.category || !draft.category.trim()) {
        errors.category = 'Please select a food category';
      }
      if (draft.barcode && draft.barcode.trim()) {
        const trimmedBarcode = draft.barcode.trim().toLowerCase();
        const dupBarcode = this.state.customFoods.find(
          f => f.id !== (this.state.editingCustomFoodId || undefined) &&
               f.barcode && f.barcode.trim().toLowerCase() === trimmedBarcode
        );
        if (dupBarcode) {
          errors.barcode = tr('Barcode is already registered to "{0}"', dupBarcode.name);
        }
      }

      // Check similar name/brand warning (does not block proceeding, but displays warning)
      const dupCheck = this.checkCustomFoodDuplicate(
        draft.name, 
        draft.brand, 
        draft.barcode, 
        this.state.editingCustomFoodId || undefined
      );
      if (dupCheck.warningMessage && !errors.barcode) {
        this.state.customFoodDuplicateWarning = {
          message: dupCheck.warningMessage,
          duplicateFood: dupCheck.duplicateFood
        };
      } else {
        this.state.customFoodDuplicateWarning = null;
      }
    } else if (step === 2) {
      if (draft.basisType === 'per_serving') {
        if (!draft.servingDescription || !draft.servingDescription.trim()) {
          errors.servingDescription = 'Serving description is required (e.g. 1 slice, 1 scoop)';
        }
        if (draft.servingQuantity === null || isNaN(draft.servingQuantity) || !isFinite(draft.servingQuantity) || draft.servingQuantity <= 0) {
          errors.servingQuantity = 'Serving quantity must be greater than 0';
        }
        if (!draft.servingUnit || !draft.servingUnit.trim()) {
          errors.servingUnit = 'Serving unit is required';
        }
        if (draft.servingEquivalentAmount !== null) {
          if (isNaN(draft.servingEquivalentAmount) || !isFinite(draft.servingEquivalentAmount) || draft.servingEquivalentAmount <= 0) {
            errors.servingEquivalentAmount = 'Equivalent amount must be greater than 0';
          }
        }
      } else {
        // per_100g or per_100ml
        if (draft.basisAmount <= 0 || isNaN(draft.basisAmount) || !isFinite(draft.basisAmount)) {
          errors.basisAmount = 'Basis amount must be greater than 0';
        }
      }
    } else if (step === 3) {
      // 1. Protein, Carbs, Fat are required before advancing to Step 4
      if (draft.protein === null || isNaN(draft.protein) || !isFinite(draft.protein) || draft.protein < 0) {
        errors.protein = 'Protein is required (enter 0 or greater)';
      }
      if (draft.carbs === null || isNaN(draft.carbs) || !isFinite(draft.carbs) || draft.carbs < 0) {
        errors.carbs = 'Carbohydrates is required (enter 0 or greater)';
      }
      if (draft.fat === null || isNaN(draft.fat) || !isFinite(draft.fat) || draft.fat < 0) {
        errors.fat = 'Fat is required (enter 0 or greater)';
      }

      // 2. Calories is required
      if (draft.calories === null || isNaN(draft.calories) || !isFinite(draft.calories) || draft.calories < 0) {
        errors.calories = 'Calories is required and must be 0 or greater';
      }

      // 3. Check consistency warning if all 4 are valid numbers
      if (
        draft.protein !== null && !isNaN(draft.protein) && draft.protein >= 0 &&
        draft.carbs !== null && !isNaN(draft.carbs) && draft.carbs >= 0 &&
        draft.fat !== null && !isNaN(draft.fat) && draft.fat >= 0 &&
        draft.calories !== null && !isNaN(draft.calories) && draft.calories >= 0
      ) {
        const consistency = checkCalorieConsistency(draft.calories, {
          protein: draft.protein,
          carbs: draft.carbs,
          fat: draft.fat
        });

        if (consistency && consistency.shouldWarn && !draft.calorieWarningAcknowledged) {
          errors.calorieConsistency = 'Calories significantly deviate from macros. Please select "Use Calculated" or "Keep Entered".';
        }
      }

      // 4. Optional detail nutrients non-negative check
      const optionalNumericFields: (keyof CustomFoodDraft)[] = [
        'fiber', 'sugar', 'sodium',
        'vitaminC', 'vitaminD', 'calcium', 'iron', 'potassium', 'magnesium'
      ];
      for (const field of optionalNumericFields) {
        const val = draft[field] as number | null;
        if (val !== null && (isNaN(val) || !isFinite(val) || val < 0)) {
          errors[field] = 'Must be 0 or greater';
        }
      }
    }

    this.state.customFoodValidationErrors = errors;
    return Object.keys(errors).length === 0;
  }

  public nextCustomFoodStep(): boolean {
    const currentStep = this.state.customFoodStep;
    const isValid = this.validateCustomFoodStep(currentStep);
    if (!isValid) {
      this.notify();
      return false;
    }
    if (currentStep < 4) {
      this.state.customFoodStep = (currentStep + 1) as 1 | 2 | 3 | 4;
      this.state.customFoodValidationErrors = {};
      this.notify();
    }
    return true;
  }

  public previousCustomFoodStep(): void {
    if (this.state.customFoodStep > 1) {
      this.state.customFoodStep = (this.state.customFoodStep - 1) as 1 | 2 | 3 | 4;
      this.state.customFoodValidationErrors = {};
      this.notify();
    }
  }

  public setCustomFoodStep(targetStep: 1 | 2 | 3 | 4): boolean {
    if (targetStep === this.state.customFoodStep) return true;
    if (targetStep < this.state.customFoodStep) {
      this.state.customFoodStep = targetStep;
      this.state.customFoodValidationErrors = {};
      this.notify();
      return true;
    }
    // Cannot skip forward over invalid steps
    for (let s = this.state.customFoodStep; s < targetStep; s++) {
      if (!this.validateCustomFoodStep(s as 1 | 2 | 3 | 4)) {
        this.state.customFoodStep = s as 1 | 2 | 3 | 4;
        this.notify();
        return false;
      }
    }
    this.state.customFoodStep = targetStep;
    this.state.customFoodValidationErrors = {};
    this.notify();
    return true;
  }

  public addDraftPortionOption(option: FoodPortionOption): boolean {
    if (!option.label || !option.label.trim()) return false;
    if (option.quantity <= 0 || isNaN(option.quantity) || !isFinite(option.quantity)) return false;
    if (option.equivalentBaseAmount <= 0 || isNaN(option.equivalentBaseAmount) || !isFinite(option.equivalentBaseAmount)) return false;

    const options = this.state.customFoodDraft.portionOptions;
    // One unit has one size: "1 piece = 10 g" takes the place of "1 piece = 310 g".
    const contradicts = (other: FoodPortionOption) => other.unit === option.unit
      && other.equivalentBaseAmount / other.quantity !== option.equivalentBaseAmount / option.quantity;
    const place = options.findIndex(contradicts);
    const added: FoodPortionOption = {
      id: option.id || `opt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: option.label.trim(),
      quantity: option.quantity,
      unit: option.unit,
      dimension: option.dimension || getUnitDimension(option.unit),
      equivalentBaseAmount: option.equivalentBaseAmount,
      equivalentBaseUnit: option.equivalentBaseUnit
    };
    this.state.customFoodDraft.portionOptions = place < 0 ? [...options, added]
      : options.flatMap((other, index) => index === place ? added : contradicts(other) ? [] : other);
    this.state.customFoodDraftDirty = true;
    this.notify();
    return true;
  }

  /** The quick portions that fit the chosen basis: "1 piece = 42 g" says nothing about a food that is counted per serving. */
  public usableDraftPortions(): FoodPortionOption[] {
    const { basisType, portionOptions } = this.state.customFoodDraft;
    const unit = basisType === 'per_serving' ? 'serving' : basisType === 'per_100ml' ? 'ml' : 'g';
    // Foods that an older quick log saved have "g" where a serving is meant.
    const isOldServing = unit === 'serving'
      && this.state.customFoods.find(food => food.id === this.state.editingCustomFoodId)?.nutritionBasis.unit === 'serving';
    return portionOptions.filter(option => isOldServing || option.equivalentBaseUnit === unit);
  }

  public removeDraftPortionOption(index: number): void {
    const options = this.state.customFoodDraft.portionOptions;
    const removed = this.usableDraftPortions()[index];
    if (removed) {
      this.state.customFoodDraft.portionOptions = options.filter(option => option !== removed);
      this.state.customFoodDraftDirty = true;
      this.notify();
    }
  }

  public toggleDraftMicronutrients(): void {
    this.state.customFoodDraft.isMicronutrientsExpanded = !this.state.customFoodDraft.isMicronutrientsExpanded;
    this.notify();
  }

  public saveCustomFoodDraft(): { success: boolean; food?: FoodDefinition; error?: string } {
    if (this.state.customFoodIsSaving) {
      return { success: false, error: tr("Saving already in progress") };
    }
    this.state.customFoodIsSaving = true;

    // Validate Steps 1, 2, 3
    if (!this.validateCustomFoodStep(1)) {
      this.state.customFoodStep = 1;
      this.state.customFoodIsSaving = false;
      this.notify();
      return { success: false, error: tr("Please correct errors in Step 1") };
    }
    if (!this.validateCustomFoodStep(2)) {
      this.state.customFoodStep = 2;
      this.state.customFoodIsSaving = false;
      this.notify();
      return { success: false, error: tr("Please correct errors in Step 2") };
    }
    if (!this.validateCustomFoodStep(3)) {
      this.state.customFoodStep = 3;
      this.state.customFoodIsSaving = false;
      this.notify();
      return { success: false, error: tr("Please correct errors in Step 3") };
    }

    const draft = this.state.customFoodDraft;
    const now = new Date().toISOString();

    // Micronutrients object
    const vitamins: NutrientValue[] = [];
    const minerals: NutrientValue[] = [];
    if (draft.vitaminC !== null) {
      vitamins.push({ key: 'vitamin_c', name: 'Vitamin C', shortName: tr("Vit C"), amount: draft.vitaminC, unit: 'mg', source: 'manual' });
    }
    if (draft.vitaminD !== null) {
      vitamins.push({ key: 'vitamin_d', name: 'Vitamin D', shortName: tr("Vit D"), amount: draft.vitaminD, unit: 'mcg', source: 'manual' });
    }
    if (draft.calcium !== null) {
      minerals.push({ key: 'calcium', name: 'Calcium', shortName: tr("Calcium"), amount: draft.calcium, unit: 'mg', source: 'manual' });
    }
    if (draft.iron !== null) {
      minerals.push({ key: 'iron', name: 'Iron', shortName: tr("Iron"), amount: draft.iron, unit: 'mg', source: 'manual' });
    }
    if (draft.potassium !== null) {
      minerals.push({ key: 'potassium', name: 'Potassium', shortName: tr("Potassium"), amount: draft.potassium, unit: 'mg', source: 'manual' });
    }
    if (draft.magnesium !== null) {
      minerals.push({ key: 'magnesium', name: 'Magnesium', shortName: tr("Magnesium"), amount: draft.magnesium, unit: 'mg', source: 'manual' });
    }

    const hasMicros = vitamins.length > 0 || minerals.length > 0;
    const micros: MicronutrientProfile | undefined = hasMicros ? {
      vitamins,
      minerals,
      otherNutrients: []
    } : undefined;

    const isPerServing = draft.basisType === 'per_serving';
    const isPer100ml = draft.basisType === 'per_100ml';
    const portionOptions = this.usableDraftPortions();

    let savedFood: FoodDefinition;

    if (this.state.editingCustomFoodId) {
      const idx = this.state.customFoods.findIndex(f => f.id === this.state.editingCustomFoodId);
      const existing = idx >= 0 ? this.state.customFoods[idx] : null;

      savedFood = {
        id: this.state.editingCustomFoodId,
        name: draft.name.trim(),
        brand: draft.brand.trim() || undefined,
        category: draft.category || 'other',
        barcode: draft.barcode.trim() || undefined,
        source: 'custom',
        dataProvenance: existing?.dataProvenance?.provider === 'open_food_facts'
          ? { ...existing.dataProvenance, modifiedLocally: true } : existing?.variantOf ? existing.dataProvenance : undefined,
        ...(existing?.variantOf ? { variantOf: existing.variantOf, variantPicks: existing.variantPicks, variantPercent: existing.variantPercent, icon: existing.icon } : {}),
        searchAliases: existing?.searchAliases,
        photoId: existing?.photoId,
        ...(existing?.previewImageUrl ? { previewImageUrl: existing.previewImageUrl } : {}),
        nutritionBasis: {
          amount: isPerServing ? draft.servingQuantity : 100,
          unit: isPerServing ? 'serving' : (isPer100ml ? 'ml' : 'g'),
          servingDescription: draft.servingDescription.trim() || undefined
        },
        nutrition: {
          calories: draft.calories!,
          calorieSource: draft.calorieSource || 'manual',
          protein: draft.protein !== null ? draft.protein : null,
          carbs: draft.carbs !== null ? draft.carbs : null,
          fat: draft.fat !== null ? draft.fat : null,
          fiber: draft.fiber !== null ? draft.fiber : null,
          sugar: draft.sugar !== null ? draft.sugar : null,
          sodium: draft.sodium !== null ? draft.sodium : null,
          micronutrients: micros
        },
        portionOptions,
        calorieSource: draft.calorieSource || 'manual',
        createdAt: existing?.createdAt || now,
        updatedAt: now
      };

      if (idx >= 0) {
        this.state.customFoods[idx] = savedFood;
      } else {
        this.state.customFoods.unshift(savedFood);
      }
    } else {
      savedFood = {
        id: `custom-food-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: draft.name.trim(),
        brand: draft.brand.trim() || undefined,
        category: draft.category || 'other',
        barcode: draft.barcode.trim() || undefined,
        source: 'custom',
        nutritionBasis: {
          amount: isPerServing ? draft.servingQuantity : 100,
          unit: isPerServing ? 'serving' : (isPer100ml ? 'ml' : 'g'),
          servingDescription: draft.servingDescription.trim() || undefined
        },
        nutrition: {
          calories: draft.calories!,
          calorieSource: draft.calorieSource || 'manual',
          protein: draft.protein !== null ? draft.protein : null,
          carbs: draft.carbs !== null ? draft.carbs : null,
          fat: draft.fat !== null ? draft.fat : null,
          fiber: draft.fiber !== null ? draft.fiber : null,
          sugar: draft.sugar !== null ? draft.sugar : null,
          sodium: draft.sodium !== null ? draft.sodium : null,
          micronutrients: micros
        },
        portionOptions,
        calorieSource: draft.calorieSource || 'manual',
        createdAt: now,
        updatedAt: now
      };

      this.state.customFoods.unshift(savedFood);
    }

    this.persistState();
    this.state.isCustomFoodModalOpen = false;
    this.state.editingCustomFoodId = null;
    this.state.customFoodDraft = createEmptyCustomFoodDraft();
    this.state.customFoodDraftDirty = false;
    this.state.customFoodIsSaving = false;
    this.state.customFoodValidationErrors = {};
    this.state.customFoodShowDiscardConfirm = false;

    // Immediately open Set Portion modal for the newly saved food
    this.openSetPortion(savedFood);

    this.notify();
    return { success: true, food: savedFood };
  }

  public checkCustomFoodDuplicate(name: string, brand?: string, barcode?: string, excludeFoodId?: string): {
    hasBarcodeDuplicate: boolean;
    duplicateFood?: FoodDefinition;
    warningMessage?: string;
  } {
    const normName = name.trim().toLowerCase();
    const normBrand = (brand || '').trim().toLowerCase();
    const normBarcode = (barcode || '').trim().toLowerCase();

    // 1. Check barcode unique constraint in custom foods
    if (normBarcode) {
      const barcodeMatch = this.state.customFoods.find(f => 
        f.id !== excludeFoodId && f.barcode && f.barcode.trim().toLowerCase() === normBarcode
      );
      if (barcodeMatch) {
        return {
          hasBarcodeDuplicate: true,
          duplicateFood: barcodeMatch,
          warningMessage: `Barcode "${barcode}" is already registered to "${barcodeMatch.name}". Barcodes must be unique.`
        };
      }
    }

    // 2. Check similar name + brand in all foods
    const all = [...this.state.customFoods, ...BUILT_IN_FOOD_DEFINITIONS];
    const nameMatch = all.find(f => {
      if (f.id === excludeFoodId) return false;
      const fn = f.name.trim().toLowerCase();
      const fb = (f.brand || '').trim().toLowerCase();
      if (fn === normName && (!normBrand || fb === normBrand)) return true;
      return false;
    });

    if (nameMatch) {
      return {
        hasBarcodeDuplicate: false,
        duplicateFood: nameMatch,
        warningMessage: `A food named "${nameMatch.name}"${nameMatch.brand ? ` (${nameMatch.brand})` : ''} already exists in your database.`
      };
    }

    return { hasBarcodeDuplicate: false };
  }

  public createCustomFood(foodInput: Omit<FoodDefinition, 'id' | 'createdAt' | 'updatedAt' | 'source'>, options: { openPortion?: boolean } = {}): {
    success: boolean;
    food?: FoodDefinition;
    error?: string;
    duplicateWarning?: boolean;
    existingFood?: FoodDefinition;
  } {
    if (!foodInput.name || !foodInput.name.trim()) {
      return { success: false, error: tr("Food name is required.") };
    }
    if (foodInput.nutrition.calories === null || isNaN(foodInput.nutrition.calories) || foodInput.nutrition.calories < 0) {
      return { success: false, error: tr("Valid calories amount is required.") };
    }

    const now = new Date().toISOString();
    const newFood: FoodDefinition = {
      ...foodInput,
      id: `custom-food-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: foodInput.name.trim(),
      brand: foodInput.brand ? foodInput.brand.trim() : undefined,
      category: foodInput.category ? foodInput.category.trim() : 'Custom Food',
      barcode: foodInput.barcode ? foodInput.barcode.trim() : undefined,
      source: 'custom',
      createdAt: now,
      updatedAt: now
    };

    this.state.customFoods.unshift(newFood);
    this.persistState();
    if (options.openPortion !== false) this.closeCreateCustomFoodModal();
    this.notify();

    // Immediately open Set Portion for the newly created food
    if (options.openPortion !== false) this.openSetPortion(newFood);

    return { success: true, food: newFood };
  }

  public updateCustomFood(id: string, updates: Partial<Omit<FoodDefinition, 'id' | 'createdAt' | 'source'>>): boolean {
    const idx = this.state.customFoods.findIndex(f => f.id === id);
    if (idx === -1) return false;

    const current = this.state.customFoods[idx];
    this.state.customFoods[idx] = {
      ...current,
      ...updates,
      source: 'custom',
      dataProvenance: current.dataProvenance?.provider === 'open_food_facts'
        ? { ...current.dataProvenance, modifiedLocally: true } : undefined,
      updatedAt: new Date().toISOString()
    };

    this.persistState();
    this.closeCreateCustomFoodModal();
    this.notify();
    return true;
  }

  public deleteCustomFood(id: string): void {
    // Delete custom food definition, but NEVER delete or mutate past MealItems!
    this.state.customFoods = this.state.customFoods.filter(f => f.id !== id);
    this.persistState();
    this.cleanUpPhotos();
    this.notify();
  }

  // --- My version of a dish ---

  /** False when the dish is not one to change, or its original is gone. */
  public openDishVariant(foodId: string): boolean {
    const food = this.getFoodDefinitionById(foodId);
    const saved = food?.variantOf ? food : undefined;
    const base = saved ? this.getFoodDefinitionById(saved.variantOf!) : food;
    if (!base || (!saved && !canHaveVariant(base, this.state.recentFoods))) return false;
    const { isSetPortionOpen, activePortionMealType: mealType, activePortionDate: date, activePortionTime: time, currentScreen } = this.state;
    this.state.dishVariantDraft = {
      baseId: base.id, editingId: saved?.id ?? null, percent: cleanPercent(saved?.variantPercent ?? 100), picks: cleanPicks(saved?.variantPicks),
      name: saved?.name ?? tr('{0} (my version)', foodLabel(base, base.name)).slice(0, MAX_VARIANT_NAME),
      returnScreen: currentScreen, log: isSetPortionOpen ? { mealType, date, time } : null,
    };
    this.closeSetPortion();
    this.setScreen('dishVariant');
    return true;
  }

  /** Without a notification while the slider moves or a name is typed, so that drawing the screen again takes nothing away. */
  public updateDishVariant(patch: Partial<Pick<DishVariantDraft, 'percent' | 'picks' | 'name'>>, notify = true): void {
    const draft = this.state.dishVariantDraft;
    if (!draft) return;
    const next = { ...draft, ...patch };
    this.state.dishVariantDraft = { ...next, percent: cleanPercent(next.percent), picks: cleanPicks(next.picks), name: next.name.slice(0, MAX_VARIANT_NAME) };
    if (notify) this.notify();
  }

  public closeDishVariant(): void {
    if (this.state.dishVariantDraft) this.setScreen(this.state.dishVariantDraft.returnScreen);
  }

  /** Saves the version on the screen to My Foods and shows it there. `thenLog` opens its portion for the meal. */
  public saveFoodVariant(thenLog = false): FoodDefinition | null {
    const draft = this.state.dishVariantDraft;
    const base = draft && this.getFoodDefinitionById(draft.baseId);
    if (!draft || !base || !draft.name.trim() || (!draft.picks.length && draft.percent === 100)) return null;
    let food = buildVariantFood(base, draft.picks, draft.percent, draft.name);
    const index = this.state.customFoods.findIndex(item => item.id === draft.editingId);
    if (index >= 0) {
      const { id, createdAt, photoId } = this.state.customFoods[index]!;
      food = { ...food, id, createdAt, ...(photoId ? { photoId } : {}) };
      this.state.customFoods[index] = food;
    } else this.state.customFoods.unshift(food);
    this.persistState();
    this.state.foodSearchTab = 'myFoods';
    this.state.foodSearchQuery = '';
    this.setScreen('foodSearch');
    if (thenLog) this.openSetPortion(food, undefined, draft.log?.mealType ?? mealTypeForTime(), draft.log?.date, draft.log?.time);
    return food;
  }

  /** One tap: a whole plate of a saved version goes to the chosen day, into the meal of this time of day. */
  public logFoodVariant(foodId: string): MealItem | null {
    const food = this.state.customFoods.find(item => item.id === foodId);
    if (!food?.variantOf) return null;
    this.preparePortion(food, { quantity: 1, unit: 'serving' }, mealTypeForTime());
    return this.addSelectedFoodToDiary();
  }

  public openSetPortion(
    food: FoodDefinition, 
    initialPortion?: Partial<LoggedFoodPortion>, 
    mealType?: MealType, 
    dateKey?: string, 
    timeStr?: string
  ): void {
    this.preparePortion(food, initialPortion, mealType, dateKey, timeStr);
    this.state.isSetPortionOpen = true;
    this.notify();
  }

  private preparePortion(food: FoodDefinition, initialPortion?: Partial<LoggedFoodPortion>, mealType?: MealType, dateKey?: string, timeStr?: string): void {
    this.photoDrafts.open('portion');
    this.state.mealEditDraft = null;
    this.state.activePortionFood = food;

    // The portion asked for, else the last one, else the first of the food. An edit of the food can take a portion away,
    // and then the next one is used.
    const recent = this.state.recentFoods.find(r => r.foodId === food.id);
    const { amount, unit } = food.nutritionBasis;
    const first = [initialPortion, recent?.lastPortion, food.portionOptions[0]].find(portion => portion?.quantity && portion.unit
      && calculatePortionMultiplier(portion.quantity, portion.unit, food) !== null);
    this.state.activePortionQuantity = first?.quantity ?? amount;
    this.state.activePortionUnit = first?.unit ?? unit;
    this.state.activePortionMealType = mealType || this.state.foodSearchMealType || 'lunch';
    
    // Always default date to current context (never stale historical date)
    this.state.activePortionDate = dateKey || this.state.selectedDate || getTodayKey();
    
    // Always default time to current time
    this.state.activePortionTime = timeStr || new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
  }

  public closeSetPortion(): void {
    this.photoDrafts.close('portion');
    this.state.mealEditDraft = null;
    this.state.isSetPortionOpen = false;
    this.state.activePortionFood = null;
    this.notify();
  }

  public setPortionQuantity(qty: number): void {
    this.state.activePortionQuantity = qty;
    this.notify();
  }

  public setPortionUnit(unit: FoodUnit): void {
    this.state.activePortionUnit = unit;
    this.notify();
  }

  public setPortionMealType(mealType: MealType): void {
    this.state.activePortionMealType = mealType;
    this.notify();
  }

  public setPortionDate(date: string): void {
    this.state.activePortionDate = date;
    this.notify();
  }

  public setPortionTime(time: string): void {
    this.state.activePortionTime = time;
    this.notify();
  }

  /** Keep the meal detail underneath the familiar portion dialog; cancelling returns to it. */
  public openMealEdit(mealId: string): boolean {
    if (this.disposed || !isVaultUnlocked() || this.state.mealPhotoEdit?.busy || this.state.isSetPortionOpen) return false;
    const meal = this.state.meals.find(item => item.id === mealId);
    if (!meal || !canEditMeal(meal)) return false;
    this.preparePortion(foodForMealEdit(meal), meal.portion, meal.mealType, meal.date, meal.time);
    this.state.mealEditDraft = createMealEditDraft(meal);
    this.state.isSetPortionOpen = true;
    this.notify();
    return true;
  }

  public getMealBeingEdited(): MealItem | null {
    const id = this.state.mealEditDraft?.mealId;
    return id ? this.state.meals.find(meal => meal.id === id) ?? null : null;
  }

  public setMealEditField(field: 'name' | EditableMealNutrient, value: string): void {
    const draft = this.state.mealEditDraft;
    if (!draft || !this.state.isSetPortionOpen) return;
    if (field === 'name') draft.name = value.slice(0, 200);
    else if (EDITABLE_MEAL_NUTRIENTS.includes(field)) draft.overrides[field] = value.slice(0, 80);
    draft.saveError = undefined;
    this.notify();
  }

  public resetMealEditNutrition(): void {
    const draft = this.state.mealEditDraft;
    if (!draft) return;
    draft.overrides = {};
    draft.saveError = undefined;
    this.notify();
  }

  private mealEditInputs() {
    return { quantity: this.state.activePortionQuantity, unit: this.state.activePortionUnit,
      mealType: this.state.activePortionMealType, date: this.state.activePortionDate, time: this.state.activePortionTime };
  }

  public getMealEditPreview(validateDetails = true, useOverrides = true) {
    const meal = this.getMealBeingEdited(), draft = this.state.mealEditDraft;
    return meal && draft ? previewMealEdit(meal, useOverrides ? draft : { ...draft, overrides: {} }, this.mealEditInputs(), validateDetails) : null;
  }

  public saveMealEdit(): boolean {
    if (this.disposed || !isVaultUnlocked() || !this.state.isSetPortionOpen) return false;
    const draft = this.state.mealEditDraft, meal = this.getMealBeingEdited();
    if (!draft || !meal) return false;
    const replacement = editLoggedMeal(meal, draft, this.mealEditInputs());
    if (!replacement) return false;
    const previousMeals = this.state.meals;
    const previousCheckIns = this.state.mealCheckIns;
    if (replacement !== meal) {
      this.state.meals = previousMeals.map(item => item.id === replacement.id ? replacement : item);
      const checkIn = previousCheckIns[replacement.id];
      if (checkIn && checkIn.date !== replacement.date)
        this.state.mealCheckIns = { ...previousCheckIns, [replacement.id]: { ...checkIn, date: replacement.date } };
      if (!this.persistState()) {
        this.state.meals = previousMeals;
        this.state.mealCheckIns = previousCheckIns;
        draft.saveError = 'Could not save the changes. Your original meal is unchanged.';
        this.notify();
        return false;
      }
    }
    this.closeSetPortion(); // closes edit mode, so a second click cannot save or add another meal
    this.selectDate(replacement.date);
    this.setScreen('diary');
    return true;
  }

  public calculateSelectedPortionNutrition(): { 
    nutrition: NutritionValues; 
    multiplier: number; 
    portionDescription: string;
    error?: string;
  } | null {
    const food = this.state.activePortionFood;
    if (!food) return null;
    if (this.state.mealEditDraft) {
      const result = this.getMealEditPreview(false);
      return result?.preview ? { nutrition: result.preview.nutrition, multiplier: result.preview.multiplier,
        portionDescription: result.preview.portion.servingDescription } : {
        nutrition: scaleNutritionForPortion(food.nutrition, 0), multiplier: 0,
        portionDescription: '', error: tr(result?.error ?? 'This meal is no longer available to edit.')
      };
    }

    const qty = this.state.activePortionQuantity;
    const unit = this.state.activePortionUnit;

    if (isNaN(qty) || !isFinite(qty) || qty <= 0) {
      return {
        nutrition: scaleNutritionForPortion(food.nutrition, 0),
        multiplier: 0,
        portionDescription: `${qty} ${unit}`,
        error: tr("Please enter a quantity greater than zero.")
      };
    }

    const mult = calculatePortionMultiplier(qty, unit, food);
    if (mult === null) {
      return {
        nutrition: scaleNutritionForPortion(food.nutrition, 0),
        multiplier: 0,
        portionDescription: `${qty} ${unit}`,
        error: tr("Cannot convert unit \"{0}\" for {1}. Please select a compatible portion.", unit, food.name)
      };
    }

    const scaled = scaleNutritionForPortion(food.nutrition, mult);
    // "2 piece (110 g)": how much a piece or serving of a packaged product is.
    const resolved = food.dataProvenance?.provider === 'open_food_facts' && ['piece', 'serving'].includes(unit) ? resolvePortionToBaseAmount(qty, unit, food) : null;
    const size = resolved && resolved.baseUnit !== 'serving' ? `${Math.round(resolved.baseAmount * 100) / 100} ${resolved.baseUnit}` : undefined;
    const desc = formatPortionLabel(qty, unit, size ?? food.nutritionBasis.servingDescription);

    return {
      nutrition: scaled,
      multiplier: mult,
      portionDescription: desc
    };
  }

  public addSelectedFoodToDiary(): MealItem | null {
    if (this.state.mealEditDraft) return null;
    const food = this.state.activePortionFood;
    if (!food) return null;

    const calc = this.calculateSelectedPortionNutrition();
    const { photoId, busy } = this.photoDrafts.get('portion');
    if (!calc || busy || calc.error || calc.multiplier <= 0) {
      return null;
    }

    const resolved = resolvePortionToBaseAmount(
      this.state.activePortionQuantity, 
      this.state.activePortionUnit, 
      food
    );

    const portion: LoggedFoodPortion = {
      foodId: food.id,
      quantity: this.state.activePortionQuantity,
      unit: this.state.activePortionUnit,
      baseAmount: resolved ? resolved.baseAmount : this.state.activePortionQuantity,
      baseUnit: resolved ? resolved.baseUnit : food.nutritionBasis.unit,
      servingDescription: calc.portionDescription
    };

    const newMeal: MealItem = {
      id: `meal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      date: this.state.activePortionDate,
      time: this.state.activePortionTime,
      mealType: this.state.activePortionMealType,
      foodId: food.id,
      foodName: food.name,
      portion,
      nutritionSnapshot: calc.nutrition,
      foodSource: food.source,
      loggedAt: new Date().toISOString(),

      name: food.name,
      category: food.brand ? `${food.brand} • ${portion.servingDescription}` : portion.servingDescription,
      calories: calc.nutrition.calories || 0,
      protein: calc.nutrition.protein || 0,
      carbs: calc.nutrition.carbs || 0,
      fat: calc.nutrition.fat || 0,
      icon: food.icon || 'restaurant',
      micronutrients: calc.nutrition.micronutrients,
      ...(food.variantOf ? { offProductIds: offProductIds([food.variantOf]) } : {}),
      photoId
    };

    this.state.meals.unshift(newMeal);
    this.commitPhotoDraft('portion');
    // Keep selected community product definitions in the same encrypted vault
    // as the diary so recents still work after reloading or locking the app.
    if (food.source === 'database' && !this.state.customFoods.some(item => item.id === food.id)) {
      this.state.customFoods.unshift(structuredClone(food));
    }
    newMeal.photoId ??= this.state.customFoods.find(item => item.id === food.id)?.photoId;
    void this.keepProductPhoto(food);
    this.updateRecentFood(portion, this.state.activePortionMealType);
    this.persistState();

    this.closeSetPortion();
    this.showLoggedMeal();
    return newMeal;
  }

  public updateRecentFood(portion: LoggedFoodPortion, mealType: MealType): void {
    const existingIndex = this.state.recentFoods.findIndex(r => r.foodId === portion.foodId);
    const now = new Date().toISOString();

    if (existingIndex >= 0) {
      const existing = this.state.recentFoods[existingIndex];
      this.state.recentFoods.splice(existingIndex, 1);
      this.state.recentFoods.unshift({
        foodId: portion.foodId,
        lastUsedAt: now,
        useCount: existing.useCount + 1,
        lastPortion: portion,
        lastMealType: mealType
      });
    } else {
      this.state.recentFoods.unshift({
        foodId: portion.foodId,
        lastUsedAt: now,
        useCount: 1,
        lastPortion: portion,
        lastMealType: mealType
      });
    }

    if (this.state.recentFoods.length > 30) {
      this.state.recentFoods = this.state.recentFoods.slice(0, 30);
    }

    this.persistState();
  }

  public removeRecentFood(foodId: string): void {
    this.state.recentFoods = this.state.recentFoods.filter(r => r.foodId !== foodId);
    this.persistState();
    this.notify();
  }

  public clearRecentFoods(): void {
    this.state.recentFoods = [];
    this.persistState();
    this.notify();
  }

  public getActiveNutrientModalData(): {
    title: string;
    subtitle: string;
    sourceBadge: string;
    profile: MicronutrientProfile | undefined;
    ingredients?: string[];
    calories?: number | null;
    protein?: number | null;
    carbs?: number | null;
    fat?: number | null;
  } | null {
    const source = this.state.activeNutrientModalSource;
    if (!source) return null;

    if (source.type === 'scanned') {
      const food = this.state.lastScannedFood;
      return {
        title: food?.name || tr('Scanned Food'),
        subtitle: food?.subtitle || tr('Food scan review'),
        sourceBadge: food?.source === 'ai_estimate' ? 'AI ESTIMATE' : food?.source === 'manual' ? 'MANUAL' : 'DEMO ESTIMATE',
        profile: food?.micronutrients,
        ingredients: food?.ingredients,
        calories: food?.calories,
        protein: food?.protein,
        carbs: food?.carbs,
        fat: food?.fat
      };
    }

    if (source.type === 'meal') {
      const meal = this.state.meals.find(m => m.id === source.mealId);
      if (!meal) return null;
      const isDemo = meal.micronutrients?.vitamins.some(v => v.source === 'demo');
      return {
        title: mealLabel(meal, meal.name),
        subtitle: tr("{0} • {1} at {2}", tr(meal.mealType), meal.date, meal.time),
        sourceBadge: isDemo ? 'DEMO' : meal.scanAnalysis?.source === 'ai_estimate' ? 'AI ESTIMATE' : meal.scanAnalysis?.source === 'manual' ? 'MANUAL' : 'DATABASE',
        profile: getMealMicronutrientsForDisplay(meal),
        ingredients: meal.ingredients,
        calories: getMealNutrientForDisplay(meal, 'calories'),
        protein: getMealNutrientForDisplay(meal, 'protein'),
        carbs: getMealNutrientForDisplay(meal, 'carbs'),
        fat: getMealNutrientForDisplay(meal, 'fat')
      };
    }

    if (source.type === 'catalog') {
      // Check FoodDefinition first
      const def = this.getFoodDefinitionById(source.catalogId);
      if (def) {
        let mult = 1;
        if (this.state.isSetPortionOpen && this.state.activePortionFood?.id === def.id) {
          mult = calculatePortionMultiplier(this.state.activePortionQuantity, this.state.activePortionUnit, def) || 1;
        } else {
          mult = this.state.foodSearchServingMultiplier || 1;
        }

        const scaledNut = scaleNutritionForPortion(def.nutrition, mult);

        return {
          title: foodLabel(def, def.name),
          subtitle: def.brand ? `${foodLabel(def, def.brand)} • ${foodLabel(def, def.nutritionBasis.servingDescription || '') || `${def.nutritionBasis.amount} ${tr(def.nutritionBasis.unit)}`}` : (foodLabel(def, def.nutritionBasis.servingDescription || '') || `${def.nutritionBasis.amount} ${tr(def.nutritionBasis.unit)}`),
          sourceBadge: def.source === 'custom' ? 'MY FOOD' : 'DATABASE',
          profile: scaledNut.micronutrients,
          calories: scaledNut.calories || undefined,
          protein: scaledNut.protein || undefined,
          carbs: scaledNut.carbs || undefined,
          fat: scaledNut.fat || undefined
        };
      }

      // Legacy fallback
      const item = LOCAL_FOOD_CATALOG.find(c => c.id === source.catalogId);
      if (!item) return null;
      const mult = this.state.foodSearchServingMultiplier;
      const scaledProfile = item.micronutrients 
        ? scaleMicronutrientProfile(item.micronutrients, mult) 
        : undefined;

      return {
        title: tr(item.name),
        subtitle: tr("{0} ({1}x portion)", tr(item.servingUnit), mult),
        sourceBadge: 'DEMO CATALOG',
        profile: scaledProfile,
        calories: Math.round(item.caloriesPerServing * mult),
        protein: Math.round(item.proteinPerServing * mult * 10) / 10,
        carbs: Math.round(item.carbsPerServing * mult * 10) / 10,
        fat: Math.round(item.fatPerServing * mult * 10) / 10
      };
    }

    return null;
  }
}

export let store: Store;
export function initializeStore() { store = new Store(); }
export function disposeStore() { store.dispose(); }
