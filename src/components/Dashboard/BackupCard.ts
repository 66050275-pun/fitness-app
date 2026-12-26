import { trHtml } from '../../i18n/index.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { isPlateLook } from '../../utils/look.ts';
import type { AppState } from '../../types/index.ts';
import { backupStatusLabel, getBackupStatus, getLastBackupTimestamp } from '../../services/backupStatus.ts';

/** An informational status, never a blocking prompt. The link opens the existing export options. */
export function renderBackupCard(state: AppState): string {
  const last = getLastBackupTimestamp();
  const status = getBackupStatus(state, last);
  if (!status.visible) return '';
  return `<section id="dashboard-backup" class="${isPlateLook() ? 'plate-pane' : 'dashboard-card'} dashboard-backup" aria-labelledby="dashboard-backup-title">
    <span class="material-symbols-outlined" aria-hidden="true">backup</span>
    <div>
      <h2 id="dashboard-backup-title">${trHtml('Local data backup')}</h2>
      <p>${escapeHtml(backupStatusLabel(last))}</p>
      ${status.due ? `<p>${trHtml('It’s a good time to back up your records.')} ${trHtml('Your records stay on this device. Keep an encrypted backup somewhere safe.')}</p>` : ''}
      <button id="dashboard-backup-open" type="button" class="dashboard-text-action ui-text-button" onclick="window.navigateApp('profile');window.openProfileSubpage('data_privacy')">${trHtml('Back up data')}<span class="material-symbols-outlined" aria-hidden="true">chevron_right</span></button>
    </div>
  </section>`;
}
