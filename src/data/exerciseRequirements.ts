import type { EquipmentId, TrainingPlaceKind } from '../types/index.ts';
import { catalogExerciseById } from './exerciseCatalog.ts';

/** Checkbox groups for the place editor. Every EquipmentId appears exactly once. */
export const EQUIPMENT_GROUPS: readonly { label: string; items: readonly EquipmentId[] }[] = [
  { label: 'Free weights', items: ['dumbbell', 'barbell', 'kettlebell', 'weight_plate'] },
  { label: 'Bars and benches', items: ['bench', 'squat_rack', 'pull_up_bar', 'dip_bars'] },
  { label: 'Gym machines', items: ['machine', 'cable'] },
  { label: 'Small gear', items: ['resistance_band', 'box_step', 'stability_ball'] },
  { label: 'Home items', items: ['chair', 'towel', 'doorway'] },
];
export const EQUIPMENT_IDS: readonly EquipmentId[] = EQUIPMENT_GROUPS.flatMap(group => group.items);
export const EQUIPMENT_LABELS: Readonly<Record<EquipmentId, string>> = {
  dumbbell: 'Dumbbell', barbell: 'Barbell', kettlebell: 'Kettlebell', weight_plate: 'Weight Plate',
  bench: 'Bench', squat_rack: 'Squat Rack', pull_up_bar: 'Pull-up Bar', dip_bars: 'Dip Bars',
  machine: 'Machine', cable: 'Cable Machine',
  resistance_band: 'Resistance Band', box_step: 'Box or Step', stability_ball: 'Stability Ball',
  chair: 'Chair', towel: 'Towel', doorway: 'Doorway',
};

/** The catalog's single equipment tag, as equipment the user can tick. A wall is always there. */
export const CATALOG_EQUIPMENT: Readonly<Record<string, readonly EquipmentId[]>> = {
  Bodyweight: [], Wall: [],
  Dumbbell: ['dumbbell'], Barbell: ['barbell'], Kettlebell: ['kettlebell'], Plate: ['weight_plate'],
  Bench: ['bench'], 'Pull-up Bar': ['pull_up_bar'], Machine: ['machine'], Cable: ['cable'],
  'Resistance Band': ['resistance_band'], Box: ['box_step'], 'Stability Ball': ['stability_ball'],
  Chair: ['chair'], Towel: ['towel'], Doorway: ['doorway'],
};

type Alternatives = readonly (readonly EquipmentId[])[];
const every = (ids: readonly string[], alternatives: Alternatives) => Object.fromEntries(ids.map(id => [id, alternatives]));
/** The same base equipment combined with any one of several supports. */
const withAny = (base: readonly EquipmentId[], supports: readonly EquipmentId[]): Alternatives => supports.map(support => [...base, support]);
/** Something solid to loop a band around. */
const BAND_ANCHORS: readonly EquipmentId[] = ['doorway', 'pull_up_bar', 'squat_rack', 'cable', 'machine'];
const RAISED_SURFACES: readonly EquipmentId[] = ['bench', 'box_step', 'chair'];

