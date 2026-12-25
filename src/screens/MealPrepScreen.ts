import { tr, trHtml, getLocale } from '../i18n/index.ts';
import { store } from '../store/appState.ts';
import { renderFoodEntryHeader } from '../components/Food/FoodEntryHeader.ts';
import { boxNutrition, boxesLeft, isFinished, nextOpenBox } from '../utils/mealPrep.ts';
import { getTodayKey, parseLocalDateKey } from '../utils/dateUtils.ts';
import { escapeHtml, htmlJsArg } from '../utils/sanitize.ts';
import { formatDisplayNumber } from '../utils/safeNumbers.ts';
import { renderPhotoButton } from '../components/Food/MealPhoto.ts';
import { renderPrepBoxes } from '../components/Food/PlateBits.ts';
import { isPlateLook } from '../utils/look.ts';
import type { MealPrepBatch } from '../types/index.ts';

export function cookedLabel(cookedOn: string, today = getTodayKey()): string {
  const days = Math.round((parseLocalDateKey(today).getTime() - parseLocalDateKey(cookedOn).getTime()) / 86_400_000);
  if (days === 0) return tr('Cooked today');
  if (days === 1) return tr('Cooked yesterday');
  if (days > 1) return tr('Cooked {0} days ago', days);
  return tr('Cooked {0}', parseLocalDateKey(cookedOn).toLocaleDateString(getLocale(), { month: 'short', day: 'numeric' }));
}

const known = (value: number | null, digits: number, unit: string) =>
  value === null ? tr('Unknown') : `${formatDisplayNumber(value, digits)} ${tr(unit)}`;

const photo = (batch: MealPrepBatch) => batch.photoId ? renderPhotoButton(batch.photoId, batch.name, 'kitchen', `meal-prep-photo-${batch.id}`) : '';

function boxIcons(batch: MealPrepBatch): string {
  if (isPlateLook()) return renderPrepBoxes(batch);
  return `<div class="meal-prep-boxes" aria-hidden="true">${batch.loggedMealIds.map(id =>
    `<span class="material-symbols-outlined meal-prep-box${id === null ? '' : ' is-eaten'}">${id === null ? 'check_box_outline_blank' : 'check_box'}</span>`).join('')}</div>`;
}

function activeCard(batch: MealPrepBatch): string {
  const box = boxNutrition(batch, nextOpenBox(batch)!);
  const uneven = batch.shares.some(share => share !== batch.shares[0]);
  return `<li class="nutrition-card meal-prep-card">
    <div class="meal-prep-card-heading">
      ${photo(batch)}
      <div><h2 class="ui-section-title">${escapeHtml(batch.name)}</h2><p class="nutrition-help">${escapeHtml(cookedLabel(batch.cookedOn))}</p></div>
      <button type="button" id="meal-prep-edit-${escapeHtml(batch.id)}" class="ui-icon-button" onclick="window.openMealPrepEditor(${htmlJsArg(batch.id)})" aria-label="${trHtml('Edit {0}', batch.name)}"><span class="material-symbols-outlined" aria-hidden="true">edit</span></button>
    </div>
    ${boxIcons(batch)}
    <p class="meal-prep-left">${trHtml('{0} of {1} boxes left', boxesLeft(batch), batch.shares.length)}</p>
    <p class="nutrition-help ui-number">${trHtml(uneven ? 'Next box' : 'Per box')}: ${escapeHtml(known(box.calories, 0, 'kcal'))} · ${trHtml('Protein')} ${escapeHtml(known(box.protein, 1, 'g'))}</p>
    <button type="button" id="meal-prep-log-${escapeHtml(batch.id)}" class="ui-primary-button meal-prep-log" onclick="window.openMealPrepLog(${htmlJsArg(batch.id)})">${trHtml('Log 1 box')}</button>
  </li>`;
}

function finishedCard(batch: MealPrepBatch): string {
  return `<li class="meal-prep-finished-row">
    ${photo(batch)}
    <div><h3>${escapeHtml(batch.name)}</h3><p class="nutrition-help">${escapeHtml(cookedLabel(batch.cookedOn))}</p></div>
    <button type="button" class="nutrition-secondary-button ui-secondary-button" onclick="window.cookMealPrepAgain(${htmlJsArg(batch.id)})"><span class="material-symbols-outlined" aria-hidden="true">replay</span>${trHtml('Cook again')}</button>
    <button type="button" class="ui-icon-button" onclick="window.openMealPrepEditor(${htmlJsArg(batch.id)})" aria-label="${trHtml('Edit {0}', batch.name)}"><span class="material-symbols-outlined" aria-hidden="true">edit</span></button>
  </li>`;
}

export function renderMealPrepScreen(): string {
  const batches = store.getState().mealPrepBatches;
  const active = batches.filter(batch => !batch.archived && !isFinished(batch));
  const finished = batches.filter(batch => batch.archived || isFinished(batch));
  return `<div class="nutrition-screen meal-prep-screen flex flex-col min-h-screen">
    ${renderFoodEntryHeader('Meal prep', 'Cook once, eat from several boxes', `<button id="meal-prep-new" type="button" class="nutrition-secondary-button ui-secondary-button" onclick="window.openMealPrepEditor()"><span class="material-symbols-outlined" aria-hidden="true">add</span>${trHtml('New batch')}</button>`)}
    <main class="nutrition-main">
      ${active.length ? `<ul class="meal-prep-list">${active.map(activeCard).join('')}</ul>` : `<section class="nutrition-card meal-prep-empty">
        <span class="material-symbols-outlined" aria-hidden="true">kitchen</span>
        <h2 class="ui-section-title">${trHtml('Nothing in the fridge yet')}</h2>
        <p class="nutrition-help">${trHtml('Record a dish you cooked in one batch, then log it one box at a time.')}</p>
        <button id="meal-prep-first" type="button" class="ui-primary-button" onclick="window.openMealPrepEditor()">${trHtml('New batch')}</button>
      </section>`}
      ${finished.length ? `<details class="nutrition-card meal-prep-finished"><summary>${trHtml('Finished')} (${finished.length})</summary><ul>${finished.map(finishedCard).join('')}</ul></details>` : ''}
    </main>
  </div>`;
}

/** The line in Home's meals card. Nothing at all when no box is waiting. */
export function renderMealPrepReminder(batches: readonly MealPrepBatch[]): string {
  const waiting = batches.filter(batch => !batch.archived && !isFinished(batch));
  if (!waiting.length) return '';
  const only = waiting.length === 1 ? waiting[0]! : null;
  const left = waiting.reduce((sum, batch) => sum + boxesLeft(batch), 0);
  const text = only ? tr('You have {0} boxes of {1} in the fridge', left, only.name) : tr('You have {0} boxes of prepared food in the fridge', left);
  const action = only ? `window.openMealPrepLog(${htmlJsArg(only.id)})` : "window.navigateApp('mealPrep')";
  return `<div class="meal-prep-reminder"><span class="material-symbols-outlined" aria-hidden="true">kitchen</span><p>${escapeHtml(text)}</p>
    <button id="dashboard-meal-prep-log" type="button" class="dashboard-text-action ui-text-button" onclick="${action}">${trHtml('Log one')}</button></div>`;
}
