import { tr, getLocale } from '../i18n/index.ts';
/**
 * Pure Calculation Functions for Insights & Analytics
 * 
 * Rules:
 * - Robust against division by zero, null, NaN, and missing dates
 * - Consistent device local calendar grouping
 * - Completed sets ONLY for training volume (no incomplete sets)
 * - Honest delta comparisons without fake numbers
 */

import type { MealItem, NutritionGoals, SpecialProgramToolId, WorkoutHistoryEntry } from '../types/index.ts';
import { formatDateKey, parseDateKey } from './dateUtils.ts';
import { safeRatio } from './safeNumbers.ts';
import { getMealNutrientForDisplay } from './mealNutritionDisplay.ts';

export const NUTRITION_METRICS = ['calories', 'protein', 'carbs', 'fat'] as const;
export type NutritionMetric = typeof NUTRITION_METRICS[number];

export interface DailyNutritionSummary {
  dateKey: string;
  dayLabel: string; // "Mon", "Tue"
  fullDateLabel: string; // "Sep 6"
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  mealCount: number;
  unknownCounts: Record<'calories' | 'protein' | 'carbs' | 'fat', number>;
  /** Current saved goals evaluated for this date, including a scheduled refeed. */
  targets: NutritionGoals | null;
}

export interface NutritionAverages {
  avgCalories: number | null;
  avgProtein: number | null;
  avgCarbs: number | null;
  avgFat: number | null;
  /** Dates where every logged meal reports the metric. Does not imply the whole day was logged. */
  coverage: Record<NutritionMetric, number>;
  totalCalories: number;
  daysWithLogs: number;
  totalDays: number;
}

export interface WorkoutPeriodSummary {
  workoutCount: number;
  completedWorkoutCount: number;
  totalDurationMinutes: number;
  totalVolumeKg: number;
  totalCompletedSets: number;
  workouts: WorkoutHistoryEntry[];
}

export interface MetricDelta {
  percent: number;
  deltaAbsolute: number;
  direction: 'up' | 'down' | 'flat';
  hasEnoughData: boolean;
}

export interface GoalAdherenceStats {
  proteinGoalMetDays: number;
  hydrationGoalMetDays: number;
  calorieTargetAdherenceDays: number;
  proteinEvaluatedDays: number;
  calorieEvaluatedDays: number;
  hydrationLoggedDays: number;
  totalDaysEvaluated: number;
  workoutCompletionRate: number; // 0..100
}

export interface InsightMessage {
  id: string;
  category: 'nutrition' | 'fitness' | 'hydration' | 'consistency';
  title: string;
  text: string;
  icon: string;
  status: 'positive' | 'neutral' | 'attention';
  toolId?: SpecialProgramToolId;
}

/**
 * Generate a contiguous list of YYYY-MM-DD date keys for the given range, ending at today (or offset periods).
 */
export function getDateRangeKeys(rangeDays: number, periodOffset: number = 0): string[] {
  const keys: string[] = [];
  const today = new Date();
  
  // Starting day backwards
  const endOffset = periodOffset * rangeDays;
  const startOffset = endOffset + rangeDays - 1;

  for (let i = startOffset; i >= endOffset; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    keys.push(formatDateKey(d));
  }

  return keys;
}

/**
 * Aggregate meals by calendar date for the specified date range.
 */
export function calculateDailyNutritionTotals(
  meals: MealItem[], dateKeys: string[], getGoalsForDate?: (dateKey: string) => NutritionGoals
): DailyNutritionSummary[] {
  const mealMap = new Map<string, MealItem[]>();
  
  meals.forEach(m => {
    if (m.foodSource === 'demo') return;
    const list = mealMap.get(m.date) || [];
    list.push(m);
    mealMap.set(m.date, list);
  });

  return dateKeys.map(key => {
    const dayMeals = mealMap.get(key) || [];
    let cal = 0;
    let pro = 0;
    let carb = 0;
    let fat = 0;
    const unknownCounts = { calories: 0, protein: 0, carbs: 0, fat: 0 };

    dayMeals.forEach(m => {
      const values = { calories: getMealNutrientForDisplay(m, 'calories'), protein: getMealNutrientForDisplay(m, 'protein'),
        carbs: getMealNutrientForDisplay(m, 'carbs'), fat: getMealNutrientForDisplay(m, 'fat') };
      for (const key of NUTRITION_METRICS) if (values[key] === null) unknownCounts[key]++;
      cal += values.calories ?? 0;
      pro += values.protein ?? 0;
      carb += values.carbs ?? 0;
      fat += values.fat ?? 0;
    });

    const dateObj = parseDateKey(key);
    const dayLabel = dateObj.toLocaleDateString(getLocale(), { weekday: 'short' });
    const fullDateLabel = dateObj.toLocaleDateString(getLocale(), { month: 'short', day: 'numeric' });

    return {
      dateKey: key,
      dayLabel,
      fullDateLabel,
      calories: cal, protein: pro, carbs: carb, fat,
      mealCount: dayMeals.length, unknownCounts, targets: getGoalsForDate?.(key) ?? null
    };
  });
}

