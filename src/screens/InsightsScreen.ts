import { formatDisplayNumber } from '../utils/safeNumbers.ts';
import { exerciseLabel, workoutTitleLabel } from '../i18n/fitnessLabels.ts';
import { tr, trHtml, getLocale, translatedLabel } from '../i18n/index.ts';
import { store } from '../store/appState';
import { 
  getDateRangeKeys, 
  calculateDailyNutritionTotals, 
  calculateNutritionAverages,
  calculateNutritionDelta,
  knownDailyNutrition,
  type NutritionMetric,
  calculateWorkoutTotals, 
  calculatePercentageChange, 
  calculateLoggingStreak, 
  calculateWorkoutStreak, 
  calculateGoalAdherence, 
  generateInsightMessages,
  type DailyNutritionSummary,
  type MetricDelta 
} from '../utils/insightCalculations';
import { calculateMicronutrientTrends } from '../utils/nutrientCalculations';
import { htmlJsArg, escapeHtml } from '../utils/sanitize';
import { renderAppHeader } from '../components/Navigation/AppHeader';
import { getFatGauge } from '../services/phasicRecompService.ts';
import { generatePhasicInsightMessages } from '../utils/phasicInsightCalculations.ts';
import { getTodayKey, parseLocalDateKey } from '../utils/dateUtils.ts';
import type { NutritionGoals } from '../types/index.ts';
import { getMealNutrientForDisplay } from '../utils/mealNutritionDisplay.ts';
import { checkInInsights } from '../utils/mealCheckIn.ts';
import { renderMealFeelings } from '../components/Insights/MealFeelings.ts';
import { isDetailedMode } from '../utils/displayMode.ts';
import { buildWeeklyStory } from '../utils/weeklyStory.ts';
import { renderDayPlates, renderPlateInsightsHead, renderPlateInsightsParts, renderPlateStory } from '../components/Plate/plateInsights.ts';
import { isPlateLook } from '../utils/look.ts';
import { renderWeeklyStory } from '../components/Insights/WeeklyStory.ts';
import { getWeekStartKey } from '../utils/dateUtils.ts';

