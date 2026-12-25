import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB } from 'fake-indexeddb';
import './support/app-modules.ts';
import { applyLook } from '../src/utils/look.ts';
import { EXERCISE_CATALOG, catalogExerciseById } from '../src/data/exerciseCatalog.ts';
import {
  CATALOG_EQUIPMENT, EQUIPMENT_GROUPS, EQUIPMENT_IDS, EQUIPMENT_LABELS, EXERCISE_REQUIREMENT_OVERRIDES,
  PLACE_KIND_STARTER_EQUIPMENT, equipmentFor, isExerciseDoable, requirementsFor,
} from '../src/data/exerciseRequirements.ts';
import { FOCUS_IDS, FOCUS_LABELS, FOCUS_SLOTS, canDoAt, findDraftSwap, findSwap, recommendWorkout, untrainedMuscles } from '../src/utils/trainingRecommendation.ts';
import { workoutTitleLabel } from '../src/i18n/fitnessLabels.ts';
import { setLanguage, tr } from '../src/i18n/index.ts';
import { escapeHtml } from '../src/utils/sanitize.ts';
import { TRAINING_PLACE_KIND_LABELS, sanitizeActiveTrainingPlaceId, sanitizeTrainingPlaces } from '../src/services/trainingPlaces.ts';
import type { EquipmentId, RecommendationFocus, TrainingPlace, WorkoutHistoryEntry } from '../src/types/index.ts';

const having = (...equipment: EquipmentId[]) => new Set<EquipmentId>(equipment);
const at = (...equipment: EquipmentId[]) => ({ equipment });
const recommend = (equipment: EquipmentId[], focus: RecommendationFocus, variant = 0, workoutHistory: WorkoutHistoryEntry[] = []) =>
  recommendWorkout({ place: at(...equipment), focus, variant, workoutHistory });
const idsOf = (result: ReturnType<typeof recommend>) => result.exercises.map(exercise => exercise.exerciseId);
const tagOf = (id: string) => catalogExerciseById(id)!.equipment;
const nameOf = (id: string) => catalogExerciseById(id)!.name;

/** A saved workout, the way the app stores one: exercises are recorded by name. */
function workout(daysAgo: number, exerciseIds: string[], options: { status?: 'completed' | 'incomplete'; setsDone?: boolean } = {}): WorkoutHistoryEntry {
  const finishedAt = new Date(Date.UTC(2026, 11, 21, 10) - daysAgo * 86_400_000).toISOString();
  return {
    id: `workout-${daysAgo}`, name: 'Full Body', workoutType: 'Full Body', status: options.status ?? 'completed',
    startedAt: finishedAt, finishedAt, durationSeconds: 1800, completedSetCount: 3, totalVolume: 0, estimatedCalories: null,
    exercises: exerciseIds.map(id => ({
      exerciseId: `ex-${id}`, exerciseName: nameOf(id), muscleGroups: '',
      sets: [{ setNumber: 1, weightKg: 0, reps: 10, completed: options.setsDone ?? true }],
    })),
  };
}

// ---------------------------------------------------------------- requirements

test('every catalog equipment name is mapped to equipment the user can tick', () => {
  const unmapped = [...new Set(EXERCISE_CATALOG.map(exercise => exercise.equipment))].filter(name => !(name in CATALOG_EQUIPMENT));
  assert.deepEqual(unmapped, []);
  assert.deepEqual(CATALOG_EQUIPMENT.Bodyweight, []);
  assert.deepEqual(CATALOG_EQUIPMENT.Wall, []);
  assert.deepEqual(CATALOG_EQUIPMENT['Pull-up Bar'], ['pull_up_bar']);
  assert.deepEqual(CATALOG_EQUIPMENT.Box, ['box_step']);
});

test('every override points at a real catalog exercise and uses known equipment', () => {
  const known = new Set<string>(EQUIPMENT_IDS);
  for (const [id, alternatives] of Object.entries(EXERCISE_REQUIREMENT_OVERRIDES)) {
    assert.ok(catalogExerciseById(id), `${id} is not in the catalog`);
    assert.ok(alternatives.length > 0, `${id} could never be done`);
    for (const set of alternatives) assert.ok(set.length > 0 && set.every(item => known.has(item)), `${id}: ${set}`);
  }
});

test('the movements named in the plan carry exactly the requirements it lists', () => {
  const dumbbellBench: EquipmentId[][] = [['dumbbell', 'bench']];
  const barbellBench: EquipmentId[][] = [['barbell', 'bench']];
  const expected: Record<string, EquipmentId[][]> = {
    'pull-up': [['pull_up_bar']], 'neutral-grip-pull-up': [['pull_up_bar']], 'chin-up': [['pull_up_bar']],
    'weighted-pull-up': [['pull_up_bar']], 'weighted-chin-up': [['pull_up_bar']], 'hanging-leg-raise': [['pull_up_bar']],
    'dip': [['dip_bars']], 'chest-dip': [['dip_bars']], 'weighted-dip': [['dip_bars']],
    'inverted-row': [['dip_bars'], ['machine']],
    'bench-dip': [['bench'], ['chair']], 'nordic-hamstring-curl': [['bench'], ['chair']],
    'dumbbell-bench-press': dumbbellBench, 'incline-dumbbell-press': dumbbellBench, 'decline-dumbbell-press': dumbbellBench,
    'dumbbell-fly': dumbbellBench, 'dumbbell-incline-fly': dumbbellBench, 'seated-dumbbell-press': dumbbellBench,
    'incline-dumbbell-curl': dumbbellBench, 'spider-curl': dumbbellBench,
    'bulgarian-split-squat': [['dumbbell', 'bench'], ['dumbbell', 'box_step'], ['dumbbell', 'chair']],
    'step-up': [['dumbbell', 'bench'], ['dumbbell', 'box_step'], ['dumbbell', 'chair']],
    'dumbbell-hip-thrust': [['dumbbell', 'bench'], ['dumbbell', 'chair']],
    'bench-press': barbellBench, 'incline-bench-press': barbellBench, 'decline-bench-press': barbellBench,
    'close-grip-bench-press': barbellBench, 'hip-thrust': barbellBench,
    'squat': [['barbell', 'squat_rack']], 'front-squat': [['barbell', 'squat_rack']],
  };
  for (const [id, sets] of Object.entries(expected)) assert.deepEqual(requirementsFor(id), sets, id);
});

test('a pull-up needs a bar: dumbbells alone are not enough', () => {
  assert.equal(isExerciseDoable('pull-up', having('dumbbell')), false);
  assert.equal(isExerciseDoable('pull-up', having('pull_up_bar')), true);
});

test('a dumbbell bench press needs the bench as well as the dumbbells', () => {
  assert.equal(isExerciseDoable('dumbbell-bench-press', having('dumbbell')), false);
  assert.equal(isExerciseDoable('dumbbell-bench-press', having('bench')), false);
  assert.equal(isExerciseDoable('dumbbell-bench-press', having('dumbbell', 'bench')), true);
});

