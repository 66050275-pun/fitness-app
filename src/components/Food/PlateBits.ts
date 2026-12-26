import type { FoodDefinition, MealPrepBatch, SharedDish } from '../../types/index.ts';
import type { FillSuggestion } from '../../utils/fillMyDay.ts';
import { store } from '../../store/appState.ts';
import { shareFraction } from '../../utils/sharedTable.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { renderFoodThumbnail, renderPhotoImage } from './FoodThumbnail.ts';
import { renderPlateDish } from './PlateDish.ts';

/** Small plates of the plate look. All of them are decoration: the numbers they show are always written beside them. */

/** Within 15% still counts as close to the target, as it does in Insights, so a few calories do not turn a plate red. */
const OVER_MARGIN = 1.15;

/** Food on a plate where the plate is `target` and the food's area is `value`. A full plate means the target is reached. */
export function renderFillDisc(value: number, target: number, isToday = false): string {
  const ratio = target > 0 && Number.isFinite(value) ? Math.max(0, value) / target : 0;
  const size = Math.round(Math.min(1, Math.sqrt(ratio)) * 100);
  return `<span class="fill-disc${ratio > OVER_MARGIN ? ' is-over' : isToday ? ' is-today' : ''}" aria-hidden="true"><i style="width:${size}%"></i></span>`;
}

export function foodPlate(food: FoodDefinition | undefined, icon: string): string {
  if (food && !food.photoId && food.previewImageUrl) return `<span class="plate-dish is-plain">${renderFoodThumbnail(food, true)}</span>`;
  return renderPlateDish({ photoId: food?.photoId, foodId: food?.id, icon: food?.icon || icon });
}

/** The glass plate is what is left today; the food covers its part of that. */
export function renderFillPlate(item: FillSuggestion, left: number): string {
  const size = left > 0 ? Math.min(100, Math.max(34, Math.sqrt((item.nutrition.calories ?? 0) / left) * 100)) : 100;
  return `<span class="fill-plate" aria-hidden="true"><span class="plate-glass"></span><span class="fill-plate-food" style="width:${size.toFixed(0)}%">${renderSuggestionDish(item)}</span></span>`;
}

/** The rest of the dish is under a pale leaf and the user's part is in colour. `--share` moves with the percent slider. */
export function renderSharePlate(dish: SharedDish, people: number): string {
  const food = dish.foodId ? store.getFoodDefinitionById(dish.foodId) : undefined;
  const plate = dish.photoId ? renderPlateDish({ photoId: dish.photoId, icon: 'restaurant' }) : foodPlate(food, 'restaurant');
  const fraction = shareFraction(dish.choice, people);
  return `<span class="share-plate${fraction === 0 || fraction === 1 ? ' is-unsliced' : ''}" id="shared-plate-${escapeHtml(dish.id)}" style="--share:${(fraction * 100).toFixed(1)}%" aria-hidden="true">${plate}<i class="share-rest"></i></span>`;
}

/** A batch has a picture when it is one known food; a mixed dish shows a plain plate instead of one of its ingredients. */
export const batchFoodId = (batch: Pick<MealPrepBatch, 'ingredients'>): string | undefined =>
  batch.ingredients.length === 1 ? batch.ingredients[0]!.foodId : undefined;

/** One glass box per portion. An eaten box is empty. */
export function renderPrepBoxes(batch: MealPrepBatch): string {
  const inside = batch.photoId ? renderPhotoImage(batch.photoId, 'kitchen') : renderPlateDish({ foodId: batchFoodId(batch), icon: 'restaurant' });
  return `<div class="prep-boxes" aria-hidden="true">${batch.loggedMealIds.map(id =>
    `<span class="prep-box${id === null ? '' : ' is-eaten'}">${id === null ? inside : ''}</span>`).join('')}</div>`;
}

/** The picture of a food that fits today: the food itself, or what is in the box. */
export function renderSuggestionDish(item: FillSuggestion): string {
  const batch = item.source === 'meal_prep' ? store.getState().mealPrepBatches.find(entry => entry.id === item.batchId) : undefined;
  if (batch?.photoId) return renderPlateDish({ photoId: batch.photoId, icon: 'kitchen' });
  const foodId = batch ? batchFoodId(batch) : item.foodId;
  return foodPlate(foodId ? store.getFoodDefinitionById(foodId) : undefined, 'kitchen');
}
