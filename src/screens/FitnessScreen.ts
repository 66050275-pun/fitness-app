import { formatDisplayNumber } from '../utils/safeNumbers.ts';
import { translatedMuscles, exerciseLabel, workoutTitleLabel } from '../i18n/fitnessLabels.ts';
import { tr, trHtml, getLocale } from '../i18n/index.ts';
import { renderTimedSetControls } from '../components/Fitness/TimedSetControls.ts';
import { renderWorkoutMuscleMap } from '../components/Fitness/WorkoutMuscleMap';
import { renderExerciseIllustration } from '../components/Fitness/ExerciseIllustration';
import { store } from '../store/appState';
import { WORKOUT_PRESETS } from '../data/workoutPresets';
import { renderPlateActiveWorkout, renderPlateFitnessHome } from '../components/Plate/plateFitness.ts';
import { isPlateLook } from '../utils/look.ts';
import { tracksWeight } from '../data/exerciseCatalog.ts';
import { renderExerciseCatalog } from '../components/Fitness/ExerciseCatalog.ts';
import { activeTrainingPlace } from '../services/trainingPlaces.ts';
import { canDoAt, findDraftSwap } from '../utils/trainingRecommendation.ts';
import type { WorkoutPreset, WorkoutExercise, ActiveWorkoutSessionState, WorkoutHistoryEntry, AppState, TrainingPlace } from '../types/index.ts';
import { htmlJsArg, escapeHtml } from '../utils/sanitize';
import { renderAppHeader } from '../components/Navigation/AppHeader';
import { renderMonthlyFitnessCalendar } from '../components/Fitness/MonthlyFitnessCalendar';
import { renderTodaysWorkoutCard } from '../components/Fitness/TodaysWorkoutCard';
import { renderTrainingPlaceBar } from '../components/Fitness/TrainingPlaceBar.ts';
import { renderPlaceRecommendationCard } from '../components/Fitness/PlaceRecommendationCard.ts';
import { renderWorkoutAssistantMount, renderWorkoutProgressionHint } from '../components/Fitness/WorkoutAssistantTip';

export function renderFitnessScreen(passedState?: AppState): string {
  const state = passedState || store.getState();
  const { fitnessSubView } = state;

  switch (fitnessSubView) {
    case 'setup':
      return renderWorkoutSetupView(state);
    case 'active':
      return renderActiveWorkoutView(state.activeWorkout);
    case 'summary':
      return renderWorkoutSummaryView(state.lastWorkoutSummary);
    case 'home':
    default:
      return renderWorkoutHomeView(state);
  }
}

