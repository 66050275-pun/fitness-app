import { tr, trHtml } from '../i18n/index.ts';
import { store } from '../store/appState.ts';
import { readReviewNumber, resolveCookingFatDraft, reviewedNutrition, validateScanDate } from '../services/foodScanService.ts';
import { getFatGauge } from '../services/phasicRecompService.ts';
import { getTodayKey } from '../utils/dateUtils.ts';
import { formatDisplayNumber } from '../utils/safeNumbers.ts';
import { escapeHtml } from '../utils/sanitize.ts';
import type { MealType } from '../types/index.ts';

import { portionTexts, renderLibraryBadge, renderLibraryPortion, simpleOilText } from '../components/FoodScan/LibraryPortion.ts';
import { isLibraryMeal } from '../services/aiFoodAnalysisAdapter.ts';
import { isDetailedMode } from '../utils/displayMode.ts';
import { renderAnalysisDetails } from '../components/FoodScan/AnalysisDetails.ts';
import { renderPlateSteps, renderScanLeft, renderScanPlate } from '../components/FoodScan/ScanPlate.ts';
import { renderPlateHead } from '../components/Navigation/PlateHeader.ts';
import { renderFilledIcon } from '../components/Plate/plateIcons.ts';
import { icon, renderNumbers, renderSegments } from '../components/Plate/plateParts.ts';
import { isPlateLook } from '../utils/look.ts';
import { renderSideThumbnail } from '../components/FoodScan/SidePhoto.ts';
import { renderMissingNutrients } from '../components/FoodScan/MissingNutrients.ts';
import { renderPriceHint } from '../components/FoodScan/ScanCredits.ts';
import { renderFoodScanHeader } from '../components/FoodScan/FoodScanHeader.ts';
import { renderScanDateField, renderScanReviewField as field, renderScanReviewErrorSummary } from '../components/FoodScan/FoodScanReviewForm.ts';

function warningList(warnings: string[]): string {
  return warnings.length ? `<ul class="list-disc pl-5">${warnings.map(warning => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>` : '';
}

