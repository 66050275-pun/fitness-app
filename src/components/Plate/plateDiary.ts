import { getLanguage, getLocale, tr, trHtml } from '../../i18n/index.ts';
import { mealLabel } from '../../i18n/foodLabels.ts';
import { store } from '../../store/appState.ts';
import type { MealItem, NutritionGoals } from '../../types/index.ts';
import { addDays, formatDiaryDate, formatLocalDateKey, getTodayKey, getWeekDates, parseLocalDateKey } from '../../utils/dateUtils.ts';
import { ENERGY_LABELS, FULLNESS_LABELS } from '../../utils/mealCheckIn.ts';
import { getMealNutrientForDisplay } from '../../utils/mealNutritionDisplay.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import { renderDiaryMicros } from '../Food/DiarySections.ts';
import { renderPlateRepeatRow } from '../Food/RepeatMealSheet.ts';
import { renderFillDisc } from '../Food/PlateBits.ts';
import { renderPlateDish } from '../Food/PlateDish.ts';
import { renderPlateHead } from '../Navigation/PlateHeader.ts';
import { dishSize, icon, renderNumbers, whole } from './plateParts.ts';

const TYPES = ['breakfast', 'lunch', 'dinner', 'snack'] as const;

export interface PlateDiaryData {
  date: string;
  weekStart: string;
  meals: MealItem[];
  goals: NutritionGoals;
  consumed: number | null;
  /** Protein, carbs and fat as text, already "—" when unknown, with the day's target. */
  macros: { key: string; label: string; amount: number | null; target: number }[];
  notes: string[];
}

function week({ weekStart, date }: PlateDiaryData): string {
  const days = getWeekDates(weekStart);
  const calories = store.getDailyCalorieTotals(days.map(day => day.dateKey));
  return `<div id="diary-week-dates" class="plate-week plate-pill" role="group" aria-label="${trHtml('Choose diary date')}">${days.map(day => {
    const consumed = calories[day.dateKey] ?? 0;
    const target = store.getEffectiveCalorieTarget(day.dateKey);
    const label = `${day.dayName}, ${day.monthName} ${day.dayNum}, ${day.year}. ${tr('{0} of {1} calories logged', whole(consumed), whole(target))}${day.isToday ? tr('. Today') : ''}`;
    const narrow = parseLocalDateKey(day.dateKey).toLocaleDateString(getLocale(), { weekday: getLanguage() === 'th' ? 'narrow' : 'short' });
    return `<button id="diary-day-${day.dateKey}" type="button" aria-pressed="${day.dateKey === date}" aria-label="${escapeHtml(label)}" onclick="window.selectDate(${htmlJsArg(day.dateKey)})"${day.isToday ? ' class="is-today"' : ''}>
      <span>${escapeHtml(narrow)}</span>${renderFillDisc(consumed, target, day.isToday)}<b>${day.dayNum}</b></button>`;
  }).join('')}</div>`;
}

/** A meal is a tray with its plate half over the edge. The plate is as large as the meal, and the words stay on the tray. */
function row(meal: MealItem): string {
  const name = mealLabel(meal, meal.name);
  const kcal = getMealNutrientForDisplay(meal, 'calories');
  const protein = getMealNutrientForDisplay(meal, 'protein');
  const checkIn = store.getState().mealCheckIns[meal.id];
  const felt = checkIn ? [checkIn.fullness && tr(FULLNESS_LABELS[checkIn.fullness]), checkIn.energy && tr(ENERGY_LABELS[checkIn.energy])].filter(Boolean).join(' · ') : '';
  const tag = meal.mealPrepRef ? icon('kitchen') : meal.foodSource === 'shared_table' ? icon('groups') : '';
  return `<li><button id="diary-meal-${escapeHtml(meal.id)}" type="button" class="plate-meal plate-half-tray" style="--dish:${dishSize(kcal)}px" onclick="window.openMealDetail(${htmlJsArg(meal.id)})" aria-label="${trHtml('View meal {0}', name)}">
    <span class="plate-meal-dish" aria-hidden="true">${renderPlateDish(meal, true)}</span>
    <span class="plate-meal-text"><strong>${tag}${escapeHtml(name)}</strong>
      <span class="plate-meal-kcal"><b class="ui-number">${whole(kcal)}</b> ${trHtml('kcal')}</span>
      <span class="plate-when">${trHtml(`plate-${meal.mealType}`)} ${escapeHtml(meal.time)}</span><span>${trHtml('Protein')} ${protein === null ? '—' : `${formatDisplayNumber(protein, 0)} ${trHtml('g-short')}`}${felt ? `, ${escapeHtml(felt)}` : ''}</span></span></button></li>`;
}