// ==========================================
// 1. WORKOUT HOME VIEW
// ==========================================
function renderWorkoutHomeView(state: AppState): string {
  if (isPlateLook()) return renderPlateFitnessHome(state);
  const history = state.workoutHistory;
  const prs = store.calculatePersonalRecords();
  const place = activeTrainingPlace(state);
  return `
    <div class="flex flex-col min-h-screen pb-28 bg-surface dark:bg-dark-surface transition-colors">
      
      ${renderAppHeader({
        state,
        subtitleType: 'default',
        showQuickAdd: false,
      })}

      <!-- Main Canvas -->
      <main class="px-screen-gutter flex flex-col gap-4 pt-3">
        
        <!-- Segmented Control: Nutrition vs Fitness -->
        <div class="glass-panel w-full bg-surface-container-low dark:bg-dark-surface-card p-1 rounded-2xl flex items-center border border-outline-variant/30 shadow-sm" role="group" aria-label="${trHtml('App sections')}">
          <button type="button" aria-pressed="false" onclick="window.navigateApp('dashboard')" class="min-h-12 flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-ui-muted hover:text-primary font-heading text-sm font-medium transition-all">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true">restaurant</span>
            <span>${trHtml("Nutrition")}</span>
          </button>
          <button type="button" aria-pressed="true" class="min-h-12 flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-surface-container-lowest dark:bg-dark-surface-card-high text-primary dark:text-primary-container shadow-sm font-heading text-sm font-bold transition-all">
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true" style="font-variation-settings: 'FILL' 1;">fitness_center</span>
            <span>${trHtml("Fitness")}</span>
          </button>
        </div>

        <!-- Fitness Planner Sub-Mode Switcher -->
        <div class="glass-panel w-full bg-surface-container-low dark:bg-dark-surface-card p-1 rounded-2xl flex items-center border border-outline-variant/30 shadow-sm" role="group" aria-label="${trHtml('Fitness planning')}">
          <!-- 1. My Program (Left) -->
          <button 
            type="button" id="fitness-mode-program" aria-pressed="${state.fitnessPlannerMode === 'program'}"
            onclick="window.setFitnessPlannerMode('program')"
            class="min-h-12 min-w-0 flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl font-heading text-sm font-bold transition-all ${state.fitnessPlannerMode === 'program'
                ? 'bg-surface-container-lowest dark:bg-dark-surface-card-high text-primary dark:text-primary-container shadow-sm'
                : 'text-ui-muted hover:text-primary'}"
          >
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true" style="font-variation-settings: 'FILL' ${state.fitnessPlannerMode === 'program' ? 1 : 0};">calendar_month</span>
            <span class="break-words">${trHtml("My Program")}</span>
          </button>

          <!-- 2. Choose Workout (Right) -->
          <button 
            type="button" id="fitness-mode-workouts" aria-pressed="${state.fitnessPlannerMode !== 'program'}"
            onclick="window.setFitnessPlannerMode('workouts')"
            class="min-h-12 min-w-0 flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl font-heading text-sm font-bold transition-all ${state.fitnessPlannerMode !== 'program'
                ? 'bg-surface-container-lowest dark:bg-dark-surface-card-high text-primary dark:text-primary-container shadow-sm'
                : 'text-ui-muted hover:text-primary'}"
          >
            <span class="material-symbols-outlined text-[16px]" aria-hidden="true" style="font-variation-settings: 'FILL' ${state.fitnessPlannerMode !== 'program' ? 1 : 0};">fitness_center</span>
            <span class="break-words">${trHtml("Choose Workout")}</span>
          </button>
        </div>

        ${renderTrainingPlaceBar(state)}

        ${state.fitnessPlannerMode === 'program' ? `
          <!-- Today's Workout Hero Card -->
          ${renderTodaysWorkoutCard(state)}

          <!-- Monthly Calendar & Program Controls -->
          ${renderMonthlyFitnessCalendar(state)}
        ` : `
        ${place ? renderPlaceRecommendationCard(place, state) : ''}

        <!-- Section Title: Choose Your Workout -->
        <div class="flex items-center justify-between pt-1">
          <div>
            <h2 class="font-heading font-bold text-base text-on-surface dark:text-white">${trHtml("Choose Your Workout")}</h2>
            <p class="text-xs text-ui-muted">${trHtml("Select a training split to customize exercises")}</p>
          </div>
        </div>

        <!-- Workout Preset Cards Grid -->
        <div class="flex flex-col gap-3">
          ${WORKOUT_PRESETS.map(preset => renderPresetCard(preset, place)).join('')}
        </div>

        <!-- PRs & Personal Records Card -->
        <section class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient">
          <div class="flex items-center justify-between mb-3">
            <div class="flex items-center gap-1.5">
              <span class="material-symbols-outlined text-[18px] text-amber-500">emoji_events</span>
              <h3 class="font-heading text-xs font-bold uppercase tracking-wider text-ui-muted">${trHtml("Personal Records (PRs)")}</h3>
            </div>
            <span class="text-xs text-primary dark:text-primary-container font-semibold">${prs.length} ${trHtml("Verified")}</span>
          </div>

          ${prs.length === 0 ? `
            <div class="p-6 rounded-xl border border-dashed border-outline-variant/40 text-center flex flex-col items-center justify-center">
              <span class="material-symbols-outlined text-3xl text-ui-muted mb-1.5">military_tech</span>
              <p class="text-xs text-ui-muted font-medium leading-relaxed">
                ${trHtml("Complete weighted exercises to establish your first PR.")}
              </p>
            </div>
          ` : `
            <div class="grid grid-cols-2 gap-2.5">
              ${prs.map(pr => {
                const delta = pr.previousRecordValue ? pr.weightKg - pr.previousRecordValue : null;
                const safeName = escapeHtml(exerciseLabel(pr.exerciseName));
                return `
                  <button 
                    type="button"
                    onclick="window.openPersonalRecordDetail(${htmlJsArg(pr.id)})"
                    aria-label="${trHtml("View")} ${safeName} ${trHtml("personal record")}"
                    class="w-full text-left bg-surface-container-low dark:bg-dark-surface-card-high p-3 rounded-xl border border-outline-variant/20 hover:border-primary/40 active:scale-[0.97] transition-all min-h-[88px] flex flex-col justify-between group cursor-pointer focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    <div class="flex items-start justify-between gap-1 text-ui-muted mb-1 w-full">
                      <span class="min-w-0 text-[11px] font-bold uppercase break-words text-ui-text group-hover:text-primary transition-colors">${safeName}</span>
                      <div class="flex shrink-0 items-center text-amber-500">
                        <span class="material-symbols-outlined text-[14px]">emoji_events</span>
                        <span class="material-symbols-outlined text-[14px] text-on-surface-variant/40 group-hover:text-primary transition-colors ml-0.5">chevron_right</span>
                      </div>
                    </div>

                    <div>
                      <div class="flex flex-wrap items-baseline gap-1">
                        <span class="ui-number font-heading font-extrabold text-base text-on-surface dark:text-white leading-tight">${formatDisplayNumber(pr.weightKg)} ${trHtml("kg")}</span>
                        <span class="text-xs text-ui-muted font-semibold">${trHtml("&times;")} ${pr.reps}</span>
                      </div>
                      <span class="ui-number text-xs ${delta && delta > 0 ? 'text-primary dark:text-primary-container font-semibold' : 'text-ui-muted'} block mt-0.5">
                        ${delta && delta > 0 ? tr("+{0} kg progression", formatDisplayNumber(delta)) : tr("Est 1RM: {0} kg", formatDisplayNumber(pr.estimatedOneRepMax))}
                      </span>
                    </div>
                  </button>
                `;
              }).join('')}
            </div>
          `}
        </section>

        <!-- Workout History Section -->
        <section class="flex flex-col gap-2.5 pt-1">
          <div class="flex items-center justify-between">
            <h3 class="font-heading text-sm font-bold text-on-surface dark:text-white">${trHtml("Recent Workout History")}</h3>
            <span class="text-xs text-ui-muted">${history.length} ${trHtml("logged")}</span>
          </div>

          ${history.length === 0 ? `
            <div class="bg-surface-container-lowest dark:bg-dark-surface-card p-6 rounded-2xl border border-dashed border-outline-variant/40 text-center flex flex-col items-center">
              <div class="w-12 h-12 rounded-full bg-surface-container-low dark:bg-dark-surface-card-high flex items-center justify-center text-ui-muted mb-2">
                <span class="material-symbols-outlined text-[24px]">fitness_center</span>
              </div>
              <p class="text-xs text-ui-muted font-medium">${trHtml("No workouts logged yet.")}</p>
              <button 
                type="button"
                onclick="window.scrollTo({ top: 120, behavior: 'smooth' })"
                class="mt-3 min-h-11 px-4 rounded-xl bg-primary text-white text-xs font-bold active:scale-95 transition-all shadow-sm"
              >
                ${trHtml("Choose a Workout")}
              </button>
            </div>
          ` : `
            <div class="flex flex-col gap-2.5">
              ${history.map((item: WorkoutHistoryEntry) => {
                const dateObj = new Date(item.startedAt);
                const shortDate = dateObj.toLocaleDateString(getLocale(), { month: 'short', day: 'numeric' });
                const fullDate = dateObj.toLocaleDateString(getLocale(), { month: 'long', day: 'numeric' });
                const mins = item.durationSeconds > 0 ? Math.max(1, Math.round(item.durationSeconds / 60)) : 0;
                const isIncomplete = item.status === 'incomplete' || item.completedSetCount === 0 || !item.finishedAt;
                const safeName = escapeHtml(workoutTitleLabel(item.name));

                return `
                  <button 
                    type="button"
                    onclick="window.openWorkoutDetail(${htmlJsArg(item.id)})"
                    aria-label="${trHtml("View")} ${safeName} ${trHtml("workout from")} ${fullDate}"
                    class="w-full text-left bg-surface-container-lowest dark:bg-dark-surface-card p-3.5 rounded-2xl border border-outline-variant/30 shadow-sm hover:border-primary/40 active:scale-[0.99] transition-all flex items-center justify-between group cursor-pointer focus:outline-none focus:ring-2 focus:ring-primary min-h-[64px]"
                  >
                    <div class="flex items-center gap-3">
                      <div class="w-10 h-10 rounded-xl ${isIncomplete ? 'bg-amber-500/10 text-ui-caution' : 'bg-primary/10 text-primary dark:text-primary-container'} flex items-center justify-center shrink-0">
                        <span class="material-symbols-outlined text-[20px]">fitness_center</span>
                      </div>
                      <div>
                        <div class="flex items-center gap-1.5 flex-wrap">
                          <h4 class="font-heading font-bold text-xs text-on-surface dark:text-white group-hover:text-primary transition-colors">${safeName}</h4>
                          ${isIncomplete ? `
                            <span class="px-1.5 py-0.2 rounded text-[11px] font-extrabold uppercase bg-amber-500/15 text-ui-caution border border-amber-500/30">
                              ${trHtml("Incomplete")}
                            </span>
                          ` : ''}
                        </div>
                        <p class="text-xs text-ui-muted mt-0.5">
                          ${shortDate} &bull; ${mins > 0 ? tr("{0} min", mins) : tr("0 min")} &bull; ${item.completedSetCount} ${trHtml("sets")}
                        </p>
                      </div>
                    </div>

                    <div class="flex items-center gap-2">
                      <div class="text-right">
                        <span class="font-heading font-bold text-xs ${item.estimatedCalories ? 'text-primary dark:text-primary-container' : 'text-ui-muted'} block">
                          ${item.estimatedCalories ? tr("~{0} kcal", item.estimatedCalories) : '&mdash;'}
                        </span>
                        <span class="ui-number text-xs text-ui-muted font-medium">
                          ${item.totalVolume > 0 ? tr("{0} kg vol", formatDisplayNumber(item.totalVolume)) : '&mdash;'}
                        </span>
                      </div>
                      <span class="material-symbols-outlined text-[18px] text-on-surface-variant/50 group-hover:text-primary group-hover:translate-x-0.5 transition-all">chevron_right</span>
                    </div>
                  </button>
                `;
              }).join('')}
            </div>
          `}
        </section>
        `}
      </main>

      ${state.plannerToastMessage ? `
        <div class="planner-toast fixed left-1/2 -translate-x-1/2 z-50 bg-on-surface text-surface dark:bg-white dark:text-dark-surface px-4 py-2 rounded-full text-xs font-bold shadow-lg animate-fade-in flex items-center gap-1.5">
          <span class="material-symbols-outlined text-[16px] text-primary">check_circle</span>
          <span>${escapeHtml(state.plannerToastMessage)}</span>
        </div>
      ` : ''}
    </div>
  `;
}

