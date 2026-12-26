/**
 * F04 Weekly Story: a rule-based, honest summary of the last 7 days.
 *
 * - A day with no meals is missing data, never zero intake; averages use logged days only.
 * - Every card names the days it is based on (evidence) and how many there are.
 * - Context days from F05 are described neutrally, never as missed or off-plan.
 * - Goals come from the caller's goalsForDate; nothing here uses constants for targets.
 */
import { tr } from '../i18n/index.ts';
import type { DayContextId, MealItem, NutritionGoals, WeeklyFocusId, WeeklyStoryCard, WorkoutHistoryEntry } from '../types/index.ts';
import { calculateDailyNutritionTotals, calculateGoalAdherence, calculateWorkoutTotals, calculateNutritionAverages, hasCompleteNutrition, knownDailyNutrition } from './insightCalculations.ts';
import { formatDateKey } from './dateUtils.ts';

export interface WeeklyStoryInput {
  meals: MealItem[];
  waterByDate: Record<string, number>;
  workoutHistory: WorkoutHistoryEntry[];
  dayContextByDate: Record<string, DayContextId>;
  goalsForDate: (dateKey: string) => NutritionGoals;
  /** The 7 date keys of the story, oldest first (getDateRangeKeys(7, 0)). */
  dateKeys: string[];
}

export interface WeeklyStoryDay { dateKey: string; label: string; logged: boolean; calories: number | null; protein: number | null; workouts: number; partial: boolean }

export interface WeeklyStory {
  rangeLabel: string;
  daysWithLogs: number;
  totalDays: 7;
  contextDays: Record<DayContextId, number>;
  cards: WeeklyStoryCard[];
  /** Focus options offered on the try_next card (2 or 3). */
  focusOptions: WeeklyFocusId[];
  days: WeeklyStoryDay[];
}

const LIMITED_DATA_DAYS = 3;

