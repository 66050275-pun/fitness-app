import type { DishModifierId } from '../data/dishModifiers.ts';

export type ActiveScreen = 
  | 'dashboard' 
  | 'diary' 
  | 'scanner' 
  | 'foodResult' 
  | 'fitness' 
  | 'coach' 
  | 'profile'
  | 'workoutDetail'
  | 'personalRecordDetail'
  | 'insights'
  | 'foodSearch'
  | 'quickLog'
  | 'mealPrep'
  | 'sharedTable'
  | 'dishVariant'
  | 'typeMeal'
  | 'onboarding';

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';

export type NutrientUnit = 
  | 'mg' 
  | 'mcg' 
  | 'g' 
  | 'IU' 
  | 'mg_NE' 
  | 'mcg_DFE' 
  | 'mcg_RAE' 
  | 'mg_alpha_TE';

export type NutrientCategory = 'vitamin' | 'mineral' | 'other';
export type NutrientFilterCategory = 'all' | 'vitamins' | 'minerals' | 'other';
export type NutrientReferenceKind = 'daily_value' | 'adequate_intake' | 'upper_limit' | 'informational' | 'none';
export type NutrientDirection = 'minimum_target' | 'maximum_limit' | 'informational_only';

export interface NutrientValue {
  key: string;
  name: string;
  shortName?: string;
  amount: number | null;
  unit: NutrientUnit;
  dailyValuePercent?: number | null;
  source?: 'ai_estimate' | 'database' | 'nutrition_label' | 'manual' | 'demo';
  confidence?: number | null;
  /** Brief estimation basis or explanation for an unavailable AI nutrient. */
  note?: string;
}

export interface ServingBasis {
  amount: number;
  unit: string;
  description?: string;
}

export interface MicronutrientProfile {
  servingBasis?: ServingBasis;
  vitamins: NutrientValue[];
  minerals: NutrientValue[];
  otherNutrients: NutrientValue[];
}

export type MeasurementDimension =
  | 'mass'
  | 'volume'
  | 'count'
  | 'serving';

export type FoodUnit =
  | 'mg'
  | 'g'
  | 'kg'
  | 'oz'
  | 'lb'
  | 'ml'
  | 'l'
  | 'tsp'
  | 'tbsp'
  | 'cup'
  | 'piece'
  | 'slice'
  | 'bowl'
  | 'scoop'
  | 'serving';

export interface FoodPortionOption {
  id: string;
  label: string;
  unit: FoodUnit;
  dimension: MeasurementDimension;
  quantity: number;
  equivalentBaseAmount: number;
  equivalentBaseUnit: 'g' | 'ml' | 'serving';
}

export type CalorieValueSource =
  | 'manual'
  | 'calculated_from_macros'
  | 'nutrition_label'
  | 'database'
  | 'ai_estimate'
  | 'demo';

export interface NutritionValues {
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  fiber?: number | null;
  sugar?: number | null;
  sodium?: number | null;
  micronutrients?: MicronutrientProfile;
  calorieSource?: CalorieValueSource;
}

export interface FoodDefinition {
  id: string;
  name: string;
  brand?: string;
  category?: string;
  barcode?: string;
  source: 'built_in' | 'custom' | 'database' | 'demo';
  calorieSource?: CalorieValueSource;

  nutritionBasis: {
    amount: number;
    unit: 'g' | 'ml' | 'serving';
    servingDescription?: string;
  };

  nutrition: NutritionValues;
  portionOptions: FoodPortionOption[];
  densityGramsPerMl?: number | null;
  icon?: string;
  dataProvenance?: {
    provider: 'user_estimate' | 'open_food_facts';
    url?: string;
    license?: string;
    retrievedAt?: string;
    modifiedLocally?: boolean;
  };
  searchAliases?: string[];
  /** Public address of the product's picture: for the search results on the screen, and in a saved food until `photoId` is there. */
  previewImageUrl?: string;
  /** The product's picture in the encrypted photo store, saved when it was first logged. */
  photoId?: string;

  /** "My version" of another dish: that dish's id, what was changed, and how much of its usual plate it is, in percent. */
  variantOf?: string;
  variantPicks?: VariantPick[];
  variantPercent?: number;

  createdAt: string;
  updatedAt: string;
}

/** One add-on of src/data/dishModifiers.ts and how many times it is used. */
export interface VariantPick {
  modifierId: DishModifierId;
  count: number;
}

/** The dish being changed. Not saved. */
export interface DishVariantDraft {
  baseId: string;
  /** The saved version being changed; null for a new one. */
  editingId: string | null;
  percent: number;
  picks: VariantPick[];
  name: string;
  returnScreen: ActiveScreen;
  /** What the portion sheet was set to when it was left for this screen. */
  log: { mealType: MealType; date: string; time: string } | null;
}

/** One food of a typed sentence, as the user wrote it. */
export interface ParsedMealItem {
  /** The user's words for the food, without the amount. */
  text: string;
  quantity: number | null;
  /** The unit word that was typed. */
  unit: string | null;
  /** "นิดหน่อย", "a lot": the user has to say how much that is. */
  vague: string | null;
}

export interface TypeMealRow {
  /** The words, and which one of the same words it is. What the user chose for a row stays while they type on. */
  key: string;
  item: ParsedMealItem;
  foodId: string | null;
  alternativeIds: string[];
  amount: { quantity: number; unit: FoodUnit } | null;
}