function renderPresetCard(preset: WorkoutPreset, place: TrainingPlace | null): string {
  const intensityColor = 
    preset.intensity === 'Very High' 
      ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20' 
      : preset.intensity === 'High' 
        ? 'bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/20'
        : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20';

  return `
    <button type="button"
      onclick="window.selectWorkoutType(${htmlJsArg(preset.id)})"
      class="w-full text-left bg-surface-container-lowest dark:bg-dark-surface-card p-4 rounded-2xl border border-outline-variant/30 shadow-sm hover:border-primary/50 cursor-pointer active:scale-[0.99] transition-all group"
    >
      <span class="flex flex-wrap items-start justify-between gap-3">
        <span class="flex min-w-0 items-center gap-3">
          <span class="w-11 h-11 shrink-0 rounded-xl bg-gradient-to-tr from-primary to-primary-container text-white flex items-center justify-center shadow-md">
            <span class="material-symbols-outlined text-[24px]" aria-hidden="true">${preset.icon}</span>
          </span>
          <span class="min-w-0">
            <span class="block font-heading font-bold text-sm text-on-surface dark:text-white group-hover:text-primary transition-colors break-words">${trHtml(preset.title)}</span>
            <span class="block text-xs text-ui-muted break-words">${trHtml(preset.subtitle)}</span>
          </span>
        </span>
        
        <span class="px-2 py-0.5 rounded-full text-[11px] font-extrabold uppercase border ${intensityColor}">
          ${trHtml(preset.intensity)}
        </span>
      </span>

      <!-- Detail Badges -->
      <span class="flex flex-wrap items-center gap-3 mt-3 pt-3 border-t border-outline-variant/20 text-xs text-ui-muted">
        <span class="flex items-center gap-1">
          <span class="material-symbols-outlined text-[14px]" aria-hidden="true">format_list_bulleted</span>
          <span>${preset.exercises.length} ${trHtml("Exercises")}</span>
        </span>
        <span class="flex items-center gap-1">
          <span class="material-symbols-outlined text-[14px]" aria-hidden="true">timer</span>
          <span>~${preset.estimatedMinutes} ${trHtml("min")}</span>
        </span>
        <span class="flex min-w-0 items-center gap-1">
          <span class="material-symbols-outlined text-[14px]" aria-hidden="true">accessibility</span>
          <span class="break-words">${escapeHtml(translatedMuscles(preset.primaryMuscles))}</span>
        </span>
        ${place ? `<span class="flex min-w-0 items-center gap-1">
          <span class="material-symbols-outlined text-[14px]" aria-hidden="true">location_on</span>
          <span class="break-words">${trHtml('{0} of {1} exercises fit {2}', preset.exercises.filter(exercise => canDoAt(place, exercise.name)).length, preset.exercises.length, place.name)}</span>
        </span>` : ''}
      </span>
    </button>
  `;
}

