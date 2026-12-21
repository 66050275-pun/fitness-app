import type { EquipmentId, RecommendationFocus, TrainingPlace, WorkoutHistoryEntry } from '../types/index.ts';
import { musclesForExercise, type Muscle } from '../data/exerciseMuscles.ts';
import { EXERCISE_CATALOG, catalogExerciseById, findCatalogExercise, normalizeExerciseName, type CatalogExercise } from '../data/exerciseCatalog.ts';
import { CATALOG_EQUIPMENT, EQUIPMENT_IDS, isExerciseDoable } from '../data/exerciseRequirements.ts';

type Place = Pick<TrainingPlace, 'equipment'>;

export interface RecommendedExercise {
  exerciseId: string;
  slot: Muscle;
  sets: number;
  reps: number;
  restSeconds: number;
  /** The slot muscle this exercise was picked for, and whether that is its main one. */
  why: { muscle: Muscle; role: 'main' | 'assist' };
}
export interface WorkoutRecommendation {
  exercises: RecommendedExercise[];
  skippedSlots: Muscle[];
  unlockHint: { equipment: EquipmentId; extraExercises: number } | null;
}

export const FOCUS_SLOTS: Readonly<Record<RecommendationFocus, readonly (readonly Muscle[])[]>> = {
  full_body: [['quads', 'glutes'], ['hamstrings'], ['chest'], ['lats', 'midBack'], ['frontDelts', 'sideDelts'], ['abs']],
  upper: [['chest'], ['lats'], ['midBack'], ['sideDelts', 'frontDelts'], ['biceps'], ['triceps']],
  lower: [['quads'], ['glutes'], ['hamstrings'], ['adductors', 'glutes'], ['calves'], ['abs']],
  push: [['chest'], ['chest'], ['frontDelts'], ['sideDelts'], ['triceps']],
  pull: [['lats'], ['midBack'], ['rearDelts'], ['biceps'], ['traps', 'lowerBack']],
  core: [['abs'], ['obliques'], ['lowerBack'], ['hipFlexors']],
};
export const FOCUS_IDS = Object.keys(FOCUS_SLOTS) as RecommendationFocus[];
export const FOCUS_LABELS: Readonly<Record<RecommendationFocus, string>> = {
  full_body: 'Full body', upper: 'Upper body', lower: 'Lower body', push: 'Push', pull: 'Pull', core: 'Core',
};

/** Equipment whose weight can go up over time, so it beats bodyweight for the same muscle. */
const LOADABLE: ReadonlySet<EquipmentId> = new Set<EquipmentId>(['dumbbell', 'barbell', 'kettlebell', 'cable', 'machine']);
const isLoaded = (exercise: CatalogExercise): boolean => exercise.exerciseType === 'weight_reps'
  && (CATALOG_EQUIPMENT[exercise.equipment] ?? []).some(item => LOADABLE.has(item));
const trains = (exercise: CatalogExercise, muscles: readonly Muscle[]): boolean => exercise.muscles.some(muscle => muscles.includes(muscle));

/** Catalog ids with at least one completed set in the last two completed workouts. */
function recentlyUsed(workoutHistory: readonly WorkoutHistoryEntry[]): ReadonlySet<string | undefined> {
  const finished = (workout: WorkoutHistoryEntry) => Date.parse(workout.finishedAt || workout.startedAt) || 0;
  return new Set(workoutHistory
    .filter(workout => workout.status === 'completed')
    .sort((a, b) => finished(b) - finished(a))
    .slice(0, 2)
    .flatMap(workout => workout.exercises)
    .filter(exercise => exercise.sets.some(set => set.completed))
    .map(exercise => findCatalogExercise(exercise.exerciseName)?.id));
}

/** The one missing piece of equipment that would open up the most exercises for this focus. */
function bestUnlock(available: ReadonlySet<EquipmentId>, muscles: readonly Muscle[]): WorkoutRecommendation['unlockHint'] {
  const locked = EXERCISE_CATALOG.filter(exercise => trains(exercise, muscles) && !isExerciseDoable(exercise.id, available));
  let best: WorkoutRecommendation['unlockHint'] = null;
  for (const equipment of EQUIPMENT_IDS) {
    const extraExercises = locked.filter(exercise => isExerciseDoable(exercise.id, new Set([...available, equipment]))).length;
    if (extraExercises > (best?.extraExercises ?? 0)) best = { equipment, extraExercises };
  }
  return best;
}

