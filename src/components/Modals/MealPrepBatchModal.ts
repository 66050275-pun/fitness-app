import { tr, trHtml } from '../../i18n/index.ts';
import { foodLabel } from '../../i18n/foodLabels.ts';
import { store } from '../../store/appState.ts';
import { BUILT_IN_FOOD_DEFINITIONS } from '../../data/foodDefinitions.ts';
import { searchFoodDefinitions } from '../../utils/foodSearch.ts';
import { MAX_BOXES, boxNutrition, sumIngredients, validateShares } from '../../utils/mealPrep.ts';
import { MAX_INGREDIENTS, MAX_MEAL_PREP_NAME } from '../../services/mealPrepBatches.ts';
import { getTodayKey } from '../../utils/dateUtils.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { renderPhotoButton, renderPhotoRow } from '../Food/MealPhoto.ts';
import type { MealPrepDraft, MealType, NutritionValues } from '../../types/index.ts';

function nutritionLine(nutrition: NutritionValues): string {
  return (['calories', 'protein', 'carbs', 'fat'] as const).map(key => {
    const value = nutrition[key];
    const text = typeof value !== 'number' ? tr('Unknown') : `${formatDisplayNumber(value, key === 'calories' ? 0 : 1)} ${tr(key === 'calories' ? 'kcal' : 'g')}`;
    return `<div><dt>${trHtml({ calories: 'Calories', protein: 'Protein', carbs: 'Carbs', fat: 'Fat' }[key])}</dt><dd class="ui-number">${escapeHtml(text)}</dd></div>`;
  }).join('');
}

/** Live totals: redrawn alone while the user types a box size. */
export function renderMealPrepSummary(draft: MealPrepDraft): string {
  const totalNutrition = sumIngredients(draft.ingredients);
  const shares = draft.equalShares && !draft.sharesLocked ? draft.shares.map(() => 1) : draft.shares;
  const error = validateShares(shares);
  const boxes = error ? `<p class="nutrition-field-error">${trHtml(error)}</p>`
    : draft.equalShares && shares.every(share => share === shares[0])
      ? `<h4>${trHtml('Each box')}</h4><dl class="meal-prep-nutrition">${nutritionLine(boxNutrition({ totalNutrition, shares }, 0))}</dl>`
      : shares.map((_, i) => `<h4>${trHtml('Box {0}', i + 1)}</h4><dl class="meal-prep-nutrition">${nutritionLine(boxNutrition({ totalNutrition, shares }, i))}</dl>`).join('');
  return `<h4>${trHtml('Whole batch')}</h4><dl class="meal-prep-nutrition">${nutritionLine(totalNutrition)}</dl>${draft.ingredients.length ? boxes : ''}`;
}

export function renderMealPrepResults(query: string): string {
  if (!query.trim()) return '';
  const results = searchFoodDefinitions([...store.getCustomFoods(), ...BUILT_IN_FOOD_DEFINITIONS], query).slice(0, 6);
  if (!results.length) return `<p class="nutrition-help">${trHtml('No food found. Type it in by hand instead.')}</p>`;
  return `<ul class="meal-prep-results">${results.map(food => `<li><button type="button" id="meal-prep-result-${escapeHtml(food.id)}" onclick="window.pickMealPrepFood(${htmlJsArg(food.id)})">
    <span>${escapeHtml(foodLabel(food, food.name))}</span><span class="material-symbols-outlined" aria-hidden="true">add</span></button></li>`).join('')}</ul>`;
}

const field = (id: string, label: string, value: string, key: string, numeric: boolean) =>
  `<div class="nutrition-field-group"><label for="${id}">${trHtml(label)}</label><input id="${id}" class="ui-field" ${numeric ? 'type="number" min="0" step="any" inputmode="decimal"' : `type="text" maxlength="${MAX_MEAL_PREP_NAME}"`} value="${escapeHtml(value)}" oninput="window.setMealPrepManual('${key}', this.value)"></div>`;

