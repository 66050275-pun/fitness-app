import { tr, trHtml } from '../../i18n/index.ts';
import type { WeeklyFocusId } from '../../types/index.ts';
import type { WeeklyStory } from '../../utils/weeklyStory.ts';
import { WEEKLY_FOCUS_LABELS } from '../../services/weeklyFocus.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';

const KIND_LABEL: Record<string, string> = { went_well: 'Went well', noticed: 'Noticed', try_next: 'Try next' };

/** F04 "This week's story": always the last 7 days, whatever range Insights shows. */
export function renderWeeklyStory(story: WeeklyStory, weekStartKey: string, focus: WeeklyFocusId | null): string {
  const dayByKey = new Map(story.days.map(day => [day.dateKey, day]));
  const cards = story.cards.map(card => {
    const panelId = `weekly-story-days-${card.id}`;
    const evidence = card.evidence.map(key => {
      const day = dayByKey.get(key);
      const food = day?.logged
        ? tr('{0} kcal · {1} g protein', formatDisplayNumber(day.calories, 0), formatDisplayNumber(day.protein, 0)) + (day.partial ? ' · ' + tr('Partial log') : '')
        : tr('Not logged');
      const workout = day && day.workouts > 0 ? ` · ${tr('{0} workout(s)', day.workouts)}` : '';
      return `<li><strong>${escapeHtml(day?.label ?? key)}</strong><span>${escapeHtml(food + workout)}</span></li>`;
    }).join('');
    const focusUi = card.kind === 'try_next' ? renderFocus(story.focusOptions, weekStartKey, focus) : '';
    return `<article class="dashboard-card weekly-story-card weekly-story-${card.kind}" aria-labelledby="weekly-story-${card.id}-title">
      <div class="weekly-story-card-head">
        <span class="weekly-story-icon material-symbols-outlined" aria-hidden="true">${escapeHtml(card.icon)}</span>
        <div><p class="weekly-story-kind">${trHtml(KIND_LABEL[card.kind])}</p><h3 id="weekly-story-${card.id}-title">${escapeHtml(card.title)}</h3></div>
      </div>
      <p class="weekly-story-text">${escapeHtml(card.text)}</p>
      ${focusUi}
      <button type="button" class="weekly-story-toggle ui-text-button" aria-expanded="false" aria-controls="${panelId}" onclick="window.toggleWeeklyStoryPanel(this)">
        <span>${trHtml('See the days')}</span><span class="material-symbols-outlined" aria-hidden="true">expand_more</span></button>
      <ul id="${panelId}" class="weekly-story-days" hidden>${evidence}</ul>
    </article>`;
  }).join('');
  return `<section class="weekly-story" aria-labelledby="weekly-story-title">
    <div class="weekly-story-header">
      <h2 id="weekly-story-title" class="ui-section-title">${trHtml("This week's story")}</h2>
      <p>${escapeHtml(story.rangeLabel)} · ${trHtml('Based on {0} of 7 days', story.daysWithLogs)}</p>
    </div>
    <div class="weekly-story-cards">${cards}</div>
  </section>`;
}

function renderFocus(options: readonly WeeklyFocusId[], weekStartKey: string, focus: WeeklyFocusId | null): string {
  const chips = options.map(id => {
    const on = focus === id;
    return `<button type="button" class="weekly-story-chip ui-chip" aria-pressed="${on}"
      onclick="window.setWeeklyFocus(${htmlJsArg(weekStartKey)}, ${htmlJsArg(id)})">${trHtml(WEEKLY_FOCUS_LABELS[id])}</button>`;
  }).join('');
  if (!focus) return `<div class="weekly-story-chips" role="group" aria-label="${trHtml('Pick one small thing to try this week.')}">${chips}</div>`;
  return `<div class="weekly-story-focus">
      <p><span class="material-symbols-outlined" aria-hidden="true">check_circle</span>${trHtml("You're trying: {0}", tr(WEEKLY_FOCUS_LABELS[focus]))}</p>
      <button type="button" class="weekly-story-change ui-text-button" aria-expanded="false" aria-controls="weekly-story-focus-options" onclick="window.toggleWeeklyStoryPanel(this)">${trHtml('Change')}</button>
    </div>
    <div id="weekly-story-focus-options" class="weekly-story-chips" role="group" aria-label="${trHtml('Pick one small thing to try this week.')}" hidden>${chips}</div>`;
}
