import { getLocale, trHtml } from '../../i18n/index.ts';
import type { NutritionGoals } from '../../types/index.ts';
import { parseLocalDateKey } from '../../utils/dateUtils.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { renderFillDisc } from '../Food/PlateBits.ts';
import { renderPlateDish } from '../Food/PlateDish.ts';

/** Pictures of the plate look outside the food pages. Text on the page always repeats what a picture shows. */

interface DayTotal { dateKey: string; calories: number; mealCount: number; targets: NutritionGoals | null }

/** Insights: one plate a day, filled by how much of that day's target was eaten. */
export function renderDayPlates(days: readonly DayTotal[], average: number): string {
  return `<section class="day-plates" aria-label="${trHtml('Avg Daily Calories')}"><ul>${days.slice(-7).map(day => {
    const date = parseLocalDateKey(day.dateKey).toLocaleDateString(getLocale(), { weekday: 'short', day: 'numeric' });
    return `<li><span class="day-plate"><span class="plate-glass" aria-hidden="true"></span>${renderFillDisc(day.calories, day.targets?.calorieTarget ?? 0)}</span>
      <strong class="ui-number">${day.mealCount ? formatDisplayNumber(day.calories, 0) : '–'}</strong><span>${date}</span></li>`;
  }).join('')}<li class="day-plates-average"><strong class="ui-number">${formatDisplayNumber(average, 0)}</strong><span>${trHtml('Avg Daily Calories')}</span></li></ul></section>`;
}

const DIAL_SPAN = 2;      // the dial shows 2 units on each side of the current weight
const DIAL_ANGLE = 125;   // degrees on each side of the needle

/** Weight history: a bathroom scale. `value` is already in `unit`. */
export function renderWeightDial(value: number | null, unit: 'kg' | 'lb', label: string): string {
  const point = (angle: number, radius: number) => {
    const turn = (angle - 90) * Math.PI / 180;
    return `${(150 + Math.cos(turn) * radius).toFixed(1)}`.concat(',', (150 + Math.sin(turn) * radius).toFixed(1));
  };
  let ticks = '';
  let numbers = '';
  if (value !== null) {
    const first = Math.ceil((value - DIAL_SPAN) * 10 - 1e-6);
    const last = Math.floor((value + DIAL_SPAN) * 10 + 1e-6);
    for (let tenth = first; tenth <= last; tenth += 1) {
      const angle = (tenth / 10 - value) / DIAL_SPAN * DIAL_ANGLE;
      const major = tenth % 5 === 0;
      ticks += `<path d="M${point(angle, 139)}L${point(angle, major ? 126 : 132)}" stroke-width="${major ? 2.5 : 1.2}"/>`;
      if (major && Math.abs(angle) > 11) {
        const [x, y] = point(angle, 109).split(',');
        numbers += `<text x="${x}" y="${y}" dy="5">${formatDisplayNumber(tenth / 10, 1)}</text>`;
      }
    }
  }
  return `<div class="weight-dial"><span class="plate-glass" aria-hidden="true"></span>
    <svg viewBox="0 0 300 300" aria-hidden="true" focusable="false">${ticks}${numbers}${value === null ? '' : '<path class="weight-needle" d="M150 8l8 24h-16Z"/>'}</svg>
    <p><strong class="ui-number">${value === null ? '--' : formatDisplayNumber(value, 1)}</strong><span>${trHtml(unit)}</span><span class="sr-only">${trHtml(label)}</span></p></div>`;
}

/** Fitness: a weight plate. Its colour is the intensity, which the card also writes out. */
export function renderWorkoutDisc(minutes: number, intensity: string): string {
  const tone = intensity === 'Very High' ? 'is-red' : intensity === 'High' ? 'is-amber' : 'is-green';
  return `<span class="weight-plate ${tone}" aria-hidden="true"><strong>${minutes}</strong><i></i><span>${trHtml('min')}</span></span>`;
}

/** The set the user is on, as the weight to load. */
export function renderSetDisc(weightKg: number, setNumber: number, sets: number, reps: number): string {
  return `<div class="set-disc"><span class="weight-plate is-ink" aria-hidden="true"><strong>${formatDisplayNumber(weightKg, 2)}</strong><i></i><span>${trHtml('kg')}</span></span>
    <p><strong>${trHtml('Set')} ${setNumber} ${trHtml('of')} ${sets}</strong><span class="ui-number">${formatDisplayNumber(weightKg, 2)} ${trHtml('kg')} × ${formatDisplayNumber(reps, 0)}</span></p></div>`;
}

/** Profile: the day's target written on an empty plate. */
export function renderTargetPlate(goals: NutritionGoals): string {
  const row = (label: string, grams: number) => `<div><dd class="ui-number">${formatDisplayNumber(grams, 0)} <span>${trHtml('g')}</span></dd><dt>${trHtml(label)}</dt></div>`;
  return `<section class="target-plate" aria-label="${trHtml('Nutrition Goals')}"><div class="plate-glass"><strong class="ui-number">${formatDisplayNumber(goals.calorieTarget, 0)}</strong><span>${trHtml('kcal/day')}</span></div>
    <dl>${row('Protein', goals.proteinTarget)}${row('Carbs', goals.carbsTarget)}${row('Fat', goals.fatTarget)}</dl></section>`;
}

/** First launch: a table being set, from pictures the app already has. */
export function renderWelcomeTable(): string {
  const dish = (foodId: string, x: number, y: number, size: number) => `<span class="plate-item" style="left:${x}%;top:${y}%;width:${size}%">${renderPlateDish({ foodId, icon: 'restaurant' })}</span>`;
  return `<div class="welcome-table" aria-hidden="true">${dish('food-sweet-potato', -4, 4, 33)}${dish('thai_dish_pad_krapow_pork_egg', 58, -8, 48)}${dish('thai_dish_pad_thai_shrimp', -9, 54, 38)}${dish('thai_dish_som_tum_thai', 77, 60, 28)}<span class="plate-glass"><span class="material-symbols-outlined">restaurant</span></span></div>`;
}
