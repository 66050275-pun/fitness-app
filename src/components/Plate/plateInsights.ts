import { getLanguage, getLocale, tr, trHtml } from '../../i18n/index.ts';
import { exerciseLabel, workoutTitleLabel } from '../../i18n/fitnessLabels.ts';
import type { NutritionGoals, PersonalRecord, WeeklyFocusId } from '../../types/index.ts';
import type { GoalAdherenceStats, InsightMessage, MetricDelta, WorkoutPeriodSummary } from '../../utils/insightCalculations.ts';
import type { MicronutrientTrendsSummary, NutrientTrendItem } from '../../utils/nutrientCalculations.ts';
import { getTodayKey, getWeekDates, getWeekStartKey, parseLocalDateKey } from '../../utils/dateUtils.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import type { WeeklyStory } from '../../utils/weeklyStory.ts';
import { WEEKLY_FOCUS_LABELS } from '../../services/weeklyFocus.ts';
import { renderFillDisc } from '../Food/PlateBits.ts';
import { renderPlateHead } from '../Navigation/PlateHeader.ts';
import { renderFilledIcon } from './plateIcons.ts';
import { renderFold } from './plateFold.ts';
import { icon, renderSegments, whole } from './plateParts.ts';

interface DayTotal { dateKey: string; calories: number; mealCount: number; targets: NutritionGoals | null; unknownCounts?: { calories: number } }