test('a bench dip also works on a chair', () => {
  assert.equal(isExerciseDoable('bench-dip', having()), false);
  assert.equal(isExerciseDoable('bench-dip', having('chair')), true);
});

test('floor and wall movements need nothing', () => {
  for (const id of ['push-up', 'bodyweight-squat', 'crunch', 'wall-push-up', 'wall-walk']) assert.equal(isExerciseDoable(id, having()), true, id);
});

test('other movements whose tag hides a requirement are caught too', () => {
  const cases: [id: string, lacking: EquipmentId[], enough: EquipmentId[]][] = [
    ['skull-crusher', ['barbell'], ['barbell', 'bench']],
    ['dumbbell-skull-crusher', ['dumbbell'], ['dumbbell', 'bench']],
    ['single-dumbbell-skullcrusher', ['dumbbell'], ['dumbbell', 'bench']],
    ['one-arm-dumbbell-row', ['dumbbell'], ['dumbbell', 'chair']],
    ['tricep-kickback', ['dumbbell'], ['dumbbell', 'bench']],
    ['concentration-curl', ['dumbbell'], ['dumbbell', 'chair']],
    ['incline-cable-fly', ['cable'], ['cable', 'bench']],
    ['smith-machine-bench-press', ['machine'], ['machine', 'bench']],
    ['smith-machine-hip-thrust', ['machine'], ['machine', 'bench']],
    ['smith-machine-bulgarian-split-squat', ['machine'], ['machine', 'box_step']],
    ['good-morning', ['barbell'], ['barbell', 'squat_rack']],
    ['rack-pull', ['barbell'], ['barbell', 'squat_rack']],
    ['front-foot-elevated-split-squat', ['dumbbell'], ['dumbbell', 'box_step']],
    ['deficit-reverse-lunge', ['dumbbell'], ['dumbbell', 'weight_plate']],
    ['heel-elevated-goblet-squat', ['dumbbell'], ['dumbbell', 'weight_plate']],
    ['incline-push-up', [], ['chair']],
    ['decline-push-up', [], ['bench']],
    ['feet-elevated-pike-push-up', [], ['box_step']],
    ['weighted-push-up', [], ['weight_plate']],
    ['dragon-flag', [], ['bench']],
    ['back-extension', ['bench'], ['machine']],
    ['glute-focused-back-extension', ['bench'], ['machine']],
    ['ab-wheel', ['dumbbell'], ['barbell', 'weight_plate']],
    ['assisted-pistol-squat', [], ['doorway']],
    ['towel-pull-up', ['towel'], ['towel', 'pull_up_bar']],
    ['banded-hip-thrust', ['resistance_band'], ['resistance_band', 'bench']],
    ['banded-seated-hip-abduction', ['resistance_band'], ['resistance_band', 'chair']],
    ['banded-lat-pulldown', ['resistance_band'], ['resistance_band', 'doorway']],
    ['banded-face-pull', ['resistance_band'], ['resistance_band', 'squat_rack']],
    ['banded-pallof-press', ['resistance_band'], ['resistance_band', 'pull_up_bar']],
    ['banded-woodchop', ['resistance_band'], ['resistance_band', 'doorway']],
  ];
  for (const [id, lacking, enough] of cases) {
    assert.equal(isExerciseDoable(id, having(...lacking)), false, `${id} should not be doable with only [${lacking}]`);
    assert.equal(isExerciseDoable(id, having(...enough)), true, `${id} should be doable with [${enough}]`);
  }
});

test('a box, a bench and a chair stand in for each other where the movement allows it', () => {
  for (const id of ['chair-dip']) for (const seat of ['chair', 'bench'] as const) assert.equal(isExerciseDoable(id, having(seat)), true, `${id} on ${seat}`);
  for (const id of ['single-leg-box-squat', 'step-down']) {
    for (const surface of ['box_step', 'bench', 'chair'] as const) assert.equal(isExerciseDoable(id, having(surface)), true, `${id} on ${surface}`);
    assert.equal(isExerciseDoable(id, having('dumbbell')), false, id);
  }
});

test('an exercise can say which of its alternatives the place covers', () => {
  assert.deepEqual(equipmentFor('step-up', having('chair', 'dumbbell')), ['dumbbell', 'chair']);
  assert.deepEqual(equipmentFor('push-up', having('dumbbell')), []);
  assert.equal(equipmentFor('step-up', having('dumbbell')), null);
});

test('an exercise the catalog does not know is never blocked', () => {
  assert.equal(isExerciseDoable('my-own-movement', having()), true);
});

test('each kind of place pre-ticks the equipment the plan lists', () => {
  const homeItems: EquipmentId[] = ['chair', 'towel', 'doorway'];
  assert.deepEqual([...PLACE_KIND_STARTER_EQUIPMENT.gym].sort(), EQUIPMENT_IDS.filter(id => !homeItems.includes(id)).sort());
  assert.deepEqual([...PLACE_KIND_STARTER_EQUIPMENT.condo_gym].sort(), ['bench', 'cable', 'dumbbell', 'machine']);
  assert.deepEqual([...PLACE_KIND_STARTER_EQUIPMENT.home].sort(), [...homeItems].sort());
  assert.deepEqual([...PLACE_KIND_STARTER_EQUIPMENT.outdoor].sort(), ['bench', 'dip_bars', 'pull_up_bar']);
  assert.deepEqual(PLACE_KIND_STARTER_EQUIPMENT.other, []);
});

test('the checkbox groups offer all 16 kinds of equipment exactly once', () => {
  const offered = EQUIPMENT_GROUPS.flatMap(group => [...group.items]);
  assert.equal(offered.length, 16);
  assert.equal(new Set(offered).size, 16);
  assert.deepEqual([...EQUIPMENT_IDS], offered);
});

// ------------------------------------------------------------- recommendations

test('a place with only dumbbells is never given anything that needs a bench, a bar, a cable or a machine', () => {
  for (const focus of FOCUS_IDS) for (let variant = 0; variant < 25; variant++) {
    const ids = idsOf(recommend(['dumbbell'], focus, variant));
    assert.ok(ids.length >= 4, `${focus} should be a real workout, got ${ids}`);
    for (const id of ids) {
      assert.ok(['Dumbbell', 'Bodyweight', 'Wall'].includes(tagOf(id)), `${focus} #${variant}: ${id} is tagged ${tagOf(id)}`);
      assert.ok(requirementsFor(id).some(set => set.every(item => item === 'dumbbell')), `${focus} #${variant}: ${id}`);
    }
  }
});

test('a place with no equipment is given bodyweight exercises only', () => {
  for (const focus of FOCUS_IDS) for (let variant = 0; variant < 25; variant++) {
    const ids = idsOf(recommend([], focus, variant));
    assert.ok(ids.length >= 3, `${focus} should still have something to do`);
    for (const id of ids) {
      assert.ok(['Bodyweight', 'Wall'].includes(tagOf(id)), `${focus} #${variant}: ${id} is tagged ${tagOf(id)}`);
      assert.ok(requirementsFor(id).some(set => set.length === 0), `${focus} #${variant}: ${id}`);
    }
  }
});

