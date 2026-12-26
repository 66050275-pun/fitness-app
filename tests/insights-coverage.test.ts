import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateDailyNutritionTotals, calculateNutritionAverages, calculateNutritionDelta, calculateGoalAdherence,
  calculateWorkoutTotals, generateInsightMessages, knownDailyNutrition } from '../src/utils/insightCalculations.ts';
import { getMealMicronutrientsForDisplay } from '../src/utils/mealNutritionDisplay.ts';
import { aggregateDailyMicronutrients, calculateMicronutrientTrends } from '../src/utils/nutrientCalculations.ts';
import { setLanguage, tr } from '../src/i18n/index.ts';
import { buildWeeklyStory } from '../src/utils/weeklyStory.ts';
import type { MealItem, NutritionGoals, NutritionValues } from '../src/types/index.ts';
setLanguage('en');

const DAYS = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26'];
const goals: NutritionGoals = { calorieTarget: 1829, proteinTarget: 137, carbsTarget: 183, fatTarget: 61, waterTarget: 1950 };
const meal = (date: string, snapshot: NutritionValues, source: MealItem['foodSource'] = 'built_in'): MealItem => ({
  id: crypto.randomUUID(), date, time: '12:00', mealType: 'lunch', foodName: 'Synthetic dish', foodSource: source,
  nutritionSnapshot: snapshot, name: 'Synthetic dish', category: 'Lunch', calories: 999, protein: 999, carbs: 999, fat: 999, icon: 'restaurant',
  portion: { foodId: 'test', quantity: 1, unit: 'serving', baseAmount: 1, baseUnit: 'serving' }, loggedAt: date + 'T12:00:00',
});

test('user reproduction: 400 and 648 kcal in a seven-day period average 524, not 150; each macro has its own denominator', () => {
  const meals = [
    meal(DAYS[5], { calories: 400, protein: null, carbs: null, fat: null }),
    meal(DAYS[6], { calories: 648, protein: 23.8, carbs: 74.9, fat: 28.35 }),
  ];
  const daily = calculateDailyNutritionTotals(meals, DAYS, () => goals);
  const avg = calculateNutritionAverages(daily);
  assert.equal(avg.avgCalories, 524);
  assert.equal(avg.avgProtein, 24);
  assert.deepEqual(avg.coverage, { calories: 2, protein: 1, carbs: 1, fat: 1 });
  assert.equal(avg.daysWithLogs, 2);
  assert.equal(avg.totalDays, 7);
  assert.equal(knownDailyNutrition(daily[0], 'calories'), null);
  assert.equal(knownDailyNutrition(daily[5], 'protein'), null);
  const workout = calculateWorkoutTotals([], DAYS);
  const adherence = calculateGoalAdherence(daily, goals.calorieTarget, goals.proteinTarget, {}, 8, workout);
  assert.equal(adherence.proteinEvaluatedDays, 1);
  assert.equal(adherence.calorieEvaluatedDays, 2);
  assert.equal(adherence.hydrationLoggedDays, 0);
  const messages = generateInsightMessages(7, avg, workout, adherence, null, null);
  assert.ok(messages.some(m => m.id === 'msg-protein-coverage'));
  assert.ok(!messages.some(m => m.id === 'msg-protein-gap'));
  assert.ok(!messages.some(m => m.status === 'attention'));
  assert.equal(calculateNutritionDelta(avg, avg, 'calories'), null);
  const story = buildWeeklyStory({ meals, waterByDate: {}, workoutHistory: [], dayContextByDate: {}, goalsForDate: () => goals, dateKeys: DAYS });
  assert.equal(story.days[5].protein, null);
  assert.ok(!story.focusOptions.includes('protein_breakfast'));
});

test('known zero remains data, partial known values are lower bounds, and missing dates have no average', () => {
  const meals = [
    meal(DAYS[0], { calories: 200, protein: 0, carbs: 12, fat: 0 }),
    meal(DAYS[1], { calories: 300, protein: 10, carbs: 0, fat: 10 }),
    meal(DAYS[1], { calories: null, protein: null, carbs: 0, fat: 0 }),
    meal(DAYS[2], { calories: null, protein: null, carbs: null, fat: null }),
  ];
  const daily = calculateDailyNutritionTotals(meals, DAYS);
  assert.equal(knownDailyNutrition(daily[0], 'protein'), 0);
  assert.equal(knownDailyNutrition(daily[1], 'calories'), 300);
  assert.equal(knownDailyNutrition(daily[2], 'calories'), null);
  const avg = calculateNutritionAverages(daily);
  assert.equal(avg.avgCalories, 200);
  assert.equal(avg.avgProtein, 0);
  assert.equal(avg.avgCarbs, 6);
  assert.equal(avg.totalCalories, 500);
  assert.deepEqual(avg.coverage, { calories: 1, protein: 1, carbs: 2, fat: 2 });
  assert.deepEqual(calculateNutritionAverages(calculateDailyNutritionTotals([], DAYS)), {
    avgCalories: null, avgProtein: null, avgCarbs: null, avgFat: null, coverage: { calories: 0, protein: 0, carbs: 0, fat: 0 },
    totalCalories: 0, daysWithLogs: 0, totalDays: 7
  });
});

