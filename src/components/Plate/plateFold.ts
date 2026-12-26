import { trHtml } from '../../i18n/index.ts';
import { isPlateLook } from '../../utils/look.ts';
import { icon } from './plateParts.ts';

/**
 * An explanation nobody needs at first sight. The plate look puts it behind one line that says what is in there;
 * the classic look shows it as it is. `note` is markup of the app, already escaped. Warnings that must be read stay outside.
 */
export function foldNote(note: string, label = 'How this works'): string {
  return isPlateLook() ? renderFold(note, label) : note;
}

export function renderFold(note: string, label: string, ...values: unknown[]): string {
  return `<details class="plate-fold"><summary>${icon('info')}<span>${trHtml(label, ...values)}</span>${icon('expand_more')}</summary><div>${note}</div></details>`;
}