/** A recorded zero is data; a date with no entries or entirely unknown values is not. */
export function knownDailyNutrition(day: DailyNutritionSummary, metric: NutritionMetric): number | null {
  return day.mealCount > (day.unknownCounts[metric] ?? 0) ? day[metric] : null;
}

export function hasCompleteNutrition(day: DailyNutritionSummary, metric: NutritionMetric): boolean {
  return day.mealCount > 0 && day.unknownCounts[metric] === 0;
}

/** Averages use only days with the metric known for every logged meal. Even those days
 * may have unlogged food. Do not make them look like confirmed total intake. */
export function calculateNutritionAverages(dailyTotals: DailyNutritionSummary[]): NutritionAverages {
  const coverage = { calories: 0, protein: 0, carbs: 0, fat: 0 };
  const sums = { calories: 0, protein: 0, carbs: 0, fat: 0 };
  for (const day of dailyTotals) {
    for (const metric of NUTRITION_METRICS) {
      if (hasCompleteNutrition(day, metric)) {
        sums[metric] += day[metric];
        coverage[metric]++;
      }
    }
  }
  const average = (metric: NutritionMetric) => coverage[metric] ? Math.round(sums[metric] / coverage[metric]) : null;
  return {
    avgCalories: average('calories'),
    avgProtein: average('protein'),
    avgCarbs: average('carbs'),
    avgFat: average('fat'),
    // All known logged amounts, even on partly reported days.
    totalCalories: Math.round(dailyTotals.reduce((sum, day) => sum + day.calories, 0)),
    daysWithLogs: dailyTotals.filter(day => day.mealCount > 0).length,
    totalDays: dailyTotals.length,
    coverage
  };
}

/** Below this, days with a value say little about the period: no comparison and no advice. */
export const hasEnoughDays = (days: number, totalDays: number): boolean => days >= Math.max(3, Math.ceil(totalDays * 0.6));

/** Compare only sufficiently covered periods, not a sparse pair of diary entries. */
export function calculateNutritionDelta(current: NutritionAverages, previous: NutritionAverages, metric: 'calories' | 'protein'): MetricDelta | null {
  const enough = (period: NutritionAverages) => hasEnoughDays(period.coverage[metric], period.totalDays);
  if (!enough(current) || !enough(previous)) return null;
  const key = metric === 'calories' ? 'avgCalories' : 'avgProtein';
  return calculatePercentageChange(current[key], previous[key]);
}

/**
 * Filter and summarize workouts within a set of calendar date keys.
 */
export function calculateWorkoutTotals(workouts: WorkoutHistoryEntry[], dateKeys: string[]): WorkoutPeriodSummary {
  const keySet = new Set(dateKeys);

  const matchedWorkouts = workouts.filter(w => {
    const started = new Date(w.startedAt);
    const wKey = formatDateKey(started);
    return keySet.has(wKey);
  });

  let totalDurationSec = 0;
  let totalVolume = 0;
  let totalSets = 0;
  let completedWorkouts = 0;

  matchedWorkouts.forEach(w => {
    totalDurationSec += Math.max(0, w.durationSeconds || 0);

    // Only count completed sets for volume and set counts
    let workoutVol = 0;
    let workoutCompletedSets = 0;

    w.exercises.forEach(ex => {
      ex.sets.forEach(s => {
        if (s.completed && s.weightKg > 0 && s.reps > 0) {
          workoutVol += (s.weightKg * s.reps);
        }
        if (s.completed) {
          workoutCompletedSets += 1;
        }
      });
    });

    totalVolume += workoutVol;
    totalSets += workoutCompletedSets;

    if (w.status === 'completed' || workoutCompletedSets > 0) {
      completedWorkouts += 1;
    }
  });

  return {
    workoutCount: matchedWorkouts.length,
    completedWorkoutCount: completedWorkouts,
    totalDurationMinutes: Math.round(totalDurationSec / 60),
    totalVolumeKg: Math.round(totalVolume),
    totalCompletedSets: totalSets,
    workouts: matchedWorkouts
  };
}

/**
 * Calculate percentage and absolute change between current period and previous period.
 * Returns null if previous period has 0 or insufficient data.
 */
export function calculatePercentageChange(current: number | null, previous: number | null): MetricDelta | null {
  if (current === null || previous === null || previous <= 0 || !Number.isFinite(previous) || !Number.isFinite(current)) {
    return null; // Not enough previous data to calculate meaningful percentage
  }

  const delta = current - previous;
  const rawPct = safeRatio(delta, previous) * 100;
  const percent = Math.round(Math.abs(rawPct) * 10) / 10;

  return {
    percent,
    deltaAbsolute: Math.round(delta * 10) / 10,
    direction: delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat',
    hasEnoughData: true
  };
}