test('known snapshot fiber and sodium surface in meal details, daily aggregation, and period trends without duplicates', () => {
  const dish = meal(DAYS[6], { calories: 648, protein: 23.8, carbs: 74.9, fat: 28.35, fiber: 4.2, sodium: 1330 });
  const profile = getMealMicronutrientsForDisplay(dish)!;
  assert.equal(profile.minerals.find(n => n.key === 'sodium')?.amount, 1330);
  assert.equal(profile.otherNutrients.find(n => n.key === 'fiber')?.amount, 4.2);
  assert.equal(dish.nutritionSnapshot.micronutrients, undefined);
  const total = aggregateDailyMicronutrients([dish]);
  assert.equal(total.mealsWithMicronutrients, 1);
  assert.equal(total.nutrients.find(n => n.key === 'sodium')?.totalAmount, 1330);
  assert.equal(total.nutrients.find(n => n.key === 'fiber')?.totalAmount, 4.2);
  const trends = calculateMicronutrientTrends([dish], DAYS);
  assert.equal(trends.nutrients.find(n => n.key === 'sodium')?.avgDailyIntake, 1330);
  assert.equal(trends.nutrients.find(n => n.key === 'sodium')?.status, 'insufficient_data');
  const duplicate = meal(DAYS[6], { ...dish.nutritionSnapshot, micronutrients: {
    vitamins: [], minerals: [{ key: 'sodium', name: 'Sodium', amount: 1, unit: 'g', source: 'ai_estimate' }],
    otherNutrients: [{ key: 'fiber', name: 'Fiber', amount: null, unit: 'g' }]
  } });
  assert.equal(aggregateDailyMicronutrients([duplicate]).nutrients.find(n => n.key === 'sodium')?.totalAmount, 1000);
  assert.equal(aggregateDailyMicronutrients([duplicate]).nutrients.find(n => n.key === 'fiber')?.totalAmount, 4.2);
  const unknown = meal(DAYS[6], { calories: 400, protein: null, carbs: null, fat: null, fiber: null, sodium: null });
  assert.equal(getMealMicronutrientsForDisplay(unknown), undefined);
  const zero = meal(DAYS[6], { ...unknown.nutritionSnapshot, sodium: 0 });
  assert.equal(getMealMicronutrientsForDisplay(zero)?.minerals[0]?.amount, 0);
});

test('Thai historical diary empty state references the selected date, not today', () => {
  setLanguage('th');
  assert.match(tr('No meals recorded for {0}', '25 ธ.ค.'), /25 ธ\.ค\./);
  assert.doesNotMatch(tr('No meals recorded for this date'), /วันนี้/);
  setLanguage('en');
});

test('advice about protein needs enough complete days, and says how many', () => {
  const week = (days: number) => {
    const daily = calculateDailyNutritionTotals(DAYS.slice(0, days).map(day => meal(day, { calories: 1500, protein: 60, carbs: 150, fat: 50 })), DAYS, () => goals);
    const workout = calculateWorkoutTotals([], DAYS);
    return generateInsightMessages(7, calculateNutritionAverages(daily), workout, calculateGoalAdherence(daily, goals.calorieTarget, goals.proteinTarget, {}, 8, workout), null, null);
  };
  assert.ok(!week(2).some(item => item.id === 'msg-protein-gap'));
  assert.ok(!week(4).some(item => item.id === 'msg-protein-gap')); // 60% of 7 days is 5
  assert.match(week(5).find(item => item.id === 'msg-protein-gap')!.text, /60 g on 5 days/);
});

test('a limit that known sodium already passes is said, also when another meal has no value', () => {
  const known = (sodium: number) => meal(DAYS[0], { calories: 500, protein: 20, carbs: 50, fat: 20, sodium });
  const unknown = meal(DAYS[0], { calories: 300, protein: 10, carbs: 30, fat: 10 });
  const sodium = (meals: MealItem[]) => aggregateDailyMicronutrients(meals).nutrients.find(item => item.key === 'sodium')!;
  assert.equal(sodium([known(3000), unknown]).status, 'above_limit');
  assert.equal(sodium([known(1000), unknown]).status, 'insufficient_data');
  assert.equal(sodium([known(1000)]).status, 'within_limit');
  const week = [...DAYS.map(day => ({ ...known(3000), id: day, date: day })), { ...unknown, id: 'x' }];
  assert.equal(calculateMicronutrientTrends(week, DAYS).nutrients.find(item => item.key === 'sodium')!.status, 'above_limit');
});