/** The typed meal being reviewed. In memory only: it goes when it is saved or the app locks. */
export interface TypeMealDraft {
  text: string;
  /** What the rows were made from. */
  readText: string;
  refused: 'text' | 'items' | null;
  rows: TypeMealRow[];
  removed: string[];
  /** What the user chose themselves for a row. */
  chosen: Record<string, Pick<TypeMealRow, 'foodId' | 'amount'>>;
  /** Null: the meal of the sentence, else that of this time of day. */
  mealType: MealType | null;
  date: string | null;
  sentenceMeal: MealType | null;
  dayOffset: 0 | -1;
  /** The row whose food is being changed, and the words in its search field. */
  editing: { key: string; query: string } | null;
  /** The row that is being logged on another page. */
  handedOver: string | null;
  error: string | null;
}

/** What the info dialog of a product, a meal or a list of products tells. */
export interface FoodInfo {
  /** Null for the list as a whole. */
  name: string | null;
  productIds: string[];
  /** The user has changed the values. */
  isEdited: boolean;
}

export interface LoggedFoodPortion {
  foodId: string;
  quantity: number;
  unit: FoodUnit;
  baseAmount: number;
  baseUnit: 'g' | 'ml' | 'serving';
  servingDescription: string;
}

export interface RecentFoodEntry {
  foodId: string;
  lastUsedAt: string;
  useCount: number;
  lastPortion: LoggedFoodPortion;
  lastMealType: MealType;
}

export interface PersistedAppData {
  /** The saved data could not be read. Never saved itself. */
  loadFailed?: true;
  schemaVersion: number;
  customFoods: FoodDefinition[];
  recentFoods: RecentFoodEntry[];
  meals: MealItem[];
  waterByDate?: Record<string, number>;
  burnedByDate?: Record<string, number>;
  dayContextByDate?: Record<string, DayContextId>;
  weeklyFocusByWeekStart?: Record<string, WeeklyFocusId>;
  userProfile?: UserProfile;
  userPreferences?: UserPreferences;
  weightHistory?: WeightEntry[];
  eatingSchedule?: EatingSchedule;
  nutritionGoals?: NutritionGoals;
  phasicTools?: PhasicToolsState;
  workoutHistory?: WorkoutHistoryEntry[];
  onboardingState?: OnboardingState;
  onboardingDraft?: OnboardingDraft;
  weeklyFitnessTemplate?: WeeklyProgramTemplate | null;
  scheduledWorkouts?: Record<string, ScheduledWorkout>;
  trainingPlaces?: TrainingPlace[];
  activeTrainingPlaceId?: string | null;
  mealPrepBatches?: MealPrepBatch[];
  sharedTableDraft?: SharedTableDraft | null;
  /** Keyed by meal id. */
  mealCheckIns?: Record<string, MealCheckIn>;
  dismissedCheckInMealIds?: string[];
  /** The day "Not today" was pressed, YYYY-MM-DD. */
  fillMyDayDismissedOn?: string | null;
}

export type FullnessLevel = 1 | 2 | 3 | 4 | 5; // 1 still hungry, 2 a bit hungry, 3 just right, 4 very full, 5 too full
export type EnergyLevel = 1 | 2 | 3;           // 1 sleepy/low, 2 normal, 3 energetic

export interface MealCheckIn {
  mealId: string;
  date: string; // the meal's YYYY-MM-DD
  fullness: FullnessLevel | null;
  energy: EnergyLevel | null;
  checkedAt: string; // ISO
}

export type ShareChoice =
  | { kind: 'equal' }
  | { kind: 'fraction'; value: 0.25 | 0.3333 | 0.5 | 1 }
  | { kind: 'percent'; value: number /* 5-100, step 5 */ }
  | { kind: 'none' };

export interface SharedDish {
  id: string;
  foodId?: string;
  name: string;
  amountLabel: string; // e.g. "1 pot", "2 plates"
  /** The whole dish on the table. Null means unknown, never zero. */
  totalNutrition: NutritionValues;
  micronutrients?: MicronutrientProfile;
  choice: ShareChoice;
  /** The dish's photo, kept in the separate photo store. */
  photoId?: string;
}

/** A shared meal that has not been logged yet. */
export interface SharedTableDraft {
  id: string;
  people: number; // 2-20
  mealType: MealType;
  date: string; // YYYY-MM-DD
  dishes: SharedDish[]; // max 12
  updatedAt: string;
}

/** The add / edit dish sheet. In memory only. */
/** The two forms that a photo can be scanned in. */
export type FormScanSlot = 'mealPrep' | 'sharedDish';
/** As the fields of a form have them: text. */
export interface FormScanFields { name: string; amountLabel: string; calories: string; protein: string; carbs: string; fat: string }
/** What the last scan has filled into a form. Never saved itself. */
export interface FormScanFill {
  /** The photo it was for. Another photo can be scanned again. */
  photoId?: string;
  fromLibrary: boolean;
  matchToken?: string;
  fields: FormScanFields;
  nutrition: NutritionValues;
  micronutrients?: MicronutrientProfile;
}

export interface SharedDishSheet {
  scan?: FormScanFill;
  editingId: string | null;
  query: string;
  manual: { name: string; amountLabel: string; calories: string; protein: string; carbs: string; fat: string };
  error: string | null;
}

export interface MealPrepIngredient {
  id: string;
  foodId?: string;
  name: string;
  amountLabel: string;
  /** Total for the amount used in the whole batch. Null means unknown, never zero. */
  nutrition: NutritionValues;
}

