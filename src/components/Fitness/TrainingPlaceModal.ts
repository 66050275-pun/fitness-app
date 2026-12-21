import { tr, trHtml } from '../../i18n/index.ts';
import { store } from '../../store/appState.ts';
import { EQUIPMENT_GROUPS, EQUIPMENT_LABELS, PLACE_KIND_STARTER_EQUIPMENT } from '../../data/exerciseRequirements.ts';
import { MAX_PLACE_NAME_LENGTH, TRAINING_PLACE_KINDS, TRAINING_PLACE_KIND_LABELS } from '../../services/trainingPlaces.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import type { EquipmentId, TrainingPlaceKind } from '../../types/index.ts';

const FORM_ID = 'training-place-form';
const NAME_ID = 'training-place-name';
const KIND_ID = 'training-place-kind';
const ERROR_ID = 'training-place-name-error';

/** Adds a place, or edits the one in `editingTrainingPlaceId`. */
export function renderTrainingPlaceModal(): string {
  const { trainingPlaceEditorOpen, trainingPlaces, editingTrainingPlaceId } = store.getState();
  if (!trainingPlaceEditorOpen) return '';
  const place = trainingPlaces.find(item => item.id === editingTrainingPlaceId);
  const kind: TrainingPlaceKind = place?.kind ?? 'gym';
  const ticked = new Set(place?.equipment ?? PLACE_KIND_STARTER_EQUIPMENT[kind]);

  return `
    <div
      id="training-place-modal-backdrop"
      onclick="if(event.target === this) window.closeTrainingPlaceEditor()"
      class="ui-dialog-layer bg-black/60 backdrop-blur-xs"
      data-dialog-close="window.closeTrainingPlaceEditor()"
      role="dialog"
      aria-modal="true"
      aria-labelledby="training-place-modal-title"
    >
      <form id="${FORM_ID}" novalidate onsubmit="event.preventDefault(); window.saveTrainingPlace()"
        class="ui-dialog-panel fitness-planner-dialog training-place-form bg-surface-container-lowest dark:bg-dark-surface-card border border-outline-variant/30 shadow-modal">
        <div class="ui-dialog-header px-5 py-4 flex items-center justify-between gap-3 border-b border-outline-variant/20">
          <h2 id="training-place-modal-title" class="font-heading font-extrabold text-base text-on-surface dark:text-white leading-tight">${trHtml(place ? 'Edit place' : 'Add a place')}</h2>
          <button type="button" id="training-place-close" onclick="window.closeTrainingPlaceEditor()" aria-label="${trHtml('Close')}" class="ui-icon-button shrink-0">
            <span class="material-symbols-outlined" aria-hidden="true">close</span>
          </button>
        </div>

        <div class="ui-dialog-body px-5 py-4 flex flex-col gap-4">
          <div class="nutrition-field-group">
            <label for="${NAME_ID}">${trHtml('Place name')}</label>
            <input id="${NAME_ID}" type="text" class="ui-field" maxlength="${MAX_PLACE_NAME_LENGTH}" autocomplete="off" value="${escapeHtml(place?.name ?? '')}"
              placeholder="${trHtml('e.g. Home, Office gym')}" aria-describedby="training-place-name-help ${ERROR_ID}" data-dialog-draft />
            <p id="training-place-name-help" class="training-place-help">${trHtml('Only the name you type is saved, never your location.')}</p>
            <p id="${ERROR_ID}" class="nutrition-field-error" role="alert"></p>
          </div>

          <div class="nutrition-field-group">
            <label for="${KIND_ID}">${trHtml('Type of place')}</label>
            <select id="${KIND_ID}" class="ui-field" data-dialog-draft ${place ? '' : 'onchange="window.pickTrainingPlaceKind(this.value)"'}>
              ${TRAINING_PLACE_KINDS.map(id => `<option value="${id}"${id === kind ? ' selected' : ''}>${trHtml(TRAINING_PLACE_KIND_LABELS[id])}</option>`).join('')}
            </select>
          </div>

          <div class="flex flex-col gap-3">
            <div>
              <h3 class="training-place-heading">${trHtml('Equipment you can use there')}</h3>
              <p class="training-place-help">${trHtml('Bodyweight exercises are always included.')}</p>
            </div>
            ${EQUIPMENT_GROUPS.map(group => `<fieldset class="training-place-group">
              <legend>${trHtml(group.label)}</legend>
              <div>${group.items.map(item => `<label class="training-place-option">
                <input type="checkbox" id="training-place-equipment-${item}" name="equipment" value="${item}" data-dialog-draft${ticked.has(item) ? ' checked' : ''} />
                <span>${trHtml(EQUIPMENT_LABELS[item])}${item === 'machine' ? `<small>${trHtml('including the Smith machine')}</small>` : ''}</span>
              </label>`).join('')}</div>
            </fieldset>`).join('')}
          </div>
        </div>

        <div class="ui-dialog-footer training-place-footer px-5 py-3 border-t border-outline-variant/20">
          <button type="button" id="training-place-cancel" class="training-place-secondary" onclick="window.closeTrainingPlaceEditor()">${trHtml('Cancel')}</button>
          <button type="submit" id="training-place-save" class="ui-primary-button">${trHtml('Save')}</button>
          ${place ? `<button type="button" id="training-place-delete" class="training-place-delete" onclick="window.deleteTrainingPlace()">${trHtml('Delete place')}</button>` : ''}
        </div>
      </form>
    </div>
  `;
}

const equipmentBoxes = () => [...document.querySelectorAll<HTMLInputElement>(`#${FORM_ID} input[name="equipment"]`)];

/** What the form says right now. The store cleans it up before saving. */
export function readTrainingPlaceForm(): { name: string; kind: TrainingPlaceKind; equipment: EquipmentId[] } {
  return {
    name: (document.getElementById(NAME_ID) as HTMLInputElement).value,
    kind: (document.getElementById(KIND_ID) as HTMLSelectElement).value as TrainingPlaceKind,
    equipment: equipmentBoxes().filter(box => box.checked).map(box => box.value as EquipmentId),
  };
}

/** Ticks what such a place usually has. Only a starting point: every box can still be changed. */
export function tickStarterEquipment(kind: TrainingPlaceKind): void {
  const starter = new Set<string>(PLACE_KIND_STARTER_EQUIPMENT[kind]);
  for (const box of equipmentBoxes()) box.checked = starter.has(box.value);
}

export function showTrainingPlaceNameError(): void {
  const name = document.getElementById(NAME_ID);
  const error = document.getElementById(ERROR_ID);
  if (error) error.textContent = tr('Give this place a name first.');
  name?.setAttribute('aria-invalid', 'true');
  name?.focus();
}
