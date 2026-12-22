import { tr, trHtml } from '../../i18n/index.ts';
import { exerciseLabel } from '../../i18n/fitnessLabels.ts';
import { catalogExerciseById } from '../../data/exerciseCatalog.ts';
import { muscleLabels } from '../../data/exerciseMuscles.ts';
import { EQUIPMENT_LABELS, equipmentFor } from '../../data/exerciseRequirements.ts';
import { FOCUS_IDS, FOCUS_LABELS, recommendWorkout, untrainedMuscles, type WorkoutRecommendation } from '../../utils/trainingRecommendation.ts';
import { renderExerciseIllustration } from './ExerciseIllustration.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import type { AppState, TrainingPlace } from '../../types/index.ts';

function unlockText({ equipment, extraExercises }: NonNullable<WorkoutRecommendation['unlockHint']>): string {
  // The one plural in the list needs a noun that works after "A".
  const item = equipment === 'dip_bars' ? tr('set of dip bars') : tr(EQUIPMENT_LABELS[equipment]).toLowerCase();
  return extraExercises === 1 ? trHtml('A {0} would add 1 more option', item) : trHtml('A {0} would add {1} more options', item, extraExercises);
}

/** One exercise per muscle the chosen focus needs, using only what the place has. */
export function renderPlaceRecommendationCard(place: TrainingPlace, state: Pick<AppState, 'recommendationFocus' | 'recommendationVariant' | 'workoutHistory'>): string {
  const { recommendationFocus: focus, recommendationVariant: variant, workoutHistory } = state;
  const result = recommendWorkout({ place, focus, variant, workoutHistory });
  const available = new Set(place.equipment);
  const untrained = untrainedMuscles(result);

  return `
    <section class="place-recommendation bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient" aria-labelledby="place-recommendation-title">
      <h2 id="place-recommendation-title" class="ui-section-title">${trHtml('Recommended for {0}', place.name)}</h2>
      <div class="place-recommendation-focus" role="group" aria-label="${trHtml('What to train')}">
        ${FOCUS_IDS.map(id => `<button type="button" id="place-focus-${id}" class="training-place-chip ui-chip" aria-pressed="${id === focus}"
          onclick="window.setRecommendationFocus(${htmlJsArg(id)})">${trHtml(FOCUS_LABELS[id])}</button>`).join('')}
      </div>
      <ul class="place-recommendation-list">
        ${result.exercises.map(({ exerciseId, sets, reps, why }) => {
          const { name } = catalogExerciseById(exerciseId)!;
          const equipment = equipmentFor(exerciseId, available)!.map(item => tr(EQUIPMENT_LABELS[item])).join(' + ') || tr('Bodyweight');
          return `<li>
            ${renderExerciseIllustration(name, true)}
            <div>
              <h3>${escapeHtml(exerciseLabel(name))}</h3>
              <p>${trHtml('{0} sets × {1} reps', sets, reps)} · ${escapeHtml(equipment)}</p>
              <p class="place-recommendation-why">${trHtml(why.role === 'main' ? 'Main muscle: {0}' : 'Also works: {0}', tr(muscleLabels[why.muscle]))}</p>
            </div>
          </li>`;
        }).join('')}
      </ul>
      ${untrained.length || result.unlockHint ? `<div class="place-recommendation-notes">
        ${untrained.length ? `<p><span class="material-symbols-outlined" aria-hidden="true">info</span><span>${trHtml('No exercise for {0} with this equipment', untrained.map(muscle => tr(muscleLabels[muscle])).join(', '))}</span></p>` : ''}
        ${result.unlockHint ? `<p><span class="material-symbols-outlined" aria-hidden="true">lightbulb</span><span>${unlockText(result.unlockHint)}</span></p>` : ''}
      </div>` : ''}
      <div class="place-recommendation-actions">
        <button type="button" id="place-recommendation-other" class="training-place-secondary ui-secondary-button" onclick="window.showOtherRecommendation()">${trHtml('Other options')}</button>
        <button type="button" id="place-recommendation-use" class="ui-primary-button" onclick="window.useRecommendedWorkout()">${trHtml('Use this workout')}</button>
      </div>
    </section>`;
}
