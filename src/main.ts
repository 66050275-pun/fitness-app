import { ACTIVITY_MULTIPLIERS } from './utils/goalCalculations.ts';
import { browserBarColor, isPlateLook } from './utils/look.ts';
import { tr, trHtml } from './i18n/index.ts';
import { ScreenTransitions } from './ui/screenTransitions';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/noto-sans-thai/thai-400.css';
import '@fontsource/noto-sans-thai/thai-500.css';
import '@fontsource/noto-sans-thai/thai-600.css';
import '@fontsource/noto-sans-thai/thai-700.css';
import '@fontsource/anuphan/latin-400.css';
import '@fontsource/anuphan/latin-500.css';
import '@fontsource/anuphan/latin-600.css';
import '@fontsource/anuphan/latin-700.css';
import '@fontsource/anuphan/thai-400.css';
import '@fontsource/anuphan/thai-500.css';
import '@fontsource/anuphan/thai-600.css';
import '@fontsource/anuphan/thai-700.css';
import '@fontsource/k2d/latin-600.css';
import '@fontsource/k2d/latin-700.css';
import '@fontsource/k2d/thai-600.css';
import '@fontsource/k2d/thai-700.css';
import '@fontsource/plus-jakarta-sans/latin-500.css';
import '@fontsource/plus-jakarta-sans/latin-600.css';
import '@fontsource/plus-jakarta-sans/latin-700.css';
import '@fontsource/plus-jakarta-sans/latin-800.css';
import '@fontsource-variable/material-symbols-outlined';
import { startPrivateApp, downloadEncryptedBackup } from './security/vaultUI.ts';
import { privateStorage, isVaultUnlocked } from './services/privateStorage.ts';
import './ui/theme.css';
import './index.css';
import './ui/morph.css';
import './components/Dashboard/dashboard.css';
import './components/Food/foodEntry.css';
import './components/Food/mealPhotos.css';
import './components/FoodScan/foodScan.css';
import './components/Fitness/fitnessPlanner.css';
import './components/Fitness/restTimer.css';
import './components/Fitness/workoutHistory.css';
import './components/Fitness/trainingPlaces.css';
import './components/Food/mealPrep.css';
import './components/Food/sharedTable.css';
import './components/Food/dishVariant.css';
import './components/Food/typeMeal.css';
import './components/Food/repeatMeal.css';
import './components/PhasicTools/phasicTools.css';
import './components/Insights/insightsProfile.css';
import './components/Coach/coach.css';
// Liquid Glass layer: keep this import after every other stylesheet.
import './ui/liquidGlass.css';
// The plate look: after Liquid Glass, because it changes its colours. Every rule starts with [data-look="plate"].
import './ui/plate.css';
import './ui/plateFood.css';
import './ui/platePages.css';
import './ui/plateLayout.css';
import './ui/plateForms.css';
import './ui/plateScan.css';
import './ui/plateTrays.css';
import './ui/plateMotion.css';
import { initPlateMotion, syncPlateMotion } from './ui/plateMotion.ts';
import { store, initializeStore, disposeStore } from './store/appState';
import { ActiveScreen, DashboardWidgetId, FitnessObjective, MealType, RecommendationFocus, TrainingPlaceKind } from './types/index.ts';
import type { EnergyLevel, FullnessLevel } from './types/index.ts';
import { bindMealPhotos } from './screens/mealPhotoController.ts';
import { foodFromMeal } from './utils/foodFromMeal.ts';
import { hydrateMealPhotos } from './ui/mealPhotoHydration.ts';
import { renderMealPhotoViewer } from './components/Food/MealPhoto.ts';
import { renderBottomNav } from './components/Navigation/BottomNav';
import { renderDashboardWidgetDrawer } from './components/Modals/DashboardWidgetDrawer';
import { renderWeeklyProgramEditorModal } from './components/Fitness/WeeklyProgramEditorModal';
import { renderPlannerDateDetailModal } from './components/Fitness/PlannerDateDetailModal';
import { readTrainingPlaceForm, renderTrainingPlaceModal, showTrainingPlaceNameError, tickStarterEquipment } from './components/Fitness/TrainingPlaceModal.ts';
import { renderRestTimerDialog, updateRestTimerDisplay } from './components/Fitness/RestTimerDialog';
import { renderUnfinishedWorkoutDialog } from './components/Fitness/UnfinishedWorkoutDialog.ts';
import { updateWorkoutAssistantTip } from './components/Fitness/WorkoutAssistantTip';
import { renderFillMyDaySheet } from './components/BottomSheets/FillMyDaySheet.ts';
import { bindFillMyDay } from './screens/fillMyDayController.ts';
import { renderQuickAddBottomSheet } from './components/BottomSheets/QuickAddBottomSheet';
import { QUICK_ADD_ACTIONS, type QuickAddActionId } from './components/BottomSheets/quickAddActions';
import { getSpecialProgramAction } from './components/BottomSheets/specialProgramActions';
import { runSpecialProgramToolCallback, resetSpecialProgramToolCallbacks } from './services/specialProgramToolCallbacks';
import { activatePhasicTools, bindPhasicToolHandlers, deactivatePhasicTools, refreshPhasicToolFeedback } from './components/PhasicTools/phasicToolController';
import { renderMealPrepScreen } from './screens/MealPrepScreen.ts';
import { bindMealPrep } from './screens/mealPrepController.ts';
import { renderSharedTableScreen, renderSharedDishSheet, renderSharedTableToast } from './screens/SharedTableScreen.ts';
import { bindFoodPicker, paintFoodPicker } from './screens/foodPickerController.ts';
import { bindSharedTable } from './screens/sharedTableController.ts';
import { renderDishVariantScreen } from './screens/DishVariantScreen.ts';
import { bindDishVariant } from './screens/dishVariantController.ts';
import { renderTypeMealScreen } from './screens/TypeMealScreen.ts';
import { bindTypeMeal } from './screens/typeMealController.ts';
import { renderRepeatMealSheet } from './components/Food/RepeatMealSheet.ts';
import { bindRepeatMeal } from './screens/repeatMealController.ts';
import { renderMealPrepBatchModal, renderMealPrepLogSheet } from './components/Modals/MealPrepBatchModal.ts';
import { renderDashboardScreen } from './screens/DashboardScreen';
import { renderScannerScreen } from './screens/ScannerScreen';
import { renderFoodResultScreen } from './screens/FoodResultScreen';
import { activateFoodScanner, bindFoodScanHandlers, deactivateFoodScanner, refreshFoodScanFeedback, syncFoodScanLifecycle } from './screens/foodScanController.ts';
import { renderFoodScanActivity, refreshFoodScanActivity } from './components/FoodScan/FoodScanActivity.ts';
import { bindExerciseCatalogHandlers, resetExerciseCatalog } from './components/Fitness/ExerciseCatalog.ts';
import { getTodayKey } from './utils/dateUtils.ts';
import { toggleDetailedMode } from './utils/displayMode.ts';
import { resetPreferences } from './services/storagePersistence.ts';
import { initializeStreamlitFoodAnalysis, isBillingAvailable } from './services/streamlitFoodAnalysis.ts';
import { registerFoodEmbedder } from './services/foodEmbedding.ts';
import { createBrowserFoodEmbedder } from './services/foodEmbeddingWorker.ts';
import { renderDiaryScreen } from './screens/DiaryScreen';
import { renderAICoachScreen } from './screens/AICoachScreen';
import { renderFitnessScreen } from './screens/FitnessScreen';
import { renderProfileScreen } from './screens/ProfileScreen';
import { renderWorkoutDetailScreen } from './screens/WorkoutDetailScreen';
import { renderPersonalRecordDetailScreen } from './screens/PersonalRecordDetailScreen';
import { renderDeleteWorkoutModal } from './components/Modals/DeleteWorkoutModal';
import { renderMealDetailModal } from './components/Modals/MealDetailModal';
import { renderNutrientDetailModal } from './components/Modals/NutrientDetailModal';
import { renderSetPortionModal } from './components/Modals/SetPortionModal';
import { renderCustomFoodModal } from './components/Modals/CustomFoodModal';
import { renderDiaryCalendarModal } from './components/Modals/DiaryCalendarModal';
import { renderPersonalInformationScreen } from './screens/profile/PersonalInformationScreen';
import { renderWeightGoalScreen } from './screens/profile/WeightGoalScreen';
import { announceTargetUpdate } from './screens/profile/targetNotice.ts';
import { renderNutritionGoalsScreen } from './screens/profile/NutritionGoalsScreen';
import { renderActivityLevelScreen } from './screens/profile/ActivityLevelScreen';
import { renderWeightHistoryScreen } from './screens/profile/WeightHistoryScreen';
import { renderEatingScheduleScreen } from './screens/profile/EatingScheduleScreen';
import { renderHealthConnectionsScreen } from './screens/profile/HealthConnectionsScreen';
import { renderAppSettingsScreen } from './screens/profile/AppSettingsScreen';
import { renderWhatsNewScreen } from './screens/profile/WhatsNewScreen';
import { renderFeedbackScreen } from './screens/profile/FeedbackScreen';
import { renderHelpCenterScreen } from './screens/profile/HelpCenterScreen';
import { renderLegalDocumentScreen } from './screens/profile/LegalDocumentScreen';
import { renderMarketingConsentScreen } from './screens/profile/MarketingConsentScreen';
import { renderDataPrivacyScreen } from './screens/profile/DataPrivacyScreen';
import { renderAICreditsScreen } from './screens/profile/AICreditsScreen.ts';
import { bindAICreditsHandlers, forgetCredits, refreshAICredits, syncAICredits } from './screens/profile/aiCreditsController.ts';
import { renderProfileConfirmationModal } from './components/Modals/ProfileConfirmationModal';
import { renderWeightEntryModal, weightUnitClass } from './components/Modals/WeightEntryModal';
import { renderInsightsScreen } from './screens/InsightsScreen';
import { setPlateInsightsSection, type PlateInsightsSection } from './components/Plate/plateInsights.ts';
import { renderFoodInfoDialog } from './components/Food/FoodSourceNote.ts';
import { renderFoodSearchScreen, updateFoodSearchContent } from './screens/FoodSearchScreen';
import { renderQuickLogScreen } from './screens/QuickLogScreen';
import { submitQuickLog, bindQuickLogFeedback, refreshQuickLogFeedback } from './screens/quickLogController.ts';
import { refreshDiaryViewport } from './screens/diaryViewport.ts';
import { getUnitDimension } from './utils/portionCalculations';
import { escapeHtml } from './utils/sanitize';
import { 
  NutrientFilterCategory, 
  FoodDefinition, 
  LoggedFoodPortion, 
  FoodUnit,
  ProfileSubpage,
  ThemePreference,
  AppLook,
  WeightUnit,
  HeightUnit,
  WeekStart,
  ActivityLevel,
  WeightGoalType,
  FitnessPlannerMode,
  WeekdayNumber,
  DietProgram,
  SpecialProgramToolId
} from './types/index.ts';
import { lbToKg, kgToLb, ftInToCm } from './utils/unitConversions';
import { calculateCaloriesFromMacros } from './utils/calorieCalculations';
import { APP_METADATA, HELP_CENTER_FAQS } from './data/appConfig';
import { renderOnboardingScreen } from './screens/onboarding/OnboardingScreen';
import { isDayContextId } from './services/dayContext.ts';
import { isWeeklyFocusId } from './services/weeklyFocus.ts';
import { bindOnboardingHandlers, refreshOnboardingFeedback } from './screens/onboarding/onboardingController.ts';
import { deleteProfileImage, resizeProfileImage, saveProfileImage, validateProfileImage } from './utils/profileImageStorage';