export function renderPlateDiary(data: PlateDiaryData): string {
  const { date, meals, consumed, goals } = data;
  const today = getTodayKey();
  const ordered = [...meals].sort((a, b) => b.time.localeCompare(a.time));
  const before = formatLocalDateKey(addDays(parseLocalDateKey(date), -1));
  const beforeKcal = store.getDailyCalorieTotals([before])[before] ?? 0;
  const calendar = `<div class="plate-pill plate-diary-dates" role="group" aria-label="${trHtml('Choose diary date')}">
    <button id="diary-week-previous" type="button" onclick="window.goToPreviousWeek()" aria-label="${trHtml('Previous week')}">${icon('chevron_left')}</button>
    <button id="app-header-date" type="button" onclick="window.openDiaryCalendar()" aria-label="${trHtml('Choose diary date')}">${icon('calendar_today')}</button>
    <button id="diary-week-next" type="button" onclick="window.goToNextWeek()" aria-label="${trHtml('Next week')}">${icon('chevron_right')}</button></div>`;
  return `<div class="nutrition-screen plate-screen flex flex-col min-h-screen">
    ${renderPlateHead({ title: tr('Diary'), action: calendar, id: 'diary-meals-title', note: date === today ? undefined : formatDiaryDate(date) })}
    <main class="plate-main plate-diary">
      ${week(data)}
      ${ordered.length ? `<ul class="plate-meals" aria-label="${trHtml('Logged meals: {0}', meals.length)}">${ordered.map(row).join('')}</ul>`
        : `<section class="plate-empty"><div class="plate-empty-plate"><span class="plate-glass"></span><p><b>${trHtml('An empty plate')}</b><span>${trHtml('No meals recorded for {0}', formatDiaryDate(date))}</span></p></div>
          <button type="button" class="plate-action" onclick="window.toggleQuickActions(true)">${trHtml('Add Food')}</button>
          <button type="button" class="plate-pill" onclick="window.selectDate(${htmlJsArg(date)});window.navigateApp('quickLog')">${trHtml('Quick Log')}</button></section>`}
      ${renderPlateRepeatRow(date)}
      <div class="plate-diary-more">${ordered.length ? `<button id="diary-scan-food" type="button" class="plate-link" onclick="window.navigateApp('scanner')">${icon('photo_camera')}${trHtml('Scan Food')}</button>` : '<span></span>'}
        ${beforeKcal > 0 ? `<button id="diary-day-before" type="button" class="plate-link" onclick="window.selectDate(${htmlJsArg(before)})">${date === today ? trHtml('Yesterday {0}', whole(beforeKcal)) : trHtml('The day before {0}', whole(beforeKcal))}</button>` : ''}</div>
      <section class="plate-pane plate-day-sum" aria-labelledby="diary-summary-title">
        <div class="plate-title-row"><h2 id="diary-summary-title">${trHtml(date === today ? 'Logged today' : 'Logged that day')}</h2><p class="ui-number"><b>${whole(consumed)}</b> / ${whole(goals.calorieTarget)} ${trHtml('kcal')}</p></div>
        ${renderNumbers([...data.macros.map(macro => ({ value: whole(macro.amount), unit: 'g-short', label: `plate-${macro.key}` })), { value: whole(store.getWaterGlasses(date) * 250), unit: 'ml', label: 'Water' }])}
        ${data.notes.map(note => `<p class="plate-small">${escapeHtml(note)}</p>`).join('')}
        <div class="plate-add-to"><p>${trHtml('Add food to')}</p>${TYPES.map(type => `<button type="button" onclick="window.setFoodSearchMealType('${type}');window.navigateApp('foodSearch')" aria-label="${trHtml('Add food to {0}', tr(type))}">${trHtml(`plate-${type}`)}</button>`).join('')}</div>
      </section>
      ${renderDiaryMicros(meals)}
    </main>
  </div>`;
}