export function buildWeeklyStory(input: WeeklyStoryInput): WeeklyStory {
  const dateKeys = input.dateKeys.slice(-7);
  const daily = calculateDailyNutritionTotals(input.meals, dateKeys, input.goalsForDate);
  const workoutTotals = calculateWorkoutTotals(input.workoutHistory, dateKeys);
  // Fallback targets are 0 so only the user's own per-day goals count.
  const adherence = calculateGoalAdherence(daily, 0, 0, input.waterByDate, 0, workoutTotals);

  const workoutsByDay = new Map<string, number>();
  for (const w of workoutTotals.workouts) {
    const key = formatDateKey(new Date(w.startedAt));
    workoutsByDay.set(key, (workoutsByDay.get(key) ?? 0) + 1);
  }
  const days: WeeklyStoryDay[] = daily.map(d => ({
    dateKey: d.dateKey, label: d.fullDateLabel, logged: d.mealCount > 0,
    calories: knownDailyNutrition(d, 'calories'), protein: knownDailyNutrition(d, 'protein'), partial: d.mealCount > 0 && (d.unknownCounts.calories > 0 || d.unknownCounts.protein > 0), workouts: workoutsByDay.get(d.dateKey) ?? 0,
  }));
  const loggedDays = daily.filter(d => d.mealCount > 0);
  const loggedKeys = loggedDays.map(d => d.dateKey);
  const averages = calculateNutritionAverages(daily);
  const proteinDays = loggedDays.filter(day => hasCompleteNutrition(day, 'protein'));
  const workoutKeys = dateKeys.filter(key => workoutsByDay.has(key));
  const workoutCount = workoutTotals.completedWorkoutCount;

  const contextDays: Record<DayContextId, number> = { eating_out: 0, travel: 0, no_time_to_cook: 0 };
  const contextKeys: string[] = [];
  for (const key of dateKeys) {
    const id = input.dayContextByDate[key];
    if (id && id in contextDays) { contextDays[id] += 1; contextKeys.push(key); }
  }
  const contextTotal = contextKeys.length;

  const first = daily[0]?.fullDateLabel ?? '';
  const last = daily[daily.length - 1]?.fullDateLabel ?? '';
  const base = { rangeLabel: `${first} – ${last}`, daysWithLogs: loggedKeys.length, totalDays: 7 as const, contextDays, days };

  // Nothing logged at all: one gentle invitation, nothing to praise or notice.
  if (loggedKeys.length === 0 && workoutKeys.length === 0) {
    const focusOptions: WeeklyFocusId[] = ['log_one_meal', 'water_by_noon'];
    return { ...base, focusOptions, cards: [{
      id: 'try_next', kind: 'try_next', icon: 'flag', evidence: [...dateKeys],
      title: tr('A fresh start'),
      text: `${tr('No meals were logged in the last 7 days. Logging one meal is a good way to begin.')} ${tr('Based on {0} of 7 days.', 0)}`,
    }] };
  }

  const cards: WeeklyStoryCard[] = [];
  const limited = loggedKeys.length < LIMITED_DATA_DAYS;
  const basis = (n: number) => tr('Based on {0} of 7 days.', n);

  // went_well: showing up is the win, never eating less.
  if (loggedKeys.length > 0) {
    const evidence = [...new Set([...loggedKeys, ...workoutKeys])].sort();
    const parts = [tr('You logged food on {0} of 7 days.', loggedKeys.length)];
    if (workoutCount > 0) parts.push(tr('You also completed {0} workout(s).', workoutCount));
    cards.push({ id: 'went_well', kind: 'went_well', icon: 'thumb_up', evidence, title: tr('You kept showing up'), text: `${parts.join(' ')} ${basis(evidence.length)}` });
  } else {
    cards.push({ id: 'went_well', kind: 'went_well', icon: 'thumb_up', evidence: workoutKeys, title: tr('You kept moving'),
      text: `${tr('You completed {0} workout(s) this week.', workoutCount)} ${basis(workoutKeys.length)}` });
  }

  // noticed: facts only, no trend wording when data is limited, no cause and effect.
  {
    const parts: string[] = [];
    let evidence: string[];
    if (loggedKeys.length === 0) {
      parts.push(tr('No meals were logged, so food is not part of this story yet.'));
      evidence = dateKeys.filter(key => !loggedKeys.includes(key));
    } else if (limited) {
      parts.push(tr('Only {0} day(s) were logged, so the picture is still limited.', loggedKeys.length));
      evidence = [...loggedKeys];
    } else {
      if (proteinDays.length >= LIMITED_DATA_DAYS && averages.avgProtein !== null) {
        if (proteinDays.length === loggedDays.length) parts.push(tr('On logged days you averaged {0} g of protein.', averages.avgProtein));
        else parts.push(tr('Logged protein averaged {0} g on {1} days with complete protein values.', averages.avgProtein, proteinDays.length));
        if (adherence.proteinEvaluatedDays > 0) parts.push(tr('Your protein goal was reached on {0} of {1} logged days.', adherence.proteinGoalMetDays, adherence.proteinEvaluatedDays));
        parts.push(tr('Logged amounts may not cover everything you ate.'));
      } else {
        parts.push(tr('Protein is reported for all logged meals on {0} of {1} days.', proteinDays.length, dateKeys.length));
      }
      evidence = [...loggedKeys];
    }
    const waterGoalSet = dateKeys.some(key => (input.goalsForDate(key)?.waterTarget ?? 0) > 0);
    if (waterGoalSet && adherence.hydrationLoggedDays > 0) parts.push(tr('Water goal reached in the log on {0} of {1} recorded days ({2} days in the period).', adherence.hydrationGoalMetDays, adherence.hydrationLoggedDays, 7));
    if (contextTotal > 0) {
      parts.push(tr('{0} of 7 days were marked as eating out, travelling or no time to cook.', contextTotal));
      evidence = [...new Set([...evidence, ...contextKeys])].sort();
    }
    const basisCount = loggedKeys.length === 0 ? 0 : loggedKeys.length;
    cards.push({ id: 'noticed', kind: 'noticed', icon: 'visibility', evidence, title: tr('What the week looked like'), text: `${parts.join(' ')} ${basis(basisCount)}` });
  }

  // try_next: 2 or 3 small options picked from the data.
  const focusOptions: WeeklyFocusId[] = [];
  const add = (id: WeeklyFocusId) => { if (!focusOptions.includes(id) && focusOptions.length < 3) focusOptions.push(id); };
  const hasProteinGoal = loggedDays.some(d => (d.targets?.proteinTarget ?? 0) > 0);
  if (proteinDays.length >= 4 && hasProteinGoal && adherence.proteinGoalMetDays * 2 < adherence.proteinEvaluatedDays) add('protein_breakfast');
  if (adherence.hydrationGoalMetDays < 4) add('water_by_noon');
  if (contextDays.eating_out + contextDays.travel > 0) add('plan_eating_out');
  if (loggedKeys.length < 5) add('log_one_meal');
  if (workoutCount < 2) add('one_extra_workout');
  for (const filler of ['fiber_side', 'log_one_meal', 'water_by_noon'] as const) if (focusOptions.length < 2) add(filler);
  const tryEvidence = loggedKeys.length > 0 ? [...loggedKeys] : [...workoutKeys];
  cards.push({ id: 'try_next', kind: 'try_next', icon: 'flag', evidence: tryEvidence, title: tr('One thing to try'),
    text: `${tr('Pick one small thing to try this week.')} ${basis(tryEvidence.length)}` });

  return { ...base, focusOptions, cards };
}