/** One dish cooked once and split into boxes. */
export interface MealPrepBatch {
  id: string;
  name: string;
  cookedOn: string; // YYYY-MM-DD
  ingredients: MealPrepIngredient[];
  totalNutrition: NutritionValues;
  /** One weight per box, e.g. [1,1,1,1] or [1.5,1,1]. */
  shares: number[];
  /** Same length as shares; null means the box is still in the fridge. */
  loggedMealIds: (string | null)[];
  archived: boolean;
  photoId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MealPrepDraft {
  batchId: string | null;
  name: string;
  cookedOn: string;
  ingredients: MealPrepIngredient[];
  shares: number[];
  equalShares: boolean;
  /** True once a box is logged: the box count and sizes can no longer change. */
  sharesLocked: boolean;
  query: string;
  manual: { name: string; calories: string; protein: string; carbs: string; fat: string };
  scan?: FormScanFill;
  manualOpen: boolean;
  dirty: boolean;
  error: string | null;
}

export type EditableMealNutrient = 'calories' | 'protein' | 'carbs' | 'fat';
export type MealEditField = 'name' | 'portion' | 'mealType' | 'date' | 'time' | EditableMealNutrient;

/** An edit draft is in-memory only. Missing overrides use the scaled saved snapshot;
 * empty strings deliberately set a nutrient to unknown. */
export interface MealEditDraft {
  mealId: string;
  initialName: string;
  name: string;
  overrides: Partial<Record<EditableMealNutrient, string>>;
  saveError?: string;
}

export interface MealItem {
  id: string;
  date: string; // YYYY-MM-DD
  time: string;
  mealType: MealType;

  // New portion & snapshot specifications
  foodId?: string;
  foodName: string;
  portion: LoggedFoodPortion;
  nutritionSnapshot: NutritionValues;
  foodSource?: 'built_in' | 'custom' | 'database' | 'demo' | 'quick_log' | 'ai_estimate' | 'meal_prep' | 'shared_table';
  /** Set when the meal is one box of a meal prep batch. */
  mealPrepRef?: { batchId: string; boxIndex: number };
  /** Set when the meal is the user's share of a dish on a shared table. */
  sharedTableRef?: { tableId: string; fraction: number; amountLabel?: string };
  /** The Open Food Facts products in a shared dish or a meal prep box, for the credit. A meal of one product has it in foodId. */
  offProductIds?: string[];
  /** Points into the encrypted photo store on this device. Meals from one batch or dish share a photo. */
  photoId?: string;
  loggedAt: string;
  /** Fields changed after logging, separate from the original scan review and nutrition source. */
  editedAfterLogging?: MealEditField[];