// Declare global window functions for HTML click handlers
declare global {
  interface Window {
    navigateApp: (screen: ActiveScreen) => void;
    goBackFromScreen: () => void;
    toggleTheme: () => void;
    addWater: (dateKey?: string) => void;
    removeWater: (dateKey?: string) => void;
    deleteMeal: (id: string) => void;
    logCurrentFood: () => void;
    phasicStartFoodScan: () => void;
    phasicOpenScanMeal: (id: string) => void;
    toggleQuickActions: (open?: boolean) => void;
    toggleDashboardWidgetDrawer: (open?: boolean) => void;
    moveDashboardWidget: (widgetId: DashboardWidgetId, direction: -1 | 1) => void;
    toggleDashboardWidget: (widgetId: DashboardWidgetId) => void;
    setDayContext: (dateKey: string, id: string | null) => void;
    setWeeklyFocus: (weekStartKey: string, id: string | null) => void;
    toggleWeeklyStoryPanel: (button: HTMLElement) => void;
    selectDate: (dateKey: string) => void;
    sendPrompt: (text: string) => void;
    submitChat: () => void;
    clearChat: () => void;
    selectedMealType: MealType;

    // Fitness Workout Flow handlers
    selectWorkoutType: (presetId: string) => void;
    cancelWorkoutSetup: () => void;
    updateDraftSets: (exerciseIndex: number, delta: number) => void;
    updateDraftReps: (exerciseIndex: number, delta: number) => void;
    updateDraftDuration: (exerciseIndex: number, deltaSeconds: number) => void;
    startTimedSet: (exerciseIndex: number, setIndex: number) => void;
    toggleTimedSetPause: () => void;
    finishTimedSet: () => void;
    resetTimedSet: () => void;
    removeDraftExercise: (exerciseIndex: number) => void;
    addExerciseToDraft: (name: string, muscleGroup: string, sets?: number, reps?: number, restSeconds?: number) => void;
    startWorkout: () => void;
    resumeUnfinishedWorkout: () => void;
    discardUnfinishedWorkout: () => void;
    togglePauseWorkout: () => void;
    updateActiveSetInput: (exerciseIndex: number, setIndex: number, weightVal: string | null, repsVal: string | null) => void;
    completeActiveSet: (exerciseIndex: number, setIndex: number) => void;
    skipRestTimer: () => void;
    openRestTimer: () => void;
    closeRestTimer: () => void;
    toggleRestTimerPause: () => void;
    addRestTimerSeconds: (seconds: number) => void;
    applyOverloadSuggestion: () => void;
    nextActiveExercise: () => void;
    prevActiveExercise: () => void;
    finishActiveWorkout: () => void;
    saveWorkoutSummary: () => void;
    discardWorkoutSummary: () => void;
    cancelActiveWorkout: (force?: boolean) => void;

    // Training place handlers
    selectTrainingPlace: (id: string | null) => void;
    openTrainingPlaceEditor: (id?: string) => void;
    closeTrainingPlaceEditor: () => void;
    pickTrainingPlaceKind: (kind: TrainingPlaceKind) => void;
    saveTrainingPlace: () => void;
    deleteTrainingPlace: () => void;
    setRecommendationFocus: (focus: RecommendationFocus) => void;
    showOtherRecommendation: () => void;
    useRecommendedWorkout: () => void;
    swapDraftExercise: (exerciseIndex: number) => void;

    // Inspection & Personal Record Detail handlers
    openWorkoutDetail: (workoutId: string) => void;
    closeWorkoutDetail: () => void;
    openPersonalRecordDetail: (exerciseIdOrName: string) => void;
    closePersonalRecordDetail: () => void;
    repeatWorkout: (workoutId: string) => void;
    openDeleteModal: (workoutId: string) => void;
    closeDeleteModal: () => void;
    confirmDeleteWorkout: () => void;

    // Fitness Planner handlers
    setFitnessPlannerMode: (mode: FitnessPlannerMode) => void;
    nextPlannerMonth: () => void;
    prevPlannerMonth: () => void;
    goToPlannerTodayMonth: () => void;
    openPlannerDateDetail: (dateKey: string) => void;
    closePlannerDateDetail: () => void;
    openWeeklyProgramEditor: () => void;
    closeWeeklyProgramEditor: () => void;
    handleWeeklyDaySelect: (dayNum: number, value: string) => void;
    applyWeeklyToCurrentWeek: () => void;
    applyWeeklyToMonth: (year: number, month: number) => void;
    confirmPlannerOverwrite: (year: number, month: number) => void;
    cancelPlannerOverwrite: () => void;
    saveWeeklyRoutineOnly: () => void;
    startScheduledWorkout: (dateKey: string, presetId: string) => void;
    handleDateWorkoutOverride: (dateKey: string, value: string) => void;
    removeScheduledWorkout: (dateKey: string) => void;
    openWorkoutHistoryDetail: (workoutId: string) => void;
    confirmResetAllFitnessPrograms: () => void;

    // Quick Add & Bottom Sheet handlers
    toggleQuickAdd: (open?: boolean) => void;
    openQuickAdd: () => void;
    closeQuickAdd: () => void;
    selectQuickAddAction: (actionId: QuickAddActionId) => void;
    backQuickAddMenu: () => void;
    selectSpecialProgramTool: (toolId: SpecialProgramToolId) => void;
    openPhasicInsightTool: (toolId: SpecialProgramToolId) => void;
    phasicViewInsights: () => void;
    openSpecialProgramGoalSettings: () => void;

    // Insights Screen handlers
    setInsightRange: (range: 7 | 30 | 90) => void;
    setInsightTab: (tab: 'calories' | 'macros') => void;
    setInsightSection: (section: PlateInsightsSection) => void;
    showDayDetailToast: (title: string, text: string) => void;
    closeInsightDayDetail: () => void;

    // Scanner Mode
    openScannerMode: (mode: 'food' | 'barcode') => void;

    // Food Search & Catalog handlers
    filterFoodCatalog: (query: string) => void;
    clearRecentFoodSearches: () => void;
    selectFoodForLogging: (foodId: string | null) => void;
    updateFoodSearchServing: (delta: number) => void;
    setFoodSearchMealType: (type: MealType) => void;
    saveFoodSearchLog: () => void;

    // Portion Units & Custom Foods & Recent Foods
    openSetPortion: (foodOrId: string | FoodDefinition, initialPortion?: Partial<LoggedFoodPortion>, mealType?: MealType, dateKey?: string, timeStr?: string) => void;
    closeSetPortionModal: () => void;
    openMealEdit: (mealId: string) => void;
    setMealEditField: (field: 'name' | 'calories' | 'protein' | 'carbs' | 'fat', value: string) => void;
    resetMealEditNutrition: () => void;
    saveMealEdit: () => void;
    setPortionQuantity: (qty: number) => void;
    setPortionUnit: (unit: string) => void;
    setPortionQuickOption: (qty: number, unit: string) => void;
    setPortionMealType: (type: MealType) => void;
    setPortionDate: (date: string) => void;
    setPortionTime: (time: string) => void;
    confirmAddPortionToDiary: () => void;

    openCreateCustomFood: (editingFoodId?: string) => void;
    closeCustomFoodModal: () => void;
    cancelDiscardCustomFood: () => void;
    confirmDiscardCustomFood: () => void;
    nextCustomFoodStep: () => void;
    prevCustomFoodStep: () => void;
    setCustomFoodStep: (step: number) => void;
    setCustomFoodBasisType: (basisType: 'per_100g' | 'per_100ml' | 'per_serving') => void;
    updateCustomFoodDraftField: (fieldName: string, value: string) => void;
    updateCustomFoodDraftNumeric: (fieldName: string, rawValue: string) => void;
    toggleDraftMicronutrients: () => void;
    calculateCustomFoodCalories: () => void;
    useCalculatedCustomFoodCalories: () => void;
    keepEnteredCustomFoodCalories: () => void;
    addCustomFoodDraftPortion: () => void;
    removeCustomFoodDraftPortion: (index: number) => void;
    saveCustomFoodDraft: () => void;
    useExistingFoodFromDuplicate: (foodId: string) => void;
    confirmDeleteCustomFood: (foodName?: string) => void;

    setFoodSearchTab: (tab: 'recent' | 'myFoods' | 'allFoods') => void;
    handleFoodSearchInput: (query: string) => void;
    searchThaiFoodOnline: () => void;
    openFoodInfo: (foodId: string) => void;
    openMealInfo: (mealId: string) => void;
    closeFoodInfo: () => void;
    removeRecentFood: (foodId: string) => void;
    clearRecentFoods: () => void;
    addAgainMeal: (mealId: string) => void;

    // Quick Log Form handler
    submitQuickLog: () => void;
    openTypeMeal: () => void;

    // Meal Detail & Micronutrient Detail handlers
    openMealDetail: (mealId: string) => void;
    closeMealDetail: () => void;
    openNutrientsFromScanned: () => void;
    openNutrientsFromMeal: (mealId: string) => void;
    openNutrientsFromCatalog: (catalogId: string) => void;
    closeNutrientModal: () => void;
    setNutrientCategoryFilter: (category: NutrientFilterCategory) => void;
    filterNutrientList: (query: string) => void;
    setInsightNutrientCategory: (category: NutrientFilterCategory) => void;

    // Diary Calendar Date Navigation
    openDiaryCalendar: () => void;
    closeDiaryCalendar: () => void;
    setDiaryCalendarDraftDate: (dateKey: string) => void;
    applyDiaryCalendarDate: (overrideDateKey?: string) => void;
    goToToday: () => void;
    goToPreviousWeek: () => void;
    goToNextWeek: () => void;
    setCalendarViewMonth: (year: number, month: number) => void;
    setCalendarViewYear: (year: number) => void;
    changeCalendarMonth: (deltaMonths: number) => void;
    setCalendarPickerMode: (mode: 'days' | 'monthYear') => void;

    // Profile Sub-navigation & Settings
    openProfileSubpage: (subpage: ProfileSubpage, param?: string) => void;
    goBackFromProfileSubpage: () => void;
    showAvatarInfoModal: () => void;
    shareNutriAI: () => void;

    // Personal Information
    setPersonalHeightUnit: (unit: HeightUnit) => void;
    setPersonalWeightUnit: (unit: WeightUnit) => void;
    submitPersonalInfo: () => void;

    // Weight Goal
    selectWeightGoalType: (type: WeightGoalType) => void;
    selectDietProgram: (program: DietProgram) => void;
    selectWeeklyRate: (rate: number) => void;
    updateWeightGoalPreview: () => void;
    submitWeightGoal: () => void;

    // Nutrition Goals
    syncCaloriesFromMacroTargets: () => void;
    submitNutritionGoals: () => void;
    confirmResetNutritionGoals: () => void;

    // Activity Level
    selectActivityTier: (level: ActivityLevel, suggestedTdee: number | null) => void;
    dismissActivitySuggestion: () => void;
    applySuggestedCalorieTarget: () => void;
    cancelProfileConfirmModal: () => void;
    saveActivityLevel: () => void;

    // Weight History & Weight Modal
    toggleWeightDisplayUnit: (unit: WeightUnit) => void;
    openWeightModal: (entryId?: string) => void;
    closeWeightModal: () => void;
    editWeightEntry: (id: string) => void;
    setWeightModalUnit: (unit: WeightUnit) => void;
    submitWeightEntry: () => void;
    confirmDeleteWeightEntry: (id: string) => void;

    // Eating Schedule
    toggleEatingWindowEnabled: () => void;
    toggleEatingDay: (dayId: number) => void;
    toggleEatingReminders: () => void;
    submitEatingSchedule: () => void;

    // App Settings
    setAppTheme: (theme: ThemePreference) => void;
    setAppLook: (look: AppLook) => void;
    setAppWeightUnit: (unit: WeightUnit) => void;
    setAppMassUnit: (unit: 'g' | 'oz') => void;
    setAppVolumeUnit: (unit: 'ml' | 'cup') => void;
    setAppWeekStart: (start: WeekStart) => void;
    setAppLanguage: (lang: string) => void;
    toggleAppReduceMotion: () => void;
    toggleAppHapticFeedback: () => void;
    toggleOnDeviceFoodRecognition: () => void;
    toggleDetailedMode: () => void;
    toggleMealCheckInPrompts: () => void;
    saveMealCheckIn: (mealId: string, field: 'fullness' | 'energy', value: number, fromHome: boolean) => void;
    clearMealCheckIn: (mealId: string) => void;
    dismissMealCheckIn: (mealId: string) => void;
    confirmResetPreferences: () => void;

    // Feedback
    saveFeedbackDraft: () => void;
    toggleFeedbackDiagnostics: () => void;
    copyFeedbackText: () => void;
    clearFeedbackDraft: () => void;

    // Help Center
    filterFaqList: (query: string) => void;

    // Marketing Consent
    toggleMarketingConsent: () => void;

    // Data & Privacy / Deletions
    exportAppData: () => void;
    confirmDeleteFoodHistory: () => void;
    confirmDeleteWorkoutHistory: () => void;
    confirmDeleteWeightHistory: () => void;
    confirmDeleteAllLocalData: () => void;
    closeProfileConfirmModal: () => void;
    executeProfileConfirmModalAction: () => void;

    // First-launch onboarding & profile photo
    onboardingNext: () => void;
    onboardingBack: () => void;
    selectOnboardingObjective: (objective: FitnessObjective) => void;
    captureOnboardingInput: (input: HTMLInputElement) => void;
    resetOnboardingCalories: () => void;
    cancelOnboarding: () => void;
    selectOnboardingActivity: (level: ActivityLevel) => void;
    handleProfilePhotoSelected: (input: HTMLInputElement) => void;
    removeProfilePhoto: () => void;
    restartGoalSetup: () => void;
  }
}