/** Movements whose single catalog tag hides a requirement. Each inner list is one complete way to do it. */
export const EXERCISE_REQUIREMENT_OVERRIDES: Readonly<Record<string, Alternatives>> = {
  // From the plan.
  ...every(['pull-up', 'neutral-grip-pull-up', 'chin-up', 'weighted-pull-up', 'weighted-chin-up', 'hanging-leg-raise'], [['pull_up_bar']]),
  ...every(['dip', 'chest-dip', 'weighted-dip'], [['dip_bars']]),
  'inverted-row': [['dip_bars'], ['machine']],
  ...every(['bench-dip', 'nordic-hamstring-curl'], [['bench'], ['chair']]),
  ...every(['dumbbell-bench-press', 'incline-dumbbell-press', 'decline-dumbbell-press', 'dumbbell-fly', 'dumbbell-incline-fly',
    'seated-dumbbell-press', 'incline-dumbbell-curl', 'spider-curl'], [['dumbbell', 'bench']]),
  ...every(['bulgarian-split-squat', 'step-up'], withAny(['dumbbell'], RAISED_SURFACES)),
  'dumbbell-hip-thrust': withAny(['dumbbell'], ['bench', 'chair']),
  ...every(['bench-press', 'incline-bench-press', 'decline-bench-press', 'close-grip-bench-press', 'hip-thrust'], [['barbell', 'bench']]),
  ...every(['squat', 'front-squat'], [['barbell', 'squat_rack']]),

  // Found by going through all 254 catalog entries and their illustrations.
  // Lying on, sitting on or leaning against a bench:
  'skull-crusher': [['barbell', 'bench']],
  ...every(['dumbbell-skull-crusher', 'single-dumbbell-skullcrusher'], [['dumbbell', 'bench']]),
  'incline-cable-fly': [['cable', 'bench']],
  ...every(['smith-machine-bench-press', 'smith-machine-hip-thrust'], [['machine', 'bench']]),
  'smith-machine-bulgarian-split-squat': withAny(['machine'], RAISED_SURFACES),
  'dragon-flag': [['bench']],
  ...every(['one-arm-dumbbell-row', 'tricep-kickback'], withAny(['dumbbell'], ['bench', 'chair'])),
  'concentration-curl': withAny(['dumbbell'], RAISED_SURFACES),
  'banded-hip-thrust': withAny(['resistance_band'], ['bench', 'chair']),
  'banded-seated-hip-abduction': withAny(['resistance_band'], RAISED_SURFACES),
  // Hands, feet or heels raised:
  ...every(['incline-push-up', 'decline-push-up', 'feet-elevated-pike-push-up'], withAny([], RAISED_SURFACES)),
  ...every(['front-foot-elevated-split-squat', 'deficit-reverse-lunge'], withAny(['dumbbell'], ['box_step', 'weight_plate'])),
  'heel-elevated-goblet-squat': [['dumbbell', 'weight_plate']],
  // A bar that has to start at shoulder or knee height:
  ...every(['good-morning', 'rack-pull'], [['barbell', 'squat_rack']]),
  // Tagged as bodyweight although they need something:
  'weighted-push-up': [['weight_plate']],
  'ab-wheel': [['barbell', 'weight_plate']],
  ...every(['back-extension', 'glute-focused-back-extension'], [['machine']]),
  'assisted-pistol-squat': withAny([], ['chair', 'doorway', 'dip_bars', 'squat_rack', 'machine', 'cable']),
  // Bands and towels that have to hang from or loop around something:
  ...every(['banded-lat-pulldown', 'banded-face-pull', 'banded-pallof-press', 'banded-woodchop'], withAny(['resistance_band'], BAND_ANCHORS)),
  'towel-pull-up': [['towel', 'pull_up_bar']],
  // The tag is stricter than the movement: these work on any firm surface of the right height.
  'chair-dip': withAny([], ['chair', 'bench']),
  ...every(['single-leg-box-squat', 'step-down'], withAny([], ['box_step', 'bench', 'chair'])),
};

/** Alternative equipment sets: the exercise is doable when any one of them is fully available. */
export function requirementsFor(exerciseId: string): readonly (readonly EquipmentId[])[] {
  const override = EXERCISE_REQUIREMENT_OVERRIDES[exerciseId];
  if (override) return override;
  const exercise = catalogExerciseById(exerciseId);
  return [exercise ? CATALOG_EQUIPMENT[exercise.equipment] ?? [] : []];
}

/** The equipment this exercise would use at the place, or null when the place cannot cover any way of doing it. */
export function equipmentFor(exerciseId: string, available: ReadonlySet<EquipmentId>): readonly EquipmentId[] | null {
  return requirementsFor(exerciseId).find(set => set.every(item => available.has(item))) ?? null;
}

export function isExerciseDoable(exerciseId: string, available: ReadonlySet<EquipmentId>): boolean {
  return equipmentFor(exerciseId, available) !== null;
}

/** Only pre-ticks the boxes when a place is created; the user can change every one of them. */
export const PLACE_KIND_STARTER_EQUIPMENT: Readonly<Record<TrainingPlaceKind, readonly EquipmentId[]>> = {
  gym: EQUIPMENT_IDS.filter(id => id !== 'chair' && id !== 'towel' && id !== 'doorway'),
  condo_gym: ['dumbbell', 'bench', 'cable', 'machine'],
  home: ['chair', 'towel', 'doorway'],
  outdoor: ['pull_up_bar', 'dip_bars', 'bench'],
  other: [],
};
