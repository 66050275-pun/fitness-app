/** Checks the workout that waits in the vault for an answer: one that was not finished, or whose summary was not saved. */
import type { ActiveWorkoutSessionState, CompletedExercise, ExerciseSet, WorkoutDraft, WorkoutExercise, WorkoutHistoryEntry } from '../types/index.ts';

export const WORKOUT_DRAFT_KEY = 'nutriai_workout_draft';
export const WORKOUT_DRAFT_VERSION = 1;

const record = (raw: unknown): Record<string, unknown> => raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
const list = (raw: unknown): unknown[] => Array.isArray(raw) ? raw : [];
const text = (raw: unknown): string | null => typeof raw === 'string' && raw.trim() ? raw : null;
const amount = (raw: unknown): number | null => typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
const count = (raw: unknown): number | null => { const value = amount(raw); return value === null ? null : Math.floor(value); };
const moment = (raw: unknown): string | null => typeof raw === 'string' && Number.isFinite(Date.parse(raw)) ? raw : null;
const dateKey = (raw: unknown) => typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? { scheduledDate: raw } : {};

function cleanRepRange(raw: unknown): Pick<WorkoutExercise, 'repRange'> {
  const minRepTarget = count(record(raw).minRepTarget);
  const maxRepTarget = count(record(raw).maxRepTarget);
  return minRepTarget !== null && maxRepTarget !== null ? { repRange: { minRepTarget, maxRepTarget } } : {};
}

/** Without a weight and a number of reps there is no set. */
function cleanSet(raw: unknown): Omit<ExerciseSet, 'setNumber'> | null {
  const set = record(raw);
  const weightKg = amount(set.weightKg);
  const actualReps = count(set.actualReps);
  if (weightKg === null || actualReps === null) return null;
  const target = count(set.targetDurationSeconds);
  const held = count(set.actualDurationSeconds);
  return {
    targetReps: count(set.targetReps) ?? 0, actualReps, weightKg, completed: set.completed === true,
    ...(target !== null ? { targetDurationSeconds: target } : {}),
    ...(held !== null ? { actualDurationSeconds: held } : {}),
    ...(typeof set.isUserEdited === 'boolean' ? { isUserEdited: set.isUserEdited } : {}),
  };
}

function cleanExercise(raw: unknown): WorkoutExercise | null {
  const exercise = record(raw);
  const name = text(exercise.name);
  const sets = list(exercise.sets).flatMap(set => cleanSet(set) ?? []).map((set, index) => ({ setNumber: index + 1, ...set }));
  if (!name || !sets.length) return null;
  const target = count(exercise.targetDurationSeconds);
  const hint = record(exercise.progressionHint);
  const [previousWeightKg, startingWeightKg, targetReps] = [amount(hint.previousWeightKg), amount(hint.startingWeightKg), count(hint.targetReps)];
  return {
    id: text(exercise.id) ?? name, name, muscleGroup: text(exercise.muscleGroup) ?? '',
    targetSets: count(exercise.targetSets) || sets.length, targetReps: count(exercise.targetReps) ?? 0,
    restSeconds: count(exercise.restSeconds) ?? 60, sets,
    ...(exercise.measurement === 'duration' || exercise.measurement === 'reps' ? { measurement: exercise.measurement } : {}),
    ...(target !== null ? { targetDurationSeconds: target } : {}),
    ...cleanRepRange(exercise.repRange),
    ...(previousWeightKg !== null && startingWeightKg !== null && targetReps !== null
      ? { progressionHint: { previousWeightKg, startingWeightKg, targetReps, progressionTriggered: hint.progressionTriggered === true } } : {}),
  };
}