function ingredientSection(draft: MealPrepDraft): string {
  return `<section class="meal-prep-section">
    <h3>${trHtml('Ingredients')}</h3>
    ${draft.ingredients.length ? `<ul class="meal-prep-ingredients">${draft.ingredients.map(item => `<li>
      <div><p>${escapeHtml(item.name)}</p><p class="nutrition-help">${escapeHtml([item.amountLabel, typeof item.nutrition.calories === 'number' ? `${formatDisplayNumber(item.nutrition.calories, 0)} ${tr('kcal')}` : tr('Unknown')].filter(Boolean).join(' · '))}</p></div>
      <button type="button" class="ui-icon-button" onclick="window.removeMealPrepIngredient(${htmlJsArg(item.id)})" aria-label="${trHtml('Remove {0}', item.name)}"><span class="material-symbols-outlined" aria-hidden="true">delete_outline</span></button>
    </li>`).join('')}</ul>` : ''}
    ${draft.ingredients.length >= MAX_INGREDIENTS ? `<p class="nutrition-help">${trHtml('This batch already has 30 ingredients.')}</p>` : `
    <div class="nutrition-field-group"><label for="meal-prep-search">${trHtml('Search foods')}</label>
      <input id="meal-prep-search" type="text" class="ui-field" maxlength="120" autocomplete="off" enterkeyhint="search" value="${escapeHtml(draft.query)}" oninput="window.searchMealPrepFood(this.value)"></div>
    <div id="meal-prep-results">${renderMealPrepResults(draft.query)}</div>
    <button type="button" id="meal-prep-manual-toggle" class="nutrition-secondary-button ui-secondary-button" aria-expanded="${draft.manualOpen}" onclick="window.toggleMealPrepManual()">${trHtml('Type it in by hand')}</button>
    ${draft.manualOpen ? `<div class="meal-prep-manual">
      ${field('meal-prep-manual-name', 'Ingredient name', draft.manual.name, 'name', false)}
      <div class="meal-prep-manual-grid">
        ${field('meal-prep-manual-calories', 'Calories (kcal)', draft.manual.calories, 'calories', true)}
        ${field('meal-prep-manual-protein', 'Protein (g)', draft.manual.protein, 'protein', true)}
        ${field('meal-prep-manual-carbs', 'Carbs (g)', draft.manual.carbs, 'carbs', true)}
        ${field('meal-prep-manual-fat', 'Fat (g)', draft.manual.fat, 'fat', true)}
      </div>
      <p class="nutrition-help">${trHtml('Leave a number empty if you do not know it.')}</p>
      <button type="button" id="meal-prep-manual-add" class="nutrition-secondary-button ui-secondary-button" onclick="window.addManualMealPrepIngredient()">${trHtml('Add ingredient')}</button>
    </div>` : ''}`}
  </section>`;
}

function boxSection(draft: MealPrepDraft): string {
  const locked = draft.sharesLocked ? ' disabled' : '';
  const count = draft.shares.length;
  return `<section class="meal-prep-section">
    <h3 id="meal-prep-boxes-title">${trHtml('How many boxes?')}</h3>
    <div class="meal-prep-stepper" role="group" aria-labelledby="meal-prep-boxes-title">
      <button type="button" id="meal-prep-fewer" class="ui-icon-button" onclick="window.setMealPrepBoxes(${count - 1})" aria-label="${trHtml('Fewer boxes')}"${count <= 1 ? ' disabled' : locked}><span class="material-symbols-outlined" aria-hidden="true">remove</span></button>
      <output class="ui-number" aria-live="polite">${count}</output>
      <button type="button" id="meal-prep-more" class="ui-icon-button" onclick="window.setMealPrepBoxes(${count + 1})" aria-label="${trHtml('More boxes')}"${count >= MAX_BOXES ? ' disabled' : locked}><span class="material-symbols-outlined" aria-hidden="true">add</span></button>
    </div>
    <div class="meal-prep-choices">
      <button type="button" id="meal-prep-equal" class="meal-prep-choice ui-chip" aria-pressed="${draft.equalShares}" onclick="window.setMealPrepEqual(true)"${locked}>${trHtml('Equal boxes')}</button>
      <button type="button" id="meal-prep-adjust" class="meal-prep-choice ui-chip" aria-pressed="${!draft.equalShares}" onclick="window.setMealPrepEqual(false)"${locked}>${trHtml('Adjust sizes')}</button>
    </div>
    ${draft.sharesLocked ? `<p class="nutrition-help">${trHtml('Box sizes are fixed once a box is logged.')}</p>` : ''}
    ${draft.equalShares ? '' : `<div class="meal-prep-manual-grid">${draft.shares.map((share, i) => `<div class="nutrition-field-group"><label for="meal-prep-share-${i}">${trHtml('Box {0}', i + 1)}</label>
      <input id="meal-prep-share-${i}" class="ui-field" type="number" min="0.1" max="10" step="0.1" inputmode="decimal" value="${Number.isFinite(share) ? share : ''}" oninput="window.setMealPrepShare(${i}, this.value)"${locked}></div>`).join('')}</div>
      <p class="nutrition-help">${trHtml('1 is a normal box; 1.5 holds half as much again.')}</p>`}
  </section>`;
}

