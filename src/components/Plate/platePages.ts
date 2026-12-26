import { trHtml } from '../../i18n/index.ts';
import type { NutritionGoals } from '../../types/index.ts';
import { parseLocalDateKey } from '../../utils/dateUtils.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { renderPlateDish } from '../Food/PlateDish.ts';

/** Pictures of the plate look outside the food pages. Text on the page always repeats what a picture shows. */

const DIAL_SPAN = 2;      // the dial shows 2 units on each side of the current weight
const DIAL_ANGLE = 125;   // degrees on each side of the needle

/** Weight history: a bathroom scale. `value` is already in `unit`. */
export function renderWeightDial(value: number | null, unit: 'kg' | 'lb', label: string, note = ''): string {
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
      if (major) {
        const [x, y] = point(angle, 109).split(',');
        numbers += `<text x="${x}" y="${y}" dy="5">${(tenth / 10).toFixed(1)}</text>`;
      }
    }
  }
  return `<div class="weight-dial"><span class="plate-glass" aria-hidden="true"></span>
    <svg viewBox="0 0 300 300" aria-hidden="true" focusable="false"><g class="weight-dial-scale">${ticks}${numbers}</g>${value === null ? '' : '<path class="weight-needle" d="M150 8l8 24h-16Z"/>'}</svg>
    <p><strong class="ui-number">${value === null ? '--' : value.toFixed(1)}</strong><span>${trHtml(unit)}${note ? ` ${escapeHtml(note)}` : ''}</span><span class="sr-only">${trHtml(label)}</span></p></div>`;
}