window.selectedMealType = 'dinner';

window.navigateApp = (screen: ActiveScreen) => {
  store.setScreen(screen);
};

window.toggleTheme = () => {
  store.toggleTheme();
};

window.setDayContext = (dateKey: string, id: string | null) => {
  store.setDayContext(dateKey, isDayContextId(id) ? id : null);
};

window.setWeeklyFocus = (weekStartKey: string, id: string | null) => {
  store.setWeeklyFocus(weekStartKey, isWeeklyFocusId(id) ? id : null);
};

/** Shows or hides the panel a Weekly Story button controls, without a re-render. */
window.toggleWeeklyStoryPanel = (button: HTMLElement) => {
  const panel = document.getElementById(button.getAttribute('aria-controls') || '');
  if (!panel) return;
  const open = button.getAttribute('aria-expanded') !== 'true';
  button.setAttribute('aria-expanded', String(open));
  panel.hidden = !open;
};

window.addWater = (dateKey?: string) => {
  store.addWater(dateKey);
};

window.removeWater = (dateKey?: string) => {
  const restoreDashboardFocus = document.activeElement?.id === 'dashboard-water-remove';
  store.removeWater(dateKey);
  if (restoreDashboardFocus && store.getWaterGlasses(dateKey) <= 0)
    document.getElementById('dashboard-water-add')?.focus({ preventScroll: true });
};

window.deleteMeal = (id: string) => {
  store.deleteMeal(id);
};

// Existing callers now confirm the same reviewed, portion-specific diary entry.
window.logCurrentFood = () => window.scanSaveReviewedMeal();

window.toggleQuickActions = (open?: boolean) => {
  window.toggleQuickAdd(open);
};

window.toggleDashboardWidgetDrawer = (open?: boolean) => {
  store.toggleDashboardWidgetDrawer(open);
};

window.moveDashboardWidget = (widgetId: DashboardWidgetId, direction: -1 | 1) => {
  const focusedId = document.activeElement?.id;
  store.moveDashboardWidget(widgetId, direction);
  if (focusedId === `dashboard-widget-${widgetId}-${direction < 0 ? 'up' : 'down'}`) {
    const current = document.getElementById(focusedId) as HTMLButtonElement | null;
    if (current?.disabled) document.getElementById(`dashboard-widget-${widgetId}-${direction < 0 ? 'down' : 'up'}`)?.focus({ preventScroll: true });
  }
};

window.toggleDashboardWidget = (widgetId: DashboardWidgetId) => {
  store.toggleDashboardWidget(widgetId);
};

window.selectDate = (dateKey: string) => {
  store.selectDate(dateKey);
};

window.openDiaryCalendar = () => {
  store.openDiaryCalendar();
};

window.closeDiaryCalendar = () => {
  store.closeDiaryCalendar();
};

window.setDiaryCalendarDraftDate = (dateKey: string) => {
  store.setDiaryCalendarDraftDate(dateKey);
};

window.applyDiaryCalendarDate = (overrideDateKey?: string) => {
  store.applyDiaryCalendarDate(overrideDateKey);
};

window.goToToday = () => {
  store.goToToday();
};

window.goToPreviousWeek = () => {
  store.goToPreviousWeek();
};

window.goToNextWeek = () => {
  store.goToNextWeek();
};

window.setCalendarViewMonth = (year: number, month: number) => {
  store.setCalendarViewMonth(year, month);
};

window.setCalendarViewYear = (year: number) => {
  store.setCalendarViewYear(year);
};

window.changeCalendarMonth = (deltaMonths: number) => {
  store.changeCalendarMonth(deltaMonths);
};

window.setCalendarPickerMode = (mode: 'days' | 'monthYear') => {
  store.setCalendarPickerMode(mode);
};

window.sendPrompt = (text: string) => {
  store.sendChatMessage(text);
  const container = document.getElementById('chat-messages-container');
  if (container) {
    setTimeout(() => {
      container.scrollTop = container.scrollHeight;
    }, 100);
  }
};

window.submitChat = () => {
  const input = document.getElementById('chat-input') as HTMLInputElement | null;
  if (input && input.value.trim()) {
    store.sendChatMessage(input.value.trim());
    input.value = '';
    const container = document.getElementById('chat-messages-container');
    if (container) {
      setTimeout(() => {
        container.scrollTop = container.scrollHeight;
      }, 100);
    }
  }
};

window.clearChat = () => {
  store.getState().chatHistory = [];
  store.setScreen('coach');
};

// ==========================================
// FITNESS WORKOUT FLOW BINDINGS
// ==========================================
window.selectWorkoutType = (presetId: string) => {
  resetExerciseCatalog();
  store.selectWorkoutType(presetId);
};

window.cancelWorkoutSetup = () => {
  resetExerciseCatalog();
  store.cancelWorkoutSetup();
};

window.updateDraftSets = (exerciseIndex: number, delta: number) => {
  store.updateDraftSets(exerciseIndex, delta);
};

window.updateDraftReps = (exerciseIndex: number, delta: number) => {
  store.updateDraftReps(exerciseIndex, delta);
};

window.updateDraftDuration = (exerciseIndex: number, deltaSeconds: number) => store.updateDraftDuration(exerciseIndex, deltaSeconds);
window.startTimedSet = (exerciseIndex: number, setIndex: number) => store.startTimedSet(exerciseIndex, setIndex);
window.toggleTimedSetPause = () => store.toggleTimedSetPause();
window.finishTimedSet = () => store.finishTimedSet();
window.resetTimedSet = () => store.resetTimedSet();

window.removeDraftExercise = (exerciseIndex: number) => {
  store.removeDraftExercise(exerciseIndex);
};

window.addExerciseToDraft = (name: string, muscleGroup: string, sets?: number, reps?: number, restSeconds?: number) => {
  store.addExerciseToDraft(name, muscleGroup, sets, reps, restSeconds);
  const accordion = document.getElementById('add-exercise-accordion');
  if (accordion) accordion.classList.add('hidden');
};

window.startWorkout = () => {
  resetExerciseCatalog();
  store.startWorkout();
};

window.resumeUnfinishedWorkout = () => { store.resumeUnfinishedWorkout(); };
window.discardUnfinishedWorkout = () => { store.discardUnfinishedWorkout(); };

window.togglePauseWorkout = () => {
  store.togglePauseActiveWorkout();
};

window.updateActiveSetInput = (exerciseIndex: number, setIndex: number, weightVal: string | null, repsVal: string | null) => {
  const state = store.getState();
  if (!state.activeWorkout) return;
  const currentSet = state.activeWorkout.exercises[exerciseIndex]?.sets[setIndex];
  if (!currentSet) return;

  const newWeight = weightVal !== null ? parseFloat(weightVal) || 0 : currentSet.weightKg;
  const newReps = repsVal !== null ? parseInt(repsVal, 10) || 0 : currentSet.actualReps;
  store.updateActiveSetData(exerciseIndex, setIndex, newWeight, newReps);
  updateWorkoutAssistantTip(state.activeWorkout);
  // The discs and chips show the number too. A moment later, so a tap on the next field keeps its focus.
  if (isPlateLook()) window.setTimeout(() => { if (isVaultUnlocked()) renderApp(); }, 0);
};

window.completeActiveSet = (exerciseIndex: number, setIndex: number) => {
  store.completeActiveSet(exerciseIndex, setIndex);
  // In the plate look the rest runs in the bar at the bottom; tapping it opens the clock.
  if (isPlateLook()) store.closeRestTimer();
};

window.skipRestTimer = () => {
  store.skipRestTimer();
};

window.openRestTimer = () => store.openRestTimer();
window.closeRestTimer = () => store.closeRestTimer();
window.toggleRestTimerPause = () => store.toggleRestTimerPause();
window.addRestTimerSeconds = (seconds: number) => store.addRestTimerSeconds(seconds);
window.applyOverloadSuggestion = () => store.applyOverloadSuggestion();

window.nextActiveExercise = () => {
  store.nextActiveExercise();
};

window.prevActiveExercise = () => {
  store.prevActiveExercise();
};

window.finishActiveWorkout = () => {
  store.finishActiveWorkout();
};

window.saveWorkoutSummary = () => {
  store.saveWorkoutSummary();
};

window.discardWorkoutSummary = () => {
  store.discardWorkoutSummary();
};

window.cancelActiveWorkout = (force?: boolean) => {
  store.cancelActiveWorkout(force);
};

// ==========================================
// TRAINING PLACE BINDINGS
// ==========================================
window.selectTrainingPlace = (id: string | null) => {
  store.setActiveTrainingPlace(id);
};

window.openTrainingPlaceEditor = (id?: string) => {
  store.openTrainingPlaceEditor(id);
};

window.closeTrainingPlaceEditor = () => {
  store.closeTrainingPlaceEditor();
};

window.pickTrainingPlaceKind = tickStarterEquipment;

window.saveTrainingPlace = () => {
  const { name, kind, equipment } = readTrainingPlaceForm();
  const id = store.getState().editingTrainingPlaceId;
  const saved = id ? store.updateTrainingPlace(id, { name, kind, equipment }) : store.addTrainingPlace(name, kind, equipment);
  if (saved) store.closeTrainingPlaceEditor();
  else showTrainingPlaceNameError();
};

window.deleteTrainingPlace = () => {
  const { trainingPlaces, editingTrainingPlaceId } = store.getState();
  const place = trainingPlaces.find(item => item.id === editingTrainingPlaceId);
  if (!place) return;
  store.openProfileConfirmModal({
    title: tr('Delete this place?'),
    message: tr('"{0}" and its equipment list will be removed. Your workout history stays.', place.name),
    confirmLabel: tr('Delete place'),
    confirmColorClass: 'bg-rose-600 hover:bg-rose-700 text-white',
    onConfirm: () => {
      store.closeTrainingPlaceEditor();
      store.deleteTrainingPlace(place.id);
      store.closeProfileConfirmModal();
      // The edit button that opened the form went away with the place.
      document.getElementById('training-place-add')?.focus({ preventScroll: true });
    }
  });
};

window.setRecommendationFocus = (focus: RecommendationFocus) => {
  store.setRecommendationFocus(focus);
};

window.showOtherRecommendation = () => {
  store.showOtherRecommendation();
};

window.useRecommendedWorkout = () => {
  const { recommendationFocus, recommendationVariant } = store.getState();
  resetExerciseCatalog();
  store.startRecommendedWorkout(recommendationFocus, recommendationVariant);
};

window.swapDraftExercise = (exerciseIndex: number) => {
  store.swapDraftExercise(exerciseIndex);
};

// ==========================================
// WORKOUT DETAIL & PERSONAL RECORD BINDINGS
// ==========================================
window.openWorkoutDetail = (workoutId: string) => {
  store.openWorkoutDetail(workoutId);
};

window.closeWorkoutDetail = () => {
  store.closeWorkoutDetail();
};

window.openPersonalRecordDetail = (exerciseIdOrName: string) => {
  store.openPersonalRecordDetail(exerciseIdOrName);
};

window.closePersonalRecordDetail = () => {
  store.closePersonalRecordDetail();
};

window.repeatWorkout = (workoutId: string) => {
  store.repeatWorkout(workoutId);
};

window.openDeleteModal = (workoutId: string) => {
  store.openDeleteModal(workoutId);
};

window.closeDeleteModal = () => {
  store.closeDeleteModal();
};

window.confirmDeleteWorkout = () => {
  store.confirmDeleteWorkout();
};

// ==========================================
// FITNESS PLANNER BINDINGS
// ==========================================
window.setFitnessPlannerMode = (mode: FitnessPlannerMode) => {
  store.setFitnessPlannerMode(mode);
};

window.nextPlannerMonth = () => {
  store.nextPlannerMonth();
};

window.prevPlannerMonth = () => {
  store.prevPlannerMonth();
};

window.goToPlannerTodayMonth = () => {
  store.goToPlannerCurrentMonth();
};

window.openPlannerDateDetail = (dateKey: string) => {
  store.openPlannerDateDetail(dateKey);
};

window.closePlannerDateDetail = () => {
  store.closePlannerDateDetail();
};

window.openWeeklyProgramEditor = () => {
  store.openWeeklyProgramEditor();
};

