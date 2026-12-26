/** Keeps the search results of New batch and Add a dish up to date, without drawing the field that is being typed in again. */
import { pickerResultsId, renderFoodPicker } from '../components/Food/FoodPicker.ts';
import { store } from '../store/appState.ts';

declare global { interface Window { searchPickerOnline: () => void } }

function paint(): void {
  const open = store.openFoodForm();
  const area = open && document.getElementById(pickerResultsId(open.form));
  if (!open || !area) return;
  const html = renderFoodPicker(open.query, open.form);
  if (area.innerHTML === html) return;
  const focused = area.contains(document.activeElement) ? document.activeElement!.id : '';
  area.innerHTML = html;
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
}

/** After every letter. The text is in the form already. */
export function searchFormFood(query: string): void {
  store.foodPicker.update(query);
  paint();
}

export function bindFoodPicker(): void {
  window.searchPickerOnline = () => {
    const open = store.openFoodForm();
    if (open && store.foodPicker.online.status !== 'loading') void store.foodPicker.searchOnline(open.query);
  };
}
export const paintFoodPicker = paint;
