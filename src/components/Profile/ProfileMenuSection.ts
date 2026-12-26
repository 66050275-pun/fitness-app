import { escapeHtml } from '../../utils/sanitize.ts';
import { isPlateLook } from '../../utils/look.ts';
/**
 * Profile Menu Section Component
 * 
 * Renders a grouped menu card section with a clear uppercase heading.
 */

export interface ProfileMenuSectionOptions {
  id?: string;
  title?: string;
  rowsHtml: string;
  description?: string;
}

export function renderProfileMenuSection(options: ProfileMenuSectionOptions): string {
  const { id, title, rowsHtml, description } = options;
  if (isPlateLook()) return `<section ${id ? `id="${escapeHtml(id)}"` : ''} class="plate-group">${title ? `<h2>${escapeHtml(title)}</h2>` : ''}
    <div class="plate-pane plate-menu">${rowsHtml}</div></section>`;

  return `
    <section ${id ? `id="${escapeHtml(id)}"` : ''} class="profile-menu-section flex flex-col gap-2">
      <!-- Section Heading. A single row says enough by itself. -->
      ${title ? `<div class="px-1 flex flex-col">
        <h2 class="font-heading text-[11px] font-extrabold uppercase tracking-wider text-ui-muted">
          ${escapeHtml(title)}
        </h2>
        ${description ? `
          <p class="text-xs text-ui-muted mt-0.5">
            ${escapeHtml(description)}
          </p>
        ` : ''}
      </div>` : ''}

      <!-- Grouped Menu Card -->
      <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl border border-outline-variant/30 divide-y divide-outline-variant/20 overflow-hidden shadow-ambient">
        ${rowsHtml}
      </div>
    </section>
  `;
}
