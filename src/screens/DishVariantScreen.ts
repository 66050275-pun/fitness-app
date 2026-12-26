/** "My version": the usual plate beside the changed one, the changes, and saving the result as the user's own food. */
import { foodPlate } from '../components/Food/PlateBits.ts';
import { renderFoodThumbnail } from '../components/Food/FoodThumbnail.ts';
import { renderPlateHead } from '../components/Navigation/PlateHeader.ts';
import { DISH_MODIFIERS, type DishModifier } from '../data/dishModifiers.ts';
import { foodLabel } from '../i18n/foodLabels.ts';
import { tr, trHtml } from '../i18n/index.ts';
import { store } from '../store/appState.ts';
import type { DishVariantDraft, FoodDefinition, NutritionValues } from '../types/index.ts';
import { isPlateLook } from '../utils/look.ts';
import { applyModifiers, compareVariant, defaultPlateAmount, MAX_VARIANT_NAME, modifierLimit, PERCENT, variantPlateSizes, type VariantDifference } from '../utils/mealVariant.ts';
import { escapeHtml } from '../utils/sanitize.ts';
import { formatDisplayNumber } from '../utils/safeNumbers.ts';

const icon = (name: string) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
const plateAmount = (base: FoodDefinition, draft: DishVariantDraft) => defaultPlateAmount(base) * draft.percent / 100;

/** "+90 kcal", "−4.5 g fat"; nothing for a nutrient that is unknown or did not change. */
export function differenceLines(difference: VariantDifference): string[] {
  const line = (value: number | null, digits: number, label: string) => {
    const amount = Math.abs(value ?? 0);
    return amount < (digits ? 0.05 : 0.5) ? [] : [tr(label, `${value! > 0 ? '+' : '−'}${formatDisplayNumber(amount, digits)}`)];
  };
  return [...line(difference.kcal, 0, 'variant-kcal'), ...line(difference.protein, 1, '{0} g protein'), ...line(difference.carbs, 1, '{0} g carbs'),
    ...line(difference.fat, 1, '{0} g fat'), ...line(difference.sodium, 0, '{0} mg sodium')];
}

function plate(food: FoodDefinition, title: string, nutrition: NutritionValues, size: number, id: string): string {
  const dish = isPlateLook() ? foodPlate(food, 'restaurant') : renderFoodThumbnail(food);
  return `<div class="variant-plate" id="${id}"><div class="variant-dish-room" aria-hidden="true"><span class="variant-dish" style="width:${size}%">${dish}</span></div>
    <h2>${trHtml(title)}</h2>
    <p class="ui-number"><b>${formatDisplayNumber(nutrition.calories, 0)}</b> ${trHtml('kcal')}</p>
    <p class="ui-number variant-protein">${trHtml('Protein')} ${formatDisplayNumber(nutrition.protein, 1)} ${trHtml('g-short')}</p></div>`;
}

/** Redrawn alone while the slider moves. */
export function renderVariantResult(base: FoodDefinition, draft: DishVariantDraft): string {
  const usual = applyModifiers(base, defaultPlateAmount(base), []);
  const mine = applyModifiers(base, plateAmount(base, draft), draft.picks);
  const sizes = variantPlateSizes(usual.calories, mine.calories);
  const lines = differenceLines(compareVariant(usual, mine));
  return `<div class="variant-plates">${plate(base, 'Usual', usual, sizes.before, 'variant-before')}${plate(base, 'My version', mine, sizes.after, 'variant-after')}</div>
    <p id="variant-difference" class="variant-difference ui-number" role="status">${lines.length ? lines.map(line => `<span>${escapeHtml(line)}</span>`).join(' · ') : trHtml('Nothing changed yet')}</p>`;
}

export function renderVariantActions(draft: DishVariantDraft): string {
  const reason = !draft.name.trim() ? 'Give your version a name.' : !draft.picks.length && draft.percent === 100 ? 'Change something first, then save it.' : '';
  const off = reason ? ' disabled aria-describedby="variant-reason"' : '';
  const plateLook = isPlateLook();
  return `${reason ? `<p id="variant-reason" class="variant-note">${trHtml(reason)}</p>` : ''}
    <button type="button" id="variant-save" class="${plateLook ? 'plate-action' : 'ui-primary-button'}" onclick="window.saveDishVariant(false)"${off}>${trHtml('Save to my foods')}</button>
    <button type="button" id="variant-save-log" class="${plateLook ? 'plate-action is-quiet' : 'ui-secondary-button'}" onclick="window.saveDishVariant(true)"${off}>${trHtml('Save and log this meal')}</button>`;
}