/**
 * Calculate nutrition logging streak (consecutive calendar days with logged meals up to today or yesterday).
 */
export function calculateLoggingStreak(meals: MealItem[]): number {
  if (meals.length === 0) return 0;

  const datesWithMeals = new Set(meals.map(m => m.date));
  const today = new Date();
  const todayKey = formatDateKey(today);
  const yesterdayKey = formatDateKey(new Date(today.getTime() - 86400000));

  // Determine starting point: today if logged, otherwise yesterday
  let checkDate = new Date(today);
  if (!datesWithMeals.has(todayKey)) {
    if (!datesWithMeals.has(yesterdayKey)) {
      return 0; // Streak broken if neither today nor yesterday has a meal
    }
    checkDate.setDate(today.getDate() - 1);
  }

  let streak = 0;
  while (true) {
    const key = formatDateKey(checkDate);
    if (datesWithMeals.has(key)) {
      streak += 1;
      checkDate.setDate(checkDate.getDate() - 1);
    } else {
      break;
    }
  }

  return streak;
}

/**
 * Calculate workout streak (count of consecutive days ending recently with training).
 */
export function calculateWorkoutStreak(workouts: WorkoutHistoryEntry[]): number {
  if (workouts.length === 0) return 0;

  const workoutDates = new Set<string>();
  workouts.forEach(w => {
    if (w.status === 'completed' || w.completedSetCount > 0) {
      workoutDates.add(formatDateKey(new Date(w.startedAt)));
    }
  });

  const today = new Date();
  const todayKey = formatDateKey(today);
  const yesterdayKey = formatDateKey(new Date(today.getTime() - 86400000));

  let checkDate = new Date(today);
  if (!workoutDates.has(todayKey)) {
    if (!workoutDates.has(yesterdayKey)) {
      return 0;
    }
    checkDate.setDate(today.getDate() - 1);
  }

  let streak = 0;
  while (true) {
    const key = formatDateKey(checkDate);
    if (workoutDates.has(key)) {
      streak += 1;
      checkDate.setDate(checkDate.getDate() - 1);
    } else {
      break;
    }
  }

  return streak;
}

/**
 * Calculate goal adherence counts for protein, calories, water, and workouts.
 */
export function calculateGoalAdherence(
  dailyTotals: DailyNutritionSummary[],
  calorieTarget: number,
  proteinTarget: number,
  waterByDate: Record<string, number>,
  waterTarget: number,
  workoutSummary: WorkoutPeriodSummary
): GoalAdherenceStats {
  let proteinMet = 0;
  let waterMet = 0;
  let calorieMet = 0;
  let proteinEvaluatedDays = 0;
  let calorieEvaluatedDays = 0;
  let hydrationLoggedDays = 0;

  dailyTotals.forEach(d => {
    const calorieGoal = d.targets?.calorieTarget ?? calorieTarget;
    const proteinGoal = d.targets?.proteinTarget ?? proteinTarget;
    const waterGoalMl = d.targets?.waterTarget ?? waterTarget * 250;
    if (proteinGoal > 0 && hasCompleteNutrition(d, 'protein')) {
      proteinEvaluatedDays++;
      if (d.protein >= proteinGoal) proteinMet++;
    }
    // Calorie adherence defined as within 15% range of target
    if (calorieGoal > 0 && hasCompleteNutrition(d, 'calories')) {
      calorieEvaluatedDays++;
      if (Math.abs(d.calories - calorieGoal) <= calorieGoal * 0.15) calorieMet++;
    }
    const water = waterByDate[d.dateKey];
    if (typeof water === 'number' && Number.isFinite(water) && water >= 0 && waterGoalMl > 0) {
      hydrationLoggedDays++;
      if (water * 250 >= waterGoalMl) waterMet++;
    }
  });

  const workoutRate = workoutSummary.workoutCount > 0
    ? Math.round((workoutSummary.completedWorkoutCount / workoutSummary.workoutCount) * 100)
    : 0;

  return {
    proteinGoalMetDays: proteinMet,
    hydrationGoalMetDays: waterMet,
    calorieTargetAdherenceDays: calorieMet,
    proteinEvaluatedDays, calorieEvaluatedDays, hydrationLoggedDays,
    totalDaysEvaluated: dailyTotals.length,
    workoutCompletionRate: workoutRate
  };
}

/**
 * Generate rule-based, honest summary messages from computed real metrics.
 * Note: Clearly rule-based and non-medical.
 */
