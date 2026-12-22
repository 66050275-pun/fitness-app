/** Window bindings for the meal prep screen, its editor and the log sheet. */
import { tr } from '../i18n/index.ts';
import { store } from '../store/appState.ts';
import { renderMealPrepResults, renderMealPrepSummary } from '../components/Modals/MealPrepBatchModal.ts';
import { MAX_BOXES } from '../utils/mealPrep.ts';
import type { MealPrepDraft, MealType } from '../types/index.ts';

type ManualKey = keyof MealPrepDraft['manual'];

declare global {
  interface Window {
    openMealPrepEditor: (batchId?: string) => void;
    cancelMealPrepEditor: () => void;
    saveMealPrepBatch: () => void;
    archiveMealPrep: () => void;
    deleteMealPrep: () => void;
    cookMealPrepAgain: (batchId: string) => void;
    setMealPrepField: (key: 'name' | 'cookedOn', value: string) => void;
    searchMealPrepFood: (query: string) => void;
    pickMealPrepFood: (foodId: string) => void;
    addMealPrepIngredient: () => void;
    removeMealPrepIngredient: (id: string) => void;
    toggleMealPrepManual: () => void;
    setMealPrepManual: (key: ManualKey, value: string) => void;
    addManualMealPrepIngredient: () => void;
    setMealPrepBoxes: (count: number) => void;
    setMealPrepEqual: (equal: boolean) => void;
    setMealPrepShare: (index: number, value: string) => void;
    openMealPrepLog: (batchId: string) => void;
    setMealPrepLogType: (type: MealType) => void;
    closeMealPrepLog: () => void;
    confirmMealPrepLog: () => void;
  }
}

export function mealTypeForTime(now = new Date()): MealType {
  const minutes = now.getHours() * 60 + now.getMinutes();
  if (minutes >= 4 * 60 && minutes < 10 * 60 + 30) return 'breakfast';
  if (minutes >= 10 * 60 + 30 && minutes < 15 * 60) return 'lunch';
  if (minutes >= 17 * 60 && minutes < 21 * 60 + 30) return 'dinner';
  return 'snack';
}

const draft = () => store.getState().mealPrepDraft;
const paint = (id: string, html: string) => { const element = document.getElementById(id); if (element) element.innerHTML = html; };
const paintSummary = () => { const current = draft(); if (current) paint('meal-prep-summary', renderMealPrepSummary(current)); };

function ask(title: string, message: string, confirmLabel: string, onConfirm: () => void) {
  store.openProfileConfirmModal({
    title, message, confirmLabel,
    confirmColorClass: 'bg-rose-600 hover:bg-rose-700 text-white',
    onConfirm: () => { store.closeProfileConfirmModal(); onConfirm(); },
  });
}

export function bindMealPrep(): void {
  window.openMealPrepEditor = batchId => store.openMealPrepEditor(batchId);
  window.cancelMealPrepEditor = () => {
    if (!draft()?.dirty) store.closeMealPrepEditor();
    else ask(tr('Discard changes?'), tr('What you typed for this batch will not be saved.'), tr('Discard'), () => store.closeMealPrepEditor());
  };
  window.saveMealPrepBatch = () => { store.saveMealPrepDraft(); };
  window.archiveMealPrep = () => {
    const id = draft()?.batchId;
    if (!id) return;
    store.closeMealPrepEditor();
    store.archiveMealPrepBatch(id);
  };
  window.deleteMealPrep = () => {
    const id = draft()?.batchId;
    if (!id) return;
    ask(tr('Delete this batch?'), tr('Meals you already logged from it stay in your diary.'), tr('Delete batch'), () => {
      store.closeMealPrepEditor();
      store.deleteMealPrepBatch(id);
    });
  };
  window.cookMealPrepAgain = batchId => { store.cookMealPrepBatchAgain(batchId); };
  window.setMealPrepField = (key, value) => store.updateMealPrepDraft({ [key]: value }, false);
  window.searchMealPrepFood = query => {
    store.updateMealPrepDraft({ query }, false);
    paint('meal-prep-results', renderMealPrepResults(query));
  };
  window.pickMealPrepFood = foodId => {
    const food = store.getFoodDefinitionById(foodId);
    if (food) store.openSetPortion(food);
  };
  window.addMealPrepIngredient = () => { store.addSelectedFoodToMealPrepDraft(); };
  window.removeMealPrepIngredient = id => {
    const current = draft();
    if (current) store.updateMealPrepDraft({ ingredients: current.ingredients.filter(item => item.id !== id) });
  };
  window.toggleMealPrepManual = () => {
    const current = draft();
    if (current) store.updateMealPrepDraft({ manualOpen: !current.manualOpen, dirty: current.dirty });
  };
  window.setMealPrepManual = (key, value) => {
    const current = draft();
    if (current) store.updateMealPrepDraft({ manual: { ...current.manual, [key]: value } }, false);
  };
  window.addManualMealPrepIngredient = () => {
    const current = draft();
    if (!current) return;
    const { name, ...numbers } = current.manual;
    if (!name.trim()) { store.updateMealPrepDraft({ error: 'Give the ingredient a name first.' }); return; }
    const amount = (text: string) => text.trim() && Number.isFinite(Number(text)) && Number(text) >= 0 ? Number(text) : null;
    store.updateMealPrepDraft({
      manual: { name: '', calories: '', protein: '', carbs: '', fat: '' },
      ingredients: [...current.ingredients, {
        id: `ingredient-${crypto.randomUUID()}`, name: name.trim(), amountLabel: '',
        nutrition: { calories: amount(numbers.calories), protein: amount(numbers.protein), carbs: amount(numbers.carbs), fat: amount(numbers.fat) },
      }],
    });
  };
  window.setMealPrepBoxes = count => {
    const current = draft();
    if (!current || current.sharesLocked || count < 1 || count > MAX_BOXES) return;
    store.updateMealPrepDraft({ shares: Array.from({ length: count }, (_, i) => current.shares[i] ?? 1) });
  };
  window.setMealPrepEqual = equalShares => {
    const current = draft();
    if (!current || current.sharesLocked) return;
    store.updateMealPrepDraft({ equalShares, ...(equalShares ? { shares: current.shares.map(() => 1) } : {}) });
  };
  window.setMealPrepShare = (index, value) => {
    const current = draft();
    if (!current || current.sharesLocked) return;
    store.updateMealPrepDraft({ shares: current.shares.map((share, i) => i === index ? (value.trim() ? Number(value) : 0) : share) }, false);
    paintSummary();
  };
  window.openMealPrepLog = batchId => store.openMealPrepLog(batchId, mealTypeForTime());
  window.setMealPrepLogType = type => store.setMealPrepLogMealType(type);
  window.closeMealPrepLog = () => store.closeMealPrepLog();
  window.confirmMealPrepLog = () => {
    const target = store.getState().mealPrepLogTarget;
    if (!target) return;
    store.closeMealPrepLog();
    store.logMealPrepBox(target.batchId, target.boxIndex, target.mealType);
  };
}
