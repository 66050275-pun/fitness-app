/** Window bindings for the shared dishes screen, its sheet and its toast. */
import { tr } from '../i18n/index.ts';
import { store } from '../store/appState.ts';
import { searchFormFood } from './foodPickerController.ts';
import { renderSharedSummary, shareLineText } from './SharedTableScreen.ts';
import { pickPlateDish } from '../components/Plate/plateShared.ts';
import { getTodayKey, mealTypeForTime } from '../utils/dateUtils.ts';
import { cleanShareChoice } from '../services/sharedTableDraft.ts';
import { previewPlateShare } from '../ui/plateMotion.ts';
import { shareFraction, myShare } from '../utils/sharedTable.ts';
import type { MealType, ShareChoice, SharedDishSheet } from '../types/index.ts';

declare global {
  interface Window {
    openSharedTableToday: () => void;
    startSharedTableOver: () => void;
    setSharedPeople: (people: number) => void;
    setSharedMealType: (type: MealType) => void;
    setSharedDate: (date: string) => void;
    setSharedDishChoice: (id: string, key: string) => void;
    previewSharedPercent: (id: string, value: string) => void;
    setSharedPercent: (id: string, value: string) => void;
    removeSharedDish: (id: string) => void;
    openSharedDishSheet: (id?: string) => void;
    closeSharedDishSheet: () => void;
    searchSharedFood: (query: string) => void;
    pickSharedFood: (foodId: string) => void;
    addSharedTableFood: () => void;
    setSharedManual: (key: keyof SharedDishSheet['manual'], value: string) => void;
    saveSharedDish: () => void;
    logSharedTable: () => void;
    pickPlateDish: (id: string) => void;
    openSharedDiary: (date: string) => void;
  }
}

const TOAST_MS = 8000;
const paint = (id: string, html: string) => { const element = document.getElementById(id); if (element) element.innerHTML = html; };
const table = () => store.getState().sharedTableDraft;

export function bindSharedTable(): void {
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  window.openSharedTableToday = () => store.openSharedTable(getTodayKey());
  window.startSharedTableOver = () => {
    store.openProfileConfirmModal({
      title: tr('Start over?'),
      message: tr('The dishes on this table will be removed. Meals already in your diary stay.'),
      confirmLabel: tr('Start over'),
      confirmColorClass: 'bg-rose-600 hover:bg-rose-700 text-white',
      onConfirm: () => { store.closeProfileConfirmModal(); store.startSharedTable(mealTypeForTime()); },
    });
  };
  window.setSharedPeople = people => store.updateSharedTable({ people });
  window.setSharedMealType = mealType => store.updateSharedTable({ mealType });
  window.setSharedDate = date => store.updateSharedTable({ date });
  window.setSharedDishChoice = (id, key) => {
    const current = table();
    const dish = current?.dishes.find(item => item.id === id);
    if (!current || !dish) return;
    const fractions = { quarter: 0.25, third: 0.3333, half: 0.5, whole: 1 } as const;
    let choice: ShareChoice;
    if (key === 'percent') {
      // The slider starts from the share already chosen.
      const share = shareFraction(dish.choice, current.people);
      choice = cleanShareChoice({ kind: 'percent', value: share > 0 ? share * 100 : 50 });
    } else if (key === 'equal' || key === 'none') choice = { kind: key };
    else choice = cleanShareChoice({ kind: 'fraction', value: fractions[key as keyof typeof fractions] });
    store.updateSharedDish(id, { choice });
  };
  window.previewSharedPercent = (id, value) => {
    const current = table();
    const dish = current?.dishes.find(item => item.id === id);
    if (!current || !dish) return;
    const next = { ...dish, choice: cleanShareChoice({ kind: 'percent', value: Number(value) }) };
    paint(`shared-readout-${id}`, `${Number(value)}%`);
    const line = document.getElementById(`shared-share-${id}`);
    if (line) line.textContent = shareLineText(next, current.people);
    const plate = document.getElementById(`shared-plate-${id}`);
    if (plate) previewPlateShare(plate, shareFraction(next.choice, current.people), myShare(next, current.people).calories);
    paint('shared-summary', renderSharedSummary({ ...current, dishes: current.dishes.map(item => item.id === id ? next : item) }));
  };
  window.setSharedPercent = (id, value) => { store.updateSharedDish(id, { choice: { kind: 'percent', value: Number(value) } }); };
  window.removeSharedDish = id => store.removeSharedDish(id);
  window.openSharedDishSheet = id => store.openSharedDishSheet(id);
  window.closeSharedDishSheet = () => store.closeSharedDishSheet();
  window.searchSharedFood = query => {
    store.updateSharedDishSheet({ query });
    searchFormFood(query);
  };
  window.pickSharedFood = foodId => {
    const food = store.getFoodDefinitionById(foodId);
    if (food) store.openSetPortion(food);
  };
  window.addSharedTableFood = () => { store.addSelectedFoodToSharedTable(); };
  window.setSharedManual = (key, value) => {
    const sheet = store.getState().sharedDishSheet;
    if (sheet) store.updateSharedDishSheet({ manual: { ...sheet.manual, [key]: value } });
  };
  window.saveSharedDish = () => { store.saveManualSharedDish(); };
  window.logSharedTable = () => {
    const current = table();
    if (!current) return;
    const count = store.logSharedTable();
    if (!count) return;
    store.setScreen('dashboard');
    store.showSharedTableToast({ count, mealType: current.mealType, date: current.date });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      // The vault may have been locked in the meantime.
      try { store.showSharedTableToast(null); } catch { /* Nothing left to hide. */ }
    }, TOAST_MS);
  };
  window.pickPlateDish = id => { pickPlateDish(id); store.updateSharedTable({}); };
  window.openSharedDiary = date => { store.selectDate(date); store.setScreen('diary'); };
}
