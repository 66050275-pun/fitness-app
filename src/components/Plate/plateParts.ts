import { trHtml } from '../../i18n/index.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';

export const whole = (value: number | null | undefined) => formatDisplayNumber(value ?? null, 0);
export const icon = (name: string) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;

/** Diameter in px of a dish drawn on the leaf. The area follows calories, so twice the energy is twice the plate. */
export function dishSize(calories: number | null | undefined, perKcal = 5, min = 66, max = 126): number {
  return Math.round(Math.min(max, Math.max(min, perKcal * Math.sqrt(Math.max(0, calories ?? 0)))));
}

/** Numbers in one row without boxes: the value, and under it what it is. */
export function renderNumbers(items: readonly { value: string; unit?: string; label: string; id?: string }[], className = ''): string {
  return `<dl class="plate-numbers ${className}">${items.map(item => `<div><dd class="ui-number"><b${item.id ? ` id="${item.id}" aria-live="polite"` : ''}>${item.value}</b>${item.unit ? ` ${trHtml(item.unit)}` : ''}</dd><dt>${trHtml(item.label)}</dt></div>`).join('')}</dl>`;
}

export interface SegmentItem { id: string; label: string; on: boolean; onclick: string; extra?: string }
/** One choice out of a few, as a glass bar with the chosen part dark. `label` is escaped markup. */
export function renderSegments(items: readonly SegmentItem[], label: string, className = ''): string {
  return `<div class="plate-segments ${className}" role="group" aria-label="${trHtml(label)}">${items.map(item =>
    `<button type="button" id="${item.id}" aria-pressed="${item.on}" onclick="${item.onclick}"${item.extra ?? ''}>${item.label}</button>`).join('')}</div>`;
}