// ==========================================
// 2. WORKOUT SETUP VIEW
// ==========================================
/** Shown on an exercise the active place has no equipment for, with a replacement when there is one. */
function renderMissingEquipment(draft: readonly WorkoutExercise[], index: number, place: TrainingPlace | null): string {
  if (!place || canDoAt(place, draft[index]!.name)) return '';
  const swap = findDraftSwap(draft, index, place);
  return `
              <div class="training-place-missing">
                <p><span class="material-symbols-outlined" aria-hidden="true">info</span><span>${trHtml('Needs equipment not at {0}', place.name)}</span></p>
                ${swap ? `<button type="button" id="workout-swap-${index}" class="training-place-secondary ui-secondary-button"
                  onclick="window.swapDraftExercise(${index}); document.getElementById('workout-exercise-${index}')?.focus({preventScroll:true})">
                  <span class="material-symbols-outlined" aria-hidden="true">swap_horiz</span><span>${trHtml('Swap for {0}', exerciseLabel(swap.name))}</span></button>` : ''}
              </div>
`;
}

function renderWorkoutSetupView(state: AppState): string {
  const preset = WORKOUT_PRESETS.find(p => p.id === state.selectedPresetId);
  const title = workoutTitleLabel(preset?.title ?? state.draftWorkoutTitle ?? 'Custom Routine');
  const exercises = state.draftWorkout || [];
  const place = activeTrainingPlace(state);

  return `
    <div class="flex flex-col min-h-screen pb-28 bg-surface dark:bg-dark-surface transition-colors">
      
      <!-- Top App Bar -->
      <header class="sticky top-0 z-40 bg-surface/90 dark:bg-dark-surface/90 backdrop-blur-md px-screen-gutter pt-4 pb-3 flex flex-wrap gap-3 items-center justify-between border-b border-outline-variant/20">
        <div class="flex min-w-0 flex-1 items-center gap-2.5">
          <button type="button" id="workout-setup-back" onclick="window.cancelWorkoutSetup()" aria-label="${trHtml("Go Back")}" class="ui-icon-button shrink-0">
            <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
          </button>
          <div class="min-w-0 break-words">
            <h1 class="font-heading font-bold text-base text-on-surface dark:text-white leading-tight">${escapeHtml(title)}</h1>
            <p class="text-sm text-ui-muted">${trHtml("Customize sets, reps, duration and exercises")}</p>
          </div>
        </div>

        <span class="px-2.5 py-1 rounded-full bg-primary/10 text-primary dark:text-primary-container text-xs font-bold">
          ${exercises.length} ${trHtml("Exercises")}
        </span>
      </header>

      <!-- Main Canvas -->
      <main class="px-screen-gutter flex flex-col gap-3.5 pt-3">
        
        <!-- Information Banner -->
        <div class="glass-panel p-3 rounded-xl bg-surface-container-low dark:bg-dark-surface-card border border-outline-variant/30 flex items-center gap-2.5 text-xs text-ui-muted">
          <span class="material-symbols-outlined text-primary text-[18px]">info</span>
          <span>${trHtml("Adjust sets, reps or hold duration before starting.")}</span>
        </div>

        ${renderWorkoutMuscleMap(exercises)}

        <!-- Exercise Routine List -->
        <div class="flex flex-col gap-2.5">
          ${exercises.map((ex, idx) => `
            <div class="bg-surface-container-lowest dark:bg-dark-surface-card p-3.5 rounded-2xl border border-outline-variant/30 shadow-sm flex flex-col gap-3">
              
              <div class="flex items-start justify-between gap-3">
                <div class="flex min-w-0 items-center gap-2.5">
                  <span class="w-6 h-6 shrink-0 rounded-full bg-surface-container dark:bg-dark-surface-card-high text-ui-text text-xs font-bold flex items-center justify-center">
                    ${idx + 1}
                  </span>
                  <div class="min-w-0">
                    <h3 id="workout-exercise-${idx}" tabindex="-1" class="font-heading font-bold text-sm text-on-surface dark:text-white break-words">${escapeHtml(exerciseLabel(ex.name))}</h3>
                    <span class="text-xs text-ui-muted">${escapeHtml(translatedMuscles(ex.muscleGroup))} ${trHtml("• Rest")} ${ex.restSeconds} ${trHtml("s")}</span>
                  </div>
                </div>

                <!-- Remove Exercise Button -->
                <button type="button" id="workout-remove-${idx}"
                  onclick="window.removeDraftExercise(${idx}); (document.getElementById('workout-exercise-${idx}') || document.getElementById('workout-exercise-${idx - 1}') || document.getElementById('exercise-catalog-toggle'))?.focus({preventScroll:true})"
                  aria-label="${trHtml('Remove {0} from workout', exerciseLabel(ex.name))}"
                  class="ui-icon-button shrink-0" ${exercises.length <= 1 ? 'disabled' : ''}
                >
                  <span class="material-symbols-outlined" aria-hidden="true">delete_outline</span>
                </button>
              </div>

              ${renderMissingEquipment(exercises, idx, place)}
              ${renderExerciseIllustration(ex.name)}

              ${renderWorkoutProgressionHint(ex)}

              <!-- Sets and Reps Counter Controls -->
              <div class="grid grid-cols-1 gap-2 pt-2 border-t border-outline-variant/20">
                
                <!-- Sets Adjuster -->
                <div class="flex items-center justify-between gap-2 bg-surface-container-low dark:bg-dark-surface-card-high px-3 py-2 rounded-xl">
                  <span class="text-sm font-semibold text-ui-muted">${trHtml("Sets")}</span>
                  <div class="flex items-center gap-2">
                    <button type="button" id="workout-sets-${idx}-down" aria-label="${trHtml('Decrease sets for {0}', exerciseLabel(ex.name))}" onclick="window.updateDraftSets(${idx}, -1)" class="ui-icon-button"><span aria-hidden="true">−</span></button>
                    <span aria-live="polite" class="font-heading font-bold text-sm w-6 shrink-0 text-center text-on-surface dark:text-white">${ex.targetSets}</span>
                    <button type="button" id="workout-sets-${idx}-up" aria-label="${trHtml('Increase sets for {0}', exerciseLabel(ex.name))}" onclick="window.updateDraftSets(${idx}, 1)" class="ui-icon-button"><span aria-hidden="true">+</span></button>
                  </div>
                </div>

                <!-- Reps or duration Adjuster -->
                ${ex.measurement === 'duration' ? `<div class="flex items-center justify-between gap-2 bg-surface-container-low dark:bg-dark-surface-card-high px-3 py-2 rounded-xl">
                  <span class="text-sm font-semibold text-ui-muted">${trHtml("Hold duration (s)")}</span>
                  <div class="flex items-center gap-2">
                    <button type="button" id="workout-duration-${idx}-down" aria-label="${trHtml('Decrease hold duration for {0}', exerciseLabel(ex.name))}" onclick="window.updateDraftDuration(${idx}, -5)" class="ui-icon-button"><span aria-hidden="true">−</span></button>
                    <span aria-live="polite" class="font-heading font-bold text-sm min-w-6 shrink-0 text-center text-on-surface dark:text-white">${ex.targetDurationSeconds ?? 45}</span>
                    <button type="button" id="workout-duration-${idx}-up" aria-label="${trHtml('Increase hold duration for {0}', exerciseLabel(ex.name))}" onclick="window.updateDraftDuration(${idx}, 5)" class="ui-icon-button"><span aria-hidden="true">+</span></button>
                  </div>
                </div>` : `<div class="flex items-center justify-between gap-2 bg-surface-container-low dark:bg-dark-surface-card-high px-3 py-2 rounded-xl">
                  <span class="text-sm font-semibold text-ui-muted">${trHtml("Reps")}</span>
                  <div class="flex items-center gap-2">
                    <button type="button" id="workout-reps-${idx}-down" aria-label="${trHtml('Decrease reps for {0}', exerciseLabel(ex.name))}" onclick="window.updateDraftReps(${idx}, -1)" class="ui-icon-button"><span aria-hidden="true">−</span></button>
                    <span aria-live="polite" class="font-heading font-bold text-sm w-6 shrink-0 text-center text-on-surface dark:text-white">${ex.targetReps}</span>
                    <button type="button" id="workout-reps-${idx}-up" aria-label="${trHtml('Increase reps for {0}', exerciseLabel(ex.name))}" onclick="window.updateDraftReps(${idx}, 1)" class="ui-icon-button"><span aria-hidden="true">+</span></button>
                  </div>
                </div>`}

              </div>

            </div>
          `).join('')}
        </div>

        ${renderExerciseCatalog(exercises)}

        <!-- Bottom Start Button (Sticky) -->
        <div class="pt-3">
          <button 
            onclick="window.startWorkout()" 
            class="w-full py-4 rounded-2xl bg-gradient-to-r from-primary to-primary-container text-white font-heading text-sm font-extrabold shadow-glow-primary hover:opacity-95 active:scale-[0.99] transition-all flex items-center justify-center gap-2"
          >
            <span class="material-symbols-outlined text-[20px]">play_arrow</span>
            <span>${trHtml("Start Workout Session")}</span>
          </button>
        </div>

      </main>

    </div>
  `;
}

