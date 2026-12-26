import { getLanguage, getLocale, tr, trHtml } from '../../i18n/index.ts';
import { getTodayKey, parseLocalDateKey } from '../../utils/dateUtils.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import type { AppHeaderState } from './AppHeader.ts';

const icon = (name: string, filled = false) => `<span class="material-symbols-outlined"${filled ? ` style="font-variation-settings:'FILL' 1"` : ''} aria-hidden="true">${name}</span>`;

/** Home and Fitness: the two sections on the left, the day in the middle, lock and profile on the right. */
export function renderPlateTabs(state: AppHeaderState, section: 'nutrition' | 'fitness', selectedDate = getTodayKey()): string {
  const today = getTodayKey();
  const day = parseLocalDateKey(selectedDate);
  const weekday = day.toLocaleDateString(getLocale(), { weekday: getLanguage() === 'th' ? 'long' : 'short' }).replace(/^วัน/, '');
  const date = day.toLocaleDateString(getLocale(), { day: 'numeric', month: 'short' });
  const streak = state.streakDays ?? 0;
  const tab = (id: 'nutrition' | 'fitness', screen: string, label: string) =>
    `<button id="dashboard-tab-${id}" type="button"${id === section ? ' aria-current="page"' : ''} onclick="window.navigateApp('${screen}')">${trHtml(label)}</button>`;
  return `<header class="plate-header sticky top-0">
    <nav class="plate-tabs" aria-label="${trHtml('Tracking sections')}">${tab('nutrition', 'dashboard', 'Nutrition')}${tab('fitness', 'fitness', 'Fitness')}</nav>
    <div class="plate-date"><h1><span class="plate-weekday">${escapeHtml(weekday)}</span> ${escapeHtml(date)}</h1>
      ${selectedDate !== today ? `<button id="app-header-today" type="button" onclick="window.selectDate(${htmlJsArg(today)})">${trHtml('Show today')}</button>`
        : streak > 1 ? `<p>${icon('local_fire_department', true)}${escapeHtml(tr('{0} day streak', formatDisplayNumber(streak, 0)))}</p>` : ''}</div>
    <div class="plate-header-actions">
      <button id="plate-lock" type="button" onclick="document.getElementById('vault-lock')?.click()" aria-label="${trHtml('Lock NutriAI / ล็อกแอป')}">${icon('lock')}</button>
      <button id="app-header-profile" type="button" onclick="window.navigateApp('profile')" aria-label="${trHtml('Open Profile')}">${state.profileImageUrl
        ? `<img src="${escapeHtml(state.profileImageUrl)}" width="30" height="30" alt="">` : icon('account_circle')}</button>
    </div>
  </header>`;
}

export interface PlateHeadOptions {
  title: string;
  /** Plain text under the title. */
  note?: string;
  /** Trusted, app-owned code of the round button on the left. Without it the page is one of the main tabs. */
  back?: { onclick: string; label: string; id?: string; close?: boolean };
  /** Trusted, app-owned markup for the pill or round button on the right. */
  action?: string;
  id?: string;
}

/** Every other page: a round button, the title beside it, and one action. No bar behind them. */
export function renderPlateHead({ title, note, back, action, id }: PlateHeadOptions): string {
  return `<header class="plate-head sticky top-0${back ? '' : ' is-tab'}">
    ${back ? `<button${back.id ? ` id="${back.id}"` : ''} type="button" class="plate-round" onclick="${back.onclick}" aria-label="${trHtml(back.label)}">${icon(back.close ? 'close' : 'arrow_back_ios_new')}</button>` : ''}
    <div class="plate-head-title"><h1${id ? ` id="${id}"` : ''} tabindex="-1">${escapeHtml(title)}</h1>${note ? `<p>${escapeHtml(note)}</p>` : ''}</div>
    ${action ?? ''}
  </header>`;
}
