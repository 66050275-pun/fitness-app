import type { FoodDefinition, MealPrepBatch, SharedDish } from '../../types/index.ts';
import { store } from '../../store/appState.ts';
import { shareFraction } from '../../utils/sharedTable.ts';
import { renderFoodThumbnail, renderPhotoImage } from './FoodThumbnail.ts';
import { renderPlateDish } from './PlateDish.ts';

/** Small plates of the plate look. All of them are decoration: the numbers they show are always written beside them. */

/** A day this much over its target still counts as on target, so a few calories do not turn a plate red. */
const OVER_MARGIN = 1.05;

/** Food on a plate where the plate is `target` and the food's area is `value`. A full plate means the target is reached. */
export function renderFillDisc(value: number, target: number): string {
  const ratio = target > 0 && Number.isFinite(value) ? Math.max(0, value) / target : 0;
  const size = Math.round(Math.min(1, Math.sqrt(ratio)) * 100);
  return `<span class="fill-disc${ratio > OVER_MARGIN ? ' is-over' : ''}" aria-hidden="true"><i style="width:${size}%"></i></span>`;
}

/** Diameter in px of a meal's picture in a list, so a larger meal is a larger plate. */
export function mealPlateSize(calories: number | null): number {
  return Math.round(Math.min(84, Math.max(48, 3.2 * Math.sqrt(Math.max(0, calories ?? 0)))));
}

function foodPlate(food: FoodDefinition | undefined, icon: string): string {
  if (food && !food.photoId && food.previewImageUrl) return `<span class="plate-dish is-plain">${renderFoodThumbnail(food, true)}</span>`;
  return renderPlateDish({ photoId: food?.photoId, foodId: food?.id, icon: food?.icon || icon });
}

/** The glass plate is what is left today; the food covers its part of that. */
export function renderFillPlate(food: FoodDefinition | undefined, photoId: string | undefined, calories: number, left: number): string {
  const size = left > 0 ? Math.min(100, Math.max(34, Math.sqrt(calories / left) * 100)) : 100;
  return `<span class="fill-plate" aria-hidden="true"><span class="plate-glass"></span><span class="fill-plate-food" style="width:${size.toFixed(0)}%">${
    photoId ? renderPlateDish({ photoId, icon: 'kitchen' }) : foodPlate(food, 'kitchen')}</span></span>`;
}

/** The whole dish is pale and the user's part is in colour. `--share` moves with the percent slider. */
export function renderSharePlate(dish: SharedDish, people: number): string {
  const food = dish.foodId ? store.getFoodDefinitionById(dish.foodId) : undefined;
  const plate = dish.photoId ? renderPlateDish({ photoId: dish.photoId, icon: 'restaurant' }) : foodPlate(food, 'restaurant');
  return `<span class="share-plate" id="shared-plate-${dish.id.replace(/[^\w-]/g, '')}" style="--share:${(shareFraction(dish.choice, people) * 100).toFixed(1)}%" aria-hidden="true">
    <span class="share-rest">${plate}</span><span class="share-mine">${plate}</span></span>`;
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