// ==========================================
// 3. ACTIVE WORKOUT VIEW
// ==========================================
function renderActiveWorkoutView(activeWorkout: ActiveWorkoutSessionState | null): string {
  if (!activeWorkout) {
    return `<div class="p-6 text-center text-sm">${trHtml("No active session.")} <button onclick="window.cancelWorkoutSetup()" class="text-primary underline">${trHtml("Return home")}</button></div>`;
  }

  if (isPlateLook()) return renderPlateActiveWorkout(activeWorkout);
  const { currentExerciseIndex, exercises, isPaused, restTimerSeconds } = activeWorkout;
  const currentEx = exercises[currentExerciseIndex] || exercises[0];
  const timed = currentEx.measurement === 'duration';
  const hasWeight = !timed && tracksWeight(currentEx.name);
  const setColumns = hasWeight ? 'grid-cols-[28px_minmax(0,1fr)_minmax(0,1fr)_48px]' : 'grid-cols-[28px_minmax(0,1fr)_48px]';
  const timerStr = store.formatTimerString(activeWorkout.elapsedSeconds);
  const totalExercises = exercises.length;

  return `
    <div class="flex flex-col min-h-screen pb-24 bg-surface dark:bg-dark-surface transition-colors">
      
      <!-- Sticky Active Header -->
      <header class="sticky top-0 z-40 bg-surface/95 dark:bg-dark-surface/95 backdrop-blur-md px-screen-gutter pt-4 pb-3 flex flex-col items-stretch gap-3 border-b border-outline-variant/20 shadow-sm">
        
        <!-- Title and Cancel Button -->
        <div class="flex items-center gap-3 min-w-0">
          <button type="button" id="active-workout-cancel" onclick="window.cancelActiveWorkout()" aria-label="${trHtml("Cancel Workout")}" class="ui-icon-button">
            <span class="material-symbols-outlined" aria-hidden="true">close</span>
          </button>
          <div class="min-w-0">
            <span class="text-xs font-extrabold uppercase tracking-wider text-primary dark:text-primary-container block">${trHtml("Active Session")}</span>
            <h2 class="font-heading font-bold text-base text-on-surface dark:text-white break-words">${escapeHtml(workoutTitleLabel(activeWorkout.presetTitle))}</h2>
          </div>
        </div>

        <!-- Live Elapsed Timer Display -->
        <div class="flex flex-wrap items-center gap-2">
          <div class="flex items-center gap-1.5 bg-surface-container-low dark:bg-dark-surface-card px-3 py-1 rounded-full border border-outline-variant/30">
            <span class="w-2 h-2 rounded-full ${isPaused ? 'bg-amber-500' : 'bg-primary-container animate-pulse'}"></span>
            <span id="active-workout-timer-display" class="font-display font-extrabold text-sm text-on-surface dark:text-white">${timerStr}</span>
          </div>

          <!-- Pause / Resume Button -->
          <button type="button" id="active-workout-pause" onclick="window.togglePauseWorkout()" aria-label="${isPaused ? trHtml("Resume") : trHtml("Pause")}" class="ui-icon-button">
            <span class="material-symbols-outlined" aria-hidden="true">${isPaused ? 'play_arrow' : 'pause'}</span>
          </button>

          <!-- Finish CTA -->
          <button type="button" id="active-workout-finish"${activeWorkout.holdTimer ? ' disabled' : ''} onclick="window.finishActiveWorkout()" class="min-h-12 px-4 py-2 rounded-xl bg-primary text-white text-sm font-bold active:scale-95 transition-transform shadow-sm">
            ${trHtml("Finish")}
          </button>
        </div>

      </header>

      <!-- Main Canvas -->
      <main class="px-screen-gutter flex flex-col gap-4 pt-3">
        
        <!-- Progress Stepper Header -->
        <div class="flex flex-col gap-1.5">
          <div class="flex flex-wrap gap-2 items-center justify-between text-sm text-ui-muted">
            <span class="font-bold">${trHtml("Exercise")} ${currentExerciseIndex + 1} ${trHtml("of")} ${totalExercises}</span>
            <span>${Math.round(((currentExerciseIndex + 1) / totalExercises) * 100)}${trHtml("% progress")}</span>
          </div>
          <div class="w-full h-1.5 bg-surface-container-highest dark:bg-dark-surface-card-high rounded-full overflow-hidden">
            <div class="h-full bg-primary transition-all duration-300" style="width: ${((currentExerciseIndex + 1) / totalExercises) * 100}%"></div>
          </div>
        </div>

        <!-- The clock can keep running while the user views their workout. -->
        ${restTimerSeconds !== null ? `
          <div class="glass-note p-3 rounded-2xl bg-primary/5 dark:bg-dark-surface-card border border-primary/25 flex items-center gap-3 animate-fade-in">
            <button type="button" onclick="window.openRestTimer()" class="min-w-0 min-h-12 flex-1 flex items-center gap-2.5 text-left" aria-label="${trHtml('Open rest timer')}">
              <span class="material-symbols-outlined text-primary dark:text-primary-fixed text-[24px]" aria-hidden="true">timer</span>
              <span class="min-w-0 flex-1">
                <span class="text-xs uppercase font-bold text-primary dark:text-primary-fixed tracking-wider block">${trHtml(activeWorkout.restTimerPaused || isPaused ? 'Rest paused' : 'Rest Interval')}</span>
                <span id="active-rest-timer-compact" class="font-display font-extrabold text-lg text-on-surface dark:text-white leading-none tabular-nums">${store.formatTimerString(restTimerSeconds)}</span>
              </span>
              <span class="material-symbols-outlined text-primary dark:text-primary-fixed text-[20px]" aria-hidden="true">open_in_full</span>
            </button>
            <button type="button" onclick="window.skipRestTimer()" class="shrink-0 min-h-12 px-3 py-2 rounded-xl bg-white dark:bg-dark-surface-card-high text-primary dark:text-primary-fixed text-sm font-bold shadow-sm active:scale-95 transition-all">
              ${trHtml("Skip Rest")}
            </button>
          </div>
        ` : ''}

        <!-- Current Exercise Spotlight Card -->
        <section class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex flex-col gap-3">
          
          <div class="flex items-start justify-between border-b border-outline-variant/20 pb-3">
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="font-heading font-extrabold text-base text-on-surface dark:text-white">${escapeHtml(exerciseLabel(currentEx.name))}</h3>
                <span class="px-2 py-0.2 rounded-full bg-primary/10 text-primary dark:text-primary-container text-[11px] font-extrabold">${currentEx.sets.length} ${trHtml("Sets")}</span>
              </div>
              <p class="text-xs text-ui-muted mt-0.5">${escapeHtml(translatedMuscles(currentEx.muscleGroup))} ${trHtml("• Rest")} ${currentEx.restSeconds} ${trHtml("s")}</p>
            </div>
          </div>

          ${renderExerciseIllustration(currentEx.name)}

          ${renderWorkoutAssistantMount(activeWorkout)}

          ${timed ? renderTimedSetControls(activeWorkout) : ''}

          <!-- Sets Logging Table -->
          <div class="flex flex-col gap-2">
            <!-- Table Header -->
            <div class="grid ${setColumns} gap-2 text-xs font-bold text-ui-muted px-1 break-words">
              <div class="min-w-0 text-center">${trHtml("SET")}</div>
              ${hasWeight ? `<div class="min-w-0 text-center">${trHtml("WEIGHT (KG)")}</div>` : ''}
              <div class="min-w-0 text-center">${trHtml(timed ? "Duration" : "REPS")}</div>
              <div class="min-w-0 text-center">${trHtml("DONE")}</div>
            </div>

            <!-- Set Rows -->
            ${currentEx.sets.map((set, sIdx) => `
              <div class="grid ${setColumns} gap-2 items-center p-2 rounded-xl border transition-all ${set.completed
                  ? 'bg-primary/10 dark:bg-primary/20 border-primary-container/40' 
                  : 'bg-surface-container-low dark:bg-dark-surface-card-high border-outline-variant/30'}">
                <!-- Set Number -->
                <div class="min-w-0 text-center font-heading font-extrabold text-xs text-on-surface dark:text-white">
                  ${set.setNumber}
                </div>

                <!-- Weight Input: only for movements with an external load -->
                ${hasWeight ? `<div class="min-w-0 flex items-center justify-center">
                  <input 
                    id="active-set-weight-${currentExerciseIndex}-${sIdx}"
                    type="number" 
                    min="0" 
                    step="0.25"
                    aria-label="${trHtml('Weight for set {0}', set.setNumber)}"
                    value="${escapeHtml(set.weightKg === 0 ? '' : set.weightKg)}"
                    placeholder="0"
                    onchange="window.updateActiveSetInput(${currentExerciseIndex}, ${sIdx}, this.value, null)"
                    class="ui-field w-full min-w-0 text-center px-1 py-2 font-bold" inputmode="decimal"
                  />
                </div>` : ''}

                <!-- Reps Input or measured duration -->
                ${timed ? `<div class="min-w-0 text-center ui-number text-ui-text">
                  <strong>${set.completed ? set.actualDurationSeconds ?? '–' : set.targetDurationSeconds ?? currentEx.targetDurationSeconds ?? 45} ${trHtml('s')}</strong>
                  ${set.completed ? `<span class="block text-xs text-ui-muted">${trHtml('Hold target: {0} seconds', set.targetDurationSeconds ?? currentEx.targetDurationSeconds ?? 45)}</span>` : ''}
                </div>` : `<div class="min-w-0 flex flex-col items-center justify-center gap-1">
                  <input 
                    id="active-set-reps-${currentExerciseIndex}-${sIdx}"
                    type="number" 
                    min="0" 
                    step="1"
                    aria-label="${trHtml('Actual reps for set {0}', set.setNumber)}"
                    value="${escapeHtml(set.actualReps)}"
                    onchange="window.updateActiveSetInput(${currentExerciseIndex}, ${sIdx}, null, this.value)"
                    class="ui-field w-full min-w-0 text-center px-1 py-2 font-bold" inputmode="numeric"
                  />
                  <span class="workout-set-target">${trHtml('Target: {0} reps', formatDisplayNumber(set.targetReps, 0))}</span>
                </div>`}

                <!-- Complete Checkbox Button -->
                <div class="flex justify-center">
                  <button type="button" id="active-set-complete-${currentExerciseIndex}-${sIdx}" aria-pressed="${set.completed}"
                    onclick="window.completeActiveSet(${currentExerciseIndex}, ${sIdx})"
                    aria-label="${trHtml(set.completed ? "Undo set {0}" : "Complete set {0}", set.setNumber)}"${activeWorkout.holdTimer || (timed && !set.completed) ? ' disabled' : ''}
                    class="w-12 h-12 rounded-xl flex items-center justify-center transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${set.completed
                        ? 'bg-primary text-white shadow-sm'
                        : 'bg-surface-container-highest dark:bg-dark-surface-card-high text-on-surface-variant hover:text-primary active:scale-95'}"
                  >
                    <span class="material-symbols-outlined text-[24px]" aria-hidden="true" style="font-variation-settings: 'FILL' ${set.completed ? 1 : 0};">
                      check
                    </span>
                  </button>
                </div>
              </div>
            `).join('')}
          </div>

        </section>

        <!-- Navigation Between Exercises -->
        <div class="flex items-center justify-between gap-3 pt-2">
          <button type="button" id="active-previous-exercise"
            onclick="window.prevActiveExercise()"
            ${currentExerciseIndex === 0 || activeWorkout.holdTimer ? 'disabled' : ''}
            class="min-h-12 min-w-0 flex-1 py-3 px-2 rounded-xl bg-surface-container-low dark:bg-dark-surface-card border border-outline-variant/30 text-sm font-bold text-on-surface dark:text-white flex items-center justify-center gap-1 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">chevron_left</span>
            <span>${trHtml("Previous")}</span>
          </button>

          ${currentExerciseIndex < totalExercises - 1 ? `
            <button 
              onclick="window.nextActiveExercise()"${activeWorkout.holdTimer ? ' disabled' : ''}
              class="min-h-12 min-w-0 flex-1 py-3 px-2 rounded-xl bg-primary text-white text-sm font-bold flex items-center justify-center gap-1 shadow-sm active:scale-95 transition-all"
            >
              <span>${trHtml("Next Exercise")}</span>
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">chevron_right</span>
            </button>
          ` : `
            <button 
              onclick="window.finishActiveWorkout()"${activeWorkout.holdTimer ? ' disabled' : ''}
              class="min-h-12 min-w-0 flex-1 py-3 px-2 rounded-xl bg-gradient-to-r from-primary to-primary-container text-white text-sm font-extrabold flex items-center justify-center gap-1 shadow-glow-primary active:scale-95 transition-all"
            >
              <span>${trHtml("Finish Workout")}</span>
              <span class="material-symbols-outlined text-[18px]" aria-hidden="true">flag</span>
            </button>
          `}
        </div>

      </main>

    </div>
  `;
}