  // Preserved for backwards compatibility with existing views
  name: string;
  category: string;
  calories: number;
  protein: number; // in grams
  carbs: number;   // in grams
  fat: number;     // in grams
  icon: string;
  confidence?: number;
  ingredients?: string[];
  imageUrl?: string;
  micronutrients?: MicronutrientProfile;
  /** Preset counts identify explicit cooking-fat estimates, independent of their display name. */
  hiddenFatEstimate?: HiddenFatEstimateCounts;
  /** Cooking fat is included in nutritionSnapshot.fat, never an additional diary entry. */
  scanAnalysis?: ScanMealAnalysis;
}

export interface MacroTarget {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

// Workout Types & Interfaces
export type WorkoutCategory = 'Full Body' | 'Push Day' | 'Pull Day' | 'Leg Day';

export type ExerciseMeasurement = 'reps' | 'duration';

export interface ExerciseSet {
  setNumber: number;
  targetReps: number;
  actualReps: number;
  targetDurationSeconds?: number;
  actualDurationSeconds?: number;
  weightKg: number;
  completed: boolean;
  isUserEdited?: boolean;
}

export interface WorkoutExercise {
  id: string;
  name: string;
  muscleGroup: string;
  targetSets: number;
  /** Missing measurement in older records means repetitions, never inferred from a name. */
  measurement?: ExerciseMeasurement;
  targetDurationSeconds?: number;
  targetReps: number;
  restSeconds: number;
  sets: ExerciseSet[];
  repRange?: { minRepTarget: number; maxRepTarget: number };
  progressionHint?: {
    previousWeightKg: number;
    startingWeightKg: number;
    targetReps: number;
    progressionTriggered: boolean;
  };
}

export interface WorkoutPreset {
  id: string;
  title: WorkoutCategory;
  subtitle: string;
  primaryMuscles: string;
  estimatedMinutes: number;
  intensity: 'Moderate' | 'High' | 'Very High';
  icon: string;
  exercises: {
    name: string;
    muscleGroup: string;
    defaultSets: number;
    defaultReps: number;
    measurement?: ExerciseMeasurement;
    defaultDurationSeconds?: number;
    restSeconds: number;
  }[];
}

// Fitness Planner Types
export type FitnessPlannerMode = 'workouts' | 'program';

export type PlannedWorkoutType =
  | { type: 'preset'; presetId: string }
  | { type: 'rest' };

export type WeekdayNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7; // 1 = Monday ... 7 = Sunday

export interface WeeklyProgramTemplate {
  id: string;
  name: string;
  days: Partial<Record<WeekdayNumber, PlannedWorkoutType>>;
  createdAt: string;
  updatedAt: string;
}

export type ScheduledWorkoutStatus = 'planned' | 'completed' | 'missed' | 'rest' | 'unplanned';

export interface ScheduledWorkout {
  dateKey: string; // YYYY-MM-DD
  workout: PlannedWorkoutType;
  source: 'weekly_repeat' | 'manual_override';
  templateId?: string;
  notes?: string;
}

export interface ActiveWorkoutSessionState {
  presetId: string;
  presetTitle: string;
  startTime: number; // unix timestamp in ms
  startedAt: string; // ISO string
  elapsedSeconds: number;
  /** How long the app was locked or closed since the start. It is no training time. */
  awayMs?: number;
  isPaused: boolean;
  currentExerciseIndex: number;
  exercises: WorkoutExercise[];
  restTimerSeconds: number | null;
  restTimerTotal: number;
  restTimerPaused: boolean;
  restTimerOpen: boolean;
  restTimerEndsAt: number | null;
  holdTimer?: {
    exerciseIndex: number;
    setIndex: number;
    totalMs: number;
    remainingMs: number;
    endsAt: number | null;
    paused: boolean;
  } | null;
  overloadSuggestion?: {
    exerciseIndex: number;
    completedSetIndex: number;
    nextSetIndex: number;
    applied: boolean;
  } | null;
  scheduledDate?: string; // YYYY-MM-DD if started from planned routine
}

export interface CompletedSet {
  setNumber: number;
  weightKg: number;
  reps: number;
  completed: boolean;
  targetReps?: number;
  targetDurationSeconds?: number;
  actualDurationSeconds?: number;
  completedAt?: string;
  restSeconds?: number;
  isPersonalRecord?: boolean;
}

export interface CompletedExercise {
  exerciseId: string;
  exerciseName: string;
  muscleGroups: string;
  measurement?: ExerciseMeasurement;
  sets: CompletedSet[];
  repRange?: { minRepTarget: number; maxRepTarget: number };
}

export interface WorkoutHistoryEntry {
  id: string;
  name: string;
  workoutType: string;
  status: 'completed' | 'incomplete';
  startedAt: string;
  finishedAt?: string;
  durationSeconds: number;
  exercises: CompletedExercise[];
  completedSetCount: number;
  totalVolume: number;
  estimatedCalories: number | null;
  scheduledDate?: string; // YYYY-MM-DD if associated with a scheduled routine date
}

/** What the vault keeps of a workout that was not finished, or whose summary was not saved: one of the two. */
export interface WorkoutDraft {
  savedAt: number; // unix timestamp in ms
  workout: ActiveWorkoutSessionState | null;
  summary: WorkoutHistoryEntry | null;
}

export interface PersonalRecord {
  id: string;
  exerciseId: string;
  exerciseName: string;
  muscleGroup: string;
  weightKg: number;
  reps: number;
  estimatedOneRepMax: number;
  achievedAt: string;
  workoutId: string;
  workoutName: string;
  previousRecordValue?: number;
  previousAchievedAt?: string;
  totalTimesPerformed: number;
}

export interface ExerciseHistoryOccurrence {
  workoutId: string;
  workoutName: string;
  date: string;
  completedSetsCount: number;
  totalExerciseVolume: number;
  bestSet: {
    weightKg: number;
    reps: number;
  };
  sets: CompletedSet[];
  hasPR: boolean;
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'coach';
  text: string;
  time: string;
  actionChips?: string[];
}

export interface ScannedFood {
  scanId: string;
  source: 'ai_estimate' | 'manual' | 'demo';
  analyzedAt: string;
  name: string;
  subtitle: string;
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  confidence: number | null;
  glycemicIndex: 'Low' | 'Medium' | 'High' | null;
  ingredients: string[];
  suggestedMealType: MealType;
  servingWeightGrams: number | null;
  cookingFat: CookingFatAnalysis | null;
  warnings: string[];
  analysisProvider?: string;
  analysisModel?: string;
  /** Only on a food-library result: an opaque session token for "Not this dish". Never saved to the diary. */
  cacheMatch?: FoodLibraryMatch;
  /** Only on an AI result that came without some nutrients. Never saved to the diary. */
  missingNutrients?: MissingNutrients;
  /** Missing means 'top', as in every meal analyzed before the side photo existed. */
  views?: FoodPhotoViews;
  imageUrl?: string;
  micronutrients?: MicronutrientProfile;
}

export interface FoodLibraryMatch { token: string }

/** An opaque session token for one more run, and how many of the six nutrient batches it asks for. */
export interface MissingNutrients { token: string; batches: number }

/** Which photos an AI analysis saw: the main one from above, or a side photo of the same serving as well. */
export type FoodPhotoViews = 'top' | 'top_side';

export interface CatalogFoodItem {
  id: string;
  name: string;
  category: string;
  servingUnit: string;
  defaultServingSize: number;
  caloriesPerServing: number;
  proteinPerServing: number;
  carbsPerServing: number;
  fatPerServing: number;
  glycemicIndex: 'Low' | 'Medium' | 'High';
  suggestedMealType: MealType;
  icon: string;
  description?: string;
  micronutrients?: MicronutrientProfile;
}

/**
 * Single-location interface contract for future AI Food Analysis API.
 * Production flow: Mobile app → NutriAI backend → AI provider / food database.
 */
export interface FoodAnalysisResult {
  foodName: string;
  servingDescription: string;
  servingWeightGrams?: number | null;
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  ingredients: string[];
  micronutrients?: MicronutrientProfile;
  overallConfidence?: number | null;
  warnings?: string[];
  /** Estimated cooking fat ALREADY INCLUDED in the total fat and calories above. */
  cookingFat?: CookingFatAnalysis | null;
  /** Server-controlled provenance, rather than a provider-generated claim. */
  analysisProvider?: string;
  analysisModel?: string;
  /** Present when the meal came from the shared food library instead of a new AI analysis. */
  cacheMatch?: FoodLibraryMatch;
  /** Present when some nutrient batches failed. */
  missingNutrients?: MissingNutrients;
  views?: FoodPhotoViews;
}

export interface CookingFatAnalysis {
  estimatedGrams: number | null;
  rangeMinGrams: number | null;
  rangeMaxGrams: number | null;
  confidence: number | null;
  sources: string[];
  assumptions: string[];
}

export type FoodScanReviewField = 'name' | 'servingDescription' | 'calories' | 'protein' | 'carbs' | 'fat' | 'cookingFatGrams';
export interface FoodScanReview {
  name: string;
  servingDescription: string;
  calories: string;
  protein: string;
  carbs: string;
  fat: string;
  cookingFatGrams: string;
  /** Uncommitted typing is separate so rerenders cannot lose the previous amount used for delta accounting. */
  cookingFatInput: string;
  mealType: MealType;
  date: string;
}

/** Completed workflow milestones supplied by the current analysis request. */
export interface FoodAnalysisProgress {
  percent: number;
  /** downloading, fingerprint and matching belong to the food library and come before any AI work. */
  stage: 'preparing' | 'downloading' | 'fingerprint' | 'matching' | 'meal' | 'nutrients' | 'combining' | 'complete';
  completedBatches: number;
  totalBatches: number;
  /** Only while downloading the dish recogniser: 0-100. */
  downloadPercent?: number;
}

/** A choice is an alternative identity for ONE portion, never another meal to add automatically. */
export interface FoodRecognitionCandidate {
  id: string;
  name: string;
  description: string;
  confidence: number | null;
  reason: string;
}

export interface FoodRecognitionChoices {
  kind: 'food_choices';
  selectionToken: string;
  question: string;
  candidates: FoodRecognitionCandidate[];
  /** Set when the choices are stored library dishes; choosing one needs no AI call. */
  source?: 'library';
}

export interface FoodScanItem {
  id: string;
  photoUrl: string | null;
  /** Optional side photo of the same serving, in memory only like photoUrl. It is not one of the five photos. */
  sidePhotoUrl?: string | null;
  /** Why the last side photo could not be used. Shown next to its button. */
  sidePhotoError?: string;
  dishHint: string;
  status: 'ready' | 'queued' | 'analyzing' | 'needs_choice' | 'review' | 'error' | 'saved' | 'skipped';
  progress: FoodAnalysisProgress | null;
  error: string | null;
  choices: FoodRecognitionChoices | null;
  selectedCandidateId: string | null;
  /** The dish name that the last pick put into dishHint. While it is still there, it is not the user's own clue. */
  hintFromPick?: string;
  result: ScannedFood | null;
  review: FoodScanReview | null;
  /** The user turned down the library's answer for this photo, so analyze it with AI. */
  skipLibrary?: boolean;
  /** A library result as it arrived. Every portion is scaled from this meal, never from a scaled one. */
  libraryMeal?: ScannedFood;
  /** Text in the grams field, kept across redraws even while it is not a usable portion. */
  portionInput?: string;
  portionCorrections?: PortionCorrections;
  /** The run for the missing nutrients works, or waits for the photo before it. */
  completingNutrients?: boolean;
  /** Why that run brought nothing. Shown next to its button. */
  nutrientsError?: string;
  /** Only while scans use credits: from the moment before the photo goes out until the user has seen the result. */
  paid?: PaidScanJob;
  /** Why the AI cannot be asked about this photo. */
  creditsProblem?: 'no_credits' | 'account' | 'service';
  /** What a failed scan means for the credits: a key of messages.json, shown after the error. */
  creditsNote?: string;
  /** A scan from before a lock or a reload. Its photo is gone. */
  isResumed?: boolean;
  /** The open form that this photo was scanned in. Its result goes there, and not into the queue. */
  form?: FormScanSlot;
  /** Set for a photo of a form, also after the form was closed. It takes none of the five places. */
  formPhotoId?: string;
}

export interface PaidScanJob {
  jobId: string;
  /** What the user was told that it costs, and then what the server took for it. */
  price: number;
  /** The photo has left the phone. Before that nothing can have cost anything. */
  isSent: boolean;
  /** The AI has started, so credits were taken. */
  isCharged?: boolean;
  /** Its answer will not come by itself any more, so the app asks for it. */
  isLost?: boolean;
  /** That was already done for a pick, once. */
  wasFetchedForPick?: boolean;
}

/** A key of messages.json and its number. */
export interface FoodScanNotice { text: string; value?: number }

/**
 * Numbers the user typed over the library's, converted to the library's own serving. Later portions start from these,
 * so rounding does not add up. Null is a field the user emptied.
 */
export type PortionCorrections = Partial<Record<'calories' | 'protein' | 'carbs' | 'fat' | 'cookingFatGrams' | 'cookingFatInput', number | null>>;

/** Ephemeral: image URLs, progress, consent and unfinished edits never enter the vault snapshot. */
export interface FoodScanState {
  status: 'idle' | 'preparing' | 'ready' | 'analyzing' | 'error';
  photoUrl: string | null;
  consent: boolean;
  error: string | null;
  review: FoodScanReview | null;
  progress: FoodAnalysisProgress | null;
  items: FoodScanItem[];
  activeItemId: string | null;
  reviewItemId: string | null;
  started: boolean;
  running: boolean;
  /** Only while scans use credits: the seconds before these photos go to the AI, and what one of them costs. */
  countdown?: { seconds: number; items: string[]; price: number; startedAt: number } | null;
  /** The app asks whether there are enough credits. The countdown comes after that. */
  checkingCredits?: boolean;
  /** What became of the last cancel, for example. */
  notice?: FoodScanNotice | null;
  /** The photo of a form that the user has agreed to send. */
  formConsent?: string | null;
  /** Ephemeral date captured when opening the scanner from Home or Diary. */
  targetDate?: string | null;
}

export interface ScanMealAnalysis {
  version: 1;
  scanId: string;
  source: ScannedFood['source'];
  analyzedAt: string;
  originalFoodName: string;
  originalServingDescription: string;
  originalServingWeightGrams: number | null;
  originalNutrition: Pick<NutritionValues, 'calories' | 'protein' | 'carbs' | 'fat'>;
  originalCookingFat: CookingFatAnalysis | null;
  reviewedCookingFatGrams: number | null;
  confidence: number | null;
  warnings: string[];
  editedFields: FoodScanReviewField[];
  views?: FoodPhotoViews;
  analysisProvider?: string;
  analysisModel?: string;
}

export type FitnessSubView = 'home' | 'setup' | 'active' | 'summary';

export type ActiveNutrientModalSource = 
  | { type: 'scanned' } 
  | { type: 'meal'; mealId: string } 
  | { type: 'catalog'; catalogId: string } 
  | null;

export type DayContextId = 'eating_out' | 'travel' | 'no_time_to_cook';
export type WeeklyStoryKind = 'went_well' | 'noticed' | 'try_next';
export interface WeeklyStoryCard { id: string; kind: WeeklyStoryKind; title: string; text: string; evidence: string[]; icon: string }
export type WeeklyFocusId = 'protein_breakfast' | 'water_by_noon' | 'log_one_meal' | 'plan_eating_out' | 'one_extra_workout' | 'fiber_side';
export type DashboardWidgetId = 'energy' | 'dayContext' | 'macros' | 'hydration' | 'coach' | 'meals';

/** 'machine' includes the Smith machine. Bodyweight and a wall are always available, so they have no id. */
export type EquipmentId = 'dumbbell' | 'barbell' | 'squat_rack' | 'kettlebell' | 'weight_plate' | 'resistance_band' | 'pull_up_bar' | 'dip_bars' | 'bench' | 'box_step' | 'stability_ball' | 'cable' | 'machine' | 'chair' | 'towel' | 'doorway';
export type TrainingPlaceKind = 'gym' | 'condo_gym' | 'home' | 'outdoor' | 'other';
/** The name is whatever the user typed. Never add GPS, an address or anything else that locates them. */
export interface TrainingPlace { id: string; name: string; kind: TrainingPlaceKind; equipment: EquipmentId[]; createdAt: string; updatedAt: string }
export type RecommendationFocus = 'full_body' | 'upper' | 'lower' | 'push' | 'pull' | 'core';

export interface AppState {
  currentScreen: ActiveScreen;
  /** Ephemeral non-food origin screen to return to when leaving food screens. */
  foodReturnScreen?: ActiveScreen | null;
  theme: 'light' | 'dark';
  streakDays: number;
  selectedDate: string; // YYYY-MM-DD synced with device
  waterTarget: number;
  calorieTarget: number;
  waterByDate: Record<string, number>;
  burnedByDate: Record<string, number>;
  dayContextByDate: Record<string, DayContextId>;
  weeklyFocusByWeekStart: Record<string, WeeklyFocusId>;
  meals: MealItem[];
  chatHistory: ChatMessage[];
  lastScannedFood: ScannedFood | null;
  foodScan: FoodScanState;
  quickAddOpen: boolean;
  quickAddView: 'primary' | 'special' | 'tool';
  selectedSpecialProgramTool: SpecialProgramToolId | null;
  specialProgramToolError: boolean;
  dashboardWidgetOrder: DashboardWidgetId[];
  hiddenDashboardWidgets: DashboardWidgetId[];
  dashboardWidgetDrawerOpen: boolean;