test('a full gym fills every slot of every focus, in order', () => {
  for (const focus of FOCUS_IDS) {
    const result = recommend([...PLACE_KIND_STARTER_EQUIPMENT.gym], focus);
    assert.equal(result.exercises.length, FOCUS_SLOTS[focus].length, focus);
    assert.deepEqual(result.skippedSlots, [], focus);
    result.exercises.forEach((exercise, index) => {
      const muscles = catalogExerciseById(exercise.exerciseId)!.muscles;
      const slot = FOCUS_SLOTS[focus][index]!;
      assert.equal(exercise.slot, slot[0]);
      assert.ok(muscles.some(muscle => slot.includes(muscle)), `${exercise.exerciseId} does not train ${slot}`);
      assert.ok(slot.includes(exercise.why.muscle), `${exercise.exerciseId} is here for ${exercise.why.muscle}, not ${slot}`);
      assert.equal(exercise.why.role, exercise.why.muscle === muscles[0] ? 'main' : 'assist');
    });
  }
});

test('each exercise says which muscle it was picked for, and whether that is its main one', () => {
  const [legs, , , back] = recommend([], 'full_body').exercises;
  assert.deepEqual([legs!.exerciseId, legs!.why], ['glute-bridge', { muscle: 'glutes', role: 'main' }]);
  assert.deepEqual([back!.exerciseId, back!.why], ['prone-t-raise', { muscle: 'midBack', role: 'assist' }], 'rear shoulders first, mid back second');
});

test('sets, reps and rest are the catalog defaults', () => {
  const { exercises } = recommend(['dumbbell'], 'full_body');
  assert.equal(exercises.length, 6);
  for (const { exerciseId, sets, reps, restSeconds } of exercises) {
    const exercise = catalogExerciseById(exerciseId)!;
    assert.deepEqual([sets, reps, restSeconds], [exercise.defaultSets, exercise.defaultReps, exercise.restSeconds]);
  }
});

test('weights win over bodyweight for the same muscle when the place has them', () => {
  const bodyweight = recommend([], 'lower').exercises[0]!;
  const loaded = recommend(['dumbbell'], 'lower').exercises[0]!;
  assert.equal(tagOf(bodyweight.exerciseId), 'Bodyweight');
  assert.equal(tagOf(loaded.exerciseId), 'Dumbbell');
  assert.equal(catalogExerciseById(loaded.exerciseId)!.muscles[0], 'quads');
});

test('the same input always gives the same workout and leaves the input alone', () => {
  const history = [workout(1, ['push-up', 'goblet-squat']), workout(3, ['dumbbell-bent-over-row'])];
  const before = structuredClone(history);
  for (const focus of FOCUS_IDS) {
    assert.ok(recommend(['dumbbell'], focus, 2, history).exercises.length > 0, focus);
    assert.deepEqual(recommend(['dumbbell'], focus, 2, history), recommend(['dumbbell'], focus, 2, history));
    assert.deepEqual(recommend(['dumbbell'], focus, 2, [...history].reverse()), recommend(['dumbbell'], focus, 2, history), 'stored order must not matter');
  }
  assert.deepEqual(history, before);
});

test('no workout repeats an exercise', () => {
  for (const focus of FOCUS_IDS) for (let variant = 0; variant < 25; variant++) {
    const ids = idsOf(recommend(['dumbbell', 'bench'], focus, variant));
    assert.ok(ids.length >= 4, `${focus} #${variant}`);
    assert.equal(new Set(ids).size, ids.length, `${focus} #${variant}: ${ids}`);
  }
});

test('asking for other options changes the workout', () => {
  for (const focus of FOCUS_IDS) assert.notDeepEqual(idsOf(recommend(['dumbbell'], focus, 1)), idsOf(recommend(['dumbbell'], focus, 0)), focus);
});

test('other options go through every candidate for a slot once, then start again', () => {
  const candidates = EXERCISE_CATALOG.filter(exercise => isExerciseDoable(exercise.id, having('dumbbell'))
    && exercise.muscles.some(muscle => muscle === 'chest')).length;
  const firstSlot = Array.from({ length: candidates + 1 }, (_, variant) => idsOf(recommend(['dumbbell'], 'push', variant))[0]);
  assert.equal(new Set(firstSlot.slice(0, candidates)).size, candidates);
  assert.equal(firstSlot[candidates], firstSlot[0]);
});

test('exercises from the last two completed workouts are ranked lower', () => {
  const [first] = idsOf(recommend(['dumbbell'], 'push'));
  const afterOne = idsOf(recommend(['dumbbell'], 'push', 0, [workout(1, [first!])]));
  assert.ok(!afterOne.slice(0, 2).includes(first!), 'done yesterday, so other chest exercises come first');
  const afterTwo = idsOf(recommend(['dumbbell'], 'push', 0, [workout(1, ['crunch']), workout(2, [first!])]));
  assert.ok(!afterTwo.slice(0, 2).includes(first!), 'the workout before that still counts');
});

test('older, unfinished and untouched exercises are not held back', () => {
  const [first] = idsOf(recommend(['dumbbell'], 'push'));
  const older = [workout(1, ['crunch']), workout(2, ['crunch']), workout(3, [first!])];
  assert.equal(idsOf(recommend(['dumbbell'], 'push', 0, older))[0], first, 'three workouts ago');
  assert.equal(idsOf(recommend(['dumbbell'], 'push', 0, [workout(1, [first!], { status: 'incomplete' })]))[0], first, 'unfinished workout');
  assert.equal(idsOf(recommend(['dumbbell'], 'push', 0, [workout(1, [first!], { setsDone: false })]))[0], first, 'no set was completed');
});

test('a slot with nothing doable is reported, along with the one piece of equipment that would help most', () => {
  const result = recommend([], 'pull');
  assert.deepEqual(result.skippedSlots, ['lats', 'biceps']);
  assert.ok(!result.exercises.some(exercise => ['lats', 'biceps'].includes(exercise.slot)));

  const trainsPull = EXERCISE_CATALOG.filter(exercise => exercise.muscles.some(muscle => FOCUS_SLOTS.pull.flat().includes(muscle)));
  const extra = (item: EquipmentId) => trainsPull.filter(exercise => !isExerciseDoable(exercise.id, having()) && isExerciseDoable(exercise.id, having(item))).length;
  const best = Math.max(...EQUIPMENT_IDS.map(extra));
  assert.ok(result.unlockHint);
  assert.equal(result.unlockHint.extraExercises, best);
  assert.equal(extra(result.unlockHint.equipment), best);
});

test('the hint only names equipment the place lacks, and is empty when nothing would help', () => {
  for (const focus of FOCUS_IDS) {
    const hint = recommend(['dumbbell', 'bench', 'machine'], focus).unlockHint;
    assert.ok(hint && !['dumbbell', 'bench', 'machine'].includes(hint.equipment), focus);
    assert.equal(recommend([...EQUIPMENT_IDS], focus).unlockHint, null, focus);
  }
});

