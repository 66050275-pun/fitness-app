import { tracksWeight } from '../../data/exerciseCatalog.ts';
import { WORKOUT_PRESETS } from '../../data/workoutPresets.ts';
import { exerciseLabel, translatedMuscles, workoutTitleLabel } from '../../i18n/fitnessLabels.ts';
import { getLocale, tr, trHtml } from '../../i18n/index.ts';
import { activeTrainingPlace } from '../../services/trainingPlaces.ts';
import { store } from '../../store/appState.ts';
import type { ActiveWorkoutSessionState, AppState } from '../../types/index.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import { canDoAt } from '../../utils/trainingRecommendation.ts';
import { renderTimedSetControls } from '../Fitness/TimedSetControls.ts';
import { renderExerciseIllustration } from '../Fitness/ExerciseIllustration.ts';
import { renderMonthlyFitnessCalendar } from '../Fitness/MonthlyFitnessCalendar.ts';
import { renderPlaceRecommendationCard } from '../Fitness/PlaceRecommendationCard.ts';
import { renderTodaysWorkoutCard } from '../Fitness/TodaysWorkoutCard.ts';
import { renderTrainingPlaceBar } from '../Fitness/TrainingPlaceBar.ts';
import { renderWorkoutAssistantMount } from '../Fitness/WorkoutAssistantTip.ts';
import { renderPlateTabs } from '../Navigation/PlateHeader.ts';
import { platesPerSide, renderSetDiscs, renderWorkoutDisc } from './platePages.ts';
import { icon, renderSegments } from './plateParts.ts';

/** Fitness home: the workouts as weight plates on the leaf, as large as the minutes they take. */
export function renderPlateFitnessHome(state: AppState): string {
  const program = state.fitnessPlannerMode === 'program';
  const place = activeTrainingPlace(state);
  return `<div class="plate-screen plate-fitness flex flex-col min-h-screen">
    ${renderPlateTabs(state, 'fitness')}
    <main class="plate-main">
      ${renderSegments([
        { id: 'fitness-mode-program', label: trHtml('My Program'), on: program, onclick: "window.setFitnessPlannerMode('program')" },
        { id: 'fitness-mode-workouts', label: trHtml('plate-choose-workout'), on: !program, onclick: "window.setFitnessPlannerMode('workouts')" },
      ], 'Fitness planning')}
      ${renderTrainingPlaceBar(state)}
      ${program ? `${renderTodaysWorkoutCard(state)}${renderMonthlyFitnessCalendar(state)}` : `
      <h2 class="plate-h2 is-large">${trHtml('What to train today')}</h2>
      <ul class="plate-workouts">${WORKOUT_PRESETS.map(preset => `<li class="plate-half-tray"><button type="button" onclick="window.selectWorkoutType(${htmlJsArg(preset.id)})">
        <span class="plate-workout-disc">${renderWorkoutDisc(preset.id, preset.estimatedMinutes, preset.intensity)}</span>
        <span class="plate-workout-text"><strong>${trHtml(preset.title)}</strong><span>${trHtml(preset.subtitle)}</span>
          <span>${preset.exercises.length} ${trHtml('plate-exercises').replace(/,$/, '')}, ${trHtml(`plate-${preset.intensity}`)}</span>
          ${place ? `<span>${trHtml('{0} of {1} exercises fit {2}', preset.exercises.filter(exercise => canDoAt(place, exercise.name)).length, preset.exercises.length, place.name)}</span>` : ''}</span>
        ${icon('chevron_right')}</button></li>`).join('')}</ul>
      ${place ? renderPlaceRecommendationCard(place, state) : ''}
      ${renderRecords()}
      ${renderHistory(state)}`}
    </main>
    ${state.plannerToastMessage ? `<div class="planner-toast fixed left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full text-sm font-semibold animate-fade-in">${escapeHtml(state.plannerToastMessage)}</div>` : ''}
  </div>`;
}