  // Scanner Mode
  scannerMode: 'food' | 'barcode';

  // Fitness Workout Flow State
  fitnessSubView: FitnessSubView;
  fitnessPlannerMode: FitnessPlannerMode;
  weeklyFitnessTemplate: WeeklyProgramTemplate | null;
  scheduledWorkouts: Record<string, ScheduledWorkout>;
  plannerCalendarYear: number;
  plannerCalendarMonth: number;
  selectedPlannerDate: string | null;
  plannerDetailModalOpen: boolean;
  plannerWeeklyEditorOpen: boolean;
  plannerConfirmOverwriteMonth: { year: number; month: number } | null;
  plannerToastMessage: string | null;
  selectedPresetId: string | null;
  draftWorkout: WorkoutExercise[] | null;
  /** Set when the draft came from a place recommendation, e.g. "Full body · Home". */
  draftWorkoutTitle: string | null;
  activeWorkout: ActiveWorkoutSessionState | null;
  lastWorkoutSummary: WorkoutHistoryEntry | null;
  /** Found in the vault after unlocking, and waiting for "continue" or "discard". */
  unfinishedWorkout: WorkoutDraft | null;
  workoutHistory: WorkoutHistoryEntry[];

  // Training places and the recommendation for the active one
  trainingPlaces: TrainingPlace[];
  activeTrainingPlaceId: string | null;
  mealPrepBatches: MealPrepBatch[];
  mealPrepDraft: MealPrepDraft | null;
  mealPrepLogTarget: { batchId: string; boxIndex: number; mealType: MealType } | null;
  sharedTableDraft: SharedTableDraft | null;
  mealCheckIns: Record<string, MealCheckIn>;
  dismissedCheckInMealIds: string[];
  fillMyDayDismissedOn?: string | null;
  fillMyDayOpen: boolean;
  mealPhotoViewer: { photoId: string; name: string } | null;
  /** The open info dialog. */
  foodInfo: FoodInfo | null;
  /** The photo being changed in meal details. Not saved. */
  mealPhotoEdit: { mealId: string; busy: boolean; error: string | null } | null;
  /** The Home check-in row being answered. Not saved. */
  homeCheckIn: { mealId: string; done: boolean } | null;
  sharedDishSheet: SharedDishSheet | null;
  dishVariantDraft: DishVariantDraft | null;
  typeMealDraft: TypeMealDraft | null;
  /** `typed`: from "Type how you ate", which shows the diary itself. */
  sharedTableToast: { count: number; mealType: MealType; date: string; typed?: true } | null;
  /** The open "Same as before" sheet. Never persisted. */
  repeatSheet: {
    /** The day the copies go to. */
    date: string;
    sourceMealType: MealType;
    mealType: MealType;
    openKey: string | null;
    unticked: string[];
    error: string | null;
  } | null;
  trainingPlaceEditorOpen: boolean;
  editingTrainingPlaceId: string | null; // null while adding a new place
  recommendationFocus: RecommendationFocus;
  recommendationVariant: number;