export function renderInsightsScreen(): string {
  const state = store.getState();
  const range = state.selectedInsightRange || 7;
  const activeTab = state.selectedInsightTab || 'calories';
  const selectedNutrientCategory = state.selectedInsightNutrientCategory || 'all';

  // 1. Current Period Keys & Previous Period Keys for Comparison
  const curDateKeys = getDateRangeKeys(range, 0);
  const prevDateKeys = getDateRangeKeys(range, 1);

  // Micronutrient Trends (calculated strictly from user logs, demo excluded)
  const microTrends = calculateMicronutrientTrends(state.meals, curDateKeys);
  const filteredNutrients = selectedNutrientCategory === 'all'
    ? microTrends.nutrients
    : microTrends.nutrients.filter(n => {
        if (selectedNutrientCategory === 'vitamins') return n.category === 'vitamin';
        if (selectedNutrientCategory === 'minerals') return n.category === 'mineral';
        return n.category === 'other';
      });

  // 2. Aggregate Nutrition
  const goalsForDate = (date: string): NutritionGoals => {
    const goals = store.getEffectiveNutritionGoals(date);
    if (goals.fatTarget > 0) goals.fatTarget = getFatGauge([], date, goals.fatTarget,
      state.userProfile.dietProgram ?? 'standard', state.userProfile.currentWeightKg).ceilingGrams;
    return goals;
  };
  const todayGoals = goalsForDate(getTodayKey());
  const curDailyTotals = calculateDailyNutritionTotals(state.meals, curDateKeys, goalsForDate);
  const prevDailyTotals = calculateDailyNutritionTotals(state.meals, prevDateKeys, goalsForDate);
  const unknownEntries = state.meals.filter(meal => curDateKeys.includes(meal.date) && meal.foodSource !== 'demo')
    .filter(meal => (['calories', 'protein', 'carbs', 'fat'] as const).some(key => getMealNutrientForDisplay(meal, key) === null)).length;

  const curNutritionAvg = calculateNutritionAverages(curDailyTotals);
  const prevNutritionAvg = calculateNutritionAverages(prevDailyTotals);

  // 3. Aggregate Workouts
  const curWorkoutTotals = calculateWorkoutTotals(state.workoutHistory, curDateKeys);
  const prevWorkoutTotals = calculateWorkoutTotals(state.workoutHistory, prevDateKeys);

  // 4. Calculate Deltas
  const deltaCalories = calculateNutritionDelta(curNutritionAvg, prevNutritionAvg, 'calories');
  const deltaProtein = calculateNutritionDelta(curNutritionAvg, prevNutritionAvg, 'protein');
  const deltaDuration = calculatePercentageChange(curWorkoutTotals.totalDurationMinutes, prevWorkoutTotals.totalDurationMinutes);
  const deltaWorkouts = calculatePercentageChange(curWorkoutTotals.completedWorkoutCount, prevWorkoutTotals.completedWorkoutCount);
  const deltaVolume = calculatePercentageChange(curWorkoutTotals.totalVolumeKg, prevWorkoutTotals.totalVolumeKg);

  // 5. Streaks & Adherence
  const loggingStreak = calculateLoggingStreak(state.meals);
  const workoutStreak = calculateWorkoutStreak(state.workoutHistory);
  const adherence = calculateGoalAdherence(
    curDailyTotals,
    state.calorieTarget,
    todayGoals.proteinTarget,
    state.waterByDate,
    state.waterTarget,
    curWorkoutTotals
  );

  // 6. PRs (computed from completed sets)
  const prs = store.calculatePersonalRecords();

  // 7. Rule-based Insight Messages
  const insightMessages = [...generateInsightMessages(
    range,
    curNutritionAvg,
    curWorkoutTotals,
    adherence,
    deltaCalories,
    deltaVolume
  ), ...generatePhasicInsightMessages(state, curDateKeys, getTodayKey())];
  // 8. Weekly Story: always the last 7 days, independent of the range selector above.
  const weekStartKey = getWeekStartKey(getTodayKey());
  const weeklyStory = buildWeeklyStory({ meals: state.meals, waterByDate: state.waterByDate, workoutHistory: state.workoutHistory,
    dayContextByDate: state.dayContextByDate, goalsForDate, dateKeys: getDateRangeKeys(7, 0) });
  if (isPlateLook()) return `<div class="insights-screen plate-screen flex flex-col min-h-screen">
    ${renderPlateInsightsHead(range, curDateKeys)}
    ${renderDayPlates(curDailyTotals, curNutritionAvg.avgCalories, adherence.calorieTargetAdherenceDays, curNutritionAvg.coverage.calories)}
    <main class="insights-content plate-main plate-insights">
      ${renderPlateInsightsParts({
        range, tab: activeTab, unknownEntries,
        chart: activeTab === 'calories' ? renderCaloriesChart(curDailyTotals, state.nutritionGoals.calorieTarget) : renderMacrosChart(curDailyTotals, todayGoals),
        averages: { calories: curNutritionAvg.avgCalories, protein: curNutritionAvg.avgProtein, carbs: curNutritionAvg.avgCarbs, fat: curNutritionAvg.avgFat, coverage: curNutritionAvg.coverage },
        deltas: { calories: deltaCalories, protein: deltaProtein, minutes: deltaDuration, workouts: deltaWorkouts },
        workouts: curWorkoutTotals, records: prs, streaks: { logging: loggingStreak, workouts: workoutStreak }, adherence,
        micro: microTrends, nutrients: filteredNutrients, category: selectedNutrientCategory, messages: insightMessages,
      }, renderPlateStory(weeklyStory, weekStartKey, store.getWeeklyFocus(weekStartKey)), renderMealFeelings(checkInInsights(state.meals, state.mealCheckIns, curDateKeys), state.meals, state.mealCheckIns, isDetailedMode()))}
    </main>
  </div>`;
  return `
    <div class="insights-screen flex flex-col min-h-screen bg-surface dark:bg-dark-surface transition-colors">
      
      ${renderAppHeader({
        state,
        subtitleType: 'default',
        showQuickAdd: true,
        quickAddAriaLabel: tr("Quick add"),
      })}

      <!-- Main Canvas -->
      <main class="insights-content px-screen-gutter flex flex-col gap-4 pt-3">
        
        <!-- Timeframe Range Selector (7 / 30 / 90 Days) -->
        <div class="insights-range w-full bg-surface-container-low dark:bg-dark-surface-card p-1 rounded-2xl flex items-center border border-outline-variant/30 shadow-sm" role="group" aria-label="${trHtml('Insight date range')}">
          ${([7, 30, 90] as (7 | 30 | 90)[]).map(r => `
            <button 
              id="insight-range-${r}" type="button" aria-pressed="${range === r}" onclick="window.setInsightRange(${r})"
              class="flex-1 py-1.5 px-3 rounded-full font-heading text-xs font-bold transition-all ${range === r
                  ? 'bg-surface-container-lowest dark:bg-dark-surface-card-high text-primary dark:text-primary-container shadow-sm' 
                  : 'text-ui-muted hover:text-primary'}"
            >
              ${r} ${trHtml("Days")}
            </button>
          `).join('')}
        </div>

        ${renderWeeklyStory(weeklyStory, weekStartKey, store.getWeeklyFocus(weekStartKey))}

        ${renderMealFeelings(checkInInsights(state.meals, state.mealCheckIns, curDateKeys), state.meals, state.mealCheckIns, isDetailedMode())}

        <!-- A. WEEKLY OVERVIEW METRICS GRID -->
        <section class="flex flex-col gap-2">
          <div class="flex items-center justify-between">
            <h2 class="font-heading font-bold text-xs uppercase tracking-wider text-ui-muted">${trHtml("Period Overview")}</h2>
            <span class="text-xs text-ui-muted">${trHtml("vs previous")} ${range}d</span>
          </div>

          <div class="ui-number-grid grid grid-cols-2 gap-2.5">
            <!-- Avg Calories -->
            ${renderOverviewCard(tr('Avg logged calories'), formatDisplayNumber(curNutritionAvg.avgCalories, 0), 'kcal', deltaCalories, 'local_fire_department', 'neutral', tr('{0}/{1} days with values', curNutritionAvg.coverage.calories, range))}
            
            <!-- Avg Protein -->
            ${renderOverviewCard(tr('Avg logged protein'), formatDisplayNumber(curNutritionAvg.avgProtein), 'g', deltaProtein, 'egg_alt', 'protein', tr('{0}/{1} days with values', curNutritionAvg.coverage.protein, range))}
            ${renderOverviewCard(tr('Avg logged carbs'), formatDisplayNumber(curNutritionAvg.avgCarbs), 'g', null, 'grain', 'neutral', tr('{0}/{1} days with values', curNutritionAvg.coverage.carbs, range))}
            ${renderOverviewCard(tr('Avg logged fat'), formatDisplayNumber(curNutritionAvg.avgFat), 'g', null, 'opacity', 'neutral', tr('{0}/{1} days with values', curNutritionAvg.coverage.fat, range))}
            
            <!-- Total Training Duration -->
            ${renderOverviewCard(tr("Training Time"), `${curWorkoutTotals.totalDurationMinutes}`, 'min', deltaDuration, 'timer', 'fitness')}
            
            <!-- Workouts Completed -->
            ${renderOverviewCard(tr("Workouts Completed"), `${curWorkoutTotals.completedWorkoutCount}`, 'sessions', deltaWorkouts, 'fitness_center', 'fitness')}
          </div>
          <p class="text-xs text-ui-muted">${trHtml('Averages exclude unlogged days and days with missing values for that nutrient. Logged amounts may not cover everything you ate.')}</p>
        </section>

        <!-- B. NUTRITION TRENDS (CALORIES & MACROS CHART) -->
        <section class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex flex-col gap-3">
          
          <div class="flex items-center justify-between">
            <div>
              <h3 class="font-heading font-bold text-sm text-on-surface dark:text-white">${trHtml("Nutrition Trajectory")}</h3>
              <p class="text-xs text-ui-muted">${trHtml("Daily intake over")} ${range} ${trHtml("days")}</p>
            </div>

            <!-- Sub-segmented Toggle: Calories vs Macros -->
            <div class="insights-chart-tabs bg-surface-container-low dark:bg-dark-surface-card-high p-0.5 rounded-xl flex items-center border border-outline-variant/30" role="group" aria-label="${trHtml('Nutrition chart')}">
              <button 
                id="insight-tab-calories" type="button" aria-pressed="${activeTab === 'calories'}" onclick="window.setInsightTab('calories')"
                class="px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${activeTab === 'calories'
                    ? 'bg-surface-container-lowest dark:bg-dark-surface-card text-primary shadow-xs' 
                    : 'text-on-surface-variant'}"
              >
                ${trHtml("Calories")}
              </button>
              <button 
                id="insight-tab-macros" type="button" aria-pressed="${activeTab === 'macros'}" onclick="window.setInsightTab('macros')"
                class="px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${activeTab === 'macros'
                    ? 'bg-surface-container-lowest dark:bg-dark-surface-card text-primary shadow-xs' 
                    : 'text-on-surface-variant'}"
              >
                ${trHtml("Macros")}
              </button>
            </div>
          </div>

          <!-- Chart Canvas -->
          <p class="text-xs text-ui-muted leading-relaxed">${trHtml('All saved food sources and reviewed cooking-fat changes use the same diary totals. Targets use your current saved goals and cycle dates.')}</p>
          ${unknownEntries > 0 ? `<p class="text-xs text-amber-700 dark:text-amber-300">${trHtml('{0} meals have incomplete calories or macros. Charts show known logged amounts; missing values are not confirmed zeros.', unknownEntries)}</p>` : ''}
          ${activeTab === 'calories' 
            ? renderCaloriesChart(curDailyTotals, state.nutritionGoals.calorieTarget)
            : renderMacrosChart(curDailyTotals, todayGoals)}

        </section>

        <!-- C. FITNESS & PROGRESSIVE OVERLOAD TRENDS -->
        <section class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <div>
              <h3 class="font-heading font-bold text-sm text-on-surface dark:text-white">${trHtml("Fitness & Volume Trends")}</h3>
              <p class="text-xs text-ui-muted">${trHtml("Mechanical load from completed sets")}</p>
            </div>
            <span class="ui-number text-xs font-extrabold text-primary dark:text-primary-container">
              ${formatDisplayNumber(curWorkoutTotals.totalVolumeKg)} ${trHtml("kg total vol")}
            </span>
          </div>

          <div class="ui-number-grid grid grid-cols-3 gap-2 text-center pt-1">
            <div class="bg-surface-container-low dark:bg-dark-surface-card-high p-2.5 rounded-xl">
              <span class="text-[11px] font-bold uppercase text-ui-muted block mb-0.5">${trHtml("Completed Sets")}</span>
              <span class="font-heading font-extrabold text-base text-on-surface dark:text-white">${curWorkoutTotals.totalCompletedSets}</span>
            </div>
            <div class="bg-surface-container-low dark:bg-dark-surface-card-high p-2.5 rounded-xl">
              <span class="text-[11px] font-bold uppercase text-ui-muted block mb-0.5">${trHtml("Total Volume")}</span>
              <span class="ui-number font-heading font-extrabold text-base text-primary dark:text-primary-container">${formatDisplayNumber(curWorkoutTotals.totalVolumeKg)} ${trHtml("kg")}</span>
            </div>
            <div class="bg-surface-container-low dark:bg-dark-surface-card-high p-2.5 rounded-xl">
              <span class="text-[11px] font-bold uppercase text-ui-muted block mb-0.5">${trHtml("Avg / Session")}</span>
              <span class="font-heading font-extrabold text-base text-on-surface dark:text-white">
                ${curWorkoutTotals.completedWorkoutCount > 0 ? Math.round(curWorkoutTotals.totalVolumeKg / curWorkoutTotals.completedWorkoutCount).toLocaleString(getLocale()) : 0} ${trHtml("kg")}
              </span>
            </div>
          </div>

          <!-- Workouts in this period list -->
          <div class="flex flex-col gap-2 pt-1 border-t border-outline-variant/20">
            <span class="text-[11px] font-bold uppercase text-ui-muted">${trHtml("Sessions in this range (")}${curWorkoutTotals.workouts.length})</span>
            ${curWorkoutTotals.workouts.length === 0 ? `
              <p class="text-xs text-ui-muted text-center py-2">${trHtml("No workout sessions logged within this")} ${range}${trHtml("-day window.")}</p>
            ` : `
              <div class="flex flex-col gap-1.5">
                ${curWorkoutTotals.workouts.map(w => `
                  <button 
                    type="button"
                    onclick="window.openWorkoutDetail(${htmlJsArg(w.id)})"
                    class="w-full text-left p-2.5 rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high border border-outline-variant/20 hover:border-primary/40 active:scale-[0.99] transition-all flex items-center justify-between group cursor-pointer"
                  >
                    <div class="flex items-center gap-2">
                      <div class="w-7 h-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center text-xs">
                        <span class="material-symbols-outlined text-[16px]">fitness_center</span>
                      </div>
                      <div>
                        <span class="font-heading font-bold text-xs text-on-surface dark:text-white group-hover:text-primary transition-colors">${escapeHtml(workoutTitleLabel(w.name))}</span>
                        <span class="text-xs text-ui-muted block">
                          ${new Date(w.startedAt).toLocaleDateString(getLocale(), { month: 'short', day: 'numeric' })} &bull; ${Math.round(w.durationSeconds / 60)} ${trHtml("min")}
                        </span>
                      </div>
                    </div>
                    <div class="flex items-center gap-1.5">
                      <span class="ui-number font-heading font-bold text-xs text-on-surface dark:text-white">${formatDisplayNumber(w.totalVolume)} ${trHtml("kg")}</span>
                      <span class="material-symbols-outlined text-[16px] text-on-surface-variant group-hover:text-primary transition-colors">chevron_right</span>
                    </div>
                  </button>
                `).join('')}
              </div>
            `}
          </div>

        </section>

        <!-- D. CONSISTENCY & GOAL ADHERENCE -->
        <section class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex flex-col gap-3">
          <h3 class="font-heading font-bold text-sm text-on-surface dark:text-white">${trHtml("Consistency & Streaks")}</h3>
          
          <div class="ui-number-grid grid grid-cols-2 gap-2.5">
            <!-- Nutrition Streak -->
            <div class="bg-surface-container-low dark:bg-dark-surface-card-high p-3 rounded-xl border border-outline-variant/20 flex items-center gap-3">
              <div class="w-10 h-10 rounded-xl bg-orange-500/10 text-[#FF6B00] flex items-center justify-center shrink-0">
                <span class="material-symbols-outlined text-[22px]" style="font-variation-settings: 'FILL' 1;">local_fire_department</span>
              </div>
              <div>
                <span class="font-heading font-extrabold text-base text-on-surface dark:text-white">${loggingStreak} ${trHtml("days")}</span>
                <span class="text-xs text-ui-muted block">${trHtml("Logging Streak")}</span>
              </div>
            </div>

            <!-- Workout Streak -->
            <div class="bg-surface-container-low dark:bg-dark-surface-card-high p-3 rounded-xl border border-outline-variant/20 flex items-center gap-3">
              <div class="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <span class="material-symbols-outlined text-[22px]" style="font-variation-settings: 'FILL' 1;">fitness_center</span>
              </div>
              <div>
                <span class="font-heading font-extrabold text-base text-on-surface dark:text-white">${workoutStreak} ${trHtml("days")}</span>
                <span class="text-xs text-ui-muted block">${trHtml("Workout Streak")}</span>
              </div>
            </div>

            <!-- Protein Goal Met Days -->
            <div class="bg-surface-container-low dark:bg-dark-surface-card-high p-3 rounded-xl border border-outline-variant/20 flex items-center gap-3">
              <div class="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <span class="material-symbols-outlined text-[22px]" style="font-variation-settings: 'FILL' 1;">egg_alt</span>
              </div>
              <div>
                <span class="font-heading font-extrabold text-base text-on-surface dark:text-white">${adherence.proteinEvaluatedDays ? `${adherence.proteinGoalMetDays} / ${adherence.proteinEvaluatedDays}` : '—'}</span>
                <span class="text-xs text-ui-muted block">${trHtml('Logged protein target met')}</span>
              </div>
            </div>

            <!-- Hydration Met Days -->
            <div class="bg-surface-container-low dark:bg-dark-surface-card-high p-3 rounded-xl border border-outline-variant/20 flex items-center gap-3">
              <div class="w-10 h-10 rounded-xl bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
                <span class="material-symbols-outlined text-[22px]" style="font-variation-settings: 'FILL' 1;">water_drop</span>
              </div>
              <div>
                <span class="font-heading font-extrabold text-base text-on-surface dark:text-white">${adherence.hydrationLoggedDays ? `${adherence.hydrationGoalMetDays} / ${adherence.hydrationLoggedDays}` : '—'}</span>
                <span class="text-xs text-ui-muted block">${trHtml('Logged water target met')}</span>
              </div>
            </div>
          </div>
          <p class="text-xs text-ui-muted">${adherence.calorieEvaluatedDays ? trHtml('Logged calorie target met (within 15%): {0} of {1} evaluated days.', adherence.calorieTargetAdherenceDays, adherence.calorieEvaluatedDays) : trHtml('No days with complete logged calorie values')} ${trHtml('Period: {0} days. Missing days are not evaluated.', range)}</p>
        </section>

        <!-- E. PERSONAL PROGRESS (VERIFIED RECORDS) -->
        <section class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-1.5">
              <span class="material-symbols-outlined text-[18px] text-amber-500">emoji_events</span>
              <h3 class="font-heading font-bold text-sm text-on-surface dark:text-white">${trHtml("Personal Records Progress")}</h3>
            </div>
            <span class="text-xs text-primary font-semibold">${prs.length} ${trHtml("Verified")}</span>
          </div>

          ${prs.length === 0 ? `
            <div class="p-4 rounded-xl border border-dashed border-outline-variant/40 text-center">
              <p class="text-xs text-ui-muted">${trHtml("Complete weighted exercises to establish your first PR.")}</p>
            </div>
          ` : `
            <div class="flex flex-col gap-2">
              ${prs.slice(0, 4).map(pr => `
                <button 
                  type="button"
                  onclick="window.openPersonalRecordDetail(${htmlJsArg(pr.id)})"
                  class="w-full text-left p-3 rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high border border-outline-variant/20 hover:border-primary/40 active:scale-[0.99] transition-all flex items-center justify-between group cursor-pointer"
                >
                  <div>
                    <h4 class="font-heading font-bold text-xs text-on-surface dark:text-white group-hover:text-primary transition-colors">${escapeHtml(exerciseLabel(pr.exerciseName))}</h4>
                    <span class="text-xs text-ui-muted block">${escapeHtml(translatedLabel(pr.muscleGroup))} &bull; ${pr.achievedAt}</span>
                  </div>

                  <div class="flex items-center gap-2">
                    <div class="text-right">
                      <span class="ui-number font-heading font-extrabold text-xs text-on-surface dark:text-white block">${formatDisplayNumber(pr.weightKg)} ${trHtml("kg &times;")} ${pr.reps}</span>
                      <span class="text-xs text-primary dark:text-primary-container font-semibold">${trHtml("1RM:")} ${formatDisplayNumber(pr.estimatedOneRepMax)} ${trHtml("kg")}</span>
                    </div>
                    <span class="material-symbols-outlined text-[16px] text-on-surface-variant group-hover:text-primary transition-colors">chevron_right</span>
                  </div>
                </button>
              `).join('')}
            </div>
          `}
        </section>

        <!-- F. MICRONUTRIENT TRENDS -->
        <section class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <div>
              <div class="flex items-center gap-1.5">
                <h3 class="font-heading font-bold text-sm text-on-surface dark:text-white">${trHtml("Micronutrient Trends")}</h3>
                <span class="px-1.5 py-0.2 rounded-full bg-primary/10 text-primary dark:text-primary-container text-[11px] font-extrabold uppercase">${trHtml("Vitamins & Trace")}</span>
              </div>
              <p class="text-xs text-ui-muted">${trHtml("Intake evaluation over")} ${range} ${trHtml("days")}</p>
            </div>

            <span class="text-[11px] font-extrabold px-2 py-0.5 rounded-full border ${microTrends.hasMinimumCoverage
                ? 'bg-primary/10 text-primary dark:text-primary-container border-primary/20' 
                : 'bg-surface-container-low dark:bg-dark-surface-card-high text-on-surface-variant border-outline-variant/30'}">
              ${microTrends.overallCoveragePercent}${trHtml("% Coverage")}
            </span>
          </div>

          <!-- Coverage & Threshold Banner -->
          <div class="p-2.5 rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high border border-outline-variant/20 flex items-center justify-between text-xs">
            <div class="flex items-center gap-2">
              <span class="material-symbols-outlined text-[18px] text-primary">pie_chart</span>
              <span class="text-xs text-ui-text">
                ${trHtml("Data recorded for")} <strong>${microTrends.mealsWithMicronutrientData} ${trHtml("of")} ${microTrends.totalLoggedMeals} ${trHtml("meals")}</strong> ${trHtml("in this")} ${range}${trHtml("-day window")}
              </span>
            </div>
          </div>

          <!-- Category Filter Pills -->
          <div class="insights-nutrient-filters flex flex-wrap items-center gap-2" role="group" aria-label="${trHtml('Nutrient categories')}">
            ${(['all', 'vitamins', 'minerals', 'other'] as const).map(cat => {
              const isActive = selectedNutrientCategory === cat;
              const label = cat === 'all' ? tr("All Nutrients") : cat === 'vitamins' ? tr("Vitamins") : cat === 'minerals' ? tr("Minerals") : tr("Other");
              return `
                <button 
                  type="button"
                  id="insight-nutrient-${cat}" aria-pressed="${isActive}" onclick="window.setInsightNutrientCategory(${htmlJsArg(cat)})"
                  class="px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap transition-all border ${
                    isActive 
                      ? 'bg-primary text-white border-primary shadow-xs' 
                      : 'bg-surface-container-low dark:bg-dark-surface-card-high text-on-surface-variant border-outline-variant/30 hover:border-primary/40'
                  }"
                >
                  ${escapeHtml(label)}
                </button>
              `;
            }).join('')}
          </div>

          <!-- Top Tracked Nutrients Grid -->
          <p class="text-xs text-ui-muted">${trHtml('Daily nutrient averages use dates with recorded values. AI estimates are included with their recorded source; unknown nutrients do not count toward coverage.')}</p>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            ${filteredNutrients.map(n => {
              const isTargetMet = n.status === 'target_met' || n.status === 'within_limit';
              const isNear = n.status === 'near_target' || n.status === 'near_limit';
              const isAlert = n.status === 'below_target' || n.status === 'above_limit';

              const badgeColor = isTargetMet 
                ? 'bg-primary/10 text-primary dark:text-primary-container border-primary/20' 
                : isNear 
                  ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20' 
                  : isAlert 
                    ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20' 
                    : 'bg-surface-container-low dark:bg-dark-surface-card-high text-on-surface-variant border-outline-variant/30';

              return `
                <div class="p-3 rounded-2xl bg-surface-container-low dark:bg-dark-surface-card-high border border-outline-variant/20 flex flex-col gap-1.5">
                  <div class="flex items-start justify-between">
                    <div>
                      <span class="font-heading font-bold text-xs text-on-surface dark:text-white block leading-tight">${trHtml(n.name)}</span>
                      <span class="text-xs text-ui-muted">
                        ${n.referenceValue !== null ? tr("Ref: {0} {1} ({2})", formatDisplayNumber(n.referenceValue, 4), tr(n.unit), tr(n.direction === 'maximum_limit' ? 'max' : 'target')) : tr("Informational")}
                      </span>
                    </div>

                    <span class="px-2 py-0.5 rounded-full text-[11px] font-extrabold uppercase border ${badgeColor}">
                      ${escapeHtml(n.statusLabel)}
                    </span>
                  </div>

                  <div class="flex flex-wrap items-baseline justify-between gap-2 pt-1">
                    <div>
                      <span class="text-[11px] text-ui-muted uppercase font-semibold">${trHtml("Daily Avg")}</span>
                      <div class="ui-number font-heading font-extrabold text-sm text-primary dark:text-primary-container">
                        ${n.avgDailyIntake === null ? trHtml('Not available') : `${formatDisplayNumber(n.avgDailyIntake, 4)} ${trHtml(n.unit)}`}
                      </div>
                    </div>

                    <div class="text-right">
                      <span class="text-xs text-ui-muted block">${n.totalMealsReporting} ${trHtml("meals logged")}</span>
                      <span class="text-xs text-ui-muted block">${trHtml('{0} recorded days · {1}% meal coverage', n.daysEvaluated, n.dataCoveragePercent)}</span>
                    </div>
                  </div>

                  <p class="text-xs text-ui-muted italic pt-0.5">
                    ${escapeHtml(n.guidanceText)}
                  </p>
                </div>
              `;
            }).join('')}
          </div>

          <!-- Non-medical Disclaimer -->
          <div class="p-2.5 rounded-xl bg-surface-container-low/60 dark:bg-dark-surface-card/60 border border-outline-variant/20 text-[11px] text-ui-muted leading-relaxed">
            ${trHtml("These insights are based on logged meals and may not represent total dietary intake. Consult healthcare professionals for clinical nutritional evaluations.")}
          </div>
        </section>

        <!-- G. RULE-BASED INSIGHT MESSAGES -->
        <section class="flex flex-col gap-2 pt-1">
          <div class="flex items-center justify-between">
            <h3 class="font-heading font-bold text-xs uppercase tracking-wider text-ui-muted">${trHtml("Activity & Nutrition Analysis")}</h3>
            <span class="text-xs text-primary dark:text-primary-container font-semibold">${trHtml("Automated Assessment")}</span>
          </div>

          <div class="flex flex-col gap-2">
            ${insightMessages.map(msg => `
              <div class="p-3.5 rounded-2xl bg-surface-container-lowest dark:bg-dark-surface-card border border-outline-variant/30 shadow-sm flex items-start gap-3">
                <div class="w-8 h-8 rounded-xl ${
                  msg.status === 'positive' 
                    ? 'bg-primary/10 text-primary dark:text-primary-container' 
                    : msg.status === 'attention' 
                      ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400' 
                      : 'bg-surface-container-low dark:bg-dark-surface-card-high text-on-surface-variant'
                } flex items-center justify-center shrink-0 mt-0.5">
                  <span class="material-symbols-outlined text-[18px]">${msg.icon}</span>
                </div>
                <div>
                  <h4 class="font-heading font-bold text-xs text-on-surface dark:text-white leading-snug">${escapeHtml(msg.title)}</h4>
                  <p class="text-xs text-ui-muted mt-0.5 leading-relaxed">${escapeHtml(msg.text)}</p>
                  ${msg.toolId ? `<button type="button" class="mt-2 text-sm font-bold text-primary dark:text-primary-container min-h-11 text-left" onclick="window.openPhasicInsightTool(${htmlJsArg(msg.toolId)})">${trHtml('Open {0}', msg.title)} <span aria-hidden="true">→</span></button>` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        </section>

      </main>

    </div>
  `;
}

function renderOverviewCard(
  title: string, 
  value: string, 
  unit: string, 
  delta: MetricDelta | null, 
  icon: string,
  semantics: 'neutral' | 'protein' | 'fitness',
  coverage?: string
): string {
  let deltaHtml = '';
  if (delta && delta.hasEnoughData) {
    const isUp = delta.direction === 'up';
    const isDown = delta.direction === 'down';
    const iconName = isUp ? 'trending_up' : isDown ? 'trending_down' : 'trending_flat';
    
    // Neutral semantic color: does NOT automatically mark up as green "good" for calories
    const colorClass = semantics === 'neutral'
      ? 'text-ui-muted bg-surface-container/60'
      : isUp 
        ? 'text-primary dark:text-primary-container bg-primary/10' 
        : 'text-on-surface-variant bg-surface-container/60';

    deltaHtml = `
      <div class="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-md ${colorClass} text-[11px] font-bold mt-1">
        <span class="material-symbols-outlined text-[12px]">${iconName}</span>
        <span>${isUp ? '+' : isDown ? '-' : ''}${formatDisplayNumber(delta.percent, 1)}%</span>
      </div>
    `;
  } else {
    deltaHtml = `
      <span class="text-xs text-ui-muted block mt-1">
        ${trHtml('Not enough comparable data')}
      </span>
    `;
  }

  return `
    <div class="bg-surface-container-lowest dark:bg-dark-surface-card p-3.5 rounded-2xl border border-outline-variant/30 shadow-sm flex flex-col justify-between">
      <div class="flex items-center justify-between text-ui-muted mb-1">
        <span class="text-[11px] font-bold uppercase min-w-0 [overflow-wrap:anywhere]">${title}</span>
        <span class="material-symbols-outlined text-[16px] text-primary">${icon}</span>
      </div>

      <div>
        <div class="flex flex-wrap items-baseline gap-1">
          <span class="ui-number font-heading font-extrabold text-xl text-on-surface dark:text-white leading-tight">${value}</span>
          <span class="text-xs font-medium text-ui-muted">${trHtml(unit)}</span>
        </div>
        ${coverage ? `<span class="text-xs text-ui-muted block">${escapeHtml(coverage)}</span>` : ''}
        ${deltaHtml}
      </div>
    </div>
  `;
}

/** A Thai vowel can stand before its consonant, so the first letter of เสาร์ says nothing. The plate look asks for the short name of the day. */
const dayLetter = (day: DailyNutritionSummary): string => isPlateLook()
  ? escapeHtml(parseLocalDateKey(day.dateKey).toLocaleDateString(getLocale(), { weekday: 'narrow' })) : day.dayLabel.charAt(0);

/** A plus sign means the known total is partial, not a measured daily total. */
function dailyValue(day: DailyNutritionSummary, metric: NutritionMetric): string {
  const value = knownDailyNutrition(day, metric);
  return value === null ? '—' : formatDisplayNumber(value, metric === 'calories' ? 0 : 2) + (day.unknownCounts[metric] > 0 ? '+' : '');
}
function calorieReading(day: DailyNutritionSummary, target: number): string {
  return !day.mealCount ? tr('Not logged') : tr('{0} kcal logged, target {1} kcal; {2} meals, {3} with unknown calories.', dailyValue(day, 'calories'), formatDisplayNumber(target, 0), day.mealCount, day.unknownCounts.calories);
}
function macroReading(day: DailyNutritionSummary, target: NutritionGoals | null): string {
  if (!day.mealCount) return tr('Not logged');
  return tr('{0} g protein / {1} g target · {2} g carbs / {3} g target · {4} g fat / {5} g ceiling', dailyValue(day, 'protein'), formatDisplayNumber(target?.proteinTarget), dailyValue(day, 'carbs'), formatDisplayNumber(target?.carbsTarget), dailyValue(day, 'fat'), formatDisplayNumber(target?.fatTarget))
    + ' · ' + tr('Unknown entries: {0} protein · {1} carbs · {2} fat', day.unknownCounts.protein, day.unknownCounts.carbs, day.unknownCounts.fat);
}
function renderCaloriesChart(dailyTotals: DailyNutritionSummary[], targetCal: number): string {
  const dayTargets = dailyTotals.map(day => day.targets?.calorieTarget ?? targetCal);
  const maxCal = Math.max(...dayTargets.map(target => target * 1.25), ...dailyTotals.map(d => d.calories), 1000);
  const varyingTargets = new Set(dayTargets).size > 1;
  const colCount = dailyTotals.length;
  const isDense = colCount > 14;

  return `
    <div class="flex flex-col gap-2 pt-2">
      <!-- Target Legend line -->
      <div class="flex items-center justify-between text-xs text-ui-muted px-1">
        <div class="flex items-center gap-1.5">
          <span class="w-3 h-0.5 bg-primary/80 rounded-full inline-block"></span>
          <span>${trHtml("Target:")} <strong>${varyingTargets ? trHtml('Varies by day (refeed included)') : `${formatDisplayNumber(targetCal, 0)} ${trHtml('kcal')}`}</strong></span>
        </div>
        <span class="text-xs text-on-surface-variant/70">${trHtml("Tap bar to inspect day")}</span>
      </div>

      <!-- Accessible Bar Representation -->
      <div class="insights-chart-canvas relative w-full h-[140px] flex items-end justify-between gap-1 pt-4 pb-1 px-1 bg-surface-container-low dark:bg-dark-surface-card-high rounded-xl border border-outline-variant/20 overflow-x-auto" data-scroll-key="insights-calories-${colCount}">
        
        <!-- Bars -->
        ${dailyTotals.map((day, idx) => {
          const heightPct = Math.min(100, Math.round((day.calories / maxCal) * 100));
          const dailyTarget = dayTargets[idx];
          const isOver = day.calories > dailyTarget;
          const isZero = day.calories === 0;

          return `
            <button type="button"
              id="insight-bar-${day.dateKey}" class="insights-chart-bar flex-1 flex flex-col items-center justify-end h-full z-10 group relative cursor-pointer"
              aria-label="${escapeHtml(day.fullDateLabel + ': ' + calorieReading(day, dailyTarget))}"
              onclick="window.showDayDetailToast(${htmlJsArg(day.fullDateLabel)}, ${htmlJsArg(calorieReading(day, dailyTarget))})"
            >
              <span class="absolute left-0 right-0 border-b border-dashed border-primary/70 pointer-events-none" style="bottom:${dailyTarget / maxCal * 100}%" aria-hidden="true"></span>
              <!-- Tooltip on hover/touch -->
              <div class="hidden group-hover:flex absolute top-1 -translate-x-1/2 w-[140px] max-w-[calc(100vw-80px)] bg-black/90 text-white text-[11px] font-bold px-1.5 py-0.5 rounded shadow-md pointer-events-none whitespace-normal [overflow-wrap:anywhere] z-20" style="left: calc(50% + ${(0.5 - (colCount > 1 ? idx / (colCount - 1) : 0.5)) * 140}px);">
                ${day.mealCount ? escapeHtml(dailyValue(day, 'calories')) + ' ' + trHtml('kcal') : trHtml('Not logged')}
              </div>

              <!-- Bar Fill -->
              <div 
                class="w-full max-w-[28px] rounded-t-md transition-all duration-300 ${isZero
                    ? 'bg-outline-variant/20 h-1' 
                    : isOver 
                      ? 'bg-amber-500/80 dark:bg-amber-400/80 group-hover:bg-amber-500' 
                      : 'bg-primary/80 dark:bg-primary-container group-hover:bg-primary'}"
                style="height: ${Math.max(4, heightPct)}%;"
              ></div>

              <!-- Label underneath -->
              <span class="text-xs text-ui-muted mt-1 font-semibold truncate ${isDense && idx % Math.ceil(colCount / 7) !== 0 ? 'opacity-0' : 'opacity-100'}">
                ${dayLetter(day)}
              </span>
            </button>
          `;
        }).join('')}
      </div>

      <!-- Inspection Banner Display -->
      <div id="day-detail-toast" role="status" aria-live="polite" class="insights-day-detail hidden p-2 rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high border border-outline-variant/30 text-[11px] text-ui-text flex items-center justify-between animate-fade-in">
        <span id="day-detail-toast-text" class="font-medium"></span>
        <button type="button" class="ui-icon-button" aria-label="${trHtml('Close details')}" onclick="window.closeInsightDayDetail()"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>
      </div>

      ${renderDailyReadings(dailyTotals, 'calories', null, targetCal)}
      <p class="text-xs text-ui-muted">${trHtml('— means no recorded value; + marks a partial logged amount.')}</p>
      <p class="sr-only">${trHtml("Calories chart displaying")} ${colCount} ${trHtml("days of intake against target")} ${targetCal} ${trHtml("kcal.")}</p>
    </div>
  `;
}

function renderMacrosChart(dailyTotals: DailyNutritionSummary[], goals: NutritionGoals): string {
  const maxGrams = Math.max(250, ...dailyTotals.map(d => d.protein + d.carbs + d.fat));
  const colCount = dailyTotals.length;
  const isDense = colCount > 14;

  return `
    <div class="flex flex-col gap-2 pt-2">
      <!-- Legend with symbols & patterns for accessibility -->
      <div class="flex flex-wrap items-center justify-between text-xs text-ui-muted px-1">
        <div class="flex flex-wrap items-center gap-3">
          <div class="flex items-center gap-1">
            <span class="w-2.5 h-2.5 rounded-xs bg-primary inline-block"></span>
            <span>${trHtml('Protein target: {0} g', formatDisplayNumber(goals.proteinTarget))}</span>
          </div>
          <div class="flex items-center gap-1">
            <span class="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block"></span>
            <span>${trHtml('Carb target today: {0} g', formatDisplayNumber(goals.carbsTarget))}</span>
          </div>
          <div class="flex items-center gap-1">
            <span class="w-2.5 h-2.5 rounded-xs bg-rose-500 inline-block"></span>
            <span>${trHtml('Fat ceiling: {0} g', formatDisplayNumber(goals.fatTarget))}</span>
          </div>
        </div>
      </div>

      <!-- Stacked Bar Visualizer -->
      <div class="insights-chart-canvas relative w-full h-[140px] flex items-end justify-between gap-1 pt-4 pb-1 px-1 bg-surface-container-low dark:bg-dark-surface-card-high rounded-xl border border-outline-variant/20 overflow-x-auto" data-scroll-key="insights-macros-${colCount}">
        ${dailyTotals.map((day, idx) => {
          const totalMacros = day.protein + day.carbs + day.fat;
          const isZero = totalMacros === 0;

          const pPct = totalMacros > 0 ? (day.protein / totalMacros) * 100 : 0;
          const cPct = totalMacros > 0 ? (day.carbs / totalMacros) * 100 : 0;
          const fPct = totalMacros > 0 ? (day.fat / totalMacros) * 100 : 0;
          const target = day.targets ?? goals;
          const detail = macroReading(day, target);

          return `
            <button type="button"
              id="insight-bar-${day.dateKey}" class="insights-chart-bar flex-1 flex flex-col items-center justify-end h-full z-10 group relative cursor-pointer"
              aria-label="${escapeHtml(`${day.fullDateLabel}: ${detail}`)}"
              onclick="window.showDayDetailToast(${htmlJsArg(day.fullDateLabel)}, ${htmlJsArg(detail)})"
            >
              <!-- Tooltip on hover/touch -->
              <div class="hidden group-hover:flex absolute top-1 -translate-x-1/2 w-[140px] max-w-[calc(100vw-80px)] bg-black/90 text-white text-[11px] font-bold px-1.5 py-0.5 rounded shadow-md pointer-events-none whitespace-normal [overflow-wrap:anywhere] z-20" style="left: calc(50% + ${(0.5 - (colCount > 1 ? idx / (colCount - 1) : 0.5)) * 140}px);">
                ${day.mealCount ? `${trHtml('P:')}${dailyValue(day, 'protein')} ${trHtml('C:')}${dailyValue(day, 'carbs')} ${trHtml('F:')}${dailyValue(day, 'fat')}` : trHtml('Not logged')}
              </div>

              <!-- Stacked Segment -->
              <div class="w-full max-w-[28px] shrink-0 flex flex-col justify-end overflow-hidden rounded-t-md ${isZero ? 'h-1 bg-outline-variant/20' : ''}" ${!isZero ? `style="height:${totalMacros / maxGrams * 100}%;"` : ''}>
                ${fPct > 0 ? `<div class="bg-rose-500 w-full" style="height: ${fPct}%;"></div>` : ''}
                ${cPct > 0 ? `<div class="bg-amber-500 w-full" style="height: ${cPct}%;"></div>` : ''}
                ${pPct > 0 ? `<div class="bg-primary w-full" style="height: ${pPct}%;"></div>` : ''}
              </div>

              <span class="text-xs text-ui-muted mt-1 font-semibold truncate ${isDense && idx % Math.ceil(colCount / 7) !== 0 ? 'opacity-0' : 'opacity-100'}">
                ${dayLetter(day)}
              </span>
            </button>
          `;
        }).join('')}
      </div>

      <!-- Inspection Banner Display -->
      <div id="day-detail-toast" role="status" aria-live="polite" class="insights-day-detail hidden p-2 rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high border border-outline-variant/30 text-[11px] text-ui-text flex items-center justify-between animate-fade-in">
        <span id="day-detail-toast-text" class="font-medium"></span>
        <button type="button" class="ui-icon-button" aria-label="${trHtml('Close details')}" onclick="window.closeInsightDayDetail()"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>
      </div>

      ${renderDailyReadings(dailyTotals, 'macros', goals)}
      <p class="text-xs text-ui-muted">${trHtml('— means no recorded value; + marks a partial logged amount.')}</p>
      <p class="sr-only">${trHtml("Macronutrient distribution chart displaying Protein, Carbs, and Fats across")} ${colCount} ${trHtml("days.")}</p>
    </div>
  `;
}

/** Readable per-day values provide an alternative to narrow chart bars. */
function renderDailyReadings(days: DailyNutritionSummary[], mode: 'calories' | 'macros', goals: NutritionGoals | null, fallbackCalories = 0): string {
  return `<details class="insights-daily-readings"><summary>${trHtml('View daily values')}</summary>
    <ol>${days.map(day => {
      const date = parseLocalDateKey(day.dateKey).toLocaleDateString(getLocale(), { year: 'numeric', month: 'short', day: 'numeric' });
      const target = day.targets ?? goals;
      const detail = mode === 'calories'
        ? calorieReading(day, day.targets?.calorieTarget ?? fallbackCalories)
        : macroReading(day, target);
      return `<li><strong>${escapeHtml(date)}</strong><p>${escapeHtml(detail)}</p>${day.mealCount && mode === 'macros' ? `<p>${trHtml('{0} logged entries', day.mealCount)}</p>` : ''}</li>`;
    }).join('')}</ol>
  </details>`;
}
