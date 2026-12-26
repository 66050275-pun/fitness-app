import { canEditMeal } from '../../utils/mealEdit.ts';
import { renderMealInfoButton } from '../Food/FoodSourceNote.ts';
import { renderPhotoImage } from '../Food/FoodThumbnail.ts';
import { renderCheckInChoices } from '../Food/MealCheckInControls.ts';
import { renderMealPhotoSection, renderMealPicture } from '../Food/MealPhoto.ts';
import { renderFilledIcon } from '../Plate/plateIcons.ts';
import { icon, renderNumbers } from '../Plate/plateParts.ts';
import { isPlateLook } from '../../utils/look.ts';
import { isDetailedMode } from '../../utils/displayMode.ts';
import { renderAnalysisDetails } from '../FoodScan/AnalysisDetails.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { getMealMicronutrientsForDisplay, getMealNutrientForDisplay, mealCalorieMath } from '../../utils/mealNutritionDisplay.ts';
import { mealLabel, mealDescription, portionLabel } from '../../i18n/foodLabels.ts';
import { tr, trHtml } from '../../i18n/index.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { htmlJsArg } from '../../utils/sanitize.ts';
/**
 * Meal Detail Modal
 * 
 * Displayed when the user taps any logged meal card in the Daily Diary.
 * Shows:
 * - Food name & category
 * - Date & Time logged
 * - Energy & macronutrient profile
 * - Ingredients list
 * - Micronutrients breakdown (Vitamins, Minerals, Other)
 * - Source attribution
 * - Delete action
 */

import { store } from '../../store/appState';
import { formatFriendlyDate } from '../../utils/dateUtils';
import { getNutrientReference } from '../../data/nutrientReferenceValues';
import type { MealItem, NutrientValue } from '../../types/index.ts';



/** The batch may be gone; the meal name still says which box it was. */
function mealPrepOrigin(meal: MealItem): string {
  const { batchId, boxIndex } = meal.mealPrepRef!;
  const batch = store.getState().mealPrepBatches.find(item => item.id === batchId);
  return batch ? tr('From meal prep: {0}, box {1} of {2}', batch.name, boxIndex + 1, batch.shares.length) : tr('From meal prep');
}

function sharedOrigin(meal: MealItem): string {
  const { fraction, amountLabel } = meal.sharedTableRef!;
  const parts = 1 / fraction;
  const share = fraction >= 1 ? tr('Whole dish') : Math.abs(parts - Math.round(parts)) < 0.001 ? `1/${Math.round(parts)}` : `${Math.round(fraction * 100)}%`;
  const origin = amountLabel ? tr('Shared dish: your share {0} of {1}', share, amountLabel) : tr('Shared dish: your share {0}', share);
  return meal.editedAfterLogging?.includes('portion') ? tr('Original log: {0}', origin) : origin;
}