  // Inspection Selection State
  selectedWorkoutHistoryId: string | null;
  selectedPersonalRecordExerciseId: string | null;
  deleteConfirmationWorkoutId: string | null;

  // Insights & Search State
  selectedInsightRange: 7 | 30 | 90;
  selectedInsightTab: 'calories' | 'macros';
  recentFoodSearches: string[];
  selectedFoodForSearch: CatalogFoodItem | null;
  foodSearchServingMultiplier: number;
  foodSearchMealType: MealType;

  // Micronutrients & Modals State
  selectedMealDetailId: string | null;
  activeNutrientModalSource: ActiveNutrientModalSource;
  nutrientModalCategoryFilter: 'all' | 'vitamins' | 'minerals' | 'other';
  selectedInsightNutrientCategory: 'all' | 'vitamins' | 'minerals' | 'other';

  // Custom Foods, Recent Foods & Portion Management
  customFoods: FoodDefinition[];
  recentFoods: RecentFoodEntry[];
  foodSearchTab: 'recent' | 'myFoods' | 'allFoods';
  foodSearchQuery: string;
  externalFoodSearchState: 'idle' | 'loading' | 'loaded' | 'error';
  externalFoodSearchQuery: string;
  externalFoodResults: FoodDefinition[];
  isSetPortionOpen: boolean;
  mealEditDraft: MealEditDraft | null;
  activePortionFood: FoodDefinition | null;
  activePortionQuantity: number;
  activePortionUnit: FoodUnit;
  activePortionMealType: MealType;
  activePortionDate: string;
  activePortionTime: string;
  isCustomFoodModalOpen: boolean;
  editingCustomFoodId: string | null;