test('a skipped muscle is only called untrained when nothing else in the workout trains it', () => {
  const exercises = recommend(['dumbbell'], 'push').exercises;
  assert.deepEqual(untrainedMuscles({ exercises, skippedSlots: ['chest', 'lats', 'lats'] }), ['lats']);
  assert.deepEqual(untrainedMuscles(recommend([], 'pull')), ['lats', 'biceps']);
});

// ----------------------------------------------------------------------- swaps

test('a swap keeps the first muscle and fits the place', () => {
  const equipment: EquipmentId[] = ['dumbbell'];
  for (const name of ['Barbell Squat', 'Bench Press', 'Lat Pulldown', 'Romanian Deadlift', 'Leg Curl', 'Standing Calf Raise', 'Triceps Pushdown', 'Face Pull']) {
    const original = EXERCISE_CATALOG.find(exercise => exercise.name === name || exercise.aliases.includes(name))!;
    const swap = findSwap(name, at(...equipment), []);
    assert.ok(swap, name);
    assert.equal(swap.muscles[0], original.muscles[0], `${name} -> ${swap.name}`);
    assert.ok(isExerciseDoable(swap.id, having(...equipment)), `${name} -> ${swap.name}`);
  }
});

test('a swap prefers the closest loaded match', () => {
  assert.equal(findSwap('Lat Pulldown', at('dumbbell'), [])?.id, 'dumbbell-bent-over-row');
  assert.equal(findSwap('Bench Press', at('dumbbell', 'bench'), [])?.id, 'dumbbell-bench-press', 'the same movement, not just the same muscle');
  assert.equal(findSwap('Romanian Deadlift', at('dumbbell'), [])?.id, 'dumbbell-romanian-deadlift');
});

test('when no exercise shares the first muscle, a swap shares another one', () => {
  const swap = findSwap('Lat Pulldown', at(), []);
  assert.ok(swap && swap.muscles[0] !== 'lats' && swap.muscles.includes('midBack'), swap?.name);
});

test('a swap never offers the same exercise or one already in the workout', () => {
  const first = findSwap('Leg Press', at('dumbbell'), [])!;
  const second = findSwap('Leg Press', at('dumbbell'), [first.id])!;
  assert.notEqual(second.id, first.id);
  assert.notEqual(findSwap('Goblet Squat', at('dumbbell'), [])?.id, 'goblet-squat');
});

test('a swap for one exercise of a workout looks at the rest of that workout', () => {
  const draft = [{ name: 'Leg Press' }, { name: findSwap('Leg Press', at('dumbbell'), [])!.name }];
  const swap = findDraftSwap(draft, 0, at('dumbbell'));
  assert.ok(swap);
  assert.notEqual(swap.name, draft[1]!.name);
  assert.equal(findDraftSwap([{ name: 'Leg Press' }], 0, at('dumbbell'))!.name, draft[1]!.name);
  assert.equal(findDraftSwap(draft, 5, at('dumbbell')), null);
});

test('an exercise fits a place by its saved name, and one the catalog does not know always fits', () => {
  assert.equal(canDoAt(at('dumbbell'), 'Bench Press'), false);
  assert.equal(canDoAt(at('barbell', 'bench'), 'Bench Press'), true);
  assert.equal(canDoAt(at(), 'Plank'), true, 'part of the Full Body preset, but not in the catalog');
});

test('there is no swap when nothing fits', () => {
  assert.equal(findSwap('EZ-Bar Curl', at(), []), null, 'biceps need something to pull on');
  assert.equal(findSwap('A movement I made up', at('dumbbell'), []), null);
});

// --------------------------------------------------------------- stored places

const stored = (over: Record<string, unknown> = {}) => ({
  id: 'place-1', name: 'Home', kind: 'home', equipment: ['chair', 'towel'],
  createdAt: '2026-12-01T08:00:00.000Z', updatedAt: '2026-12-02T08:00:00.000Z', ...over,
});

test('a valid saved place is kept exactly as it is', () => {
  assert.deepEqual(sanitizeTrainingPlaces([stored()]), [stored()]);
});

test('places without a usable name or id are dropped', () => {
  const bad = [stored({ name: '' }), stored({ name: '   ' }), stored({ name: '\u0000\u0007\n' }), stored({ name: 42 }), stored({ name: undefined }),
    stored({ id: '' }), stored({ id: '  ' }), stored({ id: 7 }), null, 'Home', []];
  assert.deepEqual(sanitizeTrainingPlaces([...bad, stored()]), [stored()]);
  for (const raw of [undefined, null, 'x', {}, 3]) assert.deepEqual(sanitizeTrainingPlaces(raw), []);
});

test('names are trimmed, cut to 40 characters and lose control characters', () => {
  const nameOfPlace = (name: string) => sanitizeTrainingPlaces([stored({ name })])[0]?.name;
  assert.equal(nameOfPlace('  Condo\u0007 gym \n'), 'Condo gym');
  assert.equal(nameOfPlace('x'.repeat(60)), 'x'.repeat(40));
  assert.equal(nameOfPlace('💪'.repeat(41)), '💪'.repeat(40), 'an emoji is never cut in half');
  assert.equal(nameOfPlace(`${'a'.repeat(39)} b`), 'a'.repeat(39), 'no space left hanging after the cut');
  assert.equal(nameOfPlace('คอนโดชั้น 5'), 'คอนโดชั้น 5');
});

test('unknown kinds, equipment and dates fall back to something safe', () => {
  const [place] = sanitizeTrainingPlaces([stored({
    kind: 'spaceship', equipment: ['bench', 'laser', 'bench', 5, null, 'dumbbell'], createdAt: 'yesterday', updatedAt: 12,
  })]);
  assert.equal(place?.kind, 'other');
  assert.deepEqual(place?.equipment, ['bench', 'dumbbell']);
  assert.ok(Math.abs(Date.parse(place!.createdAt) - Date.now()) < 5_000);
  assert.ok(Math.abs(Date.parse(place!.updatedAt) - Date.now()) < 5_000);
  assert.deepEqual(sanitizeTrainingPlaces([stored({ equipment: 'bench' })])[0]?.equipment, []);
});

test('at most eight places are kept, each with its own id', () => {
  const many = Array.from({ length: 12 }, (_, index) => stored({ id: `place-${index}`, name: `Gym ${index}` }));
  assert.deepEqual(sanitizeTrainingPlaces(many).map(place => place.id), many.slice(0, 8).map(place => place.id));
  assert.deepEqual(sanitizeTrainingPlaces([stored(), stored({ name: 'Copy' })]).map(place => place.name), ['Home']);
});

test('nothing but the name, kind, equipment and dates is ever kept', () => {
  const [place] = sanitizeTrainingPlaces([stored({ latitude: 13.75, longitude: 100.5, address: '1 Some Road' })]);
  assert.deepEqual(Object.keys(place!).sort(), ['createdAt', 'equipment', 'id', 'kind', 'name', 'updatedAt']);
});