/** The part of Insights that answers "how did it go": a headline, one plate a day, and the week in three lines. */
export function renderPlateInsightsHead(range: 7 | 30 | 90, dateKeys: readonly string[]): string {
  const day = (key: string, month: boolean) => parseLocalDateKey(key).toLocaleDateString(getLocale(), month ? { day: 'numeric', month: 'short' } : { day: 'numeric' });
  const span = (days: number) => {
    const last = dateKeys[dateKeys.length - 1]!;
    const from = parseLocalDateKey(last); from.setDate(from.getDate() - days + 1);
    const key = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-${String(from.getDate()).padStart(2, '0')}`;
    const sameMonth = key.slice(0, 7) === last.slice(0, 7);
    // The month is named once: "20 – 26 ธ.ค." and "Dec 20 – 26".
    return getLanguage() === 'th' ? `${day(key, !sameMonth)} – ${day(last, true)}` : `${day(key, true)} – ${day(last, !sameMonth)}`;
  };
  return renderPlateHead({ title: tr('Insights'), action: `<label class="plate-pill plate-range"><span class="sr-only">${trHtml('Insight date range')}</span>
    <select id="insight-range" onchange="window.setInsightRange(Number(this.value))">${([7, 30, 90] as const).map(days => `<option value="${days}"${days === range ? ' selected' : ''}>${days === range ? escapeHtml(span(days)) : `${days} ${trHtml('Days')}`}</option>`).join('')}</select>${icon('expand_more')}</label>` });
}

/** One plate for every day of the range: large with its numbers for a week, a calendar for 30 days, a small plate per day by month for 90. */
export function renderDayPlates(days: readonly DayTotal[], average: number | null, near: number, coverage?: number): string {
  const today = getTodayKey();
  const logged = days.filter(day => day.mealCount > 0).length;
  const evaluated = coverage ?? days.filter(day => day.mealCount > 0 && !day.unknownCounts?.calories).length;
  const title = evaluated ? trHtml('Logged calories close to target on {0} of {1} evaluated days', near, evaluated)
    : logged ? trHtml('No days with complete logged calorie values') : trHtml('No meals logged in these days');
  const known = (day: DayTotal) => day.mealCount > (day.unknownCounts?.calories ?? 0) ? day.calories : null;
  const reading = (day: DayTotal) => known(day) === null ? '—' : `${whole(day.calories)}${day.unknownCounts?.calories ? '+' : ''}`;
  const disc = (day: DayTotal) => renderFillDisc(day.calories, day.targets?.calorieTarget ?? 0, day.dateKey === today);
  const name = (day: DayTotal, options: Intl.DateTimeFormatOptions) => parseLocalDateKey(day.dateKey).toLocaleDateString(getLocale(), options);
  const spoken = (day: DayTotal) => `${escapeHtml(name(day, { day: 'numeric', month: 'long' }))}, ${day.mealCount ? `${reading(day)} ${trHtml('kcal')} ${day.unknownCounts?.calories ? trHtml('Partial log') : ''}` : trHtml('Not logged')}`;
  // What a tap on a plate does, the same for a week and for 30 days.
  const open = (day: DayTotal) => `type="button" onclick="window.selectDate(${htmlJsArg(day.dateKey)});window.navigateApp('diary')" aria-label="${spoken(day)}"`;
  const averageText = `<strong class="ui-number">${whole(average)}</strong><span>${trHtml('Logged average · {0}/{1} days', evaluated, days.length)}</span>`;
  const coverageNote = `<p class="plate-small">${trHtml('Averages exclude unlogged days and days with missing values for that nutrient. Logged amounts may not cover everything you ate.')}</p>`;
  if (days.length <= 7) return `<section class="day-plates" aria-labelledby="day-plates-title"><h2 id="day-plates-title">${title}</h2>
    <ul>${days.map(day => `<li><button ${open(day)}><span class="day-plate"><span class="plate-glass" aria-hidden="true"></span>${disc(day)}</span>
        <strong class="ui-number">${reading(day)}</strong><span>${day.dateKey === today ? trHtml('Today') : name(day, { weekday: 'short', day: 'numeric' })}</span></button></li>`).join('')}
      <li class="day-plates-average">${averageText}</li></ul>${coverageNote}</section>`;

  const head = `<div class="day-plates-head"><h2 id="day-plates-title">${title}</h2><p>${averageText}</p></div>`;
  const legend = `<p class="day-plates-legend"><span>${trHtml('Fuller plate, closer to target')}</span><span class="is-over">${trHtml('Over target')}</span></p>${coverageNote}`;
  if (days.length <= 31) {
    const week = getWeekDates(getWeekStartKey(days[0]!.dateKey));
    const lead = week.findIndex(day => day.dateKey === days[0]!.dateKey);
    return `<section class="day-plates is-month" aria-labelledby="day-plates-title">${head}
      <div class="day-plates-week" aria-hidden="true">${week.map(day => `<span>${escapeHtml(parseLocalDateKey(day.dateKey).toLocaleDateString(getLocale(), { weekday: getLanguage() === 'th' ? 'narrow' : 'short' }))}</span>`).join('')}</div>
      <ul>${days.map((day, i) => `<li${i === 0 && lead > 0 ? ` style="grid-column-start:${lead + 1}"` : ''}><button ${open(day)}${day.dateKey === today ? ' class="is-today"' : ''}>${disc(day)}
        <b class="ui-number">${i === 0 || day.dateKey.endsWith('-01') ? escapeHtml(name(day, { day: 'numeric', month: 'short' })) : Number(day.dateKey.slice(8))}</b></button></li>`).join('')}</ul>${legend}</section>`;
  }
  const months = new Map<string, DayTotal[]>();
  for (const day of days) months.set(day.dateKey.slice(0, 7), [...(months.get(day.dateKey.slice(0, 7)) ?? []), day]);
  return `<section class="day-plates is-quarter" aria-labelledby="day-plates-title">${head}
    ${[...months.values()].map(items => `<div class="day-plates-month"><h3>${escapeHtml(name(items[0]!, { month: 'long' }))}<span>${trHtml('{0} of {1} days logged', items.filter(day => day.mealCount > 0).length, items.length)}</span></h3>
      <ul>${items.map(day => `<li title="${spoken(day)}"><span class="sr-only">${spoken(day)}</span>${disc(day)}</li>`).join('')}</ul></div>`).join('')}${legend}</section>`;
}

const LINE: Record<string, { icon: string; label: string }> = { went_well: { icon: 'thumb_up', label: 'Went well' }, noticed: { icon: 'visibility', label: 'Noticed' }, try_next: { icon: 'eco', label: 'Try next' } };

/** Every line of the story ends with the days it is based on. The plate look says that once, beside the title. */
function withoutBasis(text: string): string {
  for (let days = 0; days <= 7; days++) {
    const basis = tr('Based on {0} of 7 days.', days);
    if (text.endsWith(basis)) return text.slice(0, -basis.length).trim();
  }
  return text;
}

/** The same story as renderWeeklyStory, as three lines on one glass card. */
export function renderPlateStory(story: WeeklyStory, weekStartKey: string, focus: WeeklyFocusId | null): string {
  const evidence = new Set(story.cards.flatMap(card => card.evidence));
  const chips = `<div id="weekly-story-focus-options" class="plate-focus" role="group" aria-label="${trHtml('Pick one small thing to try this week.')}" hidden>${story.focusOptions.map(id =>
    `<button type="button" class="plate-pill" aria-pressed="${focus === id}" onclick="window.setWeeklyFocus(${htmlJsArg(weekStartKey)}, ${htmlJsArg(id)})">${trHtml(WEEKLY_FOCUS_LABELS[id])}</button>`).join('')}</div>`;
  return `<section class="plate-pane plate-part plate-story" aria-labelledby="weekly-story-title"><div class="plate-part-head"><h2 id="weekly-story-title">${trHtml("This week's story")}</h2><span class="plate-tag">${trHtml('{0} of {1} days logged', story.daysWithLogs, story.totalDays)}</span></div>
    ${story.cards.map(card => {
      const line = LINE[card.kind] ?? LINE.noticed!;
      const next = card.kind === 'try_next';
      return `<div class="plate-story-line">${renderFilledIcon(line.icon)}<p><b>${trHtml(line.label)}</b>${escapeHtml(next && focus ? tr("You're trying: {0}", tr(WEEKLY_FOCUS_LABELS[focus])) : withoutBasis(card.text))}</p>
        ${next ? `<button type="button" class="plate-action" aria-expanded="false" aria-controls="weekly-story-focus-options" onclick="window.toggleWeeklyStoryPanel(this)">${trHtml(focus ? 'plate-change' : 'Try it')}</button>` : ''}</div>${next ? chips : ''}`;
    }).join('')}
    <details class="plate-details plate-row"><summary><span>${trHtml('See the days')}</span>${icon('expand_more')}</summary><ul>${story.days.filter(day => evidence.has(day.dateKey) || day.logged).map(day =>
      `<li><b>${escapeHtml(day.label)}</b> ${day.logged ? trHtml('{0} kcal · {1} g protein', whole(day.calories), whole(day.protein)) + (day.partial ? ' · ' + trHtml('Partial log') : '') : trHtml('Not logged')}${day.workouts > 0 ? ` · ${trHtml('{0} workout(s)', formatDisplayNumber(day.workouts, 0))}` : ''}</li>`).join('')}</ul></details>
  </section>`;
}

export interface PlateInsightsData {
  range: 7 | 30 | 90;
  /** The nutrition chart with its legend and daily values, as both looks draw it. */
  chart: string; tab: string; unknownEntries: number;
  averages: { calories: number | null; protein: number | null; carbs?: number | null; fat?: number | null; coverage?: Record<'calories' | 'protein' | 'carbs' | 'fat', number> };
  deltas: Record<'calories' | 'protein' | 'minutes' | 'workouts', MetricDelta | null>;
  workouts: WorkoutPeriodSummary; records: readonly PersonalRecord[];
  streaks: { logging: number; workouts: number }; adherence: GoalAdherenceStats;
  micro: MicronutrientTrendsSummary; nutrients: readonly NutrientTrendItem[]; category: string;
  messages: readonly InsightMessage[];
}

const tray = (id: string, title: string, body: string, aside = '') => `<section class="plate-pane plate-part" aria-labelledby="${id}">
    <div class="plate-part-head"><h2 id="${id}">${trHtml(title)}</h2>${aside}</div>${body}</section>`;
const fact = (label: string, value: string, unit: string, below = '') => `<div><dt>${trHtml(label)}</dt><dd class="ui-number"><b>${value}</b>${unit ? ` ${trHtml(unit)}` : ''}${below}</dd></div>`;

/** How much a number moved. Nothing when there is no earlier period; the tray says that once. */
function change(delta: MetricDelta | null): string {
  if (!delta?.hasEnoughData) return '';
  const sign = delta.direction === 'up' ? '+' : delta.direction === 'down' ? '-' : '';
  return `<span class="plate-change">${icon(delta.direction === 'up' ? 'trending_up' : delta.direction === 'down' ? 'trending_down' : 'trending_flat')}${sign}${formatDisplayNumber(delta.percent, 1)}%</span>`;
}

function renderCompare({ averages, deltas, workouts, range }: PlateInsightsData): string {
  const known = Object.values(deltas).some(delta => delta?.hasEnoughData);
  const coverage = (metric: 'calories' | 'protein' | 'carbs' | 'fat') => averages.coverage ? `<span class="plate-small block">${trHtml('{0}/{1} days with values', averages.coverage[metric], range)}</span>` : '';
  return tray('insight-compare-title', 'Average and before', `<dl class="plate-facts">
      ${fact('Avg logged calories', whole(averages.calories), 'kcal', coverage('calories') + change(deltas.calories))}
      ${fact('Avg logged protein', whole(averages.protein), 'g-short', coverage('protein') + change(deltas.protein))}
      ${fact('Avg logged carbs', whole(averages.carbs), 'g-short', coverage('carbs'))}
      ${fact('Avg logged fat', whole(averages.fat), 'g-short', coverage('fat'))}
      ${fact('Training Time', String(workouts.totalDurationMinutes), 'min', change(deltas.minutes))}
      ${fact('Workouts', String(workouts.completedWorkoutCount), 'sessions', change(deltas.workouts))}</dl>
    <p class="plate-small">${trHtml('Averages exclude unlogged days and days with missing values for that nutrient. Logged amounts may not cover everything you ate.')}</p>
    ${known ? '' : `<p class="plate-small">${trHtml('Not enough comparable data')}</p>`}`);
}

function renderFitness({ workouts, records }: PlateInsightsData): string {
  const count = workouts.completedWorkoutCount;
  const sessions = workouts.workouts.map(item => `<li><button type="button" onclick="window.openWorkoutDetail(${htmlJsArg(item.id)})">
      <span><strong>${escapeHtml(workoutTitleLabel(item.name))}</strong><span>${new Date(item.startedAt).toLocaleDateString(getLocale(), { month: 'short', day: 'numeric' })} · ${Math.round(item.durationSeconds / 60)} ${trHtml('min')}</span></span>
      <b class="ui-number">${formatDisplayNumber(item.totalVolume)} ${trHtml('kg')}</b>${icon('chevron_right')}</button></li>`).join('');
  return tray('insight-fitness-title', 'Fitness', workouts.workouts.length ? `<dl class="plate-facts is-three">
      ${fact('Completed Sets', String(workouts.totalCompletedSets), '')}
      ${fact('Total Volume', formatDisplayNumber(workouts.totalVolumeKg), 'kg')}
      ${fact('Avg / Session', count > 0 ? whole(workouts.totalVolumeKg / count) : '0', 'kg')}</dl>
    <ul class="plate-lines">${sessions}</ul>` : `<p>${trHtml('No workouts in these days yet')}</p>`)
    + (records.length ? tray('insight-records-title', 'Personal Records (PRs)', `<ul class="plate-lines">${records.slice(0, 4).map(record => `<li><button type="button" onclick="window.openPersonalRecordDetail(${htmlJsArg(record.id)})">
      <span><strong>${escapeHtml(exerciseLabel(record.exerciseName))}</strong><span>${trHtml('Est 1RM: {0} kg', formatDisplayNumber(record.estimatedOneRepMax))}</span></span>
      <b class="ui-number">${formatDisplayNumber(record.weightKg)} × ${record.reps}</b>${icon('chevron_right')}</button></li>`).join('')}</ul>`) : '');
}

function renderHabits({ range, streaks, adherence }: PlateInsightsData): string {
  return tray('insight-habits-title', 'Consistency & Streaks', `<dl class="plate-facts">
      ${fact('Logging Streak', String(streaks.logging), 'days')}${fact('Workout Streak', String(streaks.workouts), 'days')}
      ${fact('Logged protein target met', adherence.proteinEvaluatedDays ? `${adherence.proteinGoalMetDays} / ${adherence.proteinEvaluatedDays}` : '—', 'days')}${fact('Logged water target met', adherence.hydrationLoggedDays ? `${adherence.hydrationGoalMetDays} / ${adherence.hydrationLoggedDays}` : '—', 'days')}</dl>
    <p class="plate-small">${adherence.calorieEvaluatedDays ? trHtml('Logged calorie target met (within 15%): {0} of {1} evaluated days.', adherence.calorieTargetAdherenceDays, adherence.calorieEvaluatedDays) : trHtml('No days with complete logged calorie values')} ${trHtml('Period: {0} days. Missing days are not evaluated.', range)}</p>`);
}

const TONE: Record<string, string> = { target_met: 'good', within_limit: 'good', below_target: 'watch', above_limit: 'watch' };

const SHORT: Record<string, string> = { below_target: 'plate-below', above_limit: 'plate-above' };
/** As many digits as say something: 66.9 mg, not 66.8571 mg. The value itself is in the daily summary of the diary. */
const amount = (value: number | null) => formatDisplayNumber(value, value === null || value >= 100 ? 0 : value >= 10 ? 1 : 2);

/** A nutrient is one line: its name, the amount and how that compares. What it rests on opens below it. */
function renderNutrient(item: NutrientTrendItem): string {
  return `<li><details class="plate-nutrient"><summary><span><b>${trHtml(item.name)}</b><span class="ui-number">${amount(item.avgDailyIntake)}${item.referenceValue === null ? '' : ` / ${amount(item.referenceValue)}`} ${trHtml(item.unit)}</span></span>
      <em class="is-${TONE[item.status] ?? 'plain'}">${SHORT[item.status] ? trHtml(SHORT[item.status]!) : escapeHtml(item.statusLabel)}</em>${icon('expand_more')}</summary>
    <p>${escapeHtml(item.guidanceText)}</p><p>${trHtml('{0} recorded days · {1}% meal coverage', item.daysEvaluated, item.dataCoveragePercent)}</p></details></li>`;
}

function renderNutrients({ micro, nutrients, category }: PlateInsightsData): string {
  const known = nutrients.filter(item => item.avgDailyIntake !== null), unknown = nutrients.filter(item => item.avgDailyIntake === null);
  const filter = renderSegments(([['all', 'All'], ['vitamins', 'Vitamins'], ['minerals', 'Minerals'], ['other', 'Other']] as const).map(([id, label]) => ({
    id: `insight-nutrient-${id}`, label: trHtml(label), on: category === id, onclick: `window.setInsightNutrientCategory('${id}')` })), 'Nutrient categories');
  return tray('insight-nutrients-title', 'Vitamins and minerals', `${filter}
    ${known.length ? `<ul class="plate-lines">${known.map(renderNutrient).join('')}</ul>` : `<p>${trHtml('No vitamin or mineral values in these meals yet')}</p>`}
    ${unknown.length ? renderFold(`<ul class="plate-unknown">${unknown.map(item => `<li>${trHtml(item.name)}${item.referenceValue === null ? '' : `<span class="ui-number">${amount(item.referenceValue)} ${trHtml(item.unit)}</span>`}</li>`).join('')}</ul>`, 'Not enough data: {0} nutrients', unknown.length) : ''}
    ${renderFold(`<p>${trHtml('Daily nutrient averages use dates with recorded values. AI estimates are included with their recorded source; unknown nutrients do not count toward coverage.')}</p>
      <p>${trHtml('These insights are based on logged meals and may not represent total dietary intake. Consult healthcare professionals for clinical nutritional evaluations.')}</p>`, 'Where these numbers come from')}`,
  `<span class="plate-tag">${trHtml('{0} of {1} meals', micro.mealsWithMicronutrientData, micro.totalLoggedMeals)}</span>`);
}

const SHOWN_MESSAGES = 3;
function renderMessages({ messages }: PlateInsightsData): string {
  if (!messages.length) return '';
  const line = (message: InsightMessage) => `<li class="plate-message is-${message.status}">${icon(message.icon)}<div><h3>${escapeHtml(message.title)}</h3><p>${escapeHtml(message.text)}</p>
      ${message.toolId ? `<button type="button" class="plate-more-link" onclick="window.openPhasicInsightTool(${htmlJsArg(message.toolId)})">${trHtml('Open {0}', message.title)}</button>` : ''}</div></li>`;
  const more = messages.slice(SHOWN_MESSAGES);
  return tray('insight-messages-title', 'Activity & Nutrition Analysis', `<ul class="plate-messages">${messages.slice(0, SHOWN_MESSAGES).map(line).join('')}</ul>
    ${more.length ? renderFold(`<ul class="plate-messages">${more.map(line).join('')}</ul>`, 'Show {0} more', more.length) : ''}`);
}

export type PlateInsightsSection = 'summary' | 'food' | 'training' | 'nutrients';
const SECTIONS: readonly (readonly [PlateInsightsSection, string])[] = [['summary', 'Summary'], ['food', 'plate-food'], ['training', 'plate-training'], ['nutrients', 'plate-vitamins']];
let section: PlateInsightsSection = 'summary';
export function setPlateInsightsSection(value: PlateInsightsSection): void { section = value; }

function renderTrend(data: PlateInsightsData): string {
  return tray('insight-trend-title', 'Nutrition Trajectory', `${renderSegments([
      { id: 'insight-tab-calories', label: trHtml('Calories'), on: data.tab === 'calories', onclick: "window.setInsightTab('calories')" },
      { id: 'insight-tab-macros', label: trHtml('Macros'), on: data.tab === 'macros', onclick: "window.setInsightTab('macros')" }], 'Nutrition chart')}
    ${data.unknownEntries > 0 ? `<p class="plate-small">${trHtml('{0} meals have incomplete calories or macros. Charts show known logged amounts; missing values are not confirmed zeros.', data.unknownEntries)}</p>` : ''}
    ${data.chart}${renderFold(`<p>${trHtml('All saved food sources and reviewed cooking-fat changes use the same diary totals. Targets use your current saved goals and cycle dates.')}</p>`, 'Where these numbers come from')}`);
}

/** What is under the plates comes in four categories, one at a time, each made of trays that answer one question. */
export function renderPlateInsightsParts(data: PlateInsightsData, story: string, feelings: string): string {
  const parts: Record<PlateInsightsSection, string> = {
    summary: `${story}${renderCompare(data)}${renderHabits(data)}${renderMessages(data)}`,
    food: `${renderTrend(data)}${feelings}`, training: renderFitness(data), nutrients: renderNutrients(data),
  };
  return `${renderSegments(SECTIONS.map(([id, label]) => ({ id: `insight-section-${id}`, label: trHtml(label), on: section === id,
      onclick: `window.setInsightSection('${id}')`, extra: ` aria-controls="insight-part-${id}"` })), 'Insight categories', 'plate-categories')}
    ${SECTIONS.map(([id, label]) => `<div id="insight-part-${id}" class="plate-category" role="region" aria-label="${trHtml(label)}"${section === id ? '' : ' hidden'}>${parts[id]}</div>`).join('')}`;
}
