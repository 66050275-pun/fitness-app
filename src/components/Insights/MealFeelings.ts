import { tr, trHtml, getLocale } from '../../i18n/index.ts';
import { mealLabel } from '../../i18n/foodLabels.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { parseLocalDateKey } from '../../utils/dateUtils.ts';
import { getMealNutrientForDisplay } from '../../utils/mealNutritionDisplay.ts';
import { ENERGY_LABELS, FULLNESS_LABELS, MIN_CHECK_INS, MIN_CHECK_IN_DAYS, type CheckInInsights } from '../../utils/mealCheckIn.ts';
import type { MealCheckIn, MealItem } from '../../types/index.ts';

function body(insights: CheckInInsights, meals: readonly MealItem[], checkIns: Record<string, MealCheckIn>, detailed: boolean): string {
  if (!insights.count) {
    return `<p>${trHtml('A check-in is an optional two-tap note on how a meal felt. Add one from Home or the Diary.')}</p>`;
  }
  if (insights.moreNeeded) {
    const progress = Math.round(Math.min(insights.count / MIN_CHECK_INS, insights.days / MIN_CHECK_IN_DAYS, 1) * 100);
    const text = insights.needsMoreDays
      ? tr('Check in on {0} more days to see your patterns', insights.moreNeeded)
      : tr('{0} more check-ins to see your patterns', insights.moreNeeded);
    return `<p>${escapeHtml(text)}</p>
      <div class="dashboard-meter" role="progressbar" aria-label="${escapeHtml(text)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}"><span style="width:${progress}%"></span></div>`;
  }
  const byId = new Map(meals.map(meal => [meal.id, meal]));
  const list = insights.observations.slice(0, detailed ? 3 : 2).map(observation => {
    const panelId = `meal-feelings-${observation.id}`;
    const evidence = observation.evidenceMealIds.map(id => byId.get(id)!).sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time)).map(meal => {
      const checkIn = checkIns[meal.id]!;
      const date = parseLocalDateKey(meal.date).toLocaleDateString(getLocale(), { day: 'numeric', month: 'short' });
      const protein = getMealNutrientForDisplay(meal, 'protein');
      const answers = [checkIn.fullness && tr(FULLNESS_LABELS[checkIn.fullness]), checkIn.energy && tr(ENERGY_LABELS[checkIn.energy])].filter(Boolean).join(' · ');
      return `<li><strong>${escapeHtml(date)} · ${escapeHtml(mealLabel(meal, meal.name))}</strong>
        <span>${protein === null ? trHtml('Protein unknown') : trHtml('Protein {0} g', formatDisplayNumber(protein))} · ${escapeHtml(answers)}</span></li>`;
    }).join('');
    return `<article class="meal-feelings-item">
      <p>${trHtml(observation.textKey, ...observation.params)}</p>
      <button id="${panelId}-toggle" type="button" class="weekly-story-toggle ui-text-button" aria-expanded="false" aria-controls="${panelId}" onclick="window.toggleWeeklyStoryPanel(this)">
        <span>${trHtml('See the meals')}</span><span class="material-symbols-outlined" aria-hidden="true">expand_more</span></button>
      <ul id="${panelId}" class="weekly-story-days" hidden>${evidence}</ul>
    </article>`;
  }).join('');
  return `${list || `<p>${trHtml('No clear differences between your meals yet.')}</p>`}
    <p class="meal-feelings-note">${trHtml('These are patterns in your own check-ins, not causes. If you often feel unwell after eating, talk to a doctor.')}</p>`;
}

export function renderMealFeelings(insights: CheckInInsights, meals: readonly MealItem[],
  checkIns: Record<string, MealCheckIn>, detailed: boolean): string {
  return `<section class="dashboard-card meal-feelings" aria-labelledby="meal-feelings-title">
    <h2 id="meal-feelings-title" class="ui-section-title">${trHtml('How meals feel')}</h2>
    ${body(insights, meals, checkIns, detailed)}
  </section>`;
}
