import { workoutTitleLabel } from '../../i18n/fitnessLabels.ts';
import { getLocale, tr, trHtml } from '../../i18n/index.ts';
import { store } from '../../store/appState.ts';
import { isPlateLook } from '../../utils/look.ts';
import { escapeHtml } from '../../utils/sanitize.ts';

/** After the PIN: go on with the workout that the lock cut short, or drop it. It has no way out but its two answers, so nothing is lost by a tap beside it. */
export function renderUnfinishedWorkoutDialog(): string {
  const { unfinishedWorkout: draft, currentScreen } = store.getState();
  if (!draft || currentScreen === 'onboarding') return '';
  const { workout, summary } = draft;
  const sets = (workout ?? summary!).exercises.flatMap(exercise => exercise.sets as { completed: boolean }[]);
  const started = new Date((workout ?? summary!).startedAt).toLocaleString(getLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const title = trHtml(workout ? 'Continue your workout?' : 'This workout is not saved yet');
  const about = escapeHtml(tr('{0}, started {1}. {2} of {3} sets done.', workoutTitleLabel(workout?.presetTitle ?? summary!.name), started, sets.filter(set => set.completed).length, sets.length));
  const note = trHtml(workout ? 'Time away from the app is not counted.' : 'Resume opens the summary, where you can save it.');

  if (isPlateLook()) {
    return `<div id="unfinished-workout-backdrop" class="ui-dialog-layer plate-question" role="dialog" aria-modal="true" aria-labelledby="unfinished-workout-title" aria-describedby="unfinished-workout-about">
      <div class="ui-dialog-panel"><h3 id="unfinished-workout-title">${title}</h3><p id="unfinished-workout-about">${about} ${note}</p>
        <button type="button" id="unfinished-workout-resume" class="plate-action" onclick="window.resumeUnfinishedWorkout()">${trHtml('Resume')}</button>
        <button type="button" id="unfinished-workout-discard" class="plate-action is-danger" onclick="window.discardUnfinishedWorkout()">${trHtml('Discard')}</button></div>
    </div>`;
  }
  return `
    <div id="unfinished-workout-backdrop" role="dialog" aria-modal="true" aria-labelledby="unfinished-workout-title" aria-describedby="unfinished-workout-about"
      class="ui-dialog-layer fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div class="ui-dialog-panel w-full max-w-[340px] bg-surface-container-lowest dark:bg-dark-surface-card rounded-3xl p-5 shadow-2xl border border-outline-variant/30 flex flex-col gap-4">
        <div class="flex items-center gap-3">
          <div class="w-11 h-11 rounded-2xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <span class="material-symbols-outlined text-[24px]" aria-hidden="true">fitness_center</span>
          </div>
          <h3 id="unfinished-workout-title" class="font-heading font-extrabold text-base text-on-surface dark:text-white leading-snug">${title}</h3>
        </div>
        <p id="unfinished-workout-about" class="text-sm text-ui-muted leading-relaxed">${about} ${note}</p>
        <div class="flex flex-row-reverse items-center gap-2 pt-1">
          <button type="button" id="unfinished-workout-resume" onclick="window.resumeUnfinishedWorkout()"
            class="ui-primary-button min-h-12 flex-1 rounded-xl text-sm font-extrabold active:scale-95 transition-all">${trHtml('Resume')}</button>
          <button type="button" id="unfinished-workout-discard" onclick="window.discardUnfinishedWorkout()"
            class="min-h-12 flex-1 rounded-xl border border-outline-variant/40 text-rose-600 dark:text-rose-400 text-sm font-bold active:scale-95 transition-all">${trHtml('Discard')}</button>
        </div>
      </div>
    </div>
  `;
}
