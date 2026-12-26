import { formatDisplayNumber } from '../utils/safeNumbers.ts';
import { tracksWeight } from '../data/exerciseCatalog.ts';
import { translatedMuscles, exerciseLabel, workoutTitleLabel } from '../i18n/fitnessLabels.ts';
import { tr, trHtml, getLocale } from '../i18n/index.ts';
import { store } from '../store/appState';
import { htmlJsArg, escapeHtml } from '../utils/sanitize';
import { isPlateLook } from '../utils/look.ts';
import { renderFold } from '../components/Plate/plateFold.ts';

export function renderWorkoutDetailScreen(): string {
  const state = store.getState();
  const workoutId = state.selectedWorkoutHistoryId;
  const workout = workoutId ? store.getWorkoutById(workoutId) : undefined;

  if (!workout) {
    return `
      <div class="flex flex-col min-h-screen bg-surface dark:bg-dark-surface p-6 items-center justify-center text-center">
        <span class="material-symbols-outlined text-4xl text-on-surface-variant mb-2">error_outline</span>
        <h2 class="font-heading font-bold text-base text-on-surface dark:text-white">${trHtml("Workout Not Found")}</h2>
        <p class="text-xs text-ui-muted mt-1">${trHtml("This workout record may have been removed.")}</p>
        <button type="button" onclick="window.closeWorkoutDetail()" class="ui-primary-button mt-4">
          ${trHtml("Return to Fitness")}
        </button>
      </div>
    `;
  }

  const startDateObj = new Date(workout.startedAt);
  const finishDateObj = workout.finishedAt ? new Date(workout.finishedAt) : startDateObj;
  
  const formattedDate = startDateObj.toLocaleDateString(getLocale(), {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });

  const formattedStartTime = startDateObj.toLocaleTimeString(getLocale(), {
    hour: '2-digit',
    minute: '2-digit'
  });

  const formattedFinishTime = finishDateObj.toLocaleTimeString(getLocale(), {
    hour: '2-digit',
    minute: '2-digit'
  });

  const durationMin = workout.durationSeconds > 0 ? Math.max(1, Math.round(workout.durationSeconds / 60)) : null;

  return `
    <div class="workout-history-screen flex flex-col min-h-screen pb-12 bg-surface dark:bg-dark-surface transition-colors">
      
      <!-- Top App Bar -->
      <header class="workout-history-header sticky top-0 z-40 bg-surface/95 dark:bg-dark-surface/95 backdrop-blur-md px-screen-gutter pt-4 pb-3 flex items-center justify-between border-b border-outline-variant/20 shadow-sm">
        <div class="flex min-w-0 items-center gap-2.5">
          <button type="button"
            onclick="window.closeWorkoutDetail()" 
            aria-label="${trHtml("Back to Fitness")}"
            class="ui-icon-button shrink-0"
          >
            <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
          </button>
          <div class="min-w-0">
            <h1 class="font-heading font-bold text-base text-on-surface dark:text-white leading-tight">${trHtml("Workout Details")}</h1>
            <p class="text-xs text-ui-muted">${escapeHtml(formattedDate)}</p>
          </div>
        </div>

        <button type="button"
          onclick="window.openDeleteModal(${htmlJsArg(workout.id)})"
          aria-label="${trHtml("Delete this workout")}"
          class="ui-icon-button workout-history-delete shrink-0"
        >
          <span class="material-symbols-outlined" aria-hidden="true">delete_outline</span>
        </button>
      </header>

      <!-- Main Content Canvas -->
      <main class="px-screen-gutter flex flex-col gap-4 pt-4">
        
        <!-- Summary Header Card -->
        <section class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-5 border border-outline-variant/30 shadow-ambient flex flex-col gap-3.5">
          
          <div class="flex items-start justify-between">
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="font-heading font-extrabold text-lg text-on-surface dark:text-white leading-tight">${escapeHtml(workoutTitleLabel(workout.name))}</h2>
                ${workout.status === 'completed' ? `
                  <span class="px-2 py-0.5 rounded-full bg-primary/10 text-primary dark:text-primary-container text-[11px] font-extrabold flex items-center gap-0.5">
                    <span class="material-symbols-outlined text-[12px]" aria-hidden="true" style="font-variation-settings: 'FILL' 1;">check_circle</span>
                    ${trHtml("Completed")}
                  </span>
                ` : `
                  <span class="px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[11px] font-extrabold flex items-center gap-0.5">
                    <span class="material-symbols-outlined text-[12px]" aria-hidden="true">schedule</span>
                    ${trHtml("Incomplete")}
                  </span>
                `}
              </div>
              <p class="text-xs text-ui-muted mt-0.5">
                ${escapeHtml(formattedStartTime)} ${trHtml("&ndash;")} ${escapeHtml(formattedFinishTime)}
              </p>
            </div>
          </div>

          <!-- 4 Core Metrics Grid -->
          <div class="ui-number-grid grid grid-cols-2 gap-2.5 pt-1">
            <div class="bg-surface-container-low dark:bg-dark-surface-card-high p-3 rounded-xl">
              <span class="text-[11px] font-bold uppercase text-ui-muted block mb-0.5">${trHtml("Total Duration")}</span>
              <span class="font-heading font-extrabold text-base text-on-surface dark:text-white">
                ${durationMin !== null ? `${durationMin} <span class="text-xs font-normal">${trHtml("min")}</span>` : '&mdash;'}
              </span>
            </div>

            <div class="bg-surface-container-low dark:bg-dark-surface-card-high p-3 rounded-xl">
              <span class="text-[11px] font-bold uppercase text-ui-muted block mb-0.5">${trHtml("Total Volume")}</span>
              <span class="ui-number font-heading font-extrabold text-base text-on-surface dark:text-white">
                ${workout.totalVolume > 0 ? `${formatDisplayNumber(workout.totalVolume)} <span class="text-xs font-normal">${trHtml("kg")}</span>` : '&mdash;'}
              </span>
            </div>

            <div class="bg-surface-container-low dark:bg-dark-surface-card-high p-3 rounded-xl">
              <span class="text-[11px] font-bold uppercase text-ui-muted block mb-0.5">${trHtml("Sets Completed")}</span>
              <span class="font-heading font-extrabold text-base text-on-surface dark:text-white">
                ${workout.completedSetCount} <span class="text-xs font-normal">${trHtml("sets")}</span>
              </span>
            </div>

            <div class="bg-surface-container-low dark:bg-dark-surface-card-high p-3 rounded-xl">
              <span class="text-[11px] font-bold uppercase text-ui-muted block mb-0.5">${trHtml("Est. Calories")}</span>
              <span class="font-heading font-extrabold text-base text-primary dark:text-primary-container">
                ${workout.estimatedCalories !== null ? `~${workout.estimatedCalories} <span class="text-xs font-normal">${trHtml("kcal")}</span>` : '&mdash;'}
              </span>
            </div>
          </div>

        </section>

        <!-- Exercise Breakdown Section -->
        <section class="flex flex-col gap-3">
          <h3 class="font-heading text-xs font-bold uppercase tracking-wider text-ui-muted">${trHtml("Exercise Breakdown (")}${workout.exercises.length})</h3>

          <div class="flex flex-col gap-3">
            ${workout.exercises.map((ex, exIdx) => {
              const completedSets = ex.sets.filter(s => s.completed);
              const timed = ex.measurement === 'duration';
              const exerciseVolume = timed ? 0 : completedSets.reduce((sum, s) => sum + (s.weightKg * s.reps), 0);
              // The historical number is explicitly recorded in seconds only on timed entries.
              const durationsKnown = timed && completedSets.every(s => Number.isFinite(s.actualDurationSeconds));
              const totalDuration = durationsKnown ? completedSets.reduce((sum, s) => sum + (s.actualDurationSeconds ?? 0), 0) : null;
              // Reps are the whole result of a bodyweight movement; "0 kg" would read like a missing entry.
              const repsOnly = exerciseVolume === 0 && !tracksWeight(ex.exerciseName);
              const totalReps = completedSets.reduce((sum, s) => sum + s.reps, 0);
              const skipped = ex.sets.filter(s => !s.completed);
              const setRow = (s: typeof ex.sets[number]) => {
                const setVol = s.weightKg * s.reps;
                return `
                  <div class="workout-history-set flex flex-wrap items-center justify-between gap-2 py-2 px-3 rounded-xl text-xs ${s.completed
                      ? 'bg-surface-container-low dark:bg-dark-surface-card-high text-ui-text' 
                      : 'bg-surface-container-low/50 dark:bg-dark-surface-card-high/40 text-on-surface-variant line-through'}">
                    <div class="flex items-center gap-2">
                      <span class="font-heading font-bold text-on-surface-variant text-xs">${trHtml("Set")} ${s.setNumber}</span>
                      <span class="ui-number font-medium">${timed ? `${s.completed ? s.actualDurationSeconds ?? '–' : s.targetDurationSeconds ?? '–'} ${trHtml('s')}` : `${s.weightKg > 0 ? tr("{0} kg &times;", formatDisplayNumber(s.weightKg)) : ''}${s.reps} ${trHtml("reps")}`}</span>
                    </div>

                    <div class="flex items-center gap-2">
                      <span class="ui-number text-xs font-semibold text-ui-muted">
                        ${!s.completed ? tr("Skipped") : timed || repsOnly ? '' : tr("{0} kg", formatDisplayNumber(setVol))}
                      </span>
                      ${s.isPersonalRecord ? `
                        <span class="px-1.5 py-0.2 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 font-extrabold text-[11px] border border-amber-500/30 flex items-center gap-0.5">
                          <span class="material-symbols-outlined text-[11px]" aria-hidden="true">emoji_events</span>
                          ${trHtml("PR")}
                        </span>
                      ` : ''}
                    </div>
                  </div>
                `;
              };

              return `
                <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-sm flex flex-col gap-3">
                  
                  <div class="workout-history-exercise-heading flex flex-wrap items-start justify-between gap-3 border-b border-outline-variant/20 pb-2.5">
                    <div class="flex min-w-0 items-center gap-2.5">
                      <span class="w-6 h-6 rounded-full bg-surface-container dark:bg-dark-surface-card-high text-ui-text text-xs font-bold flex items-center justify-center">
                        ${exIdx + 1}
                      </span>
                      <div>
                        <h4 class="font-heading font-bold text-sm text-on-surface dark:text-white">${escapeHtml(exerciseLabel(ex.exerciseName))}</h4>
                        <span class="text-xs text-ui-muted">${escapeHtml(translatedMuscles(ex.muscleGroups))}</span>
                      </div>
                    </div>

                    <div class="text-right">
                      <span class="ui-number text-xs font-bold text-primary dark:text-primary-container block">${timed ? `${totalDuration === null ? '–' : formatDisplayNumber(totalDuration, 0)} ${trHtml('s')}` : repsOnly ? `${formatDisplayNumber(totalReps, 0)} ${trHtml("reps")}` : `${formatDisplayNumber(exerciseVolume)} ${trHtml("kg vol")}`}</span>
                      <span class="text-xs text-ui-muted">${completedSets.length} ${trHtml("of")} ${ex.sets.length} ${trHtml("sets")}</span>
                    </div>
                  </div>

                  <!-- Sets Detailed List -->
                  <div class="flex flex-col gap-1.5">
                    ${isPlateLook() ? completedSets.map(setRow).join('') + (skipped.length ? renderFold(skipped.map(setRow).join(''), 'Skipped {0} sets', skipped.length) : '') : ex.sets.map(setRow).join('')}
                  </div>

                </div>
              `;
            }).join('')}
          </div>
        </section>

        <!-- Bottom Actions -->
        <div class="flex flex-col gap-2.5 pt-2">
          <!-- Repeat Workout Button -->
          <button 
            onclick="window.repeatWorkout(${htmlJsArg(workout.id)})"
            class="ui-primary-button flex items-center justify-center gap-2"
          >
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">replay</span>
            <span>${trHtml("Repeat This Workout")}</span>
          </button>

          <!-- Delete Button -->
          <button 
            onclick="window.openDeleteModal(${htmlJsArg(workout.id)})"
            class="nutrition-secondary-button ui-secondary-button workout-history-delete w-full flex items-center justify-center gap-2"
          >
            <span class="material-symbols-outlined text-[18px]" aria-hidden="true">delete</span>
            <span>${trHtml("Delete Workout Record")}</span>
          </button>
        </div>

      </main>

    </div>
  `;
}
