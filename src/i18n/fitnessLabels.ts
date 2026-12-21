import { musclesForExercise } from '../data/exerciseMuscles.ts';
import { FOCUS_LABELS } from '../utils/trainingRecommendation.ts';
import { tr, translatedLabel } from './index.ts';
/** App-owned muscle lists have canonical labels; exercise IDs and matching never change. */
export function translatedMuscles(value: string): string {
  const translated = translatedLabel(value);
  return translated !== value ? translated : value.split(/([,/&+])/).map(part => {
    const token = part.trim();
    return token ? part.replace(token, translatedLabel(token)) : part;
  }).join('');
}

export function exerciseLabel(name: string): string {
  return musclesForExercise(name) ? translatedLabel(name) : name;
}

/** Recommended workouts are saved as "Full body · Home": the focus is ours to translate, the rest is the user's own place name. */
export function workoutTitleLabel(title: string): string {
  const focus = Object.values(FOCUS_LABELS).find(label => title.startsWith(`${label} · `));
  return focus ? tr(focus) + title.slice(focus.length) : translatedLabel(title);
}