window.closeWeeklyProgramEditor = () => {
  store.closeWeeklyProgramEditor();
};

window.handleWeeklyDaySelect = (dayNum: number, value: string) => {
  const currentTemplate = store.getState().weeklyFitnessTemplate;
  const currentDays = { ...(currentTemplate?.days || {}) };
  const weekday = dayNum as WeekdayNumber;
  if (value === 'none') {
    delete currentDays[weekday];
  } else if (value === 'rest') {
    currentDays[weekday] = { type: 'rest' };
  } else {
    currentDays[weekday] = { type: 'preset', presetId: value };
  }
  store.saveWeeklyProgramTemplate(currentDays);
};

window.applyWeeklyToCurrentWeek = () => {
  store.applyWeeklyTemplateToCurrentWeek();
};

window.applyWeeklyToMonth = (year: number, month: number) => {
  store.applyWeeklyTemplateToMonth(year, month);
};

window.confirmPlannerOverwrite = (year: number, month: number) => {
  store.applyWeeklyTemplateToMonth(year, month, true);
};

window.cancelPlannerOverwrite = () => {
  store.cancelPlannerConfirmOverwrite();
};

window.saveWeeklyRoutineOnly = () => {
  store.closeWeeklyProgramEditor();
};

window.startScheduledWorkout = (dateKey: string, presetId: string) => {
  store.startWorkoutFromPlan(dateKey, presetId);
};

window.handleDateWorkoutOverride = (dateKey: string, value: string) => {
  if (value === 'rest') {
    store.setScheduledWorkoutForDate(dateKey, { type: 'rest' });
  } else if (value) {
    store.setScheduledWorkoutForDate(dateKey, { type: 'preset', presetId: value });
  }
};

window.removeScheduledWorkout = (dateKey: string) => {
  store.removeScheduledWorkoutForDate(dateKey);
};

window.openWorkoutHistoryDetail = (workoutId: string) => {
  store.closePlannerDateDetail();
  store.openWorkoutDetail(workoutId);
};

window.confirmResetAllFitnessPrograms = () => {
  store.openProfileConfirmModal({
    title: tr("Reset All Programs?"),
    message: tr("This will remove your weekly routine and every scheduled workout from the calendar. Completed workout history and personal records will remain available."),
    confirmLabel: tr("Reset Program"),
    confirmColorClass: 'bg-rose-600 hover:bg-rose-700 text-white',
    onConfirm: () => {
      store.resetAllFitnessPrograms();
      store.closeProfileConfirmModal();
    }
  });
};

// ==========================================
// QUICK ADD & BOTTOM SHEET BINDINGS
// ==========================================
window.toggleQuickAdd = (open?: boolean) => {
  const shouldOpen = open ?? !store.getState().quickAddOpen;
  if (shouldOpen) store.openQuickAdd();
  else window.closeQuickAdd();
};

window.openQuickAdd = () => {
  store.openQuickAdd();
};

window.closeQuickAdd = () => {
  // Keep the sheet mounted until it is back in the add button.
  screenTransitions.dismissDialog('quick-add-backdrop', () => store.closeQuickAdd(), true, true);
};

window.selectQuickAddAction = (actionId: QuickAddActionId) => {
  const state = store.getState();
  // In the plate look the rim stays while More is open, so its actions work there too.
  const isMoreOpen = isPlateLook() && state.quickAddView === 'special';
  if (!state.quickAddOpen || !(state.quickAddView === 'primary' || isMoreOpen) || !QUICK_ADD_ACTIONS.some(action => action.id === actionId)) return;
  if (actionId === 'more') { transitionQuickAddMenu(isMoreOpen ? 'primary' : 'special'); return; }
  // A single dispatcher makes it easy to replace the menu's actions without
  // putting navigation logic into the presentation component.
  screenTransitions.dismissDialog('quick-add-backdrop', () => {
    store.closeQuickAdd();
    switch (actionId) {
      case 'scan-food': store.openScannerMode('food'); break;
      case 'scan-barcode': store.openScannerMode('barcode'); break;
      case 'search-food': store.setScreen('foodSearch'); break;
      case 'quick-log': store.setScreen('quickLog'); break;
      case 'create-food': store.openCreateCustomFoodModal(); break;
      case 'log-weight': store.openWeightModal(); break;
      case 'meal-prep': store.setScreen('mealPrep'); break;
      case 'shared-table': store.openSharedTable(); break;
    }
  });
};

window.openTypeMeal = () => {
  if (!isVaultUnlocked()) return;
  if (!store.getState().quickAddOpen) { store.openTypeMeal(); return; }
  screenTransitions.dismissDialog('quick-add-backdrop', () => { store.closeQuickAdd(); store.openTypeMeal(); });
};

/** Exit and reopen through the shared dialog lifecycle, keeping one active sheet. */
function transitionQuickAddMenu(view: 'primary' | 'special' | 'tool', toolId: SpecialProgramToolId | null = null) {
  // The wheel only changes its ring: nothing closes, and nothing opens again.
  if (isPlateLook() && view !== 'tool' && store.getState().quickAddView !== 'tool') { store.openQuickAddView(view); return; }
  screenTransitions.dismissDialog('quick-add-backdrop', () => {
    store.closeQuickAdd();
    store.openQuickAddView(view, toolId);
  });
}

window.backQuickAddMenu = () => {
  const { quickAddOpen, quickAddView } = store.getState();
  if (!quickAddOpen) return;
  if (quickAddView === 'primary') window.closeQuickAdd();
  else transitionQuickAddMenu(quickAddView === 'tool' ? 'special' : 'primary');
};

window.openSpecialProgramGoalSettings = () => {
  const state = store.getState();
  if (!state.quickAddOpen || state.quickAddView !== 'special' || store.isSpecialProgramUnlocked()) return;
  screenTransitions.dismissDialog('quick-add-backdrop', () => {
    store.closeQuickAdd();
    store.openSpecialProgramGoalSettings();
  });
};

window.selectSpecialProgramTool = (toolId: SpecialProgramToolId) => {
  const state = store.getState();
  if (!state.quickAddOpen || !['special', 'tool'].includes(state.quickAddView)
    || !store.isSpecialProgramUnlocked() || !getSpecialProgramAction(toolId)) return;
  screenTransitions.dismissDialog('quick-add-backdrop', () => {
    // Recheck the saved goal at invocation time, rather than trusting the menu.
    if (!store.isSpecialProgramUnlocked()) {
      store.closeQuickAdd(); store.openQuickAddView('special'); return;
    }
    store.closeQuickAdd();
    try {
      if (!runSpecialProgramToolCallback(toolId)) store.openQuickAddView('tool', toolId);
    } catch {
      store.openQuickAddView('tool', toolId, true);
    }
  });
};

// ==========================================
// INSIGHTS SCREEN BINDINGS
// ==========================================
window.openPhasicInsightTool = toolId => {
  if (!isVaultUnlocked()) return;
  const state = store.getState();
  if (state.currentScreen !== 'insights' || state.quickAddOpen || !store.isSpecialProgramUnlocked() || !getSpecialProgramAction(toolId)) return;
  store.openQuickAddView('tool', toolId);
};

window.phasicViewInsights = () => {
  if (!isVaultUnlocked()) return;
  const state = store.getState();
  if (!state.quickAddOpen || state.quickAddView !== 'tool' || !store.isSpecialProgramUnlocked()) return;
  screenTransitions.dismissDialog('quick-add-backdrop', () => store.setScreen('insights'));
};

window.setInsightRange = (range: 7 | 30 | 90) => {
  store.setInsightRange(range);
};

window.setInsightTab = (tab: 'calories' | 'macros') => {
  store.setInsightTab(tab);
};

/** The categories of Insights in the plate look. All of them are on the page, so this only shows one and hides the others. */
window.setInsightSection = (section: PlateInsightsSection) => {
  setPlateInsightsSection(section);
  document.querySelectorAll<HTMLElement>('.plate-category').forEach(part => { part.hidden = part.id !== `insight-part-${section}`; });
  document.querySelectorAll<HTMLElement>('.plate-categories button').forEach(tab => tab.setAttribute('aria-pressed', String(tab.id === `insight-section-${section}`)));
};

window.showDayDetailToast = (title: string, text: string) => {
  const toast = document.getElementById('day-detail-toast');
  const toastText = document.getElementById('day-detail-toast-text');
  if (toast && toastText) {
    const active = document.activeElement;
    toast.dataset.triggerId = active instanceof HTMLElement && active.id.startsWith('insight-bar-') ? active.id : '';
    toast.classList.remove('hidden');
    toastText.innerHTML = `<strong>${escapeHtml(title)}:</strong> ${escapeHtml(text)}`;
  }
};

window.closeInsightDayDetail = () => {
  const toast = document.getElementById('day-detail-toast');
  const triggerId = toast?.dataset.triggerId;
  toast?.classList.add('hidden');
  (triggerId ? document.getElementById(triggerId) : document.querySelector<HTMLElement>('.insights-daily-readings summary'))?.focus({ preventScroll: true });
};

window.openScannerMode = (mode: 'food' | 'barcode') => {
  store.openScannerMode(mode);
};

window.phasicStartFoodScan = () => {
  const state = store.getState();
  if (!state.quickAddOpen || state.selectedSpecialProgramTool !== 'hidden-fat-scanner' || !store.isSpecialProgramUnlocked()) return;
  screenTransitions.dismissDialog('quick-add-backdrop', () => store.openScannerMode('food'), true);
};
window.phasicOpenScanMeal = id => {
  const state = store.getState();
  if (!state.quickAddOpen || state.selectedSpecialProgramTool !== 'hidden-fat-scanner' || !store.isSpecialProgramUnlocked()
    || !store.getMealsForDate(getTodayKey()).some(meal => meal.id === id && meal.scanAnalysis)) return;
  screenTransitions.dismissDialog('quick-add-backdrop', () => { store.closeQuickAdd(); store.openMealDetail(id); }, true);
};

// ==========================================
// FOOD SEARCH, PORTIONS & RECENT FOOD BINDINGS
// ==========================================
window.filterFoodCatalog = (query: string) => {
  window.handleFoodSearchInput(query);
};

window.clearRecentFoodSearches = () => {
  store.clearRecentFoodSearches();
};

window.selectFoodForLogging = (foodId: string | null) => {
  if (!foodId) return;
  window.openSetPortion(foodId);
};

window.updateFoodSearchServing = (delta: number) => {
  store.updateFoodSearchServingMultiplier(delta);
};

window.setFoodSearchMealType = (type: MealType) => {
  store.setFoodSearchMealType(type);
};

window.saveFoodSearchLog = () => {
  const { selectedFoodForSearch } = store.getState();
  if (selectedFoodForSearch) {
    window.openSetPortion(selectedFoodForSearch.id);
  }
};

window.setFoodSearchTab = (tab: 'recent' | 'myFoods' | 'allFoods') => {
  store.setFoodSearchQuery('');
  store.setFoodSearchTab(tab);
  // The screen is not drawn again when this is the tab it was drawn with, and the text typed since stays in the field.
  const input = document.getElementById('food-search-input') as HTMLInputElement | null;
  if (input) input.value = '';
  updateFoodSearchContent();
};

window.handleFoodSearchInput = (query: string) => {
  store.setFoodSearchQuery(query);
  updateFoodSearchContent();
};
window.openFoodInfo = foodId => store.openFoodInfo(foodId);
window.openMealInfo = mealId => store.openMealInfo(mealId);
window.closeFoodInfo = () => store.closeFoodInfo();
window.searchThaiFoodOnline = () => { void store.searchThaiFoodOnline(); };

// ==========================================
// PORTION CONFIGURATOR & DIARY LOGGING
// ==========================================
window.openSetPortion = (foodOrId: string | FoodDefinition, initialPortion?: Partial<LoggedFoodPortion>, mealType?: MealType, dateKey?: string, timeStr?: string) => {
  let food: FoodDefinition | undefined;
  if (typeof foodOrId === 'string') {
    food = store.getFoodDefinitionById(foodOrId);
  } else {
    food = foodOrId;
  }

  if (!food) {
    console.warn(tr("Selected food was not found."));
    return;
  }

  store.openSetPortion(food, initialPortion, mealType, dateKey, timeStr);
};

window.openMealEdit = mealId => { store.openMealEdit(mealId); };
window.setMealEditField = (field, value) => store.setMealEditField(field, value);
window.resetMealEditNutrition = () => store.resetMealEditNutrition();
window.saveMealEdit = () => { store.saveMealEdit(); };

