import { trHtml } from '../../i18n/index.ts';
import { htmlJsArg } from '../../utils/sanitize.ts';
import { ENERGY_LABELS, ENERGY_LEVELS, FULLNESS_LABELS, FULLNESS_LEVELS } from '../../utils/mealCheckIn.ts';
import type { MealCheckIn } from '../../types/index.ts';

/** The two questions, shared by Home and meal details. Each tap saves. */
export function renderCheckInChoices(prefix: 'home' | 'detail', mealId: string, checkIn: MealCheckIn | undefined): string {
  const group = (field: 'fullness' | 'energy', title: string, levels: readonly number[], labels: Record<number, string>) => {
    const titleId = `${prefix}-checkin-${field}-label`;
    return `<div class="checkin-question">
      <p id="${titleId}" class="checkin-label">${trHtml(title)}</p>
      <div class="checkin-chips" role="radiogroup" aria-labelledby="${titleId}">${levels.map(value =>
        `<button id="${prefix}-checkin-${field}-${value}" type="button" class="ui-chip checkin-chip" role="radio" aria-checked="${checkIn?.[field] === value}"
          onclick="window.saveMealCheckIn(${htmlJsArg(mealId)}, '${field}', ${value}, ${prefix === 'home'})">${trHtml(labels[value]!)}</button>`).join('')}</div>
    </div>`;
  };
  return group('fullness', 'Fullness', FULLNESS_LEVELS, FULLNESS_LABELS) + group('energy', 'Energy', ENERGY_LEVELS, ENERGY_LABELS);
}