  // Custom Food 4-Step Wizard State
  customFoodStep: 1 | 2 | 3 | 4;
  customFoodDraft: CustomFoodDraft;
  customFoodValidationErrors: Record<string, string>;
  customFoodDraftDirty: boolean;
  customFoodShowDiscardConfirm: boolean;
  customFoodDuplicateWarning: { message: string; duplicateFood?: FoodDefinition } | null;
  customFoodIsSaving: boolean;

  // Diary Date & Calendar Navigation State
  diaryCalendarOpen: boolean;
  diaryCalendarDraftDate: string;
  visibleDiaryWeekStart: string; // YYYY-MM-DD Monday of visible weekly strip
  calendarViewYear: number;
  calendarViewMonth: number; // 1..12
  calendarPickerMode: 'days' | 'monthYear';

  // Profile & Settings State
  profileSubpage: ProfileSubpage | null;
  userProfile: UserProfile;
  weightGoalDraft: WeightGoalDraft | null;
  weightGoalReturnScreen: ActiveScreen | null;
  userPreferences: UserPreferences;
  weightHistory: WeightEntry[];
  eatingSchedule: EatingSchedule;
  nutritionGoals: NutritionGoals;
  phasicTools: PhasicToolsState;
  profileConfirmModal: ProfileConfirmModalState | null;
  weightModalOpen: boolean;
  editingWeightEntry: WeightEntry | null;

  // Onboarding State
  onboardingState: OnboardingState;
  onboardingDraft: OnboardingDraft;
  profileImageUrl: string | null;
}

export interface CustomFoodDraft {
  // Step 1: Basic Info
  name: string;
  brand: string;
  category: string;
  barcode: string;

  // Step 2: Nutrition Basis
  basisType: 'per_100g' | 'per_100ml' | 'per_serving';
  basisAmount: number;
  basisUnit: 'g' | 'ml' | 'serving';
  servingDescription: string;
  servingQuantity: number;
  servingUnit: FoodUnit;
  servingEquivalentAmount: number | null;
  servingEquivalentUnit: 'g' | 'ml';

  // Step 3: Nutrition
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  fiber: number | null;
  sugar: number | null;
  sodium: number | null;

  // 4-4-9 Calculation & Consistency Tracking
  calorieSource: CalorieValueSource;
  caloriesSyncedWithMacros: boolean;
  calorieWarningAcknowledged: boolean;

  // Micronutrients (Optional)
  vitaminC: number | null;
  vitaminD: number | null;
  calcium: number | null;
  iron: number | null;
  potassium: number | null;
  magnesium: number | null;
  isMicronutrientsExpanded: boolean;