/**
 * Fills each muscle slot of the focus with an exercise the place has the equipment for.
 * Pure and repeatable: no randomness, network or AI. `variant` n takes the n-th best option per slot, wrapping round.
 */
export function recommendWorkout({ place, focus, workoutHistory, variant }: {
  place: Place; focus: RecommendationFocus; workoutHistory: readonly WorkoutHistoryEntry[]; variant: number;
}): WorkoutRecommendation {
  const available = new Set(place.equipment);
  const doable = EXERCISE_CATALOG.filter(exercise => isExerciseDoable(exercise.id, available));
  const recent = recentlyUsed(workoutHistory);
  const used = new Set<string>();
  const exercises: RecommendedExercise[] = [];
  const skippedSlots: Muscle[] = [];

  for (const slot of FOCUS_SLOTS[focus]) {
    const isMain = (exercise: CatalogExercise) => slot.includes(exercise.muscles[0]!);
    const score = (exercise: CatalogExercise) => (isMain(exercise) ? 3 : 1) + (isLoaded(exercise) ? 2 : 0) - (recent.has(exercise.id) ? 2 : 0);
    // Sorting is stable, so equal scores stay in catalog order.
    const ranked = doable.filter(exercise => !used.has(exercise.id) && trains(exercise, slot)).sort((a, b) => score(b) - score(a));
    const pick = ranked[variant % ranked.length];
    if (!pick) { skippedSlots.push(slot[0]!); continue; }
    used.add(pick.id);
    exercises.push({
      exerciseId: pick.id, slot: slot[0]!, sets: pick.defaultSets, reps: pick.defaultReps, restSeconds: pick.restSeconds,
      why: { muscle: pick.muscles.find(muscle => slot.includes(muscle))!, role: isMain(pick) ? 'main' : 'assist' },
    });
  }
  return { exercises, skippedSlots, unlockHint: bestUnlock(available, FOCUS_SLOTS[focus].flat()) };
}

/** Skipped muscles that nothing else in the workout trains either, each named once. */
export function untrainedMuscles({ exercises, skippedSlots }: Pick<WorkoutRecommendation, 'exercises' | 'skippedSlots'>): Muscle[] {
  const trained = new Set(exercises.flatMap(exercise => catalogExerciseById(exercise.exerciseId)?.muscles ?? []));
  return [...new Set(skippedSlots)].filter(muscle => !trained.has(muscle));
}

/** Whether the place has the equipment for a saved exercise. Movements the catalog does not know are never held back. */
export function canDoAt(place: Place, exerciseName: string): boolean {
  const exercise = findCatalogExercise(exerciseName);
  return !exercise || isExerciseDoable(exercise.id, new Set(place.equipment));
}

/**
 * A replacement the place has the equipment for: same first muscle if there is one, otherwise any shared muscle.
 * Among those, loaded movements win, then the most muscles in common, then the closest name
 * ("Barbell Bench Press" becomes "Dumbbell Bench Press"), then catalog order.
 */
export function findSwap(exerciseName: string, place: Place, excludeIds: readonly string[]): CatalogExercise | null {
  const muscles = musclesForExercise(exerciseName);
  if (!muscles?.length) return null;
  const available = new Set(place.equipment);
  const excluded = new Set([...excludeIds, findCatalogExercise(exerciseName)?.id]);
  const candidates = EXERCISE_CATALOG.filter(exercise => !excluded.has(exercise.id) && trains(exercise, muscles) && isExerciseDoable(exercise.id, available));
  const sameFirst = candidates.filter(exercise => exercise.muscles[0] === muscles[0]);
  const originalWords = normalizeExerciseName(exerciseName).split(' ');
  const shared = (exercise: CatalogExercise) => exercise.muscles.filter(muscle => muscles.includes(muscle)).length;
  const likeness = (exercise: CatalogExercise) => {
    const words = normalizeExerciseName(exercise.name).split(' ');
    return words.filter(word => originalWords.includes(word)).length / words.length;
  };
  return (sameFirst.length ? sameFirst : candidates).sort((a, b) =>
    Number(isLoaded(b)) - Number(isLoaded(a)) || shared(b) - shared(a) || likeness(b) - likeness(a))[0] ?? null;
}

/** A swap for one exercise of a workout, never one that is already elsewhere in it. */
export function findDraftSwap(draft: readonly { name: string }[], index: number, place: Place): CatalogExercise | null {
  const current = draft[index];
  if (!current) return null;
  return findSwap(current.name, place, draft.flatMap(exercise => findCatalogExercise(exercise.name)?.id ?? []));
}
