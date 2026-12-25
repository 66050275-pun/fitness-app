import { tr, trHtml } from '../../i18n/index.ts';
import { formatFriendlyDate, getTodayKey } from '../../utils/dateUtils.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import type { AppHeaderState } from './AppHeader.ts';

/** Home's two short rows. Fitness, Diary and Insights keep the shared header. */
export function renderPlateHeader(state: AppHeaderState, selectedDate: string): string {
  const today = getTodayKey();
  const initials = Array.from(state.userProfile?.displayName?.trim() ?? '').slice(0, 2).join('').toUpperCase();
  const themeAction = state.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
  return `<header class="plate-header sticky top-0">
    <nav class="plate-tabs" aria-label="${trHtml('Tracking sections')}">
      <button id="dashboard-tab-nutrition" type="button" aria-current="page" onclick="window.navigateApp('dashboard')">${trHtml('Nutrition')}</button>
      <button id="dashboard-tab-fitness" type="button" onclick="window.navigateApp('fitness')">${trHtml('Fitness')}</button>
    </nav>
    <div class="plate-header-actions">
      <button id="app-header-theme" type="button" onclick="window.toggleTheme()" aria-label="${trHtml(themeAction)}" title="${trHtml(themeAction)}"><span class="material-symbols-outlined" aria-hidden="true">${state.theme === 'dark' ? 'light_mode' : 'dark_mode'}</span></button>
      <button id="app-header-profile" type="button" onclick="window.navigateApp('profile')"><span class="sr-only">${trHtml('Open Profile')} ${escapeHtml(state.userProfile?.displayName?.trim() ?? '')}</span>${state.profileImageUrl
        ? `<img src="${escapeHtml(state.profileImageUrl)}" width="36" height="36" alt="">` : initials ? `<span aria-hidden="true">${escapeHtml(initials)}</span>` : '<span class="material-symbols-outlined" aria-hidden="true">person</span>'}</button>
    </div>
  </header>
  <div class="plate-date"><h1>${escapeHtml(formatFriendlyDate(selectedDate))}</h1>
    ${selectedDate !== today ? `<button id="app-header-today" type="button" class="ui-text-button" onclick="window.selectDate(${htmlJsArg(today)})">${trHtml('Show today')}</button>`
      : (state.streakDays ?? 0) > 0 ? `<p><span class="material-symbols-outlined" aria-hidden="true">local_fire_department</span>${escapeHtml(tr('{0} day streak', formatDisplayNumber(state.streakDays, 0)))}</p>` : ''}</div>`;
}
