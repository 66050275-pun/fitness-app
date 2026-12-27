import { trHtml } from '../../i18n/index.ts';

/** Opens "Type how you ate" from Food Search and from More in Quick Add. */
export const renderTypeMealEntry = (id: string): string =>
  `<button type="button" id="${id}" class="type-meal-entry" onclick="window.openTypeMeal()"><span class="material-symbols-outlined" aria-hidden="true">notes</span><span><b>${trHtml('Type the whole meal')}</b><small>${trHtml('The whole meal in one sentence')}</small></span><span class="material-symbols-outlined" aria-hidden="true">chevron_right</span></button>`;