window.closeSetPortionModal = () => {
  store.closeSetPortion();
};

window.setPortionQuantity = (qty: number) => {
  store.setPortionQuantity(qty);
};

window.setPortionUnit = (unit: string) => {
  store.setPortionUnit(unit as FoodUnit);
};

window.setPortionQuickOption = (qty: number, unit: string) => {
  store.setPortionQuantity(qty);
  store.setPortionUnit(unit as FoodUnit);
};

window.setPortionMealType = (type: MealType) => {
  store.setPortionMealType(type);
};

window.setPortionDate = (date: string) => {
  store.setPortionDate(date);
};

window.setPortionTime = (time: string) => {
  store.setPortionTime(time);
};

window.confirmAddPortionToDiary = () => {
  store.addSelectedFoodToDiary();
};

// ==========================================
// RECENT FOODS ACTIONS
// ==========================================
window.removeRecentFood = (foodId: string) => {
  store.removeRecentFood(foodId);
};

window.clearRecentFoods = () => {
  const confirmed = window.confirm(tr("Are you sure you want to clear your recent foods list?"));
  if (confirmed) {
    store.clearRecentFoods();
  }
};

window.addAgainMeal = (mealId: string) => {
  const meal = store.getState().meals.find(m => m.id === mealId);
  if (!meal) return;

  // Opens portion modal with latest portion prefilled, but date set to today/context and time to now
  store.openSetPortion((meal.foodId && store.getFoodDefinitionById(meal.foodId)) || foodFromMeal(meal), meal.portion, meal.mealType);
};

// ==========================================
// CUSTOM FOOD WIZARD ACTIONS
// ==========================================
window.openCreateCustomFood = (editingFoodId?: string) => {
  store.openCreateCustomFoodModal(editingFoodId);
};

window.closeCustomFoodModal = () => {
  store.closeCreateCustomFoodModal();
};

window.cancelDiscardCustomFood = () => {
  store.cancelDiscardCustomFood();
};

window.confirmDiscardCustomFood = () => {
  store.confirmDiscardCustomFood();
};

window.nextCustomFoodStep = () => {
  store.nextCustomFoodStep();
};

window.prevCustomFoodStep = () => {
  store.previousCustomFoodStep();
};

window.setCustomFoodStep = (step: number) => {
  store.setCustomFoodStep(step as 1 | 2 | 3 | 4);
};

window.setCustomFoodBasisType = (basisType: 'per_100g' | 'per_100ml' | 'per_serving') => {
  const amount = basisType === 'per_serving' ? 1 : 100;
  const unit = basisType === 'per_100ml' ? 'ml' : (basisType === 'per_serving' ? 'serving' : 'g');
  store.updateCustomFoodDraft({
    basisType,
    basisAmount: amount,
    basisUnit: unit
  }, true, true);
};

window.updateCustomFoodDraftField = (fieldName: string, value: string) => {
  store.updateCustomFoodDraft({ [fieldName]: value }, true, false);
};

window.updateCustomFoodDraftNumeric = (fieldName: string, rawValue: string) => {
  const trimmed = rawValue.trim();
  const val = trimmed === '' ? null : parseFloat(trimmed);
  store.updateCustomFoodDraft({ [fieldName]: val }, true, false);
};

window.toggleDraftMicronutrients = () => {
  store.toggleDraftMicronutrients();
};

window.calculateCustomFoodCalories = () => {
  store.calculateCustomFoodCalories();
};

window.useCalculatedCustomFoodCalories = () => {
  store.useCalculatedCustomFoodCalories();
};

window.keepEnteredCustomFoodCalories = () => {
  store.keepEnteredCustomFoodCalories();
};