function stepper(modifier: DishModifier, base: FoodDefinition, draft: DishVariantDraft): string {
  const { id, labelKey } = modifier;
  const count = draft.picks.find(pick => pick.modifierId === id)?.count ?? 0;
  const limit = modifierLimit(base, plateAmount(base, draft), id);
  if (!limit && !count) return '';
  const label = tr(labelKey);
  return `<li class="variant-step${count ? ' is-on' : ''}" role="group" aria-label="${escapeHtml(label)}">${icon(modifier.icon)}<span class="variant-step-name">${escapeHtml(label)}</span>
    <button type="button" id="variant-less-${id}" onclick="window.changeDishVariant('${id}', -1)" aria-label="${trHtml('One less: {0}', label)}"${count ? '' : ' disabled'}>${icon('remove')}</button>
    <output class="ui-number" aria-live="polite">${count}</output>
    <button type="button" id="variant-more-${id}" onclick="window.changeDishVariant('${id}', 1)" aria-label="${trHtml('One more: {0}', label)}"${count < limit ? '' : ' disabled'}>${icon('add')}</button></li>`;
}

export function renderDishVariantScreen(): string {
  const draft = store.getState().dishVariantDraft;
  const base = draft ? store.getFoodDefinitionById(draft.baseId) : undefined;
  const plateLook = isPlateLook();
  const dish = base ? foodLabel(base, base.name) : '';
  const header = plateLook
    ? renderPlateHead({ title: tr('My version'), note: dish, back: { onclick: 'window.closeDishVariant()', label: 'Back', id: 'variant-back' } })
    : `<header class="nutrition-header sticky top-0"><button id="variant-back" type="button" class="ui-icon-button" onclick="window.closeDishVariant()" aria-label="${trHtml('Back')}">${icon('arrow_back')}</button>
      <div class="nutrition-header-title"><h1>${trHtml('My version')}</h1><p>${escapeHtml(dish)}</p></div></header>`;
  const card = plateLook ? 'plate-pane' : 'nutrition-card';
  const unavailable = DISH_MODIFIERS.some(modifier => base && draft && !modifierLimit(base, plateAmount(base, draft), modifier.id));
  return `<div class="nutrition-screen dish-variant-screen ${plateLook ? 'plate-screen ' : ''}flex flex-col min-h-screen">
    ${header}
    <main class="${plateLook ? 'plate-main' : 'nutrition-main'}">${!draft || !base ? `<p class="variant-note">${trHtml('Selected food was not found.')}</p>` : `
      <section id="variant-result" class="${plateLook ? 'variant-result' : 'variant-result nutrition-card'}" aria-label="${trHtml('Usual plate and my version')}">${renderVariantResult(base, draft)}</section>
      <section class="${card} variant-card">
        <h2 id="variant-steps-title">${trHtml('What do you change?')}</h2>
        <ul class="variant-steps" aria-labelledby="variant-steps-title">${DISH_MODIFIERS.map(modifier => stepper(modifier, base, draft)).join('')}</ul>
        ${unavailable ? `<p class="variant-note">${trHtml('Changes that the numbers of this dish say nothing about are left out.')}</p>` : ''}
        <div class="variant-amount"><label for="variant-percent">${trHtml('How much of the usual plate')}</label><output id="variant-percent-value" for="variant-percent" class="ui-number">${draft.percent}%</output></div>
        <input id="variant-percent" type="range" min="${PERCENT.min}" max="${PERCENT.max}" step="${PERCENT.step}" value="${draft.percent}" aria-valuetext="${draft.percent}%"
          oninput="window.previewDishVariantPercent(this)" onchange="window.setDishVariantPercent(this.value)">
      </section>
      <section class="${card} variant-card">
        <label for="variant-name">${trHtml('Name')}</label>
        <input id="variant-name" type="text" class="ui-field" maxlength="${MAX_VARIANT_NAME}" autocomplete="off" value="${escapeHtml(draft.name)}" oninput="window.setDishVariantName(this.value)">
        <div id="variant-actions" class="variant-actions">${renderVariantActions(draft)}</div>
        <p class="variant-note">${trHtml('The numbers for what you change are estimates. You can edit them in My Foods.')}</p>
      </section>`}
    </main>
  </div>`;
}
