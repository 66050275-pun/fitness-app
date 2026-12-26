import { trHtml } from '../../i18n/index.ts';
import { store } from '../../store/appState.ts';
import type { ActiveWorkoutSessionState } from '../../types/index.ts';

/** A set is logged from its measured duration, never the prescribed target alone. */
export function renderTimedSetControls(workout: ActiveWorkoutSessionState): string {
  const exercise = workout.exercises[workout.currentExerciseIndex];
  if (exercise?.measurement !== 'duration') return '';
  const nextSet = exercise.sets.findIndex(set => !set.completed);
  if (nextSet < 0) return '';
  const target = exercise.sets[nextSet]?.targetDurationSeconds ?? exercise.targetDurationSeconds ?? 45;
  const timer = workout.holdTimer;
  const remaining = timer ? Math.ceil(timer.remainingMs / 1000) : target;
  const blocked = workout.restTimerSeconds !== null || workout.isPaused;
  const action = (id: string, label: string, onclick: string, klass: string, disabled = false) =>
    `<button type="button" id="${id}" class="${klass} min-h-12 py-3 px-3 disabled:opacity-40" onclick="${onclick}"${disabled ? ' disabled' : ''}>${trHtml(label)}</button>`;

  return `<section class="plate-pane text-ui-text flex flex-col gap-3 p-4 rounded-2xl bg-surface-container-lowest dark:bg-dark-surface-card border border-outline-variant/30 text-center" aria-labelledby="hold-timer-heading">
    <p id="hold-timer-heading" class="text-sm font-bold">${trHtml('Hold for {0} seconds', target)} · ${trHtml('Set {0} of {1}', nextSet + 1, exercise.sets.length)}</p>
    <p id="active-hold-countdown" role="timer" class="font-display font-extrabold text-5xl tabular-nums">${store.formatTimerString(remaining)}</p>
    <p class="text-xs text-ui-muted">${trHtml(timer ? (workout.isPaused || timer.paused ? 'Hold paused' : 'Hold in progress') : workout.restTimerSeconds !== null ? 'Finish resting before starting the next hold.' : 'Start the timer when you begin the hold.')}</p>
    ${timer
      ? `<div class="grid grid-cols-2 gap-2">
           ${action('active-hold-pause', timer.paused ? 'Resume hold' : 'Pause hold', 'window.toggleTimedSetPause()', 'ui-primary-button', workout.isPaused)}
           ${action('active-hold-finish', 'Finish hold early', 'window.finishTimedSet()', 'ui-secondary-button')}
         </div>
         ${action('active-hold-reset', 'Reset hold', 'window.resetTimedSet()', 'text-sm text-ui-muted underline')}`
      : action('active-hold-start', 'Start hold', `window.startTimedSet(${workout.currentExerciseIndex}, ${nextSet})`, 'ui-primary-button', blocked)}
  </section>`;
}