export function generateInsightMessages(
  rangeDays: number,
  nutritionAvg: NutritionAverages,
  workoutSummary: WorkoutPeriodSummary,
  adherence: GoalAdherenceStats,
  deltaCal: MetricDelta | null,
  deltaVol: MetricDelta | null
): InsightMessage[] {
  const messages: InsightMessage[] = [];

  if (nutritionAvg.daysWithLogs === 0 && workoutSummary.completedWorkoutCount === 0) {
    return [
      {
        id: 'msg-start-logging',
        category: 'consistency',
        title: tr("Begin Logging to Unlock Insights"),
        text: tr("Record meals and complete workouts to view automated trend analysis and personalized adherence tracking."),
        icon: 'analytics',
        status: 'neutral'
      }
    ];
  }

  // 1. Protein facts describe only recorded data. Advice to eat more needs enough days with complete values.
  if (adherence.proteinGoalMetDays > 0) {
    const isHigh = adherence.proteinGoalMetDays >= Math.ceil(rangeDays * 0.6);
    messages.push({
      id: 'msg-protein-target',
      category: 'nutrition',
      title: tr(isHigh ? 'Consistent Protein Adherence' : 'Protein Goal Progress'),
      text: tr('Logged protein reached your target on {0} of {1} evaluated days ({2} days in the period).', adherence.proteinGoalMetDays, adherence.proteinEvaluatedDays, rangeDays),
      icon: 'egg_alt',
      status: isHigh ? 'positive' : 'neutral'
    });
  } else if (nutritionAvg.avgProtein !== null && hasEnoughDays(adherence.proteinEvaluatedDays, rangeDays)) {
    messages.push({
      id: 'msg-protein-gap',
      category: 'nutrition',
      title: tr('Protein Intake Below Target'),
      text: tr('Logged protein averaged {0} g on {1} days with complete values, below your target. Greek yogurt, eggs or chicken can add protein.', nutritionAvg.avgProtein, adherence.proteinEvaluatedDays),
      icon: 'info',
      status: 'attention'
    });
  } else if (nutritionAvg.daysWithLogs > 0) {
    messages.push({
      id: 'msg-protein-coverage',
      category: 'nutrition',
      title: tr('Protein logging coverage'),
      text: tr('Protein is reported for all logged meals on {0} of {1} days. Log more meals to understand your intake; unlogged food is unknown.', nutritionAvg.coverage.protein, rangeDays),
      icon: 'info',
      status: 'neutral'
    });
  }

  // 2. Training Volume Trend Rule
  if (workoutSummary.completedWorkoutCount > 0) {
    if (deltaVol && deltaVol.direction === 'up' && deltaVol.percent > 0) {
      messages.push({
        id: 'msg-training-volume-up',
        category: 'fitness',
        title: tr("Progressive Overload Tracking"),
        text: tr("Your training volume increased by {0}% compared to the previous period ({1} kg total volume).", deltaVol.percent, workoutSummary.totalVolumeKg.toLocaleString(getLocale())),
        icon: 'trending_up',
        status: 'positive'
      });
    } else {
      messages.push({
        id: 'msg-training-summary',
        category: 'fitness',
        title: tr("Training Activity Logged"),
        text: tr("Completed {0} workout sessions with {1} verified sets over {2} total minutes.", workoutSummary.completedWorkoutCount, workoutSummary.totalCompletedSets, workoutSummary.totalDurationMinutes),
        icon: 'fitness_center',
        status: 'positive'
      });
    }
  }

  // 3. Hydration tracking is not a measure of actual intake without complete logs.
  if (adherence.hydrationLoggedDays > 0) {
    messages.push({
      id: 'msg-hydration-coverage',
      category: 'hydration',
      title: tr('Hydration logging coverage'),
      text: tr('Water goal reached in the log on {0} of {1} recorded days ({2} days in the period).', adherence.hydrationGoalMetDays, adherence.hydrationLoggedDays, rangeDays),
      icon: 'water_drop',
      status: adherence.hydrationGoalMetDays >= Math.ceil(rangeDays * 0.7) ? 'positive' : 'neutral'
    });
  }

  // 4. Calorie intake trend
  if (deltaCal && deltaCal.hasEnoughData) {
    const text = deltaCal.direction === 'up'
      ? tr('Average logged calories increased by {0}% (+{1} kcal) compared to the preceding {2}-day window.', deltaCal.percent, deltaCal.deltaAbsolute, rangeDays)
      : deltaCal.direction === 'down'
        ? tr('Average logged calories decreased by {0}% (-{1} kcal) compared to the preceding {2}-day window.', deltaCal.percent, Math.abs(deltaCal.deltaAbsolute), rangeDays)
        : tr('Average logged calories remained virtually unchanged from the previous period.');
    
    messages.push({
      id: 'msg-calorie-delta',
      category: 'nutrition',
      title: tr("Logged calorie trend"),
      text,
      icon: 'balance',
      status: 'neutral'
    });
  }

  return messages;
}