test('the active place has to be one of the saved ones', () => {
  const places = sanitizeTrainingPlaces([stored()]);
  assert.equal(sanitizeActiveTrainingPlaceId('place-1', places), 'place-1');
  for (const raw of ['gone', '', null, undefined, 1]) assert.equal(sanitizeActiveTrainingPlaceId(raw, places), null);
  assert.equal(sanitizeActiveTrainingPlaceId('place-1', []), null);
});

// ------------------------------------------------- the real store and vault

const PIN = '135792';
const APP_DATA = 'nutriai_app_data_v2';
let app: typeof import('../src/store/appState.ts');
let vault: typeof import('../src/services/privateStorage.ts');

before(async () => {
  const plaintext = new Map<string, string>();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (name: string) => plaintext.get(name) ?? null,
    setItem: (name: string, value: string) => plaintext.set(name, value),
    removeItem: (name: string) => plaintext.delete(name),
  } });
  vault = await import('../src/services/privateStorage.ts');
  app = await import('../src/store/appState.ts');
  await vault.createPrivateVault(PIN);
});
after(() => { if (app?.store?.getState()) app.disposeStore(); });

/** Opens the app on the given saved data, as if it had just been unlocked. */
function openApp(saved: Record<string, unknown> = {}, workouts: WorkoutHistoryEntry[] = []) {
  if (app.store?.getState()) app.disposeStore();
  vault.privateStorage.setItem('nutriai_workout_history', JSON.stringify(workouts));
  vault.privateStorage.setItem(APP_DATA, JSON.stringify({ schemaVersion: 9, onboardingState: { status: 'completed', currentStep: 6 }, ...saved }));
  app.initializeStore(); applyLook('classic');
  return app.store;
}
/** Locks the vault and opens it again with the PIN: only what was encrypted and saved comes back. */
async function reopenApp() {
  app.disposeStore();
  await vault.lockPrivateStorage();
  await vault.unlockPrivateVault(PIN);
  app.initializeStore(); applyLook('classic');
  return app.store;
}
const withPlace = (name = 'Home', equipment: EquipmentId[] = ['dumbbell'], workouts: WorkoutHistoryEntry[] = []) => {
  const store = openApp({}, workouts);
  store.addTrainingPlace(name, 'home', equipment);
  return store;
};
/** The same exercise done `sets` times at one weight. */
function loadedWorkout(id: string, sets: number, weightKg: number, reps: number, repRange: [number, number]): WorkoutHistoryEntry {
  const entry = workout(2, [id]);
  entry.exercises[0]!.repRange = { minRepTarget: repRange[0], maxRepTarget: repRange[1] };
  entry.exercises[0]!.sets = Array.from({ length: sets }, (_, index) => ({ setNumber: index + 1, weightKg, reps, targetReps: reps, completed: true }));
  return entry;
}

