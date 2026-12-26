import { getLanguage, getLocale, tr, trHtml } from '../../i18n/index.ts';
import type { NutritionGoals, WeeklyFocusId } from '../../types/index.ts';
import { getTodayKey, parseLocalDateKey } from '../../utils/dateUtils.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import type { WeeklyStory } from '../../utils/weeklyStory.ts';
import { WEEKLY_FOCUS_LABELS } from '../../services/weeklyFocus.ts';
import { renderFillDisc } from '../Food/PlateBits.ts';
import { renderPlateHead } from '../Navigation/PlateHeader.ts';
import { renderFilledIcon } from './plateIcons.ts';
import { icon, whole } from './plateParts.ts';

interface DayTotal { dateKey: string; calories: number; mealCount: number; targets: NutritionGoals | null }

/** The part of Insights that answers "how did it go": a headline, one plate a day, and the week in three lines. */
export function renderPlateInsightsHead(range: 7 | 30 | 90, dateKeys: readonly string[]): string {
  const day = (key: string, month: boolean) => parseLocalDateKey(key).toLocaleDateString(getLocale(), month ? { day: 'numeric', month: 'short' } : { day: 'numeric' });
  const span = (days: number) => {
    const last = dateKeys[dateKeys.length - 1]!;
    const from = parseLocalDateKey(last); from.setDate(from.getDate() - days + 1);
    const key = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-${String(from.getDate()).padStart(2, '0')}`;
    return `${day(key, getLanguage() !== 'th' || key.slice(0, 7) !== last.slice(0, 7))} – ${day(last, true)}`;
  };
  return renderPlateHead({ title: tr('Insights'), action: `<label class="plate-pill plate-range"><span class="sr-only">${trHtml('Insight date range')}</span>
    <select id="insight-range" onchange="window.setInsightRange(Number(this.value))">${([7, 30, 90] as const).map(days => `<option value="${days}"${days === range ? ' selected' : ''}>${days === range ? escapeHtml(span(days)) : `${days} ${trHtml('Days')}`}</option>`).join('')}</select>${icon('expand_more')}</label>` });
}

export function renderDayPlates(days: readonly DayTotal[], average: number, near: number): string {
  const today = getTodayKey();
  const logged = days.filter(day => day.mealCount > 0).length;
  const last = days.slice(-7);
  return `<section class="day-plates" aria-labelledby="day-plates-title"><h2 id="day-plates-title">${logged ? trHtml('Close to target on {0} of {1} days', near, logged) : trHtml('No meals logged in these days')}</h2>
    <ul>${last.map(day => {
      const date = parseLocalDateKey(day.dateKey).toLocaleDateString(getLocale(), { weekday: 'short', day: 'numeric' });
      return `<li><span class="day-plate"><span class="plate-glass" aria-hidden="true"></span>${renderFillDisc(day.calories, day.targets?.calorieTarget ?? 0, day.dateKey === today)}</span>
        <strong class="ui-number">${day.mealCount ? whole(day.calories) : '–'}</strong><span>${day.dateKey === today ? trHtml('Today') : date}</span></li>`;
    }).join('')}<li class="day-plates-average"><strong class="ui-number">${whole(average)}</strong><span>${trHtml('a day on average')}</span></li></ul></section>`;
}

const LINE: Record<string, { icon: string; label: string }> = { went_well: { icon: 'thumb_up', label: 'Went well' }, noticed: { icon: 'visibility', label: 'Noticed' }, try_next: { icon: 'eco', label: 'Try next' } };

/** The same story as renderWeeklyStory, as three lines on one glass card. */
export function renderPlateStory(story: WeeklyStory, weekStartKey: string, focus: WeeklyFocusId | null): string {
  const evidence = new Set(story.cards.flatMap(card => card.evidence));
  const chips = `<div id="weekly-story-focus-options" class="plate-focus" role="group" aria-label="${trHtml('Pick one small thing to try this week.')}" hidden>${story.focusOptions.map(id =>
    `<button type="button" class="plate-pill" aria-pressed="${focus === id}" onclick="window.setWeeklyFocus(${htmlJsArg(weekStartKey)}, ${htmlJsArg(id)})">${trHtml(WEEKLY_FOCUS_LABELS[id])}</button>`).join('')}</div>`;
  return `<section class="plate-pane plate-story" aria-labelledby="weekly-story-title"><h2 id="weekly-story-title">${trHtml("This week's story")}</h2>
    ${story.cards.map(card => {
      const line = LINE[card.kind] ?? LINE.noticed!;
      const next = card.kind === 'try_next';
      return `<div class="plate-story-line">${renderFilledIcon(line.icon)}<p><b>${trHtml(line.label)}</b> ${escapeHtml(next && focus ? tr("You're trying: {0}", tr(WEEKLY_FOCUS_LABELS[focus])) : card.text)}</p>
        ${next ? `<button type="button" class="plate-action" aria-expanded="false" aria-controls="weekly-story-focus-options" onclick="window.toggleWeeklyStoryPanel(this)">${trHtml(focus ? 'plate-change' : 'Try it')}</button>` : ''}</div>${next ? chips : ''}`;
    }).join('')}
    <details class="plate-details plate-row"><summary><span>${trHtml('See the days')}</span>${icon('expand_more')}</summary><ul>${story.days.filter(day => evidence.has(day.dateKey) || day.logged).map(day =>
      `<li><b>${escapeHtml(day.label)}</b> ${day.logged ? trHtml('{0} kcal · {1} g protein', whole(day.calories), whole(day.protein)) : trHtml('Not logged')}${day.workouts > 0 ? ` · ${trHtml('{0} workout(s)', formatDisplayNumber(day.workouts, 0))}` : ''}</li>`).join('')}</ul></details>
  </section>`;
}
