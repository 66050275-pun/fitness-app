import { trHtml } from '../../i18n/index.ts';
import { activeTrainingPlace } from '../../services/trainingPlaces.ts';
import { escapeHtml, htmlJsArg } from '../../utils/sanitize.ts';
import type { AppState } from '../../types/index.ts';

/** Where the user trains, at the top of Fitness. Until a place is saved, this is one line inviting them to add one. */
export function renderTrainingPlaceBar(state: Pick<AppState, 'trainingPlaces' | 'activeTrainingPlaceId'>): string {
  if (!state.trainingPlaces.length) return `
    <button type="button" id="training-place-add" class="training-place-invite" onclick="window.openTrainingPlaceEditor()">
      <span class="material-symbols-outlined" aria-hidden="true">add_location_alt</span>
      <span>${trHtml('Add where you train to see exercises you can do there')}</span>
    </button>`;
  const active = activeTrainingPlace(state);
  const chips = state.trainingPlaces.map((place, index) => {
    const on = place.id === active?.id;
    // Tapping the pressed chip lets go of it, so the user can always get the plain Fitness tab back.
    return `<button type="button" id="training-place-chip-${index}" class="training-place-chip ui-chip" aria-pressed="${on}" aria-label="${trHtml('Training at: {0}', place.name)}"
      onclick="window.selectTrainingPlace(${on ? 'null' : htmlJsArg(place.id)})">${escapeHtml(place.name)}</button>`;
  }).join('');
  return `
    <div class="training-place-bar" role="group" aria-label="${trHtml('Training places')}">
      <span class="training-place-label"><span class="material-symbols-outlined" aria-hidden="true">location_on</span>${trHtml('Training at')}</span>
      ${chips}
      <button type="button" id="training-place-add" class="training-place-chip ui-chip training-place-icon" aria-label="${trHtml('Add a place')}" onclick="window.openTrainingPlaceEditor()">
        <span class="material-symbols-outlined" aria-hidden="true">add</span></button>
      ${active ? `<button type="button" id="training-place-edit" class="training-place-chip ui-chip training-place-icon" aria-label="${trHtml('Edit place: {0}', active.name)}"
        onclick="window.openTrainingPlaceEditor(${htmlJsArg(active.id)})"><span class="material-symbols-outlined" aria-hidden="true">edit</span></button>` : ''}
    </div>`;
}