export function renderMealPrepBatchModal(): string {
  const draft = store.getState().mealPrepDraft;
  if (!draft) return '';
  const batch = store.getState().mealPrepBatches.find(item => item.id === draft.batchId);
  return `<div id="meal-prep-modal-backdrop" class="ui-dialog-layer bg-black/60 backdrop-blur-xs" data-dialog-close="window.cancelMealPrepEditor()" role="dialog" aria-modal="true" aria-labelledby="meal-prep-modal-title">
    <div class="ui-dialog-panel food-entry-dialog meal-prep-dialog bg-surface-container-lowest dark:bg-dark-surface-card shadow-modal">
      <div class="ui-dialog-header">
        <h2 id="meal-prep-modal-title">${trHtml(batch ? 'Edit batch' : 'New batch')}</h2>
        <button type="button" id="meal-prep-close" class="ui-icon-button" onclick="window.cancelMealPrepEditor()" aria-label="${trHtml('Close')}"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>
      </div>
      <div class="ui-dialog-body meal-prep-dialog-body">
        <div class="tray-group"><div class="nutrition-field-group"><label for="meal-prep-name">${trHtml('Dish name')}</label>
          <input id="meal-prep-name" type="text" class="ui-field" maxlength="${MAX_MEAL_PREP_NAME}" autocomplete="off" value="${escapeHtml(draft.name)}" oninput="window.setMealPrepField('name', this.value)"></div>
        <div class="nutrition-field-group"><label for="meal-prep-date">${trHtml('Cooked on')}</label>
          <input id="meal-prep-date" type="date" class="ui-field" max="${getTodayKey()}" value="${escapeHtml(draft.cookedOn)}" oninput="window.setMealPrepField('cookedOn', this.value)"></div>
        ${renderPhotoRow('mealPrep')}</div>
        ${ingredientSection(draft)}
        ${boxSection(draft)}
        <section class="meal-prep-section" id="meal-prep-summary">${renderMealPrepSummary(draft)}</section>
        <p class="nutrition-help">${trHtml("Check freshness yourself. NutriAI doesn't track how long food keeps.")}</p>
      </div>
      <div class="ui-dialog-footer meal-prep-dialog-footer">
        ${draft.error ? `<p class="nutrition-field-error meal-prep-wide" role="alert">${trHtml(draft.error)}</p>` : ''}
        <button type="button" id="meal-prep-cancel" class="nutrition-secondary-button ui-secondary-button" onclick="window.cancelMealPrepEditor()">${trHtml('Cancel')}</button>
        <button type="button" id="meal-prep-save" class="ui-primary-button" onclick="window.saveMealPrepBatch()"${store.photoDrafts.get('mealPrep').busy ? ' disabled' : ''}>${trHtml('Save')}</button>
        ${batch && !batch.archived && batch.loggedMealIds.includes(null) ? `<button type="button" id="meal-prep-archive" class="meal-prep-text-button ui-text-button meal-prep-wide" onclick="window.archiveMealPrep()">${trHtml('Move to Finished')}</button>` : ''}
        ${batch ? `<button type="button" id="meal-prep-delete" class="meal-prep-text-button ui-text-button meal-prep-wide is-danger" onclick="window.deleteMealPrep()">${trHtml('Delete batch')}</button>` : ''}
      </div>
    </div>
  </div>`;
}

const MEAL_TYPES: readonly MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];

export function renderMealPrepLogSheet(): string {
  const { mealPrepLogTarget: target, mealPrepBatches, selectedDate } = store.getState();
  const batch = mealPrepBatches.find(item => item.id === target?.batchId);
  if (!target || !batch) return '';
  return `<div id="meal-prep-log-backdrop" class="ui-dialog-layer bg-black/60 backdrop-blur-xs" data-dialog-close="window.closeMealPrepLog()" onclick="if(event.target === this) window.closeMealPrepLog()" role="dialog" aria-modal="true" aria-labelledby="meal-prep-log-title">
    <div class="ui-dialog-panel food-entry-dialog meal-prep-dialog bg-surface-container-lowest dark:bg-dark-surface-card shadow-modal">
      <div class="ui-dialog-header">
        <h2 id="meal-prep-log-title">${escapeHtml(tr('{0} · box {1} of {2}', batch.name, target.boxIndex + 1, batch.shares.length))}</h2>
        <button type="button" id="meal-prep-log-close" class="ui-icon-button" onclick="window.closeMealPrepLog()" aria-label="${trHtml('Close')}"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>
      </div>
      <div class="ui-dialog-body meal-prep-dialog-body">
        ${batch.photoId ? renderPhotoButton(batch.photoId, batch.name, 'kitchen', 'meal-prep-log-photo') : ''}
        <dl class="meal-prep-nutrition">${nutritionLine(boxNutrition(batch, target.boxIndex))}</dl>
        <div class="meal-prep-choices" role="group" aria-label="${trHtml('Meal type')}">${MEAL_TYPES.map(type => `<button type="button" id="meal-prep-type-${type}" class="meal-prep-choice ui-chip" aria-pressed="${type === target.mealType}" onclick="window.setMealPrepLogType('${type}')">${trHtml(type)}</button>`).join('')}</div>
        ${selectedDate === getTodayKey() ? '' : `<p class="nutrition-help">${trHtml('Logs to {0}', selectedDate)}</p>`}
      </div>
      <div class="ui-dialog-footer meal-prep-dialog-footer"><button type="button" id="meal-prep-log-confirm" class="ui-primary-button meal-prep-wide" onclick="window.confirmMealPrepLog()">${trHtml('Log 1 box')}</button></div>
    </div>
  </div>`;
}
