import { trHtml } from '../../i18n/index.ts';
import { store } from '../../store/appState.ts';
import { getTodayKey } from '../../utils/dateUtils.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { htmlJsArg } from '../../utils/sanitize.ts';

/** Home's short row inside the macros card. Empty, so Home is unchanged, unless there is something to offer. */
export function renderFillMyDayRow(selectedDate: string, now = new Date()): string {
  const state = store.getState();
  const today = getTodayKey();
  if (!state.userPreferences.fillMyDaySuggestions || selectedDate !== today || state.fillMyDayDismissedOn === today) return '';
  if (store.getFillSuggestions(now).length === 0) return '';
  const { kcal, protein } = store.getFillRoom(today);
  const room = protein !== null && protein > 0
    ? trHtml('Room left today: {0} kcal · protein {1} g', formatDisplayNumber(kcal, 0), formatDisplayNumber(protein, 0))
    : trHtml('Room left today: {0} kcal', formatDisplayNumber(kcal, 0));
  return `<div class="fill-row glass-note" role="group" aria-labelledby="home-fill-title">
    <p id="home-fill-title" class="fill-row-title">${room}</p>
    <div class="fill-row-actions">
      <button id="home-fill-open" type="button" class="ui-secondary-button" aria-haspopup="dialog" onclick="window.openFillMyDay()">${trHtml('See what fits')}</button>
      <button id="home-fill-dismiss" type="button" class="ui-text-button" onclick="window.dismissFillMyDay(${htmlJsArg(today)});document.getElementById('dashboard-macros-title')?.focus({preventScroll:true})">${trHtml('Not today')}</button>
    </div>
  </div>`;
}
