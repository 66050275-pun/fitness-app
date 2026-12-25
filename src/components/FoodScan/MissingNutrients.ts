import { trHtml } from '../../i18n/index.ts';
import type { FoodScanItem } from '../../types/index.ts';

/** On the review of an AI result that came without some nutrients: the button for the one free run that asks for them. */
export function renderMissingNutrients(item: FoodScanItem | undefined): string {
  if (!item?.result?.missingNutrients && !item?.nutrientsError) return '';
  const running = !!item.completingNutrients;
  return `<section class="phasic-tool-card flex flex-col gap-3" aria-labelledby="scan-missing-title">
    <h2 id="scan-missing-title" tabindex="-1" class="font-heading font-bold text-base">${trHtml('Some nutrients are missing')}</h2>
    ${item.result?.missingNutrients ? `<button type="button" id="scan-complete-nutrients" class="ui-secondary-button" onclick="window.scanCompleteNutrients()" ${running ? 'disabled' : ''}>${trHtml(running ? 'Analyzing the missing part…' : 'Analyze the missing part (free, once)')}</button>` : ''}
    ${item.nutrientsError ? `<p class="phasic-tool-error text-sm" role="alert">${trHtml(item.nutrientsError)}</p>` : ''}
  </section>`;
}