window.addCustomFoodDraftPortion = () => {
  const qtyEl = document.getElementById('cf-new-portion-qty') as HTMLInputElement | null;
  const unitEl = document.getElementById('cf-new-portion-unit') as HTMLSelectElement | null;
  const equivEl = document.getElementById('cf-new-portion-equiv') as HTMLInputElement | null;
  if (!qtyEl || !unitEl || !equivEl) return;

  const qty = parseFloat(qtyEl.value);
  const unit = unitEl.value as FoodUnit;
  const equiv = parseFloat(equivEl.value);

  if (isNaN(qty) || qty <= 0 || isNaN(equiv) || equiv <= 0) {
    return;
  }

  const draft = store.getState().customFoodDraft;
  const baseUnit = draft.basisType === 'per_serving' ? 'serving' : draft.basisType === 'per_100ml' ? 'ml' : 'g';
  const label = `${qty} ${unit} (${equiv} ${baseUnit})`;

  store.addDraftPortionOption({
    id: `opt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label,
    quantity: qty,
    unit,
    dimension: getUnitDimension(unit),
    equivalentBaseAmount: equiv,
    equivalentBaseUnit: baseUnit
  });

  // Adding the mapping re-renders the dialog; reset the newly mounted fields.
  const nextQty = document.getElementById('cf-new-portion-qty') as HTMLInputElement | null;
  const nextEquiv = document.getElementById('cf-new-portion-equiv') as HTMLInputElement | null;
  if (nextQty) nextQty.value = '1';
  if (nextEquiv) nextEquiv.value = '';
};

window.removeCustomFoodDraftPortion = (index: number) => {
  store.removeDraftPortionOption(index);
};

window.saveCustomFoodDraft = () => {
  store.saveCustomFoodDraft();
};

window.useExistingFoodFromDuplicate = (foodId: string) => {
  const food = store.getFoodDefinitionById(foodId);
  if (food) {
    store.closeCreateCustomFoodModal(true);
    store.openSetPortion(food);
  }
};

window.confirmDeleteCustomFood = (foodName?: string) => {
  const editId = store.getState().editingCustomFoodId;
  if (!editId) return;
  const name = foodName || tr("this custom food");
  const confirmed = window.confirm(tr("Are you sure you want to delete \"{0}\"? Historical diary entries will NOT be modified.", name));
  if (confirmed) {
    store.deleteCustomFood(editId);
    store.closeCreateCustomFoodModal(true);
  }
};

// ==========================================
// QUICK LOG FORM BINDING
// ==========================================
window.submitQuickLog = submitQuickLog;

// ==========================================
// MEAL DETAIL & MICRONUTRIENT MODAL BINDINGS
// ==========================================
window.openMealDetail = (mealId: string) => {
  store.openMealDetail(mealId);
};

window.closeMealDetail = () => {
  store.closeMealDetail();
};

window.openNutrientsFromScanned = () => {
  store.openNutrientModal({ type: 'scanned' });
};

window.openNutrientsFromMeal = (mealId: string) => {
  store.openNutrientModal({ type: 'meal', mealId });
};

window.openNutrientsFromCatalog = (catalogId: string) => {
  store.openNutrientModal({ type: 'catalog', catalogId });
};

window.closeNutrientModal = () => {
  store.closeNutrientModal();
};

window.setNutrientCategoryFilter = (category: NutrientFilterCategory) => {
  store.setNutrientModalCategoryFilter(category);
};

window.setInsightNutrientCategory = (category: NutrientFilterCategory) => {
  store.setSelectedInsightNutrientCategory(category);
};

window.filterNutrientList = (query: string) => {
  const q = query.trim().toLowerCase();
  const rows = document.querySelectorAll<HTMLElement>('#nutrient-detail-modal-backdrop .nutrient-row');
  let visibleCount = 0;
  rows.forEach(row => {
    const name = row.getAttribute('data-nutrient-name')?.toLowerCase() || '';
    const cat = row.getAttribute('data-nutrient-category')?.toLowerCase() || '';
    const match = !q || name.includes(q) || cat.includes(q) || tr(name).toLowerCase().includes(q) || (row.textContent || '').toLowerCase().includes(q);
    if (match) {
      row.style.display = '';
      visibleCount++;
    } else {
      row.style.display = 'none';
    }
  });
  const clear = document.getElementById('nutrient-search-clear');
  if (clear) clear.style.display = query ? '' : 'none';
  const counter = document.getElementById('nutrient-active-count');
  if (counter) {
    counter.innerText = tr("{0} visible", visibleCount);
  }
};
// ==========================================
// PROFILE, SETTINGS & MODAL HANDLERS
// ==========================================
let activeFeedbackCategory = 'Bug Report';

window.openProfileSubpage = (subpage: ProfileSubpage, param?: string) => {
  if (subpage === 'feedback' && param) {
    activeFeedbackCategory = param;
  } else if (subpage === 'feedback') {
    activeFeedbackCategory = tr("Bug Report");
  }
  if (subpage === 'ai_credits' && !isBillingAvailable()) return;
  // A tier tapped on an earlier visit and never saved must not be applied now.
  if (subpage === 'activity_level') pendingActivityLevel = pendingSuggestedTdee = null;
  store.setProfileSubpage(subpage);
};

window.goBackFromProfileSubpage = closeProfileSubpage;
/** Back to Profile. The credits screen gives the focus back to its row. */
function closeProfileSubpage() {
  const row = store.getState().profileSubpage === 'ai_credits' ? 'profile-row-ai-credits' : null;
  store.goBackFromProfileSubpage();
  if (row) document.getElementById(row)?.focus({ preventScroll: true });
}

window.showAvatarInfoModal = () => {
  store.setProfileSubpage('personal_info');
};

window.shareNutriAI = async () => {
  if (navigator.share) {
    try {
      await navigator.share({
        title: 'NutriAI',
        text: tr("Track your nutrition, calories, and fitness with NutriAI."),
        url: window.location.href
      });
    } catch {}
  } else {
    try {
      await navigator.clipboard.writeText(window.location.href);
      alert(tr("NutriAI link copied to clipboard!"));
    } catch {
      alert(tr("NutriAI: Your personal nutrition assistant."));
    }
  }
};

// --- Personal Information ---
window.setPersonalHeightUnit = (unit: HeightUnit) => {
  store.updateUserPreferences({ heightUnit: unit });
};

window.setPersonalWeightUnit = (unit: WeightUnit) => {
  store.updateUserPreferences({ weightUnit: unit });
};

window.submitPersonalInfo = () => {
  const nameInput = document.getElementById('profile-name-input') as HTMLInputElement | null;
  const dobInput = document.getElementById('profile-dob-input') as HTMLInputElement | null;
  const sexRadio = document.querySelector('input[name="profile-sex"]:checked') as HTMLInputElement | null;
  const heightCmInput = document.getElementById('profile-height-cm') as HTMLInputElement | null;
  const heightFtInput = document.getElementById('profile-height-ft') as HTMLInputElement | null;
  const heightInInput = document.getElementById('profile-height-in') as HTMLInputElement | null;
  const weightInput = document.getElementById('profile-weight-input') as HTMLInputElement | null;

  const displayName = nameInput?.value.trim() || '';
  const dateOfBirth = dobInput?.value.trim() || null;
  const biologicalSex = (sexRadio?.value as any) || null;

  let heightCm: number | null = null;
  const heightUnit = store.getState().userPreferences.heightUnit;
  if (heightUnit === 'cm') {
    if (heightCmInput && heightCmInput.value) {
      const val = parseFloat(heightCmInput.value);
      if (!isNaN(val) && val > 0) heightCm = Math.round(val);
    }
  } else {
    const ft = heightFtInput && heightFtInput.value ? parseFloat(heightFtInput.value) : 0;
    const inch = heightInInput && heightInInput.value ? parseFloat(heightInInput.value) : 0;
    if (ft > 0 || inch > 0) {
      heightCm = ftInToCm(ft, inch);
    }
  }

  let currentWeightKg: number | null = null;
  if (weightInput && weightInput.value) {
    const rawWeight = parseFloat(weightInput.value);
    if (!isNaN(rawWeight) && rawWeight > 0) {
      const weightUnit = store.getState().userPreferences.weightUnit;
      currentWeightKg = weightUnit === 'lb' ? lbToKg(rawWeight) : Math.round(rawWeight * 10) / 10;
    }
  }

  store.updateUserProfile({
    displayName,
    dateOfBirth,
    biologicalSex,
    heightCm,
    currentWeightKg
  });

  store.goBackFromProfileSubpage();
};

// --- Weight Goal ---
window.selectWeightGoalType = (type: WeightGoalType) => {
  if (!['lose', 'maintain', 'gain'].includes(type)) return;
  captureWeightGoalForm();
  const magnitude = Math.abs(store.getState().weightGoalDraft?.weeklyGoalRateKg ?? 0) || 0.25;
  store.updateWeightGoalDraft({ dietProgram: 'standard', weightGoalType: type,
    weeklyGoalRateKg: type === 'lose' ? -magnitude : type === 'gain' ? magnitude : 0 });
};

window.selectDietProgram = (program: DietProgram) => {
  if (program !== 'mini_cut' && program !== 'lean_bulk') return;
  captureWeightGoalForm();
  const magnitude = Math.abs(store.getState().weightGoalDraft?.weeklyGoalRateKg ?? 0) || 0.25;
  store.updateWeightGoalDraft({ dietProgram: program, weightGoalType: program === 'mini_cut' ? 'lose' : 'gain',
    weeklyGoalRateKg: program === 'mini_cut' ? -magnitude : magnitude });
};

window.selectWeeklyRate = (rate: number) => {
  if (![-0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75].includes(rate)) return;
  captureWeightGoalForm();
  store.updateWeightGoalDraft({ weeklyGoalRateKg: rate });
};

/** Commit input values to the draft without remounting the focused form. */
function captureWeightGoalForm(): boolean {
  if (!document.getElementById('weight-goal-form')) return false;
  const targetInput = document.getElementById('weight-target-input') as HTMLInputElement | null;
  const dateInput = document.getElementById('weight-target-date-input') as HTMLInputElement | null;
  let targetKg: number | null = null;
  if (targetInput?.value) {
    const val = Number(targetInput.value);
    if (Number.isFinite(val) && val > 0) {
      const unit = store.getState().userPreferences.weightUnit;
      targetKg = unit === 'lb' ? lbToKg(val) : Math.round(val * 10) / 10;
    }
  }
  store.updateWeightGoalDraft({ targetWeightKg: targetKg, targetDate: dateInput?.value.trim() || null }, false);
  return true;
}

window.updateWeightGoalPreview = () => { captureWeightGoalForm(); };

window.submitWeightGoal = () => {
  const form = document.getElementById('weight-goal-form') as HTMLFormElement | null;
  if (!form?.reportValidity() || !captureWeightGoalForm()) return;
  announceTargetUpdate(store.saveWeightGoalDraft());
};

// --- Nutrition Goals ---
window.syncCaloriesFromMacroTargets = () => {
  const proteinInput = document.getElementById('goal-protein-input') as HTMLInputElement | null;
  const carbsInput = document.getElementById('goal-carbs-input') as HTMLInputElement | null;
  const fatInput = document.getElementById('goal-fat-input') as HTMLInputElement | null;
  const calInput = document.getElementById('goal-calorie-input') as HTMLInputElement | null;

  const p = proteinInput ? parseFloat(proteinInput.value) || 0 : 0;
  const c = carbsInput ? parseFloat(carbsInput.value) || 0 : 0;
  const f = fatInput ? parseFloat(fatInput.value) || 0 : 0;

  const breakdown = calculateCaloriesFromMacros({ protein: p, carbs: c, fat: f });
  if (calInput && breakdown) {
    calInput.value = String(Math.round(breakdown.totalCalories));
  }
};

window.submitNutritionGoals = () => {
  const calInput = document.getElementById('goal-calorie-input') as HTMLInputElement | null;
  const proInput = document.getElementById('goal-protein-input') as HTMLInputElement | null;
  const carbInput = document.getElementById('goal-carbs-input') as HTMLInputElement | null;
  const fatInput = document.getElementById('goal-fat-input') as HTMLInputElement | null;
  const waterInput = document.getElementById('goal-water-input') as HTMLInputElement | null;

  const cal = calInput ? parseFloat(calInput.value) : 2100;
  const pro = proInput ? parseFloat(proInput.value) : 145;
  const carb = carbInput ? parseFloat(carbInput.value) : 220;
  const fat = fatInput ? parseFloat(fatInput.value) : 70;
  const water = waterInput ? parseFloat(waterInput.value) : 2000;

  store.updateNutritionGoals({
    calorieTarget: Math.max(500, Math.min(10000, Math.round(cal))),
    proteinTarget: Math.max(0, Math.round(pro)),
    carbsTarget: Math.max(0, Math.round(carb)),
    fatTarget: Math.max(0, Math.round(fat)),
    waterTarget: Math.max(500, Math.min(10000, Math.round(water)))
  });

  store.goBackFromProfileSubpage();
};

window.confirmResetNutritionGoals = () => {
  store.openProfileConfirmModal({
    title: tr("Reset Nutrition Targets?"),
    message: tr("This will reset your daily nutrition targets to default standard values (2,100 kcal, 145g protein, 220g carbs, 70g fat, 2,000ml water)."),
    confirmLabel: tr("Reset Defaults"),
    confirmColorClass: 'bg-primary text-white',
    onConfirm: () => {
      store.updateNutritionGoals({
        calorieTarget: 2100,
        proteinTarget: 145,
        carbsTarget: 220,
        fatTarget: 70,
        waterTarget: 2000
      });
      store.closeProfileConfirmModal();
    }
  });
};

// --- Activity Level ---
let pendingActivityLevel: ActivityLevel | null = null;
let pendingSuggestedTdee: number | null = null;
let keepCurrentTarget = false;

window.selectActivityTier = (level: ActivityLevel, suggestedTdee: number | null) => {
  pendingActivityLevel = level;
  pendingSuggestedTdee = suggestedTdee;
  keepCurrentTarget = false;

  document.querySelectorAll<HTMLElement>('[id^="activity-card-"]').forEach(card => {
    card.setAttribute('aria-pressed', 'false');
    const marker = card.querySelector<HTMLElement>('.material-symbols-outlined');
    if (marker) {
      marker.textContent = 'radio_button_unchecked';
      marker.parentElement?.classList.remove('bg-primary', 'text-white');
      marker.parentElement?.classList.add('bg-surface-container-low', 'dark:bg-dark-surface-card-high', 'text-on-surface-variant');
    }
    card.classList.remove('bg-primary/5', 'dark:bg-primary/10', 'border-primary', 'ring-1', 'ring-primary/40', 'shadow-ambient');
    card.classList.add('bg-surface-container-lowest', 'dark:bg-dark-surface-card', 'border-outline-variant/30');
  });
  const selectedEl = document.getElementById(`activity-card-${level}`);
  if (selectedEl) {
    selectedEl.setAttribute('aria-pressed', 'true');
    const marker = selectedEl.querySelector<HTMLElement>('.material-symbols-outlined');
    if (marker) {
      marker.textContent = 'check';
      marker.parentElement?.classList.remove('bg-surface-container-low', 'dark:bg-dark-surface-card-high', 'text-on-surface-variant');
      marker.parentElement?.classList.add('bg-primary', 'text-white');
    }
    selectedEl.classList.remove('bg-surface-container-lowest', 'dark:bg-dark-surface-card', 'border-outline-variant/30');
    selectedEl.classList.add('bg-primary/5', 'dark:bg-primary/10', 'border-primary', 'ring-1', 'ring-primary/40', 'shadow-ambient');
  }

  const suggestionCard = document.getElementById('activity-suggestion-card');
  const suggestionText = document.getElementById('activity-suggestion-text');
  if (suggestedTdee === null || !Number.isFinite(suggestedTdee)) {
    pendingSuggestedTdee = null;
    suggestionCard?.classList.add('hidden');
    return;
  }
  if (suggestionCard && suggestionText) {
    const currentCal = store.getState().calorieTarget;
    suggestionText.innerHTML = `${trHtml("Your current daily target is")} <strong>${currentCal} ${trHtml("kcal")}</strong>${trHtml(". Based on")} ${trHtml(ACTIVITY_MULTIPLIERS[level].label)} ${trHtml("activity, your suggested target is")} <strong>${suggestedTdee} ${trHtml("kcal")}</strong>${trHtml(". Would you like to recalibrate?")}`;
    suggestionCard.classList.remove('hidden');
  }
};

window.dismissActivitySuggestion = () => {
  keepCurrentTarget = true;
  const suggestionCard = document.getElementById('activity-suggestion-card');
  if (suggestionCard) suggestionCard.classList.add('hidden');
};

window.applySuggestedCalorieTarget = () => {
  if (pendingActivityLevel && pendingSuggestedTdee !== null) {
    const update = store.recalculateNutritionTargets(pendingActivityLevel);
    if (update.status === 'missing_profile' || update.status === 'plan_does_not_fit') {
      alert(tr('This calorie target cannot fit your program. Review your metrics or choose a different target.'));
      return;
    }
    // The store notification renders the saved tier; retain the visible unsaved selection until Confirm.
    window.selectActivityTier(pendingActivityLevel, pendingSuggestedTdee);
  }
  const suggestionCard = document.getElementById('activity-suggestion-card');
  if (suggestionCard) suggestionCard.classList.add('hidden');
};

window.saveActivityLevel = () => {
  const levelToSave = pendingActivityLevel || store.getState().userProfile.activityLevel || 'moderate';
  // Only a tier the user tapped updates the target, and not after "Keep Current".
  const recalculate = pendingActivityLevel !== null && !keepCurrentTarget;
  store.setActivityLevel(levelToSave);
  pendingActivityLevel = null;
  pendingSuggestedTdee = null;
  const update = recalculate ? store.recalculateNutritionTargets() : null;
  store.goBackFromProfileSubpage();
  announceTargetUpdate(update);
};

// --- Weight History & Weight Entry Modal ---
window.toggleWeightDisplayUnit = (unit: WeightUnit) => {
  store.updateUserPreferences({ weightUnit: unit });
};

window.openWeightModal = (entryId?: string) => {
  const entry = entryId ? store.getState().weightHistory.find(w => w.id === entryId) : null;
  store.openWeightModal(entry);
};

window.closeWeightModal = () => {
  store.closeWeightModal();
};

window.editWeightEntry = (id: string) => {
  window.openWeightModal(id);
};

window.setWeightModalUnit = (unit: WeightUnit) => {
  const inputEl = document.getElementById('weight-input-value') as HTMLInputElement | null;
  const unitInput = document.getElementById('weight-input-unit') as HTMLInputElement | null;
  const kgBtn = document.getElementById('weight-unit-kg-btn');
  const lbBtn = document.getElementById('weight-unit-lb-btn');

  const currentUnit = (unitInput?.value as WeightUnit) || 'kg';
  if (currentUnit !== unit && inputEl && inputEl.value) {
    const currentVal = parseFloat(inputEl.value);
    if (!isNaN(currentVal) && currentVal > 0) {
      if (unit === 'lb') {
        inputEl.value = String(kgToLb(currentVal));
      } else {
        inputEl.value = String(lbToKg(currentVal));
      }
    }
  }

  if (unitInput) unitInput.value = unit;
  if (kgBtn && lbBtn) {
    kgBtn.className = weightUnitClass(unit === 'kg');
    lbBtn.className = weightUnitClass(unit === 'lb');
  }
};

window.submitWeightEntry = () => {
  const idInput = document.getElementById('weight-entry-id') as HTMLInputElement | null;
  const weightInput = document.getElementById('weight-input-value') as HTMLInputElement | null;
  const unitInput = document.getElementById('weight-input-unit') as HTMLInputElement | null;
  const dateInput = document.getElementById('weight-input-date') as HTMLInputElement | null;
  const timeInput = document.getElementById('weight-input-time') as HTMLInputElement | null;
  const noteInput = document.getElementById('weight-input-note') as HTMLInputElement | null;

  const rawWeight = weightInput ? parseFloat(weightInput.value) : NaN;
  if (isNaN(rawWeight) || rawWeight <= 0) {
    return;
  }

  const unit = (unitInput?.value as WeightUnit) || store.getState().userPreferences.weightUnit || 'kg';
  const date = dateInput?.value || new Date().toISOString().split('T')[0];
  const time = timeInput?.value || '08:00';
  const note = noteInput?.value.trim() || undefined;
  const editId = idInput?.value || '';

  if (editId) {
    store.updateWeightEntry(editId, rawWeight, unit, date, time, note);
  } else {
    store.addWeightEntry(rawWeight, unit, date, time, note);
  }

  store.closeWeightModal();
};

window.confirmDeleteWeightEntry = (id: string) => {
  store.openProfileConfirmModal({
    title: tr("Delete Weight Record?"),
    message: tr("Are you sure you want to permanently delete this recorded body weight entry?"),
    confirmLabel: tr("Delete Entry"),
    confirmColorClass: 'bg-error text-white',
    onConfirm: () => {
      store.deleteWeightEntry(id);
      store.closeProfileConfirmModal();
    }
  });
};

// --- Eating Schedule ---
window.toggleEatingWindowEnabled = () => {
  const current = store.getState().eatingSchedule?.enabled || false;
  store.updateEatingSchedule({ enabled: !current });
};

window.toggleEatingDay = (dayId: number) => {
  const currentDays = [...(store.getState().eatingSchedule?.daysOfWeek || [1, 2, 3, 4, 5, 6, 7])];
  const idx = currentDays.indexOf(dayId);
  if (idx >= 0) {
    if (currentDays.length > 1) {
      currentDays.splice(idx, 1);
    }
  } else {
    currentDays.push(dayId);
    currentDays.sort((a, b) => a - b);
  }
  store.updateEatingSchedule({ daysOfWeek: currentDays });
};

window.toggleEatingReminders = () => {
  const current = store.getState().eatingSchedule?.remindersEnabled || false;
  store.updateEatingSchedule({ remindersEnabled: !current });
};

window.submitEatingSchedule = () => {
  const startInput = document.getElementById('schedule-start-time') as HTMLInputElement | null;
  const endInput = document.getElementById('schedule-end-time') as HTMLInputElement | null;

  const startTime = startInput?.value || '12:00';
  const endTime = endInput?.value || '20:00';

  store.updateEatingSchedule({ startTime, endTime });
  store.goBackFromProfileSubpage();
};

// --- App Settings ---
window.setAppTheme = (theme: ThemePreference) => {
  store.setThemePreference(theme);
};

window.setAppLook = look => { store.updateUserPreferences({ look }); };

window.setAppWeightUnit = (unit: WeightUnit) => {
  store.updateUserPreferences({ weightUnit: unit });
};

window.setAppMassUnit = (unit: 'g' | 'oz') => {
  store.updateUserPreferences({ preferredMassUnit: unit });
};

window.setAppVolumeUnit = (unit: 'ml' | 'cup') => {
  store.updateUserPreferences({ preferredVolumeUnit: unit });
};

window.setAppWeekStart = (start: WeekStart) => {
  store.updateUserPreferences({ weekStart: start });
};

window.setAppLanguage = (lang: string) => {
  store.updateUserPreferences({ language: lang });
};

window.toggleAppReduceMotion = () => {
  const cur = store.getState().userPreferences?.reduceMotion || false;
  store.updateUserPreferences({ reduceMotion: !cur });
};

window.toggleAppHapticFeedback = () => {
  const cur = store.getState().userPreferences?.hapticFeedback ?? true;
  store.updateUserPreferences({ hapticFeedback: !cur });
};

window.toggleOnDeviceFoodRecognition = () => {
  const cur = store.getState().userPreferences?.onDeviceFoodRecognition ?? true;
  if (cur) foodEmbedder.turnOff();
  store.updateUserPreferences({ onDeviceFoodRecognition: !cur });
};

window.toggleDetailedMode = toggleDetailedMode;

window.toggleMealCheckInPrompts = () => {
  store.updateUserPreferences({ mealCheckInPrompts: !store.getState().userPreferences.mealCheckInPrompts });
};
window.saveMealCheckIn = (mealId: string, field: 'fullness' | 'energy', value: number, fromHome: boolean) => {
  store.saveMealCheckIn(mealId, field === 'fullness' ? { fullness: value as FullnessLevel } : { energy: value as EnergyLevel }, fromHome);
};
window.clearMealCheckIn = (mealId: string) => { store.clearMealCheckIn(mealId); };
window.dismissMealCheckIn = (mealId: string) => { store.dismissCheckIn(mealId); };

window.confirmResetPreferences = () => {
  store.openProfileConfirmModal({
    title: tr("Reset Preferences?"),
    message: tr("This will reset your theme, unit preferences, and accessibility settings back to their default values."),
    confirmLabel: tr("Reset Preferences"),
    confirmColorClass: 'bg-error text-white',
    onConfirm: () => {
      store.updateUserPreferences(resetPreferences());
      store.closeProfileConfirmModal();
    }
  });
};

// --- Feedback ---
window.saveFeedbackDraft = () => {
  const catInput = document.getElementById('feedback-category-input') as HTMLSelectElement | null;
  const subInput = document.getElementById('feedback-subject-input') as HTMLInputElement | null;
  const descInput = document.getElementById('feedback-description-input') as HTMLTextAreaElement | null;
  const emailInput = document.getElementById('feedback-email-input') as HTMLInputElement | null;
  const diagInput = document.getElementById('feedback-diagnostics-input') as HTMLInputElement | null;

  const draft = {
    category: catInput?.value || tr("Bug Report"),
    subject: subInput?.value || '',
    description: descInput?.value || '',
    email: emailInput?.value || '',
    diagnostics: diagInput?.value === 'true'
  };

  try {
    privateStorage.setItem('nutriai_feedback_draft', JSON.stringify(draft));
  } catch {}
};

window.toggleFeedbackDiagnostics = () => {
  const diagInput = document.getElementById('feedback-diagnostics-input') as HTMLInputElement | null;
  const isEnabled = diagInput?.value === 'true';
  if (diagInput) diagInput.value = isEnabled ? 'false' : 'true';
  window.saveFeedbackDraft();
  renderApp();
};

window.copyFeedbackText = async () => {
  window.saveFeedbackDraft();
  const sub = (document.getElementById('feedback-subject-input') as HTMLInputElement | null)?.value || tr("Feedback");
  const cat = (document.getElementById('feedback-category-input') as HTMLSelectElement | null)?.value || tr("General");
  const desc = (document.getElementById('feedback-description-input') as HTMLTextAreaElement | null)?.value || '';
  const email = (document.getElementById('feedback-email-input') as HTMLInputElement | null)?.value || tr("Not provided");
  const diagInput = document.getElementById('feedback-diagnostics-input') as HTMLInputElement | null;

  const textToCopy = tr("[NutriAI v{0} Feedback] Category: {1} Subject: {2} Details: {3} Contact: {4}{5}", APP_METADATA.version, cat, sub, desc, email, diagInput?.value === 'true' ? tr("Platform: {0}", navigator.userAgent) : '');

  try {
    await navigator.clipboard.writeText(textToCopy);
    alert(tr("Feedback text copied to clipboard! You can paste it into an email or support message."));
  } catch {
    alert(tr("Please copy your message directly from the form."));
  }
};

window.clearFeedbackDraft = () => {
  try {
    privateStorage.removeItem('nutriai_feedback_draft');
  } catch {}
  // Typing saves the draft without drawing the page again, so an empty page can look the same as the last one drawn: empty the fields here.
  const category = document.getElementById('feedback-category-input') as HTMLSelectElement | null;
  if (category) category.selectedIndex = 0;
  for (const id of ['feedback-subject-input', 'feedback-description-input', 'feedback-email-input']) {
    const field = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | null;
    if (field) field.value = '';
  }
  renderApp();
};

// --- Help Center ---
window.filterFaqList = (query: string) => {
  const q = (query || '').trim().toLowerCase();
  HELP_CENTER_FAQS.forEach(faq => {
    const el = document.getElementById(`faq-item-${faq.id}`) as HTMLDetailsElement | null;
    if (!el) return;
    const matches = !q || faq.question.toLowerCase().includes(q) || faq.answer.toLowerCase().includes(q) || faq.category.toLowerCase().includes(q);
    if (matches) {
      el.style.display = '';
      if (q) el.open = true;
    } else {
      el.style.display = 'none';
    }
  });
};

// --- Marketing Consent ---
window.toggleMarketingConsent = () => {
  const cur = store.getState().userPreferences?.marketingConsent || false;
  store.updateUserPreferences({
    marketingConsent: !cur,
    marketingConsentUpdatedAt: new Date().toISOString()
  });
};

// --- Data & Privacy / Export / Granular Deletions ---
window.exportAppData = () => {
  const full = document.getElementById('backup-full-photos') as HTMLInputElement | null;
  void downloadEncryptedBackup(full?.checked === true).catch(() => alert(tr("Backup failed. Please retry saving before exporting.")));
};

window.confirmDeleteFoodHistory = () => {
  const count = store.getState().meals.length;
  store.openProfileConfirmModal({
    title: tr("Delete Food & Diary History?"),
    message: tr("Are you sure you want to permanently delete all {0} food diary entries? Your profile, goals, and weight records will NOT be deleted.", count),
    confirmLabel: tr("Delete Food History"),
    confirmColorClass: 'bg-error text-white',
    onConfirm: () => {
      store.deleteSelectedLocalData('meals');
      store.closeProfileConfirmModal();
    }
  });
};

window.confirmDeleteWorkoutHistory = () => {
  const count = store.getState().workoutHistory.length;
  store.openProfileConfirmModal({
    title: tr("Delete Workout History?"),
    message: tr("Are you sure you want to delete all {0} finished workouts and personal records? Your nutrition and weight data will remain intact.", count),
    confirmLabel: tr("Delete Workouts"),
    confirmColorClass: 'bg-error text-white',
    onConfirm: () => {
      store.deleteSelectedLocalData('workouts');
      store.closeProfileConfirmModal();
    }
  });
};

window.confirmDeleteWeightHistory = () => {
  const count = store.getState().weightHistory.length;
  store.openProfileConfirmModal({
    title: tr("Delete Weight History?"),
    message: tr("Are you sure you want to delete all {0} weight measurements?", count),
    confirmLabel: tr("Delete Weight History"),
    confirmColorClass: 'bg-error text-white',
    onConfirm: () => {
      store.deleteSelectedLocalData('weights');
      store.closeProfileConfirmModal();
    }
  });
};

window.confirmDeleteAllLocalData = () => {
  store.openProfileConfirmModal({
    title: tr("Delete All Local Data?"),
    message: tr("This will completely reset NutriAI on this device. All logged meals, workouts, custom foods, weight entries, and preferences will be permanently wiped. Type DELETE to confirm.")
      + (isBillingAvailable() ? ` ${tr('Your account for AI credits is not deleted. You can delete it in Profile, under AI credits.')}` : ''),
    confirmLabel: tr("Delete Everything"),
    confirmColorClass: 'bg-error text-white',
    requireTypingText: 'DELETE',
    onConfirm: () => {
      forgetCredits();
      store.deleteSelectedLocalData('all');
      store.closeProfileConfirmModal();
    }
  });
};

window.closeProfileConfirmModal = () => {
  store.closeProfileConfirmModal();
};

window.cancelProfileConfirmModal = () => {
  const modal = store.getState().profileConfirmModal;
  if (modal?.onCancel) modal.onCancel();
  else store.closeProfileConfirmModal();
};

window.executeProfileConfirmModalAction = () => {
  const modal = store.getState().profileConfirmModal;
  if (modal && modal.onConfirm) {
    modal.onConfirm();
  }
};

// ==========================================
// FIRST-LAUNCH ONBOARDING & PROFILE PHOTO
// ==========================================
bindOnboardingHandlers();
bindQuickLogFeedback();
bindPhasicToolHandlers();
bindFoodScanHandlers();
bindExerciseCatalogHandlers();
bindAICreditsHandlers(() => { if (isVaultUnlocked() && store) renderApp(); });

window.handleProfilePhotoSelected = async (input: HTMLInputElement) => {
  const file = input.files?.[0];
  if (!file) return;
  const validation = validateProfileImage(file);
  const errorEl = document.getElementById('profile-photo-error');
  if (!validation.valid) { if (errorEl) errorEl.textContent = validation.error || tr("Invalid image."); input.value = ''; return; }
  try {
    const blob = await resizeProfileImage(file);
    const ref = await saveProfileImage(blob);
    const url = URL.createObjectURL(blob);
    store.setProfileImageUrl(url);
    if (store.getState().currentScreen === 'onboarding') store.updateOnboardingDraft({ profileImageRef: ref });
  } catch {
    if (errorEl) errorEl.textContent = tr("The photo could not be saved on this device.");
  } finally {
    input.value = '';
  }
};

window.removeProfilePhoto = async () => {
  await deleteProfileImage();
  store.setProfileImageUrl(null);
  if (store.getState().currentScreen === 'onboarding') store.updateOnboardingDraft({ profileImageRef: null });
};

window.restartGoalSetup = () => store.restartGoalSetup();
bindMealPrep();
bindFillMyDay();
bindSharedTable();
bindFoodPicker();
bindDishVariant();
bindTypeMeal();
bindRepeatMeal();
bindMealPhotos();

// ==========================================
// HARDWARE BACK BUTTON & KEYBOARD ESCAPE
// ==========================================
function goBackFromScreen(): boolean {
  const state = store.getState();
  if (state.currentScreen === 'workoutDetail') { store.closeWorkoutDetail(); return true; }
  if (state.currentScreen === 'personalRecordDetail') { store.closePersonalRecordDetail(); return true; }
  if (state.currentScreen === 'fitness') {
    if (state.fitnessSubView === 'setup') store.cancelWorkoutSetup();
    else if (state.fitnessSubView === 'active') store.cancelActiveWorkout();
    else if (state.fitnessSubView === 'summary') return true; // Keep the unsaved summary until Save/Discard is chosen.
    else store.setScreen('dashboard');
    return true;
  }
  if (state.currentScreen === 'dishVariant') { store.closeDishVariant(); return true; }
  if (['foodSearch', 'quickLog', 'mealPrep', 'sharedTable', 'scanner', 'foodResult', 'typeMeal'].includes(state.currentScreen)) {
    store.setScreen(store.getFoodReturnScreen()); return true;
  }
  return false;
}

window.goBackFromScreen = () => {
  goBackFromScreen();
};

window.addEventListener('keydown', (e) => {
  if (!isVaultUnlocked()) return;
  if (e.key === 'Escape') {
    if (screenTransitions.closeDialog()) { e.preventDefault(); return; }
    const state = store.getState();
    if (state.profileConfirmModal) {
      store.closeProfileConfirmModal();
    } else if (state.currentScreen === 'onboarding') {
      e.preventDefault();
      window.onboardingBack();
    } else if (state.weightModalOpen) {
      store.closeWeightModal();
    } else if (state.currentScreen === 'profile' && state.profileSubpage) {
      closeProfileSubpage();
    } else if (state.customFoodShowDiscardConfirm) {
      store.cancelDiscardCustomFood();
    } else if (state.isCustomFoodModalOpen) {
      if (state.customFoodStep > 1) {
        store.previousCustomFoodStep();
      } else {
        store.closeCreateCustomFoodModal();
      }
    } else if (state.isSetPortionOpen) {
      store.closeSetPortion();
    } else if (state.activeNutrientModalSource) {
      store.closeNutrientModal();
    } else if (state.selectedMealDetailId) {
      store.closeMealDetail();
    } else if (state.quickAddOpen) {
      store.closeQuickAdd();
    } else if (state.diaryCalendarOpen) {
      store.closeDiaryCalendar();
    } else if (state.deleteConfirmationWorkoutId) {
      store.closeDeleteModal();
    } else if (goBackFromScreen()) {
      e.preventDefault();
    }
  }
});

document.addEventListener('backbutton', (e) => {
  if (!isVaultUnlocked()) return;
  if (screenTransitions.closeDialog()) { e.preventDefault(); return; }
  const state = store.getState();
  if (state.profileConfirmModal) {
    e.preventDefault();
    store.closeProfileConfirmModal();
    return;
  }
  if (state.currentScreen === 'onboarding') {
    e.preventDefault();
    window.onboardingBack();
    return;
  }
  if (state.weightModalOpen) {
    e.preventDefault();
    store.closeWeightModal();
    return;
  }
  if (state.currentScreen === 'profile' && state.profileSubpage) {
    e.preventDefault();
    closeProfileSubpage();
    return;
  }
  if (state.diaryCalendarOpen) {
    e.preventDefault();
    store.closeDiaryCalendar();
    return;
  }
  if (state.customFoodShowDiscardConfirm) {
    e.preventDefault();
    store.cancelDiscardCustomFood();
    return;
  }
  if (state.isCustomFoodModalOpen) {
    e.preventDefault();
    if (state.customFoodStep > 1) {
      store.previousCustomFoodStep();
    } else {
      store.closeCreateCustomFoodModal();
    }
    return;
  }
  if (state.isSetPortionOpen) {
    e.preventDefault();
    store.closeSetPortion();
    return;
  }
  if (state.activeNutrientModalSource) {
    e.preventDefault();
    store.closeNutrientModal();
    return;
  }
  if (state.selectedMealDetailId) {
    e.preventDefault();
    store.closeMealDetail();
    return;
  }
  if (state.quickAddOpen) {
    e.preventDefault();
    store.closeQuickAdd();
    return;
  }
  if (state.deleteConfirmationWorkoutId) {
    e.preventDefault();
    store.closeDeleteModal();
    return;
  }
  if (goBackFromScreen()) e.preventDefault();
});

const screenTransitions = new ScreenTransitions();
initPlateMotion();

function renderApp() {
  const app = document.getElementById('app');
  if (!app) return;

  syncFoodScanLifecycle();
  const state = store.getState();
  const { currentScreen, fitnessSubView } = state;
  syncAICredits(currentScreen === 'profile' && state.profileSubpage === 'ai_credits' && isBillingAvailable());
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', browserBarColor(state.theme === 'dark'));

  let screenHtml = '';
  switch (currentScreen) {
    case 'onboarding':
      screenHtml = renderOnboardingScreen();
      break;
    case 'dashboard':
      screenHtml = renderDashboardScreen();
      break;
    case 'scanner':
      screenHtml = renderScannerScreen();
      break;
    case 'foodResult':
      screenHtml = renderFoodResultScreen();
      break;
    case 'diary':
      screenHtml = renderDiaryScreen();
      break;
    case 'coach':
      screenHtml = renderAICoachScreen();
      break;
    case 'fitness':
      screenHtml = renderFitnessScreen();
      break;
    case 'profile': {
      const subpage = store.getState().profileSubpage;
      if (!subpage) {
        screenHtml = renderProfileScreen();
      } else {
        switch (subpage) {
          case 'personal_info':
            screenHtml = renderPersonalInformationScreen();
            break;
          case 'weight_goal':
            screenHtml = renderWeightGoalScreen();
            break;
          case 'nutrition_goals':
            screenHtml = renderNutritionGoalsScreen();
            break;
          case 'activity_level':
            screenHtml = renderActivityLevelScreen();
            break;
          case 'weight_history':
            screenHtml = renderWeightHistoryScreen();
            break;
          case 'eating_schedule':
            screenHtml = renderEatingScheduleScreen();
            break;
          case 'health_connections':
            screenHtml = renderHealthConnectionsScreen();
            break;
          case 'app_settings':
            screenHtml = renderAppSettingsScreen();
            break;
          case 'whats_new':
            screenHtml = renderWhatsNewScreen();
            break;
          case 'feedback':
            screenHtml = renderFeedbackScreen(activeFeedbackCategory);
            break;
          case 'help_center':
            screenHtml = renderHelpCenterScreen();
            break;
          case 'terms_of_use':
            screenHtml = renderLegalDocumentScreen('terms_of_use');
            break;
          case 'privacy_policy':
            screenHtml = renderLegalDocumentScreen('privacy_policy');
            break;
          case 'marketing_consent':
            screenHtml = renderMarketingConsentScreen();
            break;
          case 'health_disclaimer':
            screenHtml = renderLegalDocumentScreen('health_disclaimer');
            break;
          case 'data_privacy':
            screenHtml = renderDataPrivacyScreen();
            break;
          case 'ai_credits':
            screenHtml = renderAICreditsScreen();
            break;
          default:
            screenHtml = renderProfileScreen();
        }
        screenHtml = `<div class="profile-subpage">${screenHtml}</div>`;
      }
      break;
    }
    case 'workoutDetail':
      screenHtml = renderWorkoutDetailScreen();
      break;
    case 'personalRecordDetail':
      screenHtml = renderPersonalRecordDetailScreen();
      break;
    case 'insights':
      screenHtml = renderInsightsScreen();
      break;
    case 'foodSearch':
      screenHtml = renderFoodSearchScreen();
      break;
    case 'quickLog':
      screenHtml = renderQuickLogScreen();
      break;
    case 'mealPrep':
      screenHtml = renderMealPrepScreen();
      break;
    case 'sharedTable':
      screenHtml = renderSharedTableScreen();
      break;
    case 'dishVariant':
      screenHtml = renderDishVariantScreen();
      break;
    case 'typeMeal':
      screenHtml = renderTypeMealScreen();
      break;
    default:
      screenHtml = renderDashboardScreen();
  }

  if (isPlateLook()) screenHtml = screenHtml.replace(/>\s*arrow_back\s*</, '>arrow_back_ios_new<');

  // Active workout session, detail, and search screens hide bottom navigation to maximize focus.
  // Profile main screen shows Bottom Nav, but all profile subpages hide Bottom Nav.
  const isWorkoutActive = currentScreen === 'fitness' && fitnessSubView === 'active';
  const isProfileSubpage = currentScreen === 'profile' && !!store.getState().profileSubpage;
  const showBottomNav = !isWorkoutActive && !isProfileSubpage && (['dashboard', 'diary', 'insights', 'coach', 'profile'].includes(currentScreen)
    || (isPlateLook() && (currentScreen === 'mealPrep' || (currentScreen === 'fitness' && fitnessSubView === 'home'))));

  screenTransitions.render(app, state, screenHtml, showBottomNav ? renderBottomNav() : '', `
    ${renderFoodScanActivity()}
    ${renderQuickAddBottomSheet()}
    ${renderFillMyDaySheet()}
    ${renderRepeatMealSheet()}
    ${renderDashboardWidgetDrawer()}
    ${renderWeeklyProgramEditorModal()}
    ${renderPlannerDateDetailModal()}
    ${renderTrainingPlaceModal()}
    ${renderMealDetailModal()}
    ${renderMealPrepBatchModal()}
    ${renderMealPrepLogSheet()}
    ${renderSharedDishSheet()}
    ${renderSetPortionModal()}
    ${renderCustomFoodModal()}
    ${renderDiaryCalendarModal()}
    ${renderWeightEntryModal()}
    ${renderNutrientDetailModal()}
    ${renderRestTimerDialog()}
    ${renderDeleteWorkoutModal()}
    ${renderMealPhotoViewer()}
    ${renderFoodInfoDialog(state.foodInfo)}
    ${renderProfileConfirmationModal()}
    ${renderUnfinishedWorkoutDialog()}
    ${renderSharedTableToast()}
  `);
  syncPlateMotion(app, state);
  hydrateMealPhotos();

  if (currentScreen === 'onboarding') refreshOnboardingFeedback();
  if (currentScreen === 'quickLog') refreshQuickLogFeedback();
  if (currentScreen === 'diary') refreshDiaryViewport();
  refreshPhasicToolFeedback();
  refreshFoodScanFeedback();
  refreshFoodScanActivity();
  refreshAICredits();

  if (currentScreen === 'coach') {
    const container = document.getElementById('chat-messages-container');
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }
}

initializeStreamlitFoodAnalysis();
// Nothing is downloaded or started until a scan asks for a fingerprint.
const foodEmbedder = createBrowserFoodEmbedder();
registerFoodEmbedder(foodEmbedder);
document.addEventListener('nutriai:food-backend-change', () => {
  if (isVaultUnlocked() && store) store.updateFoodScan({ consent: false, error: null });
});
// The owner has switched credits off while somebody looked at them.
document.addEventListener('nutriai:billing-change', () => {
  if (isVaultUnlocked() && store?.getState().profileSubpage === 'ai_credits' && !isBillingAvailable()) store.goBackFromProfileSubpage();
});
document.addEventListener('nutriai:off-library-change', () => {
  if (isVaultUnlocked() && store) store.refreshOffCopy();
});

// A workout outlives the lock: its sets, and the clock up to when the app locked, go into the vault while it is still open.
document.addEventListener('nutriai:lock-start', event => {
  if (!isVaultUnlocked()) return;
  // A weight or a number of reps that was typed, in a field that was never left.
  const field = document.activeElement;
  if (field instanceof HTMLInputElement && /^active-set-(?:weight|reps)-/.test(field.id) && field.value !== field.defaultValue) field.dispatchEvent(new Event('change'));
  store.holdWorkoutForLock((event as CustomEvent<{ at: number } | null>).detail?.at);
}, true); // Before the listeners that may draw the page again, without what was typed.
document.addEventListener('nutriai:lock-end', () => { if (isVaultUnlocked()) store.releaseWorkoutAfterLock(); });

// Initialize health/profile state only after the local vault is unlocked.
void startPrivateApp(() => {
  initializeStore();
  activatePhasicTools();
  activateFoodScanner();
  store.subscribe(renderApp);
  store.subscribeWorkoutTimer(updateRestTimerDisplay);
  store.subscribeFoodSearch(updateFoodSearchContent);
  store.subscribeFoodPicker(paintFoodPicker);
  renderApp();
  store.startPhotoMaintenance();
}, () => { syncAICredits(false); deactivateFoodScanner(); foodEmbedder.release(); deactivatePhasicTools(); screenTransitions.reset(); resetSpecialProgramToolCallbacks(); disposeStore(); });