/** The line of a weight card. Points are as far apart as their dates. */
export function renderWeightLine(points: readonly { date: string; value: number }[]): string {
  const time = (point: { date: string }) => parseLocalDateKey(point.date).getTime();
  const first = time(points[0]!); const span = Math.max(1, time(points[points.length - 1]!) - first);
  const values = points.map(point => point.value);
  const low = Math.min(...values); const high = Math.max(...values);
  const x = (point: { date: string }) => 18 + (time(point) - first) / span * 294;
  const y = (value: number) => 82 - (high > low ? (value - low) / (high - low) : 0.5) * 52;
  const last = points.length - 1;
  let labelled = -Infinity;
  return `<svg class="plate-line" viewBox="0 0 330 112" aria-hidden="true" focusable="false"><polyline points="${points.map(point => `${x(point).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ')}"/>${points.map((point, i) => {
    const at = x(point); const show = i === last || (at - labelled > 26 && x(points[last]!) - at > 26) || i === 0; if (show) labelled = at;
    return `<circle cx="${at.toFixed(1)}" cy="${y(point.value).toFixed(1)}" r="${i === last ? 6 : 3.6}"/>${show ? `<text x="${at.toFixed(1)}" y="108">${parseLocalDateKey(point.date).getDate()}</text>` : ''}`;
  }).join('')}<text class="is-value" x="18" y="${(y(points[0]!.value) - 11).toFixed(1)}">${points[0]!.value.toFixed(1)}</text><text class="is-value" x="308" y="${(y(points[last]!.value) - 13).toFixed(1)}">${points[last]!.value.toFixed(1)}</text></svg>`;
}

const DISC_TONES: Record<string, string> = { 'full-body': 'is-green', 'push-day': 'is-amber', 'pull-day': 'is-blue', 'leg-day': 'is-red' };
/** Fitness: a weight plate. Its area is the minutes. */
export function renderWorkoutDisc(id: string, minutes: number, intensity: string): string {
  const tone = DISC_TONES[id] ?? (intensity === 'Very High' ? 'is-red' : intensity === 'High' ? 'is-amber' : 'is-green');
  return `<span class="weight-plate ${tone}" style="width:${Math.round(17.2 * Math.sqrt(minutes))}px" aria-hidden="true"><strong>${minutes}</strong><i></i><span>${trHtml('plate-minutes')}</span></span>`;
}

const LOADS = [20, 15, 10, 5, 2.5, 1.25] as const;
const BAR = 20;
/** The plates for one side of a 20 kg bar, heaviest first. Null when the weight cannot be loaded that way. */
export function platesPerSide(weightKg: number): number[] | null {
  let side = (weightKg - BAR) / 2;
  if (!(side > 0)) return null;
  const plates: number[] = [];
  for (const load of LOADS) while (side >= load - 1e-9 && plates.length < 8) { plates.push(load); side -= load; }
  return Math.abs(side) < 1e-9 ? plates : null;
}

/** The set the user is on. On a barbell the discs are the plates to load; otherwise one disc says the weight or the repetitions. */
export function renderSetDiscs(weightKg: number | null, reps: number, barbell: boolean): string {
  const plates = barbell && weightKg ? platesPerSide(weightKg) : null;
  const different = plates ? [...new Set(plates)].slice(0, 3) : [];
  const tone = (load: number) => load >= 20 ? 'is-ink' : load >= 15 ? 'is-blue' : load >= 10 ? 'is-red' : load >= 5 ? 'is-green' : 'is-amber';
  if (different.length) return `<div class="set-discs" aria-hidden="true">${different.map((load, i) => `<span class="weight-plate ${tone(load)}" data-plate-load="${load}" style="width:${[100, 44, 27][different.length === 2 ? i : i === 1 ? 1 : i]}%">${i < 2 ? `<strong>${formatDisplayNumber(load, 2)}</strong>` : ''}${i === different.length - 1 ? '<i></i>' : ''}</span>`).join('')}</div>`;
  return `<div class="set-discs" aria-hidden="true"><span class="weight-plate is-ink is-only" data-plate-load="${weightKg ?? 0}" style="width:100%"><strong>${weightKg ? formatDisplayNumber(weightKg, 2) : formatDisplayNumber(reps, 0)}</strong><i></i><span>${trHtml(weightKg ? 'kg' : 'reps')}</span></span></div>`;
}

/** Profile: the day's target written on an empty plate, beside who it is for. */
export function renderTargetPlate(goals: NutritionGoals, name: string, goal: string): string {
  const row = (label: string, grams: number) => `<li><b class="ui-number">${formatDisplayNumber(grams, 0)}</b> ${trHtml('g-short')} ${trHtml(label)}</li>`;
  return `<section class="target-plate" aria-label="${trHtml('Nutrition Goals')}"><div class="plate-glass"><strong class="ui-number">${formatDisplayNumber(goals.calorieTarget, 0)}</strong><span>${trHtml('kcal a day')}</span></div>
    <div><h2>${escapeHtml(name)}</h2><p>${escapeHtml(goal)}</p><ul>${row('plate-protein', goals.proteinTarget)}${row('plate-carbs', goals.carbsTarget)}${row('plate-fat', goals.fatTarget)}</ul></div></section>`;
}

/** A settings page about one number: the number on a plate, and beside it what belongs to it. `beside` is escaped markup, the others are plain text. */
export function renderSubjectPlate(value: string, unit: string, beside: string, { id = '', window }: { id?: string; window?: { from: number; share: number } } = {}): string {
  return `<section class="target-plate plate-subject"><div class="plate-glass${window ? ' is-day' : ''}"${window ? ` style="--from:${window.from.toFixed(3)}turn;--part:${window.share.toFixed(3)}turn"` : ''}><strong${id ? ` id="${id}"` : ''} class="ui-number">${escapeHtml(value)}</strong><span>${escapeHtml(unit)}</span></div>
    <div>${beside}</div></section>`;
}

/** First launch: a table being set, from pictures the app already has. */
export function renderWelcomeTable(): string {
  const dish = (foodId: string, x: number, y: number, size: number) => `<span class="plate-item" style="left:${x}%;top:${y}%;width:${size}%">${renderPlateDish({ foodId, icon: 'restaurant' })}</span>`;
  return `<div class="welcome-table"><div aria-hidden="true">${dish('food-sweet-potato', 0, 5, 31)}${dish('thai_dish_pad_krapow_pork_egg', 51, 2, 55)}${dish('thai_dish_pad_thai_shrimp', -9, 70, 36)}${dish('thai_dish_som_tum_thai', 82, 57, 26)}</div>
    <p class="plate-glass"><strong>${trHtml('Your first meal')}</strong><span>${trHtml('An empty plate is what you can still eat')}</span></p></div>`;
}