export function renderMealDetailModal(): string {
  const meal = store.getSelectedMealDetail();
  if (!meal) return '';

  const safeName = escapeHtml(mealLabel(meal, meal.name));
  const profile = getMealMicronutrientsForDisplay(meal);
  const isDemo = meal.foodSource === 'demo' || profile?.vitamins.some(v => v.source === 'demo');

  const vitamins = profile?.vitamins.filter(v => v.amount !== null) || [];
  const minerals = profile?.minerals.filter(m => m.amount !== null) || [];
  const otherNutrients = profile?.otherNutrients?.filter(o => o.amount !== null) || [];

  // Simple mode folds these two sections away; everything else in the dialog stays the same.
  const detailed = isDetailedMode();
  const canEdit = canEditMeal(meal);
  const edited = !!meal.editedAfterLogging?.length;
  const portionText = meal.portion && typeof meal.portion.servingDescription === 'string' ? portionLabel(meal.portion, meal.foodSource === 'built_in') : meal.category;
  const math = mealCalorieMath(meal);
  // The total is the number shown above it; a part of a calorie in "each" would only look exact.
  const mathLine = math ? `<p id="meal-calorie-math" class="meal-calorie-math ui-number">${formatDisplayNumber(math.each, Number.isInteger(math.each) || math.each >= 100 ? 0 : 1)} × ${formatDisplayNumber(math.count)} = ${formatDisplayNumber(math.total, 0)} ${trHtml('kcal')}</p>` : '';
  const editAction = (css: string, text = false) => canEdit ? `<button id="meal-detail-edit" type="button" class="${css}" onclick="window.openMealEdit(${htmlJsArg(meal.id)})" aria-label="${trHtml('Edit Meal')}" aria-haspopup="dialog">
    <span class="material-symbols-outlined" aria-hidden="true">edit</span>${text ? `<span>${trHtml('Edit Meal')}</span>` : ''}</button>` : '';
  const savedAnalysis = `${meal.scanAnalysis ? `
            <section class="phasic-tool-card flex flex-col gap-3">
              <h3 class="font-heading font-bold text-base">${trHtml('Saved scan analysis')}</h3>
              ${meal.scanAnalysis.analysisProvider ? `<p class="phasic-tool-muted text-sm">${trHtml('Analyzed with {0}', [meal.scanAnalysis.analysisProvider, meal.scanAnalysis.analysisModel].filter(Boolean).join(' · '))}</p>` : ''}
              <p class="phasic-tool-muted text-sm">${trHtml('Cooking fat is included in the recorded total, with no separate addition.')}</p>
              <p class="text-sm">${meal.scanAnalysis.reviewedCookingFatGrams === null ? trHtml('Cooking fat: not estimated')
                : trHtml('{0} g cooking fat included', formatDisplayNumber(meal.scanAnalysis.reviewedCookingFatGrams))}</p>
              ${meal.scanAnalysis.source === 'ai_estimate' ? `
                <p class="phasic-tool-muted text-sm">${trHtml('Original AI food name: {0}', meal.scanAnalysis.originalFoodName)}</p>
                <p class="phasic-tool-muted text-sm">${trHtml('Original AI portion: {0}', meal.scanAnalysis.originalServingDescription)}</p>
                <div class="overflow-x-auto"><table class="w-full text-sm text-left">
                  <caption class="sr-only">${trHtml('Original estimate and saved nutrition')}</caption>
                  <thead><tr><th class="py-2 pr-2">${trHtml('Nutrient')}</th><th class="py-2 pr-2">${trHtml('Original estimate')}</th><th class="py-2">${trHtml('Saved')}</th></tr></thead>
                  <tbody>${(['calories', 'protein', 'carbs', 'fat'] as const).map(key => `<tr>
                    <th class="py-2 pr-2 font-medium">${trHtml({ calories: 'Calories', protein: 'Protein', carbs: 'Carbs', fat: 'Fat' }[key])}</th>
                    <td class="py-2 pr-2">${formatDisplayNumber(meal.scanAnalysis!.originalNutrition[key], key === 'calories' ? 0 : 1)}</td>
                    <td class="py-2">${formatDisplayNumber(getMealNutrientForDisplay(meal, key), key === 'calories' ? 0 : 1)} ${trHtml(key === 'calories' ? 'kcal' : 'g')}</td>
                  </tr>`).join('')}</tbody>
                </table></div>
                <p class="phasic-tool-muted text-sm">${trHtml('Original AI total fat: {0} g', formatDisplayNumber(meal.scanAnalysis.originalNutrition.fat))}</p>
                <p class="phasic-tool-muted text-sm">${trHtml('Original AI cooking fat: {0} g', formatDisplayNumber(meal.scanAnalysis.originalCookingFat?.estimatedGrams ?? null))}</p>
                ${meal.scanAnalysis.confidence !== null ? `<p class="phasic-tool-muted text-sm">${trHtml('Analysis confidence: {0}%', formatDisplayNumber(meal.scanAnalysis.confidence * 100, 0))}</p>` : ''}
              ` : ''}
              ${meal.scanAnalysis.editedFields.length ? `<p class="phasic-tool-muted text-sm">${trHtml('Edited before saving: {0}', meal.scanAnalysis.editedFields.map(field => tr({ name: 'Food name', servingDescription: 'Serving description', calories: 'Calories', protein: 'Protein', carbs: 'Carbs', fat: 'Total fat (g)', cookingFatGrams: 'Cooking fat included in total (g)' }[field])).join(' · '))}</p>` : ''}
              ${edited ? `<p class="phasic-tool-muted text-sm">${trHtml(meal.scanAnalysis.source === 'ai_estimate' ? 'Edited after logging. The original AI estimate above is unchanged.' : 'Edited after logging')}</p>` : ''}
              ${meal.scanAnalysis.source === 'ai_estimate' && meal.scanAnalysis.editedFields.includes('servingDescription') && profile ? `<p class="phasic-tool-muted text-sm">${trHtml('Micronutrients were not rescaled during the original scan review.')}</p>` : ''}
              ${meal.scanAnalysis.originalCookingFat?.assumptions.length ? `<ul class="phasic-tool-muted text-sm list-disc pl-5">${meal.scanAnalysis.originalCookingFat.assumptions.map(text => `<li>${escapeHtml(text)}</li>`).join('')}</ul>` : ''}
              ${meal.scanAnalysis.warnings.length ? `<ul class="phasic-tool-muted text-sm list-disc pl-5">${meal.scanAnalysis.warnings.map(text => `<li>${escapeHtml(text)}</li>`).join('')}</ul>` : ''}
            </section>
          ` : ''}`;
  const nutrientSection = `<section class="flex flex-col gap-3">
            <div class="flex items-center justify-between">
              <div>
                <h3 class="font-heading font-bold text-xs uppercase tracking-wider text-ui-muted">
                  ${trHtml("Micronutrients & Minerals")}
                </h3>
                <p class="text-xs text-ui-muted">${trHtml("Recorded nutritional trace profile")}</p>
              </div>
              ${profile ? `
                <button
                  type="button"
                  onclick="window.openNutrientsFromMeal(${htmlJsArg(meal.id)})"
                  class="text-xs font-bold text-primary hover:underline flex items-center gap-0.5"
                >
                  <span>${trHtml("Full Table")}</span>
                  <span class="material-symbols-outlined text-[14px]">chevron_right</span>
                </button>
              ` : ''}
            </div>

            ${!profile || (vitamins.length === 0 && minerals.length === 0 && otherNutrients.length === 0) ? `
              <div class="p-4 rounded-2xl bg-surface-container-low dark:bg-dark-surface-card-high border border-dashed border-outline-variant/40 text-center">
                <span class="material-symbols-outlined text-[24px] text-on-surface-variant mb-1 block">info</span>
                <p class="text-xs text-on-surface dark:text-white font-semibold">${trHtml("No micronutrient profile recorded")}</p>
                <p class="text-xs text-ui-muted mt-0.5">
                  ${trHtml('No detailed micronutrient values were provided for this meal.')}
                </p>
              </div>
            ` : `
              <!-- Quick Grid of reported micronutrients -->
              <div class="grid grid-cols-2 gap-2">
                ${[...vitamins, ...minerals, ...otherNutrients].slice(0, 8).map(n => renderMiniNutrientCard(n)).join('')}
              </div>
              <p class="text-xs text-ui-muted">${trHtml('Recorded nutrient values may include recipe or AI estimates.')}</p>

              ${isDemo ? `
                <p class="text-xs text-amber-700 dark:text-amber-400 italic">
                  ${trHtml("* Sample micronutrient profile for UI preview.")}
                </p>
              ` : ''}
            `}
          </section>`;

  if (isPlateLook()) {
    const number = (key: 'calories' | 'protein' | 'carbs' | 'fat') => formatDisplayNumber(getMealNutrientForDisplay(meal, key), 0);
    const note = [isDemo ? tr('DEMO') : meal.scanAnalysis?.source === 'ai_estimate' ? tr('AI ESTIMATE') : '', meal.mealPrepRef ? mealPrepOrigin(meal) : '', meal.sharedTableRef ? sharedOrigin(meal) : ''].filter(Boolean).join(' · ');
    const own = meal.foodSource !== 'demo';
    return `<div id="meal-detail-modal-backdrop" class="ui-dialog-layer plate-page" data-dialog-close="window.closeMealDetail()" role="dialog" aria-modal="true" aria-labelledby="meal-modal-title">
      <div class="ui-dialog-panel plate-page-panel plate-meal-page">
        <header class="plate-head"><button type="button" class="plate-round" onclick="window.closeMealDetail()" aria-label="${trHtml('Close')}">${icon('arrow_back_ios_new')}</button><span class="plate-head-title"></span>
          ${editAction('plate-round')}
          ${own ? `<button type="button" class="plate-round" onclick="window.pickMealPhoto('meal-photo-detail', false)" aria-label="${trHtml(meal.photoId ? 'Change photo' : 'Choose photo')}">${icon('image')}</button>` : ''}
          <button type="button" class="plate-round" onclick="window.deleteMeal(${htmlJsArg(meal.id)}); window.closeMealDetail();" aria-label="${trHtml('Remove Meal')}">${icon('delete')}</button></header>
        <div class="ui-dialog-body">
          <div class="plate-meal-top">${renderMealPicture(meal, mealLabel(meal, meal.name))}</div>
          <section class="plate-sheet plate-meal-sheet">
            <div><h2 id="meal-modal-title">${safeName}</h2><p>${escapeHtml(formatFriendlyDate(meal.date))} ${trHtml(`plate-meal-${meal.mealType}`)} ${escapeHtml(meal.time)} ${renderMealInfoButton(meal)}</p>${note ? `<p class="plate-small">${escapeHtml(note)}</p>` : ''}${portionText ? `<p class="plate-small">${trHtml('Recorded portion: {0}', portionText)}</p>` : ''}${mathLine}${edited ? `<p class="plate-small">${trHtml('Edited after logging')}</p>` : ''}</div>
            ${renderNumbers([{ value: number('calories'), label: 'kcal' }, { value: number('protein'), unit: 'g-short', label: 'plate-protein' }, { value: number('carbs'), unit: 'g-short', label: 'plate-carbs' }, { value: number('fat'), unit: 'g-short', label: 'plate-fat' }], 'is-first-large')}
            ${own ? `<div class="plate-checkin">${renderCheckInChoices('detail', meal.id, store.getState().mealCheckIns[meal.id])}${store.getState().mealCheckIns[meal.id] ? `<button id="detail-checkin-clear" type="button" class="plate-link" onclick="window.clearMealCheckIn(${htmlJsArg(meal.id)})">${trHtml('Clear check-in')}</button>` : ''}</div>` : ''}
            <details class="plate-details plate-row"><summary>${renderFilledIcon('eco')}<span>${trHtml('Vitamins and minerals')}</span>${icon('expand_more')}</summary>${nutrientSection}</details>
            ${meal.scanAnalysis ? `<details class="plate-details plate-row"${detailed ? ' open' : ''}><summary>${renderFilledIcon('photo_camera')}<span>${trHtml('Saved scan analysis')}</span>${icon('expand_more')}</summary>${savedAnalysis}</details>` : ''}
            ${meal.ingredients?.length ? `<p class="plate-small">${trHtml('Ingredients (')}${meal.ingredients.length}) ${escapeHtml(meal.ingredients.map(ing => mealLabel(meal, ing)).join(', '))}</p>` : ''}
            <button type="button" class="plate-action" onclick="window.closeMealDetail();window.addAgainMeal(${htmlJsArg(meal.id)})">${trHtml('Eat this again')}</button>
            ${own ? `<details class="plate-details plate-row"><summary>${renderFilledIcon('image')}<span>${trHtml('Meal photo')}</span>${icon('expand_more')}</summary>${renderMealPhotoSection(meal, mealLabel(meal, meal.name))}</details>` : ''}
          </section>
        </div>
      </div>
    </div>`;
  }

  return `
    <div 
      id="meal-detail-modal-backdrop" data-dialog-close="window.closeMealDetail()"
      onclick="if(event.target === this) window.closeMealDetail()"
      class="ui-dialog-layer fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex flex-col justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="meal-modal-title"
    >
      <div 
        class="ui-dialog-panel food-entry-dialog w-full max-w-lg mx-auto bg-surface dark:bg-dark-surface rounded-t-3xl border-t border-outline-variant/30 shadow-2xl flex flex-col overflow-hidden"
      >
        <!-- Header -->
        <div class="ui-dialog-header">
            <div class="flex flex-nowrap items-center gap-3">
              ${meal.photoId ? `<span class="food-thumbnail meal-detail-thumbnail" aria-hidden="true">${renderPhotoImage(meal.photoId, meal.icon || 'restaurant')}</span>` : `
              <div class="w-11 h-11 rounded-2xl bg-primary/10 text-primary dark:text-primary-container flex items-center justify-center shrink-0">
                <span class="material-symbols-outlined text-[24px]">${escapeHtml(meal.icon || 'restaurant')}</span>
              </div>`}
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <h2 id="meal-modal-title">
                    ${safeName}
                  </h2>
                  <span class="px-2 py-0.5 rounded-full text-[11px] font-extrabold uppercase border ${isDemo
                      ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30' 
                      : 'bg-primary/10 text-primary dark:text-primary-container border-primary/20'}">
                    ${isDemo ? trHtml('DEMO') : trHtml(meal.scanAnalysis?.source === 'ai_estimate' ? 'AI ESTIMATE' : meal.scanAnalysis?.source === 'manual' ? 'MANUAL' : 'LOGGED MEAL')}
                  </span>
                </div>
                <p class="text-xs text-ui-muted mt-0.5 capitalize">
                  ${escapeHtml(mealDescription(meal))} &bull; ${formatFriendlyDate(meal.date)} ${trHtml("at")} ${escapeHtml(meal.time)}
                </p>
              </div>
            </div>

            <button type="button" class="ui-icon-button" onclick="window.closeMealDetail()" aria-label="${trHtml('Close')}">
            <span class="material-symbols-outlined" aria-hidden="true">close</span>
          </button>
        </div>

        <!-- Scrollable Content -->
        <div class="ui-dialog-body px-5 py-4 overflow-y-auto flex flex-col gap-4">
          ${portionText || edited ? `<p class="text-xs text-ui-muted">${portionText ? trHtml('Recorded portion: {0}', portionText) : ''}${edited ? ` · ${trHtml('Edited after logging')}` : ''}</p>` : ''}${mathLine}
          ${meal.mealPrepRef ? `<p class="text-xs text-ui-muted">${escapeHtml(mealPrepOrigin(meal))}</p>` : ''}
          ${meal.sharedTableRef ? `<p class="text-xs text-ui-muted">${escapeHtml(sharedOrigin(meal))}</p>` : ''}
          
          ${meal.foodSource === 'demo' ? '' : renderMealPhotoSection(meal, mealLabel(meal, meal.name))}

          <!-- Energy & Core Macros -->
          <section class="flex flex-col gap-2">
            <div class="food-info-heading"><span class="text-[11px] font-bold uppercase tracking-wider text-ui-muted">
              ${trHtml("Macronutrient Breakdown")}
            </span>${renderMealInfoButton(meal)}</div>
            <div class="ui-stat-grid grid grid-cols-4 gap-2">
              <div class="p-2.5 rounded-xl bg-surface-container-lowest dark:bg-dark-surface-card border border-outline-variant/30 text-center">
                <span class="text-[11px] font-bold text-ui-muted block uppercase">${trHtml("Energy")}</span>
                <span class="ui-number font-heading font-extrabold text-sm text-primary dark:text-primary-container mt-0.5 block">${formatDisplayNumber(getMealNutrientForDisplay(meal, 'calories'), 0)} ${trHtml("kcal")}</span>
              </div>
              <div class="p-2.5 rounded-xl bg-surface-container-lowest dark:bg-dark-surface-card border border-outline-variant/30 text-center">
                <span class="text-[11px] font-bold text-primary dark:text-primary-container block uppercase">${trHtml("Protein")}</span>
                <span class="ui-number font-heading font-extrabold text-sm text-on-surface dark:text-white mt-0.5 block">${formatDisplayNumber(getMealNutrientForDisplay(meal, 'protein'))} ${trHtml("g")}</span>
              </div>
              <div class="p-2.5 rounded-xl bg-surface-container-lowest dark:bg-dark-surface-card border border-outline-variant/30 text-center">
                <span class="text-[11px] font-bold text-tertiary dark:text-tertiary-fixed block uppercase">${trHtml("Carbs")}</span>
                <span class="ui-number font-heading font-extrabold text-sm text-on-surface dark:text-white mt-0.5 block">${formatDisplayNumber(getMealNutrientForDisplay(meal, 'carbs'))} ${trHtml("g")}</span>
              </div>
              <div class="p-2.5 rounded-xl bg-surface-container-lowest dark:bg-dark-surface-card border border-outline-variant/30 text-center">
                <span class="text-[11px] font-bold text-amber-500 block uppercase">${trHtml("Fat")}</span>
                <span class="ui-number font-heading font-extrabold text-sm text-on-surface dark:text-white mt-0.5 block">${formatDisplayNumber(getMealNutrientForDisplay(meal, 'fat'))} ${trHtml("g")}</span>
              </div>
            </div>
          </section>

          ${meal.foodSource === 'demo' ? '' : `
          <section class="flex flex-col gap-2" aria-labelledby="meal-checkin-title">
            <h3 id="meal-checkin-title" class="ui-section-title">${trHtml('How you felt')}</h3>
            ${renderCheckInChoices('detail', meal.id, store.getState().mealCheckIns[meal.id])}
            ${store.getState().mealCheckIns[meal.id] ? `<button id="detail-checkin-clear" type="button" class="ui-text-button self-start" onclick="window.clearMealCheckIn(${htmlJsArg(meal.id)})">${trHtml('Clear check-in')}</button>` : ''}
          </section>`}

          ${detailed ? savedAnalysis : ''}

          <!-- Ingredients -->
          ${meal.ingredients && meal.ingredients.length > 0 ? `
            <section class="flex flex-col gap-2">
              <span class="text-[11px] font-bold uppercase tracking-wider text-ui-muted">
                ${trHtml("Ingredients (")}${meal.ingredients.length})
              </span>
              <div class="flex flex-wrap gap-1.5">
                ${meal.ingredients.map(ing => `
                  <span class="px-2.5 py-1 rounded-full bg-surface-container-low dark:bg-dark-surface-card-high border border-outline-variant/30 text-xs text-ui-text font-medium">
                    ${escapeHtml(mealLabel(meal, ing))}
                  </span>
                `).join('')}
              </div>
            </section>
          ` : ''}

          ${detailed ? nutrientSection : renderAnalysisDetails(`${savedAnalysis}${nutrientSection}`)}

        </div>

        <!-- Footer Actions -->
        <div class="ui-dialog-footer p-4 border-t border-outline-variant/20 flex flex-wrap items-center gap-2">
          ${editAction('ui-primary-button flex items-center justify-center gap-1 px-4 py-2.5', true)}
          <button 
            type="button" 
            onclick="window.deleteMeal(${htmlJsArg(meal.id)}); window.closeMealDetail();"
            class="px-4 py-2.5 rounded-xl bg-error/10 text-error font-heading font-bold text-xs hover:bg-error/20 active:scale-95 transition-all flex items-center gap-1.5"
          >
            <span class="material-symbols-outlined text-[16px]">delete</span>
            <span>${trHtml("Remove Meal")}</span>
          </button>
          
          <button 
            type="button" 
            onclick="window.closeMealDetail()" 
            class="flex-1 py-2.5 rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high text-on-surface dark:text-white font-heading font-bold text-xs border border-outline-variant/30 active:scale-95 transition-all"
          >
            ${trHtml("Close")}
          </button>
        </div>

      </div>
    </div>
  `;
}

function renderMiniNutrientCard(n: NutrientValue): string {
  const config = getNutrientReference(n.key);
  const safeName = trHtml(n.name);
  const amountStr = n.amount !== null ? `${formatDisplayNumber(n.amount, 4)} ${trHtml(n.unit)}` : '—';
  const hasDV = config?.hasDailyValuePercent ?? (n.dailyValuePercent !== null && n.dailyValuePercent !== undefined);

  return `
    <div class="p-2.5 rounded-xl bg-surface-container-lowest dark:bg-dark-surface-card border border-outline-variant/30 shadow-xs flex items-center justify-between">
      <div>
        <span class="text-xs font-bold text-on-surface dark:text-white block leading-tight">${safeName}</span>
        <span class="text-xs font-extrabold text-primary dark:text-primary-container mt-0.5 block">${amountStr}</span>
      </div>
      ${hasDV && n.dailyValuePercent !== null && n.dailyValuePercent !== undefined ? `
        <span class="ui-number text-[11px] font-extrabold px-1.5 py-0.5 rounded-md bg-primary/10 text-primary dark:text-primary-container">
          ${formatDisplayNumber(n.dailyValuePercent, 1)}${trHtml("% DV")}
        </span>
      ` : ''}
    </div>
  `;
}