test('data saved before places existed opens with none and keeps the rest', () => {
  const template = { id: 't1', name: 'My week', days: { 1: 'push-day' }, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' };
  const state = openApp({ schemaVersion: 5, weeklyFitnessTemplate: template, workoutHistory: [workout(1, ['push-up'])], waterByDate: { '2026-12-20': 5 } }).getState();
  assert.deepEqual(state.trainingPlaces, []);
  assert.equal(state.activeTrainingPlaceId, null);
  assert.deepEqual(state.waterByDate, { '2026-12-20': 5 });
});

test('damaged places in saved data are cleaned up on opening', () => {
  const state = openApp({ trainingPlaces: [stored(), stored({ id: 'b', name: ' ' }), stored({ id: 'c', name: 'Park', kind: '?', equipment: ['bench', 'laser'] })], activeTrainingPlaceId: 'b' }).getState();
  assert.deepEqual(state.trainingPlaces.map(place => [place.id, place.kind, place.equipment]), [['place-1', 'home', ['chair', 'towel']], ['c', 'other', ['bench']]]);
  assert.equal(state.activeTrainingPlaceId, null);
});

test('places come back after the app is locked and reopened', async () => {
  const store = openApp();
  store.addTrainingPlace('คอนโด', 'condo_gym', ['dumbbell', 'bench']);
  store.addTrainingPlace('Park', 'outdoor', ['pull_up_bar']);
  store.setActiveTrainingPlace(store.getState().trainingPlaces[0]!.id);
  const before = structuredClone(store.getState().trainingPlaces);
  const reopened = (await reopenApp()).getState();
  assert.deepEqual(reopened.trainingPlaces, before);
  assert.deepEqual(reopened.trainingPlaces.map(place => place.name), ['คอนโด', 'Park']);
  assert.equal(reopened.activeTrainingPlaceId, before[0]!.id);
});

test('a new place becomes the active one and the screen is redrawn', () => {
  const store = openApp();
  let redraws = 0;
  store.subscribe(() => { redraws += 1; });
  assert.equal(store.addTrainingPlace('  Home  ', 'home', ['chair', 'chair']), true);
  const { trainingPlaces: [place], activeTrainingPlaceId } = store.getState();
  assert.deepEqual([place!.name, place!.kind, place!.equipment], ['Home', 'home', ['chair']]);
  assert.equal(activeTrainingPlaceId, place!.id);
  assert.equal(redraws, 1);
});

test('a place needs a name, and there is room for eight', () => {
  const store = openApp();
  assert.equal(store.addTrainingPlace('   ', 'gym', []), false);
  for (let index = 1; index <= 8; index++) assert.equal(store.addTrainingPlace(`Gym ${index}`, 'gym', []), true);
  const { activeTrainingPlaceId } = store.getState();
  assert.equal(store.addTrainingPlace('Gym 9', 'gym', []), false);
  assert.equal(store.getState().trainingPlaces.length, 8);
  assert.equal(store.getState().activeTrainingPlaceId, activeTrainingPlaceId);
});

test('editing a place changes only what was edited', () => {
  const store = openApp({ trainingPlaces: [stored(), stored({ id: 'b', name: 'Park' })], activeTrainingPlaceId: 'b' });
  assert.equal(store.updateTrainingPlace('place-1', { equipment: ['dumbbell'] }), true);
  const [home, park] = store.getState().trainingPlaces;
  assert.deepEqual({ ...home, updatedAt: '' }, { ...stored({ equipment: ['dumbbell'] }), updatedAt: '' });
  assert.ok(home!.updatedAt > stored().updatedAt);
  assert.deepEqual(park, stored({ id: 'b', name: 'Park' }));
  assert.equal(store.getState().activeTrainingPlaceId, 'b');

  assert.equal(store.updateTrainingPlace('place-1', { name: '  ' }), false, 'the old name stays');
  assert.equal(store.updateTrainingPlace('gone', { name: 'X' }), false);
  assert.equal(store.getState().trainingPlaces[0]!.name, 'Home');
});

test('deleting the active place leaves none active; deleting another changes nothing else', () => {
  const store = openApp({ trainingPlaces: [stored(), stored({ id: 'b', name: 'Park' })], activeTrainingPlaceId: 'b' });
  store.deleteTrainingPlace('place-1');
  assert.deepEqual(store.getState().trainingPlaces.map(place => place.id), ['b']);
  assert.equal(store.getState().activeTrainingPlaceId, 'b');
  store.deleteTrainingPlace('b');
  assert.deepEqual(store.getState().trainingPlaces, []);
  assert.equal(store.getState().activeTrainingPlaceId, null);
});

test('only a saved place can be made active, and none is a valid choice', () => {
  const store = openApp({ trainingPlaces: [stored()] });
  store.setActiveTrainingPlace('gone');
  assert.equal(store.getState().activeTrainingPlaceId, null);
  store.setActiveTrainingPlace('place-1');
  assert.equal(store.getState().activeTrainingPlaceId, 'place-1');
  store.setActiveTrainingPlace(null);
  assert.equal(store.getState().activeTrainingPlaceId, null);
});

test('resetting the fitness programs keeps places; deleting all data removes them', async () => {
  const store = withPlace('Home');
  store.resetAllFitnessPrograms();
  assert.equal(store.getState().trainingPlaces.length, 1);
  const reopened = await reopenApp();
  assert.equal(reopened.getState().trainingPlaces.length, 1);
  assert.equal(reopened.getState().activeTrainingPlaceId, reopened.getState().trainingPlaces[0]!.id);

  reopened.deleteSelectedLocalData('all');
  assert.deepEqual(reopened.getState().trainingPlaces, []);
  assert.equal(reopened.getState().activeTrainingPlaceId, null);
  const afterDelete = (await reopenApp()).getState();
  assert.deepEqual(afterDelete.trainingPlaces, []);
  assert.equal(afterDelete.activeTrainingPlaceId, null);
});

// --------------------------------------------- using a recommendation or swap

test('using a recommendation opens the setup screen with exactly those exercises', () => {
  const store = withPlace('Home');
  for (const variant of [0, 1]) {
    store.startRecommendedWorkout('full_body', variant);
    const state = store.getState();
    const expected = recommend(['dumbbell'], 'full_body', variant).exercises;
    assert.equal(state.fitnessSubView, 'setup');
    assert.equal(state.selectedPresetId, null);
    assert.deepEqual(state.draftWorkout!.map(exercise => [exercise.name, exercise.targetSets, exercise.targetReps, exercise.restSeconds, exercise.sets.length]),
      expected.map(exercise => [nameOf(exercise.exerciseId), exercise.sets, exercise.reps, exercise.restSeconds, exercise.sets]));
    assert.ok(state.draftWorkout!.every(exercise => exercise.muscleGroup && exercise.sets.every(set => set.weightKg === 0 && !set.completed)));
  }
});

test('the workout is named after the focus and the place, all the way into history', () => {
  const store = withPlace('Home');
  store.startRecommendedWorkout('full_body', 0);
  store.startWorkout();
  assert.equal(store.getState().activeWorkout!.presetTitle, 'Full body · Home');
  store.finishActiveWorkout();
  store.saveWorkoutSummary();
  assert.equal(store.getState().workoutHistory[0]!.name, 'Full body · Home');
});

test('other workouts never inherit that name', () => {
  const store = withPlace('Home');
  const titleOf = (choose: () => void) => {
    store.startRecommendedWorkout('push', 0);
    choose();
    store.startWorkout();
    const title = store.getState().activeWorkout!.presetTitle;
    store.cancelActiveWorkout(true);
    return title;
  };
  assert.equal(titleOf(() => store.selectWorkoutType('leg-day')), 'Leg Day');
  assert.equal(titleOf(() => store.startWorkoutFromPlan('2026-12-21', 'pull-day')), 'Pull Day');
  const repeated = titleOf(() => {
    store.startWorkout(); store.finishActiveWorkout(); store.saveWorkoutSummary();
    store.repeatWorkout(store.getState().workoutHistory[0]!.id);
  });
  assert.equal(repeated, 'Custom Routine');
});

test('starting weights still come from the progressive overload service', () => {
  const store = withPlace('Home', ['dumbbell'], [loadedWorkout('goblet-squat', 3, 20, 12, [10, 12])]);
  for (let variant = 0; variant < 20; variant++) {
    store.startRecommendedWorkout('lower', variant);
    const squat = store.getState().draftWorkout!.find(exercise => exercise.name === 'Goblet Squat');
    if (!squat) continue;
    assert.ok(squat.sets.every(set => set.weightKg === 22.5), 'every set reached 12 reps at 20 kg, so the 2.5 kg squat step is added');
    return;
  }
  assert.fail('Goblet Squat was never offered');
});

test('a recommended workout is not filed under a date left open in the planner', () => {
  const store = withPlace('Home');
  store.openPlannerDateDetail('2026-12-25');
  store.closePlannerDateDetail();
  store.startRecommendedWorkout('core', 0);
  store.startWorkout();
  assert.equal(store.getState().activeWorkout!.scheduledDate, undefined);
});

test('without an active place there is nothing to recommend or swap', () => {
  const store = openApp({ trainingPlaces: [stored()] });
  store.startRecommendedWorkout('full_body', 0);
  assert.equal(store.getState().draftWorkout, null);
  assert.equal(store.getState().fitnessSubView, 'home');
  store.selectWorkoutType('push-day');
  const before = structuredClone(store.getState().draftWorkout);
  store.swapDraftExercise(0);
  assert.deepEqual(store.getState().draftWorkout, before);
});

test('a swap keeps the sets and reps on screen and never doubles up', () => {
  const store = withPlace('Home');
  store.selectWorkoutType('push-day');
  store.updateDraftSets(0, 1);
  store.updateDraftReps(0, 3);
  const before = store.getState().draftWorkout!.map(exercise => ({ name: exercise.name, sets: exercise.targetSets, reps: exercise.targetReps, rest: exercise.restSeconds }));
  store.swapDraftExercise(0);
  store.swapDraftExercise(1);
  const after = store.getState().draftWorkout!;
  assert.equal(after.length, before.length);
  for (const index of [0, 1]) {
    assert.notEqual(after[index]!.name, before[index]!.name);
    assert.deepEqual([after[index]!.targetSets, after[index]!.targetReps, after[index]!.restSeconds], [before[index]!.sets, before[index]!.reps, before[index]!.rest]);
    assert.equal(after[index]!.sets.length, before[index]!.sets);
    assert.ok(after[index]!.sets.every(set => set.targetReps === before[index]!.reps));
    const id = EXERCISE_CATALOG.find(exercise => exercise.name === after[index]!.name)!.id;
    assert.ok(isExerciseDoable(id, having('dumbbell')), id);
  }
  assert.equal(new Set(after.map(exercise => exercise.name)).size, after.length);
  assert.deepEqual(after.slice(2).map(exercise => exercise.name), before.slice(2).map(exercise => exercise.name));
});

test('a swap starts from the last weight used but still keeps the reps on screen', () => {
  const store = withPlace('Home', ['dumbbell'], [loadedWorkout('dumbbell-bent-over-row', 4, 30, 10, [10, 12])]);
  store.selectWorkoutType('pull-day');
  store.swapDraftExercise(0);
  const row = store.getState().draftWorkout![0]!;
  assert.equal(row.name, 'Dumbbell Bent Over Row');
  assert.deepEqual(row.sets.map(set => [set.weightKg, set.targetReps, set.actualReps]), Array(4).fill([30, 10, 10]));
  assert.equal(row.targetReps, 10);
  assert.equal(row.progressionHint?.targetReps, 10, 'the note above the exercise has to agree');
});

// ------------------------------------------------------ what the screens show

const render = async () => (await import('../src/screens/FitnessScreen.ts')).renderFitnessScreen();
const modal = async () => (await import('../src/components/Fitness/TrainingPlaceModal.ts')).renderTrainingPlaceModal();
const count = (html: string, text: string) => html.split(text).length - 1;
const chip = (html: string, label: string) => new RegExp(`<button[^>]*aria-pressed="(true|false)"[^>]*>\\s*${label}\\s*</button>`).exec(html)?.[1];
const PRESET_TITLES = ['Full Body', 'Push Day', 'Pull Day', 'Leg Day'];

test('with no places, Fitness only gains one line inviting the user to add where they train', async () => {
  const store = openApp();
  for (const mode of ['program', 'workouts'] as const) {
    store.setFitnessPlannerMode(mode);
    const html = await render();
    const invite = /<button[^>]*id="training-place-add"[\s\S]*?<\/button>/.exec(html);
    assert.match(invite![0], /Add where you train/, mode);
    assert.doesNotMatch(html.replace(invite![0], ''), /training-place|place-recommendation|exercises fit/, `${mode}: nothing but that one button`);
  }
  store.selectWorkoutType('push-day');
  assert.doesNotMatch(await render(), /Needs equipment|exercise-catalog-place/);
});

test('saved places are chips in both views, with the active one pressed', async () => {
  const store = openApp({ trainingPlaces: [stored(), stored({ id: 'b', name: 'Park', kind: 'outdoor', equipment: ['pull_up_bar'] })], activeTrainingPlaceId: 'b' });
  for (const mode of ['program', 'workouts'] as const) {
    store.setFitnessPlannerMode(mode);
    const html = await render();
    assert.deepEqual([chip(html, 'Home'), chip(html, 'Park')], ['false', 'true'], mode);
    assert.equal(count(html, 'aria-label="Training at: Park"'), 1, mode);
    assert.equal(count(html, 'id="training-place-add"'), 1, mode);
    assert.equal(count(html, 'aria-label="Edit place: Park"'), 1, mode);
  }
  store.setActiveTrainingPlace(null);
  const html = await render();
  assert.deepEqual([chip(html, 'Home'), chip(html, 'Park')], ['false', 'false']);
  assert.doesNotMatch(html, /Edit place|place-recommendation|exercises fit/);
});

test('Choose Workout shows the recommendation for the active place above the presets', async () => {
  const store = withPlace('Home');
  store.setFitnessPlannerMode('workouts');
  store.setRecommendationFocus('push');
  const html = await render();
  assert.match(html, /Recommended for Home/);
  assert.deepEqual([chip(html, 'Push'), chip(html, 'Full body')], ['true', 'false']);
  const expected = recommend(['dumbbell'], 'push').exercises;
  let position = 0;
  for (const { exerciseId, sets, reps } of expected) {
    const next = html.indexOf(`>${nameOf(exerciseId)}<`, position);
    assert.ok(next > position, `${exerciseId} is missing or out of order`);
    assert.ok(html.slice(next, next + 500).includes(`${sets} sets × ${reps} reps · `), exerciseId);
    position = next;
  }
  assert.ok(position < html.indexOf('Choose Your Workout'), 'above the presets');
  store.setFitnessPlannerMode('program');
  assert.doesNotMatch(await render(), /Recommended for/);
});

test('the recommendation says plainly what is missing and what would help', async () => {
  const store = withPlace('Home', []);
  store.setFitnessPlannerMode('workouts');
  store.setRecommendationFocus('pull');
  const html = await render();
  const { unlockHint } = recommend([], 'pull');
  assert.match(html, /No exercise for Lats, Biceps with this equipment/);
  assert.equal(unlockHint!.equipment, 'barbell', 'the wording below is for a barbell');
  assert.ok(html.includes(`A barbell would add ${unlockHint!.extraExercises} more options`));
});

test('the hint reads naturally for a single option and for dip bars', async () => {
  const allBut = (...missing: EquipmentId[]) => EQUIPMENT_IDS.filter(id => !missing.includes(id));
  const store = withPlace('Gym', allBut('stability_ball', 'chair', 'doorway'));
  store.setFitnessPlannerMode('workouts');
  assert.match(await render(), /A stability ball would add 1 more option</);
  store.updateTrainingPlace(store.getState().activeTrainingPlaceId!, { equipment: allBut('dip_bars', 'towel', 'doorway') });
  assert.match(await render(), /A set of dip bars would add 3 more options</);
  store.updateTrainingPlace(store.getState().activeTrainingPlaceId!, { equipment: [...EQUIPMENT_IDS] });
  assert.doesNotMatch(await render(), /more option/, 'nothing left to suggest');
});

test('each preset says how much of it fits the active place', async () => {
  const store = withPlace('Home', ['dumbbell']);
  store.setFitnessPlannerMode('workouts');
  const html = await render();
  const fits = PRESET_TITLES.map(title => /(\d+) of (\d+) exercises fit Home/.exec(html.slice(html.indexOf(`>${title}<`, html.indexOf('Choose Your Workout'))))!.slice(1, 3).join('/'));
  assert.deepEqual(fits, ['1/5', '1/5', '1/5', '0/5'], 'counted by hand from the presets');
});

test('the setup screen marks what the place cannot do and offers a swap only when there is one', async () => {
  const store = withPlace('Home', []);
  store.selectWorkoutType('pull-day');
  const draft = store.getState().draftWorkout!;
  const blocked = draft.map(exercise => !canDoAt(at(), exercise.name));
  const swappable = draft.map((_, index) => findDraftSwap(draft, index, at()) !== null);
  assert.ok(blocked.some((value, index) => value && swappable[index]) && blocked.some((value, index) => value && !swappable[index]), 'the fixture has to cover both');
  const html = await render();
  assert.equal(count(html, 'Needs equipment not at Home'), blocked.filter(Boolean).length);
  draft.forEach((_, index) => assert.equal(count(html, `window.swapDraftExercise(${index})`), blocked[index] && swappable[index] ? 1 : 0, `exercise ${index}`));
});

test('the exercise picker starts with only what fits the place', async () => {
  const store = withPlace('Home', ['dumbbell']);
  store.selectWorkoutType('push-day');
  const html = await render();
  const fitting = EXERCISE_CATALOG.filter(exercise => isExerciseDoable(exercise.id, having('dumbbell')));
  assert.ok(fitting.length < EXERCISE_CATALOG.length);
  assert.match(html, /<input[^>]*id="exercise-catalog-place"[^>]*checked/);
  assert.match(html, /Only exercises I can do at Home/);
  assert.ok(html.includes(`Showing 1–12 of ${fitting.length} exercises`));
  const listed = [...html.matchAll(/id="catalog-entry-([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(listed, fitting.slice(0, 12).map(exercise => exercise.id));
});

test('the workout name shows the focus in the chosen language and leaves the place name alone', async () => {
  const store = withPlace('Push');
  store.startRecommendedWorkout('full_body', 0);
  assert.match(await render(), /<h1[^>]*>Full body · Push<\/h1>/);
  try {
    setLanguage('th');
    assert.equal(workoutTitleLabel('Full body · Push'), 'ทั้งตัว · Push', 'a place called Push is still called Push');
    assert.equal(workoutTitleLabel('Core · A · B'), 'แกนกลางลำตัว · A · B');
    assert.equal(workoutTitleLabel('Push Day'), 'วันฝึกท่าดัน');
    assert.match(await render(), /<h1[^>]*>ทั้งตัว · Push<\/h1>/);
  } finally { setLanguage('en'); }
});

test('the delete question names a recommended workout the way history does', async () => {
  const { renderDeleteWorkoutModal } = await import('../src/components/Modals/DeleteWorkoutModal.ts');
  const store = openApp({}, [{ ...workout(1, ['push-up']), name: 'Full body · Push' }]);
  store.openDeleteModal('workout-1');
  assert.match(renderDeleteWorkoutModal(), /&quot;Full body · Push&quot;/);
  setLanguage('th');
  try { assert.match(renderDeleteWorkoutModal(), /&quot;ทั้งตัว · Push&quot;/); } finally { setLanguage('en'); }
});

test('a place name is never treated as HTML or code', async () => {
  const name = `<img src=x>'"&`;
  const store = withPlace(name, []);
  const seen: string[] = [];
  store.setFitnessPlannerMode('workouts');
  seen.push(await render());
  store.openTrainingPlaceEditor(store.getState().activeTrainingPlaceId);
  seen.push(await modal());
  store.closeTrainingPlaceEditor();
  store.selectWorkoutType('pull-day');
  seen.push(await render());
  store.startRecommendedWorkout('core', 0);
  seen.push(await render());
  store.startWorkout();
  seen.push(await render());
  store.finishActiveWorkout();
  seen.push(await render());
  store.saveWorkoutSummary();
  seen.push(await render());
  for (const [index, html] of seen.entries()) {
    assert.ok(html.includes(escapeHtml(name)), `view ${index} should show the place`);
    assert.ok(!html.includes('<img src=x>'), `view ${index}`);
  }
});

test('the place form starts from a gym and lists every kind of equipment', async () => {
  const store = openApp();
  assert.equal(await modal(), '');
  store.openTrainingPlaceEditor();
  const html = await modal();
  const ticked = [...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].map(([input]) => ({ id: /value="([^"]+)"/.exec(input)![1], on: /\bchecked\b/.test(input) }));
  assert.deepEqual(ticked.map(box => box.id), [...EQUIPMENT_IDS]);
  assert.deepEqual(ticked.filter(box => box.on).map(box => box.id), [...PLACE_KIND_STARTER_EQUIPMENT.gym]);
  assert.match(html, /<input[^>]*id="training-place-name"[^>]*maxlength="40"[^>]*value=""/);
  assert.match(html, /<option value="gym" selected>/);
  assert.doesNotMatch(html, /Delete place/);
});

test('editing shows the saved name, kind and equipment, and can delete', async () => {
  const store = openApp({ trainingPlaces: [stored({ equipment: ['chair', 'dumbbell'] })], activeTrainingPlaceId: 'place-1' });
  store.openTrainingPlaceEditor('place-1');
  const html = await modal();
  assert.match(html, /<input[^>]*id="training-place-name"[^>]*value="Home"/);
  assert.match(html, /<option value="home" selected>/);
  const on = [...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].filter(([input]) => /\bchecked\b/.test(input)).map(([input]) => /value="([^"]+)"/.exec(input)![1]);
  assert.deepEqual(on.sort(), ['chair', 'dumbbell']);
  assert.match(html, /Delete place/);
});

test('leaving the screen closes the place form', () => {
  const store = openApp({ trainingPlaces: [stored()] });
  store.openTrainingPlaceEditor('place-1');
  assert.deepEqual([store.getState().trainingPlaceEditorOpen, store.getState().editingTrainingPlaceId], [true, 'place-1']);
  store.setScreen('dashboard');
  assert.deepEqual([store.getState().trainingPlaceEditorOpen, store.getState().editingTrainingPlaceId], [false, null]);
  store.openTrainingPlaceEditor();
  store.closeTrainingPlaceEditor();
  assert.deepEqual([store.getState().trainingPlaceEditorOpen, store.getState().editingTrainingPlaceId], [false, null]);
});

test('with eight places saved, adding another explains the limit instead of opening the form', () => {
  const store = openApp({ trainingPlaces: Array.from({ length: 8 }, (_, index) => stored({ id: `place-${index}`, name: `Gym ${index}` })) });
  store.openTrainingPlaceEditor();
  assert.equal(store.getState().trainingPlaceEditorOpen, false);
  assert.match(store.getState().plannerToastMessage!, /up to 8 places/);
  store.openTrainingPlaceEditor('place-3');
  assert.equal(store.getState().trainingPlaceEditorOpen, true, 'editing still works');
});

test('other options start again from the best one when the focus, the place or its equipment changes', () => {
  const store = withPlace('Home');
  const shown = () => [store.getState().recommendationFocus, store.getState().recommendationVariant];
  store.showOtherRecommendation();
  store.showOtherRecommendation();
  assert.deepEqual(shown(), ['full_body', 2]);
  store.setRecommendationFocus('push');
  assert.deepEqual(shown(), ['push', 0]);
  store.showOtherRecommendation();
  store.updateTrainingPlace(store.getState().activeTrainingPlaceId!, { equipment: ['dumbbell', 'bench'] });
  assert.deepEqual(shown(), ['push', 0]);
  store.showOtherRecommendation();
  store.addTrainingPlace('Park', 'outdoor', ['pull_up_bar']);
  assert.deepEqual(shown(), ['push', 0]);
});

test('every new label has its own Thai wording', async () => {
  const { default: messages } = await import('../src/i18n/messages.json', { with: { type: 'json' } });
  const dictionary = messages as Record<string, { en: string; th: string }>;
  const labels = [...Object.values(EQUIPMENT_LABELS), ...Object.values(FOCUS_LABELS), ...Object.values(TRAINING_PLACE_KIND_LABELS), ...EQUIPMENT_GROUPS.map(group => group.label)];
  for (const label of labels) {
    assert.ok(dictionary[label], `${label} is not translated`);
    assert.match(dictionary[label]!.th, /[ก-๙]/, label);
  }
  assert.notEqual(tr(TRAINING_PLACE_KIND_LABELS.home), tr('Home'), 'Home is the name of the first tab');
});
