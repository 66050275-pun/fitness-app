/** Window bindings for "My version" and its buttons in the food lists. */
import { findDishModifier, type DishModifierId } from '../data/dishModifiers.ts';
import { store } from '../store/appState.ts';
import { renderVariantActions, renderVariantResult } from './DishVariantScreen.ts';

declare global {
  interface Window {
    openDishVariant: (foodId: string) => void;
    closeDishVariant: () => void;
    changeDishVariant: (id: DishModifierId, by: number) => void;
    previewDishVariantPercent: (slider: HTMLInputElement) => void;
    setDishVariantPercent: (value: string) => void;
    setDishVariantName: (name: string) => void;
    saveDishVariant: (thenLog: boolean) => void;
    logDishVariant: (foodId: string) => void;
  }
}

const paint = (id: string, html: string) => { const element = document.getElementById(id); if (element && element.innerHTML !== html) element.innerHTML = html; };

export function bindDishVariant(): void {
  const draft = () => store.getState().dishVariantDraft;
  /** The parts that follow the slider and the name, without drawing the control that is in use again. */
  const paintResult = () => {
    const current = draft();
    const base = current && store.getFoodDefinitionById(current.baseId);
    if (!current || !base) return;
    paint('variant-result', renderVariantResult(base, current));
    paint('variant-actions', renderVariantActions(current));
  };
  window.openDishVariant = foodId => { store.openDishVariant(foodId); };
  window.closeDishVariant = () => store.closeDishVariant();
  window.changeDishVariant = (id, by) => {
    const current = draft();
    const modifier = findDishModifier(id);
    if (!current || !modifier) return;
    const count = Math.max(0, (current.picks.find(pick => pick.modifierId === id)?.count ?? 0) + by);
    // More rice takes the place of less rice, and the other way round.
    const others = current.picks.filter(pick => pick.modifierId !== id && pick.modifierId !== modifier.opposite);
    store.updateDishVariant({ picks: count ? [...others, { modifierId: id, count }] : others });
  };
  window.previewDishVariantPercent = slider => {
    store.updateDishVariant({ percent: Number(slider.value) }, false);
    slider.setAttribute('aria-valuetext', `${slider.value}%`);
    paint('variant-percent-value', `${slider.value}%`);
    paintResult();
  };
  window.setDishVariantPercent = value => store.updateDishVariant({ percent: Number(value) });
  window.setDishVariantName = name => {
    store.updateDishVariant({ name }, false);
    const current = draft();
    if (current) paint('variant-actions', renderVariantActions(current));
  };
  window.saveDishVariant = thenLog => { store.saveFoodVariant(thenLog); };
  window.logDishVariant = foodId => { store.logFoodVariant(foodId); };
}
