/** Window bindings for the Home row and the "Fill my day" sheet. Nothing is logged here without a confirm step. */
import { store } from '../store/appState.ts';
import { getTodayKey, mealTypeForTime } from '../utils/dateUtils.ts';

declare global {
  interface Window {
    openFillMyDay: () => void;
    closeFillMyDay: () => void;
    dismissFillMyDay: (dateKey: string) => void;
    logFillSuggestion: (key: string) => void;
    toggleFillMyDaySuggestions: () => void;
  }
}

export function bindFillMyDay(): void {
  window.openFillMyDay = () => store.setFillMyDayOpen(true);
  window.closeFillMyDay = () => store.setFillMyDayOpen(false);
  window.dismissFillMyDay = dateKey => store.dismissFillMyDay(dateKey);
  window.toggleFillMyDaySuggestions = () => {
    store.updateUserPreferences({ fillMyDaySuggestions: !store.getState().userPreferences.fillMyDaySuggestions });
  };
  window.logFillSuggestion = key => {
    const item = store.getFillSuggestions().find(entry => entry.key === key);
    store.setFillMyDayOpen(false);
    if (!item) return;
    if (item.batchId) window.openMealPrepLog(item.batchId);
    else if (item.foodId) {
      window.openSetPortion(item.foodId, { quantity: item.quantity, unit: item.unit }, mealTypeForTime(), getTodayKey());
    }
  };
}
