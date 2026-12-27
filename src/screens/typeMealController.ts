/** Window bindings for "Type how you ate". The field that is being typed in is never drawn again. */
import { renderFoodPicker } from '../components/Food/FoodPicker.ts';
import { isVaultUnlocked } from '../services/privateStorage.ts';
import { store } from '../store/appState.ts';
import type { FoodUnit, MealType } from '../types/index.ts';
import { renderTypeMealChips, renderTypeMealFoot, renderTypeMealList, renderTypeMealNumbers, renderTypeMealTotal, typeMealView } from './TypeMealScreen.ts';

declare global {
  interface Window {
    typeTypeMeal: (text: string) => void;
    readTypeMeal: () => void;
    setTypeMealAmount: (key: string, quantity: number, unit: FoodUnit) => void;
    typeTypeMealAmount: (key: string, value: string, unit: FoodUnit) => void;
    changeTypeMealRow: (key: string) => void;
    searchTypeMealFood: (query: string) => void;
    pickTypeMealFood: (foodId: string, key?: string) => void;
    removeTypeMealRow: (key: string) => void;
    handOverTypeMealRow: (key: string, screen: 'foodSearch' | 'quickLog') => void;
    setTypeMealWhen: (patch: { mealType?: MealType; date?: string }) => void;
    saveTypeMeal: () => void;
  }
}

const PAUSE_MS = 300;
const TOAST_MS = 5000;
const DOUBLE_TAP_MS = 400;
const painted = new WeakMap<Element, string>();
/** Leaves an area alone when nothing changed, so that a screen reader says it once. */
function paint(id: string, html: string): void {
  const area = document.getElementById(id);
  if (!area || painted.get(area) === html) return;
  painted.set(area, html);
  area.innerHTML = html;
}

export function bindTypeMeal(): void {
  let pause: ReturnType<typeof setTimeout> | undefined;
  let toast: ReturnType<typeof setTimeout> | undefined;
  const isOpen = () => isVaultUnlocked() && store.getState().currentScreen === 'typeMeal';
  const read = () => {
    clearTimeout(pause);
    if (!isOpen()) return;
    store.readTypeMeal();
    paint('type-meal-list', renderTypeMealList());
    paint('type-meal-foot', renderTypeMealFoot());
  };
  window.typeTypeMeal = text => { store.setTypeMealText(text); clearTimeout(pause); pause = setTimeout(read, PAUSE_MS); };
  window.readTypeMeal = read;
  window.setTypeMealAmount = (key, quantity, unit) => store.chooseTypeMeal(key, { amount: { quantity, unit } });
  window.typeTypeMealAmount = (key, value, unit) => {
    const quantity = Number(value);
    store.chooseTypeMeal(key, { amount: value.trim() && Number.isFinite(quantity) && quantity > 0 ? { quantity, unit } : null }, false);
    const index = typeMealView()?.rows.findIndex(item => item.row.key === key) ?? -1;
    const row = typeMealView()?.rows[index];
    if (!row) return;
    paint(`type-meal-numbers-${index}`, renderTypeMealNumbers(row));
    paint(`type-meal-chips-${index}`, renderTypeMealChips(row, index));
    paint('type-meal-total', renderTypeMealTotal());
  };
  window.changeTypeMealRow = key => store.editTypeMealRow(store.getState().typeMealDraft?.editing?.key === key ? null : key);
  window.searchTypeMealFood = query => { store.searchTypeMealFood(query); paint('type-meal-results', renderFoodPicker(query, 'typeMeal')); };
  window.pickTypeMealFood = (foodId, key = store.getState().typeMealDraft?.editing?.key) => {
    if (!key) return;
    store.chooseTypeMeal(key, { foodId });
  };
  window.removeTypeMealRow = key => {
    store.removeTypeMealRow(key);
    // The button that was pressed is gone.
    (document.getElementById('type-meal-list')?.querySelector('button') ?? document.getElementById('type-meal-text'))?.focus({ preventScroll: true });
  };
  window.handOverTypeMealRow = (key, screen) => store.handOverTypeMealRow(key, screen);
  window.setTypeMealWhen = patch => { if (patch.date !== '') store.setTypeMealWhen(patch); };
  window.saveTypeMeal = () => {
    if (!isOpen()) return;
    clearTimeout(pause);
    const result = store.saveTypeMeal();
    if (!result || result.failed !== null) return;
    // The diary has its add button where Save all was: the second tap of a double tap must not open it.
    const swallow = (event: MouseEvent) => { event.preventDefault(); event.stopPropagation(); };
    document.addEventListener('click', swallow, true);
    setTimeout(() => document.removeEventListener('click', swallow, true), DOUBLE_TAP_MS);
    clearTimeout(toast);
    toast = setTimeout(() => {
      // The vault may have been locked in the meantime.
      try { if (store.getState().sharedTableToast?.typed) store.showSharedTableToast(null); } catch { /* Nothing left to hide. */ }
    }, TOAST_MS);
  };
}