function renderRecords(): string {
  const records = store.calculatePersonalRecords();
  return `<section class="plate-pane plate-records"><h2>${trHtml('Personal Records (PRs)')}</h2>
    ${records.length ? `<ul>${records.map(record => {
      const name = escapeHtml(exerciseLabel(record.exerciseName));
      const gain = record.previousRecordValue ? record.weightKg - record.previousRecordValue : 0;
      return `<li><button type="button" onclick="window.openPersonalRecordDetail(${htmlJsArg(record.id)})" aria-label="${trHtml('View')} ${name} ${trHtml('personal record')}">
        <span><strong>${name}</strong><span>${gain > 0 ? trHtml('+{0} kg progression', formatDisplayNumber(gain)) : trHtml('Est 1RM: {0} kg', formatDisplayNumber(record.estimatedOneRepMax))}</span></span>
        <b class="ui-number">${formatDisplayNumber(record.weightKg)} × ${record.reps}</b>${icon('chevron_right')}</button></li>`;
    }).join('')}</ul>` : `<p>${trHtml('Complete weighted exercises to establish your first PR.')}</p>`}
  </section>`;
}

function renderHistory(state: AppState): string {
  const history = state.workoutHistory;
  return `<section class="plate-pane plate-records"><h2>${trHtml('Recent Workout History')}</h2>
    ${history.length ? `<ul>${history.map(item => {
      const date = (month: 'short' | 'long') => new Date(item.startedAt).toLocaleDateString(getLocale(), { month, day: 'numeric' });
      const minutes = item.durationSeconds > 0 ? Math.max(1, Math.round(item.durationSeconds / 60)) : 0;
      const incomplete = item.status === 'incomplete' || item.completedSetCount === 0 || !item.finishedAt;
      const name = escapeHtml(workoutTitleLabel(item.name));
      return `<li><button type="button" onclick="window.openWorkoutDetail(${htmlJsArg(item.id)})" aria-label="${trHtml('View')} ${name} ${trHtml('workout from')} ${date('long')}">
        <span><strong>${name}</strong><span>${date('short')} ${trHtml('{0} min', minutes)} ${item.completedSetCount} ${trHtml('sets')}${incomplete ? ` <em>${trHtml('Incomplete')}</em>` : ''}</span></span>
        <span class="plate-record-side"><b class="ui-number">${item.estimatedCalories ? trHtml('~{0} kcal', item.estimatedCalories) : '–'}</b>${item.totalVolume > 0 ? `<span class="ui-number">${trHtml('{0} kg vol', formatDisplayNumber(item.totalVolume))}</span>` : ''}</span>${icon('chevron_right')}</button></li>`;
    }).join('')}</ul>` : `<p>${trHtml('No workouts logged yet.')}</p>`}
  </section>`;
}

const WEIGHT_STEP = 2.5;
/** How wide a number is, in letter heights, so that 51.25 can be drawn on one line where 50 fits. */
const numberWidth = (text: string): string => [...text].reduce((sum, letter) => sum + (/\d/.test(letter) ? 0.67 : 0.3), 0).toFixed(2);