// ==========================================
// 4. WORKOUT SUMMARY VIEW
// ==========================================
function renderWorkoutSummaryView(summary: WorkoutHistoryEntry | null): string {
  if (!summary) {
    return `<div class="p-6 text-center text-sm">${trHtml("No summary available.")} <button onclick="window.cancelWorkoutSetup()" class="text-primary underline">${trHtml("Return Home")}</button></div>`;
  }

  const mins = summary.durationSeconds > 0 ? Math.max(1, Math.round(summary.durationSeconds / 60)) : 0;
  const startDate = new Date(summary.startedAt);
  const formattedDate = startDate.toLocaleDateString(getLocale(), {
    weekday: 'short',
    month: 'short',
    day: 'numeric'
  });
  const completedExCount = summary.exercises.filter(e => e.sets.some(s => s.completed)).length;
  const isIncomplete = summary.status === 'incomplete' || summary.completedSetCount === 0;

  return `
    <div class="flex flex-col min-h-screen pb-24 bg-surface dark:bg-dark-surface transition-colors">
      
      <!-- Top Celebration Banner -->
      <div class="p-6 ${isIncomplete ? 'bg-gradient-to-br from-amber-600 to-amber-800' : 'bg-gradient-to-br from-primary to-[#004d24]'} text-white flex flex-col items-center text-center shadow-lg relative overflow-hidden">
        <div class="w-14 h-14 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center mb-2 shadow-inner">
          <span class="material-symbols-outlined text-[32px] text-white">
            ${isIncomplete ? 'schedule' : 'emoji_events'}
          </span>
        </div>
        <span class="text-[11px] font-extrabold uppercase tracking-widest text-white/90">
          ${isIncomplete ? tr("Session Incomplete") : tr("Session Finished")}
        </span>
        <h1 class="font-heading font-extrabold text-xl text-white mt-0.5">${escapeHtml(workoutTitleLabel(summary.name))}</h1>
        <p class="text-xs text-white/80">${formattedDate}</p>
      </div>

      <!-- Main Summary Canvas -->
      <main class="px-screen-gutter flex flex-col gap-4 -mt-3 relative z-10 bg-surface dark:bg-dark-surface rounded-t-3xl pt-5">
        
        <!-- 4 Key Metrics Tiles -->
        <div class="ui-number-grid grid grid-cols-2 gap-2.5">
          
          <div class="bg-surface-container-lowest dark:bg-dark-surface-card p-3.5 rounded-2xl border border-outline-variant/30 shadow-sm flex flex-col min-w-0 break-words">
            <div class="flex items-center gap-1 text-ui-muted mb-1">
              <span class="material-symbols-outlined text-[16px]">timer</span>
              <span class="text-xs font-bold uppercase">${trHtml("Duration")}</span>
            </div>
            <span class="font-heading font-extrabold text-lg text-on-surface dark:text-white">${mins} <span class="text-xs font-normal">${trHtml("min")}</span></span>
          </div>

          <div class="bg-surface-container-lowest dark:bg-dark-surface-card p-3.5 rounded-2xl border border-outline-variant/30 shadow-sm flex flex-col min-w-0 break-words">
            <div class="flex items-center gap-1 text-ui-muted mb-1">
              <span class="material-symbols-outlined text-[16px]">task_alt</span>
              <span class="text-xs font-bold uppercase">${trHtml("Exercises")}</span>
            </div>
            <span class="font-heading font-extrabold text-lg text-on-surface dark:text-white">${completedExCount} / ${summary.exercises.length}</span>
          </div>

          <div class="bg-surface-container-lowest dark:bg-dark-surface-card p-3.5 rounded-2xl border border-outline-variant/30 shadow-sm flex flex-col min-w-0 break-words">
            <div class="flex items-center gap-1 text-ui-muted mb-1">
              <span class="material-symbols-outlined text-[16px]">repeat</span>
              <span class="text-xs font-bold uppercase">${trHtml("Total Sets")}</span>
            </div>
            <span class="font-heading font-extrabold text-lg text-on-surface dark:text-white">${summary.completedSetCount} <span class="text-xs font-normal">${trHtml("completed")}</span></span>
          </div>

          <div class="bg-surface-container-lowest dark:bg-dark-surface-card p-3.5 rounded-2xl border border-outline-variant/30 shadow-sm flex flex-col min-w-0 break-words">
            <div class="flex items-center gap-1 text-ui-muted mb-1">
              <span class="material-symbols-outlined text-[16px]">weight</span>
              <span class="text-xs font-bold uppercase">${trHtml("Total Volume")}</span>
            </div>
            <span class="ui-number font-heading font-extrabold text-lg text-on-surface dark:text-white">${summary.totalVolume > 0 ? `${formatDisplayNumber(summary.totalVolume)} <span class="text-xs font-normal">${trHtml("kg")}</span>` : '&mdash;'}</span>
          </div>

        </div>

        <!-- Estimated Calorie Burn Banner -->
        <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex items-start gap-3">
          <div class="w-10 h-10 rounded-xl bg-orange-500/10 text-orange-600 dark:text-orange-400 flex items-center justify-center shrink-0">
            <span class="material-symbols-outlined text-[22px]">local_fire_department</span>
          </div>
          <div>
            <div class="flex items-center gap-1.5">
              <h4 class="font-heading font-bold text-xs text-on-surface dark:text-white">
                ${trHtml("Estimated Burn:")} ${summary.estimatedCalories ? tr("~{0} kcal", summary.estimatedCalories) : '&mdash;'}
              </h4>
              ${summary.estimatedCalories ? `<span class="px-1.5 py-0.2 rounded-full bg-orange-500/10 text-orange-600 text-[11px] font-extrabold uppercase">${trHtml("Calculated")}</span>` : ''}
            </div>
            <p class="ui-number text-sm text-ui-muted mt-0.5 leading-relaxed">
              ${summary.estimatedCalories 
                ? trHtml("Estimated from lifted volume ({0} kg) and workout duration.", formatDisplayNumber(summary.totalVolume))
                : trHtml(summary.totalVolume > 0 ? 'No calorie estimate for a workout shorter than 30 seconds.' : 'No calories recorded as this workout did not complete weighted volume.')}
            </p>
          </div>
        </div>

        <!-- Completed Exercise Logs -->
        <section class="flex flex-col gap-2.5">
          <h3 class="font-heading text-xs font-bold uppercase tracking-wider text-ui-muted">${trHtml("Exercise Breakdown")}</h3>
          
          <div class="flex flex-col gap-2">
            ${summary.exercises.map(ex => `
              <div class="bg-surface-container-lowest dark:bg-dark-surface-card p-3 rounded-xl border border-outline-variant/30 text-xs">
                <div class="flex flex-wrap gap-2 items-center justify-between mb-1.5">
                  <span class="font-heading font-bold text-on-surface dark:text-white">${escapeHtml(exerciseLabel(ex.exerciseName))}</span>
                  <span class="text-xs text-ui-muted">${escapeHtml(translatedMuscles(ex.muscleGroups))}</span>
                </div>
                <div class="flex flex-wrap gap-1.5">
                  ${(isPlateLook() ? ex.sets.filter(s => s.completed) : ex.sets).map(s => `
                    <span class="ui-number px-2 py-1 rounded-md text-xs ${s.completed
                        ? 'bg-primary/10 text-primary dark:text-primary-container font-semibold' 
                        : 'bg-surface-container dark:bg-dark-surface-card-high text-on-surface-variant line-through'}">
                      ${trHtml("Set")} ${s.setNumber}: ${ex.measurement === 'duration' ? `${s.completed ? s.actualDurationSeconds ?? '–' : s.targetDurationSeconds ?? '–'} ${trHtml('s')}` : `${s.weightKg > 0 ? tr("{0}kg &times;", formatDisplayNumber(s.weightKg)) : ''}${s.reps} ${trHtml("reps")}`}
                    </span>
                  `).join('')}${isPlateLook() && ex.sets.some(s => !s.completed) ? `<span class="plate-skipped">${trHtml('Skipped {0} sets', ex.sets.filter(s => !s.completed).length)}</span>` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        </section>

        <!-- Actions -->
        <div class="flex flex-col gap-2 pt-2">
          <button 
            onclick="window.saveWorkoutSummary()" 
            class="ui-primary-button flex items-center justify-center gap-2"
          >
            <span class="material-symbols-outlined text-[20px]">save</span>
            <span>${isIncomplete ? tr("Save as Incomplete & Return Home") : tr("Save Workout & Return to Home")}</span>
          </button>
          
          <button 
            onclick="window.discardWorkoutSummary()" 
            class="w-full min-h-12 py-3 rounded-2xl bg-surface-container-low dark:bg-dark-surface-card border border-outline-variant/30 text-sm font-bold text-ui-muted hover:text-error active:scale-95 transition-all"
          >
            ${trHtml("Discard Session")}
          </button>
        </div>

      </main>

    </div>
  `;
}
