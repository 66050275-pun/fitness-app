/** Window bindings for "Same as before". */
import { store } from '../store/appState.ts';
import type { MealType } from '../types/index.ts';

declare global {
  interface Window {
    openRepeatMeal: (mealType: MealType, date: string, openKey?: string) => void;
    closeRepeatMeal: () => void;
    toggleRepeatSet: (key: string) => void;
    toggleRepeatItem: (id: string) => void;
    setRepeatMealType: (mealType: MealType) => void;
    saveRepeatMeal: () => void;
    hideRepeatChip: (mealType: MealType) => void;
  }
}

export function bindRepeatMeal(): void {
  window.openRepeatMeal = (mealType, date, openKey) => store.openRepeatSheet(mealType, date, openKey);
  window.closeRepeatMeal = () => store.closeRepeatSheet();
  window.toggleRepeatSet = key => store.toggleRepeatSet(key);
  window.toggleRepeatItem = id => store.toggleRepeatItem(id);
  window.setRepeatMealType = mealType => store.setRepeatMealType(mealType);
  window.saveRepeatMeal = () => { store.saveRepeatMeal(); };
  window.hideRepeatChip = mealType => store.hideRepeatChip(mealType);
}