  // Step 4: Portion Options
  portionOptions: FoodPortionOption[];
}

export type ThemePreference = 'system' | 'light' | 'dark';
/** The two looks of the app. Each has a light and a dark version. */
export type AppLook = 'plate' | 'classic';
export type WeightUnit = 'kg' | 'lb';
export type HeightUnit = 'cm' | 'ft_in';
export type WeekStart = 'monday' | 'sunday';
export type ActivityLevel =
  | 'sedentary'
  | 'light'
  | 'moderate'
  | 'very_active'
  | 'athlete';

export type WeightGoalType = 'lose' | 'maintain' | 'gain';
export type DietProgram = 'standard' | 'mini_cut' | 'lean_bulk';

export interface HiddenFatEstimateCounts {
  oil: number;
  coconut: number;
  dressing: number;
}

export interface PhasicCycle {
  program: 'mini_cut' | 'lean_bulk';
  startDate: string; // Local YYYY-MM-DD calendar key
  lengthWeeks: number;
  refeedExtraCalories: number;
}

/** These preferences and schedules are saved only inside the encrypted vault. */
export interface PhasicToolsState {
  proteinMealCount: 4 | 5;
  phaseCycle: PhasicCycle | null;
}
export type SpecialProgramToolId =
  | 'hidden-fat-scanner'
  | 'protein-splitter'
  | 'protein-radar'
  | 'fat-gauge'
  | 'phase-cycle'
  | 'recomp-matrix';

/** Goal edits stay in memory until the user explicitly saves. */
export interface WeightGoalDraft {
  dietProgram: DietProgram;
  weightGoalType: WeightGoalType;
  targetWeightKg: number | null;
  targetDate: string | null;
  weeklyGoalRateKg: number;
}

// Discrete weekly weight rate values (signed: negative = lose, positive = gain)
export type WeeklyWeightRate = -0.75 | -0.50 | -0.25 | 0 | 0.25 | 0.50 | 0.75;

export const VALID_WEEKLY_RATES: WeeklyWeightRate[] = [-0.75, -0.50, -0.25, 0, 0.25, 0.50, 0.75];

export type OnboardingStatus = 'not_started' | 'in_progress' | 'completed';
export type FitnessObjective = 'lose_weight' | 'build_muscle' | 'maintain_weight' | 'general_fitness' | 'mini_cut' | 'lean_bulk';

export interface OnboardingState {
  status: OnboardingStatus;
  isCompleted: boolean;
  /** Introduction (0), then the four setup steps; legacy drafts keep their answers. */
  flowVersion: 3;
  currentStep: number; // 0–4
  completedAt?: string | null;
  /** Stable ID generated when onboarding completes. Used for idempotency of initial weight entry. */
  completionId?: string | null;
}

export interface OnboardingDraft {
  primaryObjective: FitnessObjective | null;
  ageYears: number | null;
  calorieOverride: number | null;
  weightDirection: WeeklyWeightRate | null;
  biologicalSex: 'female' | 'male' | 'other' | 'prefer_not_to_say' | null;
  heightCm: number | null;
  currentWeightKg: number | null;
  targetWeightKg: number | null;
  dateOfBirth: string | null;
  displayName: string;
  activityLevel: ActivityLevel | null;
  profileImageRef: string | null;
  heightUnit: HeightUnit;
  weightUnit: WeightUnit;
}

export interface UserProfile {
  displayName: string;
  primaryObjective?: FitnessObjective | null;
  /** Explicitly entered age; a date of birth is never inferred from this value. */
  ageYears?: number | null;
  dateOfBirth?: string | null;
  biologicalSex?: 'female' | 'male' | 'other' | 'prefer_not_to_say' | null;
  heightCm?: number | null;
  currentWeightKg?: number | null;
  weightGoalType?: WeightGoalType | null;
  /** Saved program determines whether the Special Program menu is unlocked. */
  dietProgram?: DietProgram;
  targetWeightKg?: number | null;
  targetDate?: string | null;
  /** Signed kg/week: negative for lose, positive for gain, 0 for maintain */
  weeklyGoalRateKg?: number | null;
  activityLevel?: ActivityLevel | null;
  /** True only when profile was explicitly set by the user (not demo/default data) */
  profileSetupCompleted?: boolean;
}

export type FullPhotoDays = 30 | 60 | 90;

export interface UserPreferences {
  theme: ThemePreference;
  /** null: the user never chose a look, so DEFAULT_LOOK (utils/look.ts) applies. */
  look: AppLook | null;
  weightUnit: WeightUnit;
  heightUnit: HeightUnit;
  preferredMassUnit: 'g' | 'oz';
  preferredVolumeUnit: 'ml' | 'cup';
  weekStart: WeekStart;
  language: string;
  reduceMotion: boolean;
  hapticFeedback: boolean;
  /** Recognise dishes on this phone. When off, the server makes the photo's fingerprint instead. */
  onDeviceFoodRecognition: boolean;
  /** Side photos and every analysis detail. Off keeps the scan screens to what most people need. */
  detailedMode: boolean;
  /** A short question on Home a while after a meal. */
  mealCheckInPrompts: boolean;
  /** "Fill my day" ideas on Home. */
  fillMyDaySuggestions: boolean;
  /** Days a full-size meal photo stays on this device. Its thumbnail stays with the meal. */
  fullPhotoDays: FullPhotoDays;
  marketingConsent: boolean;
  marketingConsentUpdatedAt?: string | null;
}

export interface WeightEntry {
  id: string;
  weightKg: number; // Canonical base weight in kilograms
  date: string;     // YYYY-MM-DD
  time: string;     // HH:mm
  recordedAt: string; // ISO string
  note?: string;
}

export interface EatingSchedule {
  enabled: boolean;
  startTime: string; // HH:mm
  endTime: string;   // HH:mm
  daysOfWeek: number[]; // 1 = Mon ... 7 = Sun
  remindersEnabled?: boolean;
}

export interface NutritionGoals {
  calorieTarget: number;
  proteinTarget: number;
  carbsTarget: number;
  fatTarget: number;
  waterTarget: number;
}

export type ProfileSubpage =
  | 'personal_info'
  | 'weight_goal'
  | 'nutrition_goals'
  | 'activity_level'
  | 'weight_history'
  | 'eating_schedule'
  | 'health_connections'
  | 'app_settings'
  | 'whats_new'
  | 'feedback'
  | 'help_center'
  | 'terms_of_use'
  | 'privacy_policy'
  | 'marketing_consent'
  | 'health_disclaimer'
  | 'data_privacy'
  | 'ai_credits';

export interface ProfileConfirmModalState {
  title: string;
  message: string;
  confirmLabel: string;
  confirmColorClass?: string;
  requireTypingText?: string;
  /** A neutral Material Symbol for notices; without it the dialog warns. */
  icon?: string;
  cancelLabel?: string;
  /** Runs when the second button is tapped. Escape and the backdrop only close. */
  onCancel?: () => void;
  onConfirm: () => void;
}

export interface ProfileMenuItem {
  id: string;
  label: string;
  description?: string;
  icon: string;
  action: string;
  status?: string;
  external?: boolean;
  disabled?: boolean;
}