/** A workout under way: what to put on the bar, the sets as chips, and one bar at the bottom for the next thing to do. */
export function renderPlateActiveWorkout(workout: ActiveWorkoutSessionState): string {
  const { currentExerciseIndex: at, exercises, isPaused, restTimerSeconds } = workout;
  const exercise = exercises[at] ?? exercises[0]!;
  const timed = exercise.measurement === 'duration';
  const weighted = !timed && tracksWeight(exercise.name);
  const barbell = /barbell/i.test(exercise.name);
  const open = exercise.sets.findIndex(set => !set.completed);
  const setIndex = open < 0 ? exercise.sets.length - 1 : open;
  const set = exercise.sets[setIndex]!;
  const side = weighted && barbell ? platesPerSide(set.weightKg) : null;
  const reps = set.actualReps || set.targetReps;
  const setTo = (kg: number) => `window.updateActiveSetInput(${at}, ${setIndex}, '${Math.max(0, kg)}', null)`;
  const setReps = (count: number) => `window.updateActiveSetInput(${at}, ${setIndex}, null, '${Math.max(0, count)}')`;
  const kg = (value: number) => formatDisplayNumber(value, 2);
  const shown = weighted && set.weightKg > 0 ? kg(set.weightKg) : String(reps);
  const step = (id: string, onclick: string, label: string, sign: string) => `<button type="button" id="${id}" class="plate-round" onclick="${onclick}" aria-label="${escapeHtml(label)}">${icon(sign)}</button>`;
  const others = exercises.map((item, index) => ({ item, index })).filter(({ index }) => index !== at);
  const resting = restTimerSeconds !== null;
  const restLeft = resting ? Math.min(1, restTimerSeconds / Math.max(1, workout.restTimerTotal || restTimerSeconds)) * 100 : 0;
  const last = at >= exercises.length - 1;
  return `<div class="plate-screen plate-active flex flex-col min-h-screen">
    <header class="plate-head sticky top-0">
      <button type="button" id="active-workout-cancel" class="plate-round" onclick="window.cancelActiveWorkout()" aria-label="${trHtml('Cancel Workout')}">${icon('close')}</button>
      <p class="plate-pill plate-active-place">${escapeHtml(workoutTitleLabel(workout.presetTitle))} <b>${trHtml('exercise {0} of {1}', at + 1, exercises.length)}</b></p>
    </header>
    <main class="plate-main">
      <h1 class="plate-h2 is-large" tabindex="-1">${escapeHtml(exerciseLabel(exercise.name))}</h1>
      ${timed ? renderTimedSetControls(workout) : `<section class="set-stage" data-set="${at}-${setIndex}" data-weight="${weighted ? set.weightKg : 0}" aria-label="${trHtml('Set {0} of {1}', set.setNumber, exercise.sets.length)}">
        ${renderSetDiscs(weighted && set.weightKg > 0 ? set.weightKg : null, reps, barbell)}
        <p><strong class="ui-number" style="--wide:${numberWidth(shown)}">${shown}</strong> <span>${trHtml(weighted && set.weightKg > 0 ? 'kg' : 'reps')}</span>
          ${side ? `<small>${trHtml('{0} kg on each side', side.map(kg).join(' + '))}</small>` : ''}</p>
        <div>${weighted ? `${step('active-weight-down', setTo(set.weightKg - WEIGHT_STEP), tr('Less weight'), 'remove')}${step('active-weight-up', setTo(set.weightKg + WEIGHT_STEP), tr('More weight'), 'add')}`
          : `${step('active-reps-down', setReps(reps - 1), tr('Fewer reps'), 'remove')}${step('active-reps-up', setReps(reps + 1), tr('More reps'), 'add')}`}</div>
      </section>`}
      <section class="plate-pane set-pane">
        <div class="set-chips">${exercise.sets.map((item, index) => `<button type="button" id="active-set-complete-${at}-${index}" class="${index === setIndex && !item.completed ? 'is-current' : ''}" aria-pressed="${item.completed}" onclick="window.completeActiveSet(${at}, ${index})" aria-label="${trHtml(item.completed ? 'Undo set {0}' : 'Complete set {0}', item.setNumber)}"${workout.holdTimer || (timed && !item.completed) ? ' disabled' : ''}>
          ${item.completed ? icon('check') : ''}<b class="ui-number">${timed ? `${item.completed ? item.actualDurationSeconds ?? '–' : item.targetDurationSeconds ?? exercise.targetDurationSeconds ?? 45} ${trHtml('s')}` : `${weighted && item.weightKg > 0 ? `${kg(item.weightKg)} × ` : ''}${item.actualReps || item.targetReps}`}</b><span>${trHtml('plate-set', item.setNumber)}</span></button>`).join('')}</div>
        ${timed ? '' : `<details class="plate-details plate-row"><summary><span>${trHtml('Change weight or reps')}</span>${icon('expand_more')}</summary>
          <ul class="set-edit">${exercise.sets.map((item, index) => `<li><span>${trHtml('plate-set', item.setNumber)}</span>
            ${weighted ? `<label><input id="active-set-weight-${at}-${index}" type="number" min="0" step="0.25" inputmode="decimal" aria-label="${trHtml('Weight for set {0}', item.setNumber)}" value="${escapeHtml(item.weightKg === 0 ? '' : item.weightKg)}" placeholder="0" onchange="window.updateActiveSetInput(${at}, ${index}, this.value, null)">${trHtml('kg')}</label>` : ''}
            <label><input id="active-set-reps-${at}-${index}" type="number" min="0" step="1" inputmode="numeric" aria-label="${trHtml('Actual reps for set {0}', item.setNumber)}" value="${escapeHtml(item.actualReps)}" placeholder="${item.targetReps}" onchange="window.updateActiveSetInput(${at}, ${index}, null, this.value)">${trHtml('reps')}</label></li>`).join('')}</ul></details>`}
        <ul class="set-others" aria-label="${trHtml('Other exercises in this workout')}">${others.map(({ item }) => `<li>${escapeHtml(exerciseLabel(item.name))}<b class="ui-number">${item.sets.length} × ${item.measurement === 'duration' ? `${item.targetDurationSeconds ?? 45} ${trHtml('s')}` : item.sets[0]?.targetReps ?? 0}</b></li>`).join('')}</ul>
        <div class="set-move"><button type="button" id="active-previous-exercise" onclick="window.prevActiveExercise()"${at === 0 || workout.holdTimer ? ' disabled' : ''}>${icon('chevron_left')}${trHtml('Previous')}</button>
          <button type="button" id="active-next-exercise"${workout.holdTimer ? ' disabled' : ''} onclick="window.${last ? 'finishActiveWorkout' : 'nextActiveExercise'}()">${trHtml(last ? 'Finish Workout' : 'Next Exercise')}${icon(last ? 'flag' : 'chevron_right')}</button></div>
      </section>
      ${renderWorkoutAssistantMount(workout)}
      <section class="plate-pane set-more"><p>${escapeHtml(translatedMuscles(exercise.muscleGroup))} ${trHtml('• Rest')} ${exercise.restSeconds} ${trHtml('s')}</p>${renderExerciseIllustration(exercise.name)}</section>
    </main>
    <div class="set-bar">
      <div class="set-clock"><span>${trHtml(isPaused ? 'Paused at' : 'Time')} <b id="active-workout-timer-display" class="ui-number">${store.formatTimerString(workout.elapsedSeconds)}</b></span>
        <button type="button" id="active-workout-pause" onclick="window.togglePauseWorkout()">${trHtml(isPaused ? 'Resume' : 'Pause')}</button>
        <button type="button" id="active-workout-finish"${workout.holdTimer ? ' disabled' : ''} onclick="window.finishActiveWorkout()">${trHtml('Finish')}</button></div>
      ${resting ? `<div class="set-rest" style="--rest:${restLeft.toFixed(1)}%"><button type="button" onclick="window.openRestTimer()" aria-label="${trHtml('Open rest timer')}">${trHtml(workout.restTimerPaused || isPaused ? 'Rest paused' : 'Rest left')} <b id="active-rest-timer-compact" class="ui-number">${store.formatTimerString(restTimerSeconds)}</b></button>
        <button type="button" onclick="window.skipRestTimer()">${trHtml('Skip Rest')}</button></div>`
        : timed && open >= 0 ? '' : open >= 0 ? `<button type="button" id="active-set-done" data-complete-set class="plate-action" onclick="window.completeActiveSet(${at}, ${setIndex})">${trHtml('Set {0} done', set.setNumber)}</button>`
          : `<button type="button" id="active-set-done" class="plate-action" onclick="window.${last ? 'finishActiveWorkout' : 'nextActiveExercise'}()">${trHtml(last ? 'Finish Workout' : 'Next Exercise')}</button>`}
    </div>
  </div>`;
}
