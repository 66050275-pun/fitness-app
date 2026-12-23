import { tr } from '../i18n/index.ts';
import { FOOD_RECOGNISER_DOWNLOAD_MB } from '../services/foodEmbedding.ts';
import type { FoodAnalysisProgress } from '../types/index.ts';

export function normalizeFoodScanProgress(value: unknown): FoodAnalysisProgress | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const p = value as Record<string, unknown>;
  const stages: readonly string[] = ['preparing', 'downloading', 'fingerprint', 'matching', 'meal', 'nutrients', 'combining', 'complete'];
  if (typeof p.percent !== 'number' || !Number.isInteger(p.percent) || p.percent < 0 || p.percent > 100
    || typeof p.stage !== 'string' || !stages.includes(p.stage)
    || typeof p.totalBatches !== 'number' || !Number.isInteger(p.totalBatches) || p.totalBatches < 1 || p.totalBatches > 20
    || typeof p.completedBatches !== 'number' || !Number.isInteger(p.completedBatches) || p.completedBatches < 0 || p.completedBatches > p.totalBatches) return null;
  const downloaded = p.downloadPercent;
  const showsDownload = p.stage === 'downloading' && typeof downloaded === 'number'
    && Number.isInteger(downloaded) && downloaded >= 0 && downloaded <= 100;
  return { percent: p.percent, stage: p.stage as FoodAnalysisProgress['stage'],
    completedBatches: p.completedBatches, totalBatches: p.totalBatches, ...(showsDownload ? { downloadPercent: downloaded } : {}) };
}

function simpleProgressLabel(progress: FoodAnalysisProgress): string {
  switch (progress.stage) {
    case 'preparing': case 'fingerprint': case 'matching': return tr('Preparing photo');
    // Slow the first time, so people should see that it moves and that it happens once.
    case 'downloading': return progress.downloadPercent === undefined ? tr('Downloading once') : tr('Downloading once ({0}%)', progress.downloadPercent);
    case 'meal': case 'nutrients': return tr('Analyzing your food');
    case 'combining': case 'complete': return tr('Almost done');
  }
}

/** The percentage is a completed-workflow milestone, not a clock or an upload-byte estimate. */
export function foodScanProgressLabel(progress: FoodAnalysisProgress, detailed = true): string {
  if (!detailed) return simpleProgressLabel(progress);
  switch (progress.stage) {
    case 'preparing': return tr('Preparing photo locally…');
    case 'downloading': return tr('Downloading the dish recogniser ({0} MB, one time)', FOOD_RECOGNISER_DOWNLOAD_MB)
      + (progress.downloadPercent === undefined ? '' : ` · ${progress.downloadPercent}%`);
    case 'fingerprint': return tr('Reading the dish on this phone…');
    case 'matching': return tr('Checking the NutriAI food library…');
    case 'meal': return tr('Identifying the meal and primary nutrition…');
    case 'nutrients': return tr('Nutrient batches processed: {0} of {1}.', progress.completedBatches, progress.totalBatches);
    case 'combining': return tr('Combining and checking results…');
    case 'complete': return tr('Analysis ready for review.');
  }
}
