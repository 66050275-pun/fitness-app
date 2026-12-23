import { trHtml } from '../../i18n/index.ts';

/** Simple mode folds the analysis away here. Opening it does not change the setting. */
export function renderAnalysisDetails(content: string): string {
  return `<details class="analysis-details"><summary>${trHtml('See analysis details')}<span class="material-symbols-outlined" aria-hidden="true">expand_more</span></summary>
    <div>${content}</div></details>`;
}