export function renderFoodResultScreen(): string {
  const state = store.getState();
  const food = state.lastScannedFood;
  const review = state.foodScan.review;
  const queue = state.foodScan.items;
  const currentIndex = queue.findIndex(item => item.id === state.foodScan.reviewItemId);
  const otherReviews = queue.filter(item => item.status === 'review' && item.id !== state.foodScan.reviewItemId);
  if (!food || !review) return `<div class="food-scan-screen food-scan-layout nutrition-screen min-h-screen flex flex-col">
    ${renderFoodScanHeader('Food scan review', trHtml('No food analysis to review'), true)}<main class="nutrition-main">
    <button type="button" class="ui-primary-button" onclick="window.openScannerMode('food')">${trHtml('Scan Food')}</button></main></div>`;

  let nutrition;
  let cookingGrams = null;
  try { const resolved = resolveCookingFatDraft(review); nutrition = reviewedNutrition(resolved); cookingGrams = readReviewNumber(resolved.cookingFatGrams); }
  catch { nutrition = { calories: null, protein: null, carbs: null, fat: null }; }
  const cooking = food.cookingFat;
  const special = store.isSpecialProgramUnlocked();
  const today = getTodayKey();
  const effectiveDate = validateScanDate(review.date, today) === null ? review.date.trim() : today;
  const gauge = getFatGauge(store.getMealsForDate(effectiveDate), effectiveDate, store.getEffectiveNutritionGoals(effectiveDate).fatTarget,
    state.userProfile.dietProgram ?? 'standard', state.userProfile.currentWeightKg);
  const fatBalance = nutrition.fat === null ? null : gauge.ceilingGrams - gauge.consumedKnownGrams - nutrition.fat;
  const cookingKnown = cooking?.estimatedGrams !== null && cooking?.estimatedGrams !== undefined;
  const texts = portionTexts(food);
  const fromLibrary = isLibraryMeal(food);
  const detailed = isDetailedMode();
  const item = queue[currentIndex];
  const bothPhotos = detailed && !!item?.sidePhotoUrl;
  const oilText = simpleOilText(review);

  // Detailed mode shows these pieces in place. Simple mode keeps them in the closed details at the end.
  const source = `${fromLibrary ? `${renderLibraryBadge()}${detailed ? `<p class="font-heading font-bold text-base">${escapeHtml(food.name)}</p>` : ''}<p>${trHtml('Library values are earlier AI estimates of the same dish.')}</p>
        ${food.analysisModel ? `<p>${trHtml('Analyzed with {0}', food.analysisModel)}</p>` : ''}` : `
        <p class="font-heading font-bold">${trHtml(food.source === 'ai_estimate' ? 'AI estimate' : food.source === 'manual' ? 'Manual nutrition entry' : 'Demo estimate')}</p>
        ${food.analysisProvider ? `<p>${trHtml('Analyzed with {0}', [food.analysisProvider, food.analysisModel].filter(Boolean).join(' · '))}</p>` : ''}`}
        ${food.views === 'top_side' ? `<p id="scan-both-views">${trHtml('Analyzed from top and side photos')}</p>` : ''}
        ${food.confidence !== null ? `<p>${trHtml('Analysis confidence: {0}%', formatDisplayNumber(food.confidence * 100, 0))}</p>` : ''}`;
  const priceHint = renderPriceHint();
  const libraryActions = fromLibrary && state.foodScan.photoUrl ? `<button type="button" id="scan-reject-library" class="ui-secondary-button" ${detailed ? 'aria-describedby="scan-reject-help"' : ''} onclick="window.scanRejectLibraryMeal()">${trHtml('Not this dish')}</button>
        ${detailed ? `<p id="scan-reject-help" class="scan-help">${trHtml(bothPhotos ? 'Sends both photos to the AI.' : 'Sends this photo for a new AI analysis.')}</p>` : ''}
        ${bothPhotos ? `<button type="button" id="scan-recheck-portion" class="ui-secondary-button" aria-describedby="scan-recheck-help" onclick="window.scanRecheckPortion()">${trHtml('Re-check portion with both photos')}</button>
        <p id="scan-recheck-help" class="scan-help">${trHtml('Sends both photos to the AI.')}</p>` : ''}${priceHint}` : '';
  const oilPresets = special && cookingKnown ? `<div class="food-scan-modes grid grid-cols-3 gap-2" role="group" aria-label="${trHtml('Adjust cooking-fat estimate')}">
            <button type="button" onclick="window.scanCookingPreset('less')">${trHtml('Less oil')}</button>
            <button type="button" onclick="window.scanCookingPreset('regular')">${trHtml('Original estimate')}</button>
            <button type="button" onclick="window.scanCookingPreset('more')">${trHtml('More oil')}</button>
          </div>` : '';
  const hiddenFat = `<section class="phasic-tool-card flex flex-col gap-3">
        <div class="flex items-start gap-3"><span class="material-symbols-outlined text-primary shrink-0" aria-hidden="true">manage_search</span>
          <div class="min-w-0"><h2 class="font-heading font-bold text-base">${trHtml('Hidden Fat Scanner')}</h2>
            <p class="phasic-tool-muted text-sm mt-1">${trHtml('Cooking fat is part of the meal’s total fat.')}</p></div></div>
        <p id="scan-cooking-estimate" class="font-heading font-bold">${cookingKnown ? escapeHtml(texts['scan-cooking-estimate'])
          : trHtml(special ? 'Cooking fat was not estimated. You may enter the included amount yourself.' : 'Cooking fat: not estimated')}</p>
        ${texts['scan-cooking-range'] ? `<p id="scan-cooking-range" class="phasic-tool-muted text-sm">${escapeHtml(texts['scan-cooking-range'])}</p>` : ''}
        ${cooking?.confidence !== null && cooking?.confidence !== undefined ? `<p class="phasic-tool-muted text-sm">${trHtml('Cooking-fat confidence: {0}%', formatDisplayNumber(cooking.confidence * 100, 0))}</p>` : ''}
        ${cooking?.sources.length ? `<div><h3 class="font-heading font-bold text-sm">${trHtml('Likely cooking-fat sources')}</h3><ul class="phasic-tool-muted text-sm list-disc pl-5 mt-1">${cooking.sources.map(source => `<li>${escapeHtml(source)}</li>`).join('')}</ul></div>` : ''}
        ${cooking?.assumptions.length ? `<div><h3 class="font-heading font-bold text-sm">${trHtml('Analysis assumptions')}</h3><ul class="phasic-tool-muted text-sm list-disc pl-5 mt-1">${cooking.assumptions.map(assumption => `<li>${escapeHtml(assumption)}</li>`).join('')}</ul></div>` : ''}
        ${special ? `
          ${field(review, 'cookingFatGrams', 'Cooking fat included in total (g)', true, detailed)}
          ${detailed ? oilPresets : ''}
          <p class="phasic-tool-muted text-sm">${trHtml('Changing a known cooking-fat amount adjusts total fat by the difference and calories by 9 kcal per gram. When no amount is known, enter total fat first and identify the included part.')}</p>
        ` : `<p class="phasic-tool-muted text-sm">${trHtml('Cooking-fat adjustments are available in Special Program.')}</p>`}
        <p id="scan-cooking-total" class="font-heading font-bold text-sm" aria-live="polite">${cookingGrams === null ? trHtml('Not estimated') : trHtml('{0} g included in total fat', formatDisplayNumber(cookingGrams))}</p>
      </section>`;
  const extras = `${food.ingredients.length ? `<section class="phasic-tool-card"><h2 class="font-heading font-bold text-base mb-3">${trHtml('Detected Ingredients')}</h2>
        <div class="flex flex-wrap gap-2">${food.ingredients.map(ingredient => `<span class="rounded-xl px-3 py-2 bg-surface-container-lowest dark:bg-dark-surface-card text-sm">${escapeHtml(ingredient)}</span>`).join('')}</div></section>` : ''}
      ${food.micronutrients ? `<section class="phasic-tool-card space-y-3">
        <button type="button" class="phasic-tool-secondary ui-secondary-button w-full" onclick="window.openNutrientsFromScanned()">${trHtml('View All Nutrients')}</button>
        <p class="phasic-tool-muted text-sm">${trHtml('{0} of {1} nutrients estimated; the rest are unknown.', [...food.micronutrients.vitamins, ...food.micronutrients.minerals, ...food.micronutrients.otherNutrients].filter(n => n.amount !== null).length, [...food.micronutrients.vitamins, ...food.micronutrients.minerals, ...food.micronutrients.otherNutrients].length)}</p>
        <p class="phasic-tool-muted text-sm">${trHtml(fromLibrary ? 'Nutrient values follow the portion you choose. Unknown values stay unavailable and are excluded from totals.'
          : 'AI nutrient values are estimates for the original analyzed portion. Unknown values stay unavailable and are excluded from totals.')}</p>
      </section>` : ''}`;
  const analysisDetails = detailed || (food.source === 'manual' && !special) ? '' : renderAnalysisDetails(`
      <div class="text-sm flex flex-col gap-2">${source}${warningList(food.warnings.slice(1))}</div>
      ${hiddenFat}
      ${extras}
      <p class="phasic-tool-muted text-sm">${trHtml('Unknown fat in other logged meals may reduce the remaining allowance.')}</p>
      <p class="phasic-tool-muted text-sm">${trHtml('Saves one meal with the reviewed totals and analysis history in your encrypted vault. Check the save indicator for storage completion.')}</p>`);

  if (isPlateLook()) {
    const total = (key: 'calories' | 'protein' | 'carbs' | 'fat') => formatDisplayNumber(nutrition[key], key === 'calories' ? 0 : 1);
    const unnamed = !review.name.trim() || nutrition.calories === null;
    return `<div class="food-scan-screen food-scan-layout nutrition-screen plate-screen min-h-screen flex flex-col">
      ${renderPlateHead({ title: '', back: { onclick: 'window.scanOpenQueue()', label: 'Back to photo queue', id: 'scan-page-back' }, action: renderScanLeft(nutrition.calories, effectiveDate) })}
      <main><form id="scan-review-form" class="plate-review" novalidate onsubmit="event.preventDefault();window.scanSaveReviewedMeal()">
        ${renderScanPlate(state.foodScan.photoUrl, nutrition.calories, item, effectiveDate)}
        <div class="plate-sheet">
          ${renderScanReviewErrorSummary()}
          <div class="plate-title-row"><h2 id="scan-food-title" tabindex="-1"><span id="scan-plate-name">${escapeHtml(review.name || tr('Food name'))}</span></h2><p class="ui-number"><b id="scan-total-calories" aria-live="polite">${total('calories')}</b> ${trHtml('kcal')}</p></div>
          <div class="scan-source"><p>${renderFilledIcon(fromLibrary ? 'menu_book' : food.source === 'manual' ? 'person' : 'eco')}${trHtml(fromLibrary ? 'From the NutriAI food library' : food.source === 'ai_estimate' ? 'AI estimate' : food.source === 'manual' ? 'Manual nutrition entry' : 'Demo estimate')}</p>
            ${fromLibrary && state.foodScan.photoUrl ? `<button type="button" id="scan-reject-library" onclick="window.scanRejectLibraryMeal()">${trHtml('Not this dish')}</button>` : ''}</div>
          ${fromLibrary && state.foodScan.photoUrl ? priceHint : ''}
          ${renderPlateSteps(item)}
          ${renderNumbers([{ value: total('protein'), unit: 'g-short', label: 'plate-protein', id: 'scan-total-protein' }, { value: total('carbs'), unit: 'g-short', label: 'plate-carbs', id: 'scan-total-carbs' }, { value: total('fat'), unit: 'g-short', label: 'plate-fat', id: 'scan-total-fat' }])}
          <div id="scan-cooking-card" class="${oilText || oilPresets ? '' : 'hidden'}"><p id="scan-cooking-simple" class="empty:hidden" aria-live="polite">${escapeHtml(oilText)}</p>${oilPresets}</div>
          ${food.warnings.length ? `<p class="plate-small">${escapeHtml(food.warnings[0]!)}</p>` : ''}
          ${renderMissingNutrients(item)}
          <p id="scan-review-consistency" class="food-scan-caution text-sm empty:hidden" role="status"></p>
          ${renderSegments((['breakfast', 'lunch', 'dinner', 'snack'] as MealType[]).map(type => ({ id: `scan-meal-${type}`, label: trHtml(`plate-${type}`), on: review.mealType === type, onclick: `window.scanReviewMeal('${type}')`, extra: ` data-scan-meal="${type}"` })), 'Assign to Meal')}
          ${renderScanDateField(review.date)}
          <p id="scan-review-error" class="phasic-tool-error text-sm empty:hidden" role="alert" tabindex="-1"></p>
          <button id="scan-save-meal" type="submit" class="plate-action">${trHtml(`plate-save-${review.mealType}`)}</button>
          <details class="plate-details plate-row"${unnamed ? ' open' : ''}><summary>${icon('edit')}<span>${trHtml('Change the name or numbers')}</span>${icon('expand_more')}</summary><div class="scan-edit">
            ${field(review, 'name', 'Food name')}${field(review, 'servingDescription', 'Serving description')}
            ${texts['scan-portion-weight'] ? `<p id="scan-portion-weight" class="plate-small">${escapeHtml(texts['scan-portion-weight'])}</p>` : ''}
            ${detailed ? `<p id="scan-review-nutrition-help" class="scan-help">${trHtml('Enter nutrition for the whole portion above. Leave unknown macros blank; enter 0 only when known to be zero.')}</p>` : ''}
            <div class="scan-review-grid">${field(review, 'calories', 'Calories (kcal)', true, detailed)}${field(review, 'protein', 'Protein (g)', true, detailed)}${field(review, 'carbs', 'Carbs (g)', true, detailed)}${field(review, 'fat', 'Total fat (g)', true, detailed)}</div>
            <p class="plate-small">${trHtml(special ? 'Today’s strict fat allowance after this meal' : 'Today’s fat allowance after this meal')}: <b id="scan-fat-balance" aria-live="polite">${fatBalance === null ? trHtml('Add total fat to preview today’s allowance.') : trHtml(fatBalance < 0 ? '{0} g over the ceiling' : '{0} g remaining', formatDisplayNumber(Math.abs(fatBalance)))}</b></p></div></details>
          ${detailed ? `<details class="plate-details plate-row"><summary>${icon('fact_check')}<span>${trHtml('See analysis details')}</span>${icon('expand_more')}</summary><div class="scan-edit">${bothPhotos ? renderSideThumbnail(item!.sidePhotoUrl!) : ''}${source}${warningList(food.warnings)}${(bothPhotos ? libraryActions : libraryActions.replace(priceHint, '')).replace(/<button type="button" id="scan-reject-library"[\s\S]*?<\/button>/, '')}${hiddenFat}${extras}</div></details>` : analysisDetails}
          ${otherReviews.length ? `<div class="scan-others"><p>${trHtml('Other results ready to review')}</p>${otherReviews.map(other => `<button type="button" class="plate-pill" onclick="window.scanReviewPhoto('${other.id}')">${trHtml('Photo {0}', queue.indexOf(other) + 1)}</button>`).join('')}</div>` : ''}
          ${currentIndex >= 0 ? `<button type="button" class="plate-link" onclick="window.scanSkipPhoto('${queue[currentIndex]!.id}')">${trHtml('Skip this photo / duplicate dish')}</button>` : ''}
        </div>
      </form></main></div>`;
  }

  return `
    <div class="food-scan-screen food-scan-layout nutrition-screen min-h-screen flex flex-col">
      ${renderFoodScanHeader('Food scan review', currentIndex >= 0 && queue.length > 1
        ? trHtml('Photo {0} of {1}', currentIndex + 1, queue.length) : trHtml('One confirmed meal updates your daily totals.'), true)}
      <main class="nutrition-main">
      <form id="scan-review-form" class="scan-review-form" novalidate onsubmit="event.preventDefault();window.scanSaveReviewedMeal()">
      ${renderScanReviewErrorSummary()}
      ${otherReviews.length ? `<section class="phasic-tool-note text-sm flex flex-col gap-2">
        <p class="font-heading font-bold">${trHtml('Other results ready to review')}</p>
        <div class="flex flex-wrap gap-2">${otherReviews.map(item => `<button type="button" class="phasic-tool-secondary ui-secondary-button" onclick="window.scanReviewPhoto('${item.id}')">${trHtml('Photo {0}', queue.indexOf(item) + 1)}</button>`).join('')}</div>
      </section>` : ''}
      ${state.foodScan.photoUrl ? `<img src="${escapeHtml(state.foodScan.photoUrl)}" alt="${trHtml('Selected food photo')}" class="food-result-photo w-full rounded-3xl object-contain" />` : ''}
      ${detailed && item?.sidePhotoUrl ? renderSideThumbnail(item.sidePhotoUrl) : ''}
      ${detailed ? `<section class="phasic-tool-note text-sm flex flex-col gap-2">
        ${source}
        <p>${trHtml(food.source === 'manual' ? 'Enter nutrition for the entire portion. Blank macro values stay unknown.'
          : 'Check the portion, nutrition and cooking-fat assumptions before saving.')}</p>
        ${warningList(food.warnings)}
        ${libraryActions}
      </section>` : fromLibrary || food.warnings.length ? `<section class="phasic-tool-note text-sm flex flex-col gap-2">
        ${fromLibrary ? `<p class="font-heading font-bold text-base">${escapeHtml(food.name)}</p>` : ''}
        ${food.warnings.length ? `<p>${escapeHtml(food.warnings[0]!)}</p>` : ''}
        ${libraryActions}
      </section>` : ''}
      ${renderMissingNutrients(item)}
      ${renderLibraryPortion(item)}

      <section class="phasic-tool-card flex flex-col gap-4">
        <h2 id="scan-food-title" tabindex="-1" class="font-heading font-bold text-base">${trHtml('Food and portion')}</h2>
        ${field(review, 'name', 'Food name')}
        ${field(review, 'servingDescription', 'Serving description')}
        ${detailed ? `<p class="phasic-tool-muted text-sm">${trHtml('All nutrition values below describe this entire portion.')}</p>` : ''}
        ${texts['scan-portion-weight'] ? `<p id="scan-portion-weight" class="phasic-tool-muted text-sm">${escapeHtml(texts['scan-portion-weight'])}</p>` : ''}
      </section>

      <section class="phasic-tool-card flex flex-col gap-4">
        <h2 class="font-heading font-bold text-base">${trHtml('Review nutrition')}</h2>
        ${detailed ? `<p id="scan-review-nutrition-help" class="scan-help">${trHtml('Enter nutrition for the whole portion above. Leave unknown macros blank; enter 0 only when known to be zero.')}</p>` : ''}
        <div class="scan-review-grid">
          ${field(review, 'calories', 'Calories (kcal)', true, detailed)}
          ${field(review, 'protein', 'Protein (g)', true, detailed)}
          ${field(review, 'carbs', 'Carbs (g)', true, detailed)}
          ${field(review, 'fat', 'Total fat (g)', true, detailed)}
        </div>
        ${detailed ? `<p class="phasic-tool-muted text-sm">${trHtml('Total fat already includes the cooking-fat estimate. Adjust the portion and totals together if needed.')}</p>` : ''}
      </section>

      ${detailed ? `${hiddenFat}
      ${extras}` : `<section id="scan-cooking-card" class="phasic-tool-card flex flex-col gap-3 ${oilText || oilPresets ? '' : 'hidden'}">
        <p id="scan-cooking-simple" class="text-sm font-bold empty:hidden" aria-live="polite">${escapeHtml(oilText)}</p>
        ${oilPresets}
      </section>`}

      <section class="phasic-tool-card flex flex-col gap-3">
        <h2 class="font-heading font-bold text-base">${trHtml('Assign to Meal')}</h2>
        <div class="food-scan-modes grid grid-cols-2 gap-2" role="group" aria-label="${trHtml('Assign to Meal')}">
          ${(['breakfast', 'lunch', 'dinner', 'snack'] as MealType[]).map(type => `<button type="button" id="scan-meal-${type}" data-scan-meal="${type}" aria-pressed="${review.mealType === type}" onclick="window.scanReviewMeal('${type}')">${trHtml(type)}</button>`).join('')}
        </div>
        ${renderScanDateField(review.date)}
      </section>
      <section class="phasic-tool-card flex flex-col gap-3" aria-label="${trHtml('Meal totals to save')}">
        <h2 class="font-heading font-bold text-base">${trHtml('Meal totals to save')}</h2>
        <dl class="scan-review-totals">
          ${(['calories', 'protein', 'carbs', 'fat'] as const).map(key => `<div class="min-w-0">
            <dt>${trHtml({ calories: 'Calories', protein: 'Protein', carbs: 'Carbs', fat: 'Fat' }[key])}</dt>
            <dd class="ui-number"><span id="scan-total-${key}" aria-live="polite">${formatDisplayNumber(nutrition[key], key === 'calories' ? 0 : 1)}</span> <span>${trHtml(key === 'calories' ? 'kcal' : 'g')}</span></dd>
          </div>`).join('')}
        </dl>
        <p class="phasic-tool-muted text-sm">${trHtml(special ? 'Today’s strict fat allowance after this meal' : 'Today’s fat allowance after this meal')}</p>
        <p id="scan-fat-balance" class="font-heading font-bold" aria-live="polite">${fatBalance === null ? trHtml('Add total fat to preview today’s allowance.') : trHtml(fatBalance < 0 ? '{0} g over the ceiling' : '{0} g remaining', formatDisplayNumber(Math.abs(fatBalance)))}</p>
        ${detailed ? `<p class="phasic-tool-muted text-sm">${trHtml('Unknown fat in other logged meals may reduce the remaining allowance.')}</p>` : ''}
        <p id="scan-review-consistency" class="food-scan-caution text-sm empty:hidden" role="status"></p>
      </section>
      <p id="scan-review-error" class="phasic-tool-error text-sm empty:hidden" role="alert" tabindex="-1"></p>
      <button id="scan-save-meal" type="submit" class="ui-primary-button">${trHtml('Confirm and log today’s meal')}</button>
      <button type="button" class="phasic-tool-secondary ui-secondary-button" onclick="window.scanOpenQueue()">${trHtml('Back to photo queue')}</button>
      ${currentIndex >= 0 ? `<button type="button" class="scan-skip-link" onclick="window.scanSkipPhoto('${queue[currentIndex].id}')">${trHtml('Skip this photo / duplicate dish')}</button>` : ''}
      ${detailed ? `<p class="phasic-tool-muted text-sm leading-relaxed">${trHtml('Saves one meal with the reviewed totals and analysis history in your encrypted vault. Check the save indicator for storage completion.')}</p>` : analysisDetails}
      </form>
      </main>
    </div>`;
}