function cleanWorkout(raw: unknown): ActiveWorkoutSessionState | null {
  const workout = record(raw);
  const startedAt = moment(workout.startedAt);
  const listed = list(workout.exercises);
  const kept = listed.flatMap((item, index) => { const exercise = cleanExercise(item); return exercise ? [{ index, exercise }] : []; });
  if (!startedAt || !kept.length) return null;
  const exercises = kept.map(item => item.exercise);
  const wanted = count(workout.currentExerciseIndex) ?? 0;
  const place = kept.findIndex(item => item.index >= wanted);
  // A timer and a suggestion name their set by its place, which says nothing any more once something is missing.
  const isWhole = kept.length === listed.length && kept.every(({ index, exercise }) => list(record(listed[index]).sets).length === exercise.sets.length);
  const setAt = (exercise: number | null, set: number | null) => isWhole && exercise !== null && set !== null ? exercises[exercise]?.sets[set] : undefined;

  const rest = amount(workout.restTimerSeconds) || null;
  const hold = record(workout.holdTimer);
  const [holdExercise, holdSet, totalMs, remainingMs] = [count(hold.exerciseIndex), count(hold.setIndex), amount(hold.totalMs), amount(hold.remainingMs)];
  const held = setAt(holdExercise, holdSet);
  const isHeld = !!held && !held.completed && exercises[holdExercise!]!.measurement === 'duration' && !!totalMs && !!remainingMs && remainingMs <= totalMs;
  const tip = record(workout.overloadSuggestion);
  const [tipExercise, doneSet, nextSet] = [count(tip.exerciseIndex), count(tip.completedSetIndex), count(tip.nextSetIndex)];
  return {
    presetId: text(workout.presetId) ?? 'custom', presetTitle: text(workout.presetTitle) ?? 'Custom Routine',
    startTime: Date.parse(startedAt), startedAt,
    elapsedSeconds: count(workout.elapsedSeconds) ?? 0, awayMs: amount(workout.awayMs) ?? 0,
    isPaused: workout.isPaused === true,
    currentExerciseIndex: place < 0 ? exercises.length - 1 : place, exercises,
    // Both clocks come back stopped: only the person knows whether they still rest.
    restTimerSeconds: rest, restTimerTotal: Math.max(1, rest ?? 0, amount(workout.restTimerTotal) || 60),
    restTimerPaused: rest !== null, restTimerOpen: false, restTimerEndsAt: null,
    holdTimer: isHeld ? { exerciseIndex: holdExercise!, setIndex: holdSet!, totalMs: totalMs!, remainingMs: remainingMs!, endsAt: null, paused: true } : null,
    overloadSuggestion: setAt(tipExercise, doneSet) && setAt(tipExercise, nextSet)
      ? { exerciseIndex: tipExercise!, completedSetIndex: doneSet!, nextSetIndex: nextSet!, applied: tip.applied === true } : null,
    ...dateKey(workout.scheduledDate),
  };
}

function cleanCompletedExercise(raw: unknown): CompletedExercise | null {
  const exercise = record(raw);
  const exerciseName = text(exercise.exerciseName);
  const sets = list(exercise.sets).flatMap(item => {
    const set = record(item);
    // The history calls the reps that were done `reps`.
    const clean = cleanSet({ ...set, actualReps: set.reps });
    if (!clean) return [];
    const { actualReps: reps, isUserEdited: _, ...rest } = clean;
    const completedAt = moment(set.completedAt);
    return [{ ...rest, reps, restSeconds: count(set.restSeconds) ?? 60, ...(completedAt ? { completedAt } : {}) }];
  }).map((set, index) => ({ setNumber: index + 1, ...set }));
  if (!exerciseName || !sets.length) return null;
  return {
    exerciseId: text(exercise.exerciseId) ?? exerciseName, exerciseName, muscleGroups: text(exercise.muscleGroups) ?? '',
    measurement: exercise.measurement === 'duration' ? 'duration' : 'reps', ...cleanRepRange(exercise.repRange), sets,
  };
}

function cleanSummary(raw: unknown): WorkoutHistoryEntry | null {
  const summary = record(raw);
  const id = text(summary.id);
  const startedAt = moment(summary.startedAt);
  const exercises = list(summary.exercises).flatMap(item => cleanCompletedExercise(item) ?? []);
  if (!id || !startedAt || !exercises.length) return null;
  const done = exercises.flatMap(exercise => exercise.sets.filter(set => set.completed).map(set => exercise.measurement === 'duration' ? 0 : set.weightKg * set.reps));
  const name = text(summary.name) ?? 'Custom Routine';
  return {
    id, name, workoutType: text(summary.workoutType) ?? name, status: done.length ? 'completed' : 'incomplete',
    startedAt, finishedAt: moment(summary.finishedAt) ?? startedAt, durationSeconds: count(summary.durationSeconds) ?? 0, exercises,
    completedSetCount: done.length, totalVolume: done.reduce((total, volume) => total + volume, 0),
    estimatedCalories: count(summary.estimatedCalories), ...dateKey(summary.scheduledDate),
  };
}

/** Null when there is nothing to go on with. Broken exercises and sets are left out, and the rest is kept. */
export function sanitizeWorkoutDraft(raw: unknown): WorkoutDraft | null {
  const draft = record(raw);
  if (draft.version !== WORKOUT_DRAFT_VERSION) return null;
  const workout = cleanWorkout(draft.workout);
  const summary = workout ? null : cleanSummary(draft.summary);
  if (!workout && !summary) return null;
  // Without the time of the save, the clock says how long the workout had lasted.
  const savedAt = amount(draft.savedAt) ?? (workout ? workout.startTime + workout.elapsedSeconds * 1000 + workout.awayMs! : 0);
  return { savedAt, workout, summary };
}
