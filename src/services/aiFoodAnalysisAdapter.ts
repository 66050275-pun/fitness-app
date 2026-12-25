import type { CookingFatAnalysis, FoodAnalysisResult, FoodPhotoViews, FoodLibraryMatch, FoodRecognitionChoices, MicronutrientProfile, MissingNutrients, NutrientUnit, NutrientValue, ScannedFood } from '../types/index.ts';
import nutrientCatalog from '../data/foodAnalysisNutrients.json' with { type: 'json' };
import { getNutrientReference } from '../data/nutrientReferenceValues.ts';
import { calculateDailyValuePercent } from '../utils/nutrientCalculations.ts';

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid food analysis response.');
  return value as Record<string, unknown>;
}

function optionalProvenance(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > 100) throw new Error('Invalid food analysis response.');
  return value.trim();
}

/** Opaque session token on a food-library result. */
export const FOOD_LIBRARY_TOKEN = /^[A-Za-z0-9_-]{1,80}$/;
const FOOD_LIBRARY_PROVIDER = 'NutriAI food library';

/** The token only feeds "Not this dish", so an unusable one is dropped and the meal is kept. */
function normalizeCacheMatch(value: unknown): FoodLibraryMatch | undefined {
  const token = value && typeof value === 'object' ? (value as Record<string, unknown>).token : undefined;
  return typeof token === 'string' && FOOD_LIBRARY_TOKEN.test(token) ? { token } : undefined;
}

/** The token only feeds the button for the missing nutrients, so an unusable field is dropped and the meal is kept. */
function normalizeMissingNutrients(value: unknown): MissingNutrients | undefined {
  const { token, batches } = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return typeof token === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(token)
    && typeof batches === 'number' && Number.isInteger(batches) && batches >= 1 && batches <= 6 ? { token, batches } : undefined;
}

/** What the server adds to the warnings of such a result: MISSING_NUTRIENTS_WARNING in backend/food_scan_pipeline.py. */
const MISSING_NUTRIENTS_WARNINGS: readonly string[] = [
  'Some detailed nutrient batches could not be analyzed. Unavailable values remain unknown; review the meal totals before saving.',
  'วิเคราะห์สารอาหารรองบางชุดไม่สำเร็จ ค่าที่ไม่มีข้อมูลยังไม่ทราบค่า โปรดตรวจสอบยอดอาหารก่อนบันทึก'];

export function isLibraryMeal(food: Pick<ScannedFood, 'cacheMatch' | 'analysisProvider'>): boolean {
  return !!food.cacheMatch || food.analysisProvider === FOOD_LIBRARY_PROVIDER;
}

/** Validate the alternative-identity envelope before displaying any provider-controlled text. */
export function normalizeFoodRecognitionChoices(value: unknown): FoodRecognitionChoices | null {
  const raw = record(value);
  if (raw.kind !== 'food_choices') return null;
  if (typeof raw.selectionToken !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(raw.selectionToken)
    || typeof raw.question !== 'string' || raw.question.length > 300
    || !Array.isArray(raw.candidates) || !raw.candidates.length || raw.candidates.length > 3)
    throw new Error('Invalid food analysis response.');
  const ids = new Set<string>();
  const candidates = raw.candidates.map(value => {
    const candidate = record(value);
    if (typeof candidate.id !== 'string' || !/^option-[1-3]$/.test(candidate.id) || ids.has(candidate.id)
      || typeof candidate.name !== 'string' || !candidate.name.trim() || candidate.name.length > 200
      || typeof candidate.description !== 'string' || !candidate.description.trim() || candidate.description.length > 300
      || typeof candidate.reason !== 'string' || candidate.reason.length > 200)
      throw new Error('Invalid food analysis response.');
    ids.add(candidate.id);
    return { id: candidate.id, name: candidate.name.trim(), description: candidate.description.trim(),
      reason: candidate.reason.trim(), confidence: analysisNumber(candidate.confidence, 1) };
  });
  return { kind: 'food_choices', selectionToken: raw.selectionToken, question: raw.question.trim(), candidates,
    ...(raw.source === 'library' ? { source: 'library' as const } : {}) };
}

export function analysisNumber(value: unknown, maximum = 2000): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > maximum)
    throw new Error('Invalid food analysis response.');
  return value;
}

export function analysisTextList(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) throw new Error('Invalid food analysis response.');
  return value.slice(0, 30).map(item => (item as string).trim().slice(0, 400)).filter(Boolean);
}

export function normalizeCookingFat(value: unknown, totalFat: number | null): CookingFatAnalysis | null {
  if (value === undefined || value === null) return null;
  const raw = record(value);
  const estimatedGrams = analysisNumber(raw.estimatedGrams);
  const rangeMinGrams = analysisNumber(raw.rangeMinGrams);
  const rangeMaxGrams = analysisNumber(raw.rangeMaxGrams);
  if (estimatedGrams !== null && (totalFat === null || estimatedGrams > totalFat)) throw new Error('Invalid food analysis response.');
  if (rangeMinGrams !== null && rangeMaxGrams !== null && rangeMinGrams > rangeMaxGrams) throw new Error('Invalid food analysis response.');
  if (estimatedGrams !== null && ((rangeMinGrams !== null && estimatedGrams < rangeMinGrams)
    || (rangeMaxGrams !== null && estimatedGrams > rangeMaxGrams))) throw new Error('Invalid food analysis response.');
  return { estimatedGrams, rangeMinGrams, rangeMaxGrams, confidence: analysisNumber(raw.confidence, 1),
    sources: analysisTextList(raw.sources), assumptions: analysisTextList(raw.assumptions) };
}

function normalizeMicronutrients(value: unknown): MicronutrientProfile | undefined {
  const raw = value === null || value === undefined ? {} : record(value);
  const units: readonly NutrientUnit[] = ['mg', 'mcg', 'g', 'IU', 'mg_NE', 'mcg_DFE', 'mcg_RAE', 'mg_alpha_TE'];
  const nutrients = (category: keyof typeof nutrientCatalog): NutrientValue[] => {
    const list = raw[category] ?? [];
    if (!Array.isArray(list) || list.length > 100) throw new Error('Invalid food analysis response.');
    const supplied = new Map<string, NutrientValue>();
    const definitions = nutrientCatalog[category];
    for (const item of list) {
      const nutrient = record(item);
      if (typeof nutrient.key !== 'string' || typeof nutrient.name !== 'string' || !units.includes(nutrient.unit as NutrientUnit))
        throw new Error('Invalid food analysis response.');
      const config = getNutrientReference(nutrient.key);
      const definition = definitions.find(entry => entry.key === config?.key);
      if (!definition || supplied.has(definition.key)) throw new Error('Invalid food analysis response.');
      const unit = definition.unit as NutrientUnit;
      const massFactors: Partial<Record<NutrientUnit, number>> = { g: 1_000_000, mg: 1000, mcg: 1 };
      let amount = analysisNumber(nutrient.amount, 1_000_000);
      if (nutrient.unit !== unit) {
        const from = massFactors[nutrient.unit as NutrientUnit], to = massFactors[unit];
        if (!from || !to) throw new Error('Invalid food analysis response.');
        if (amount !== null) amount = analysisNumber(amount * from / to, 1_000_000);
      }
      const confidence = analysisNumber(nutrient.confidence, 1);
      if (nutrient.note !== undefined && nutrient.note !== null && (typeof nutrient.note !== 'string' || nutrient.note.length > 300))
        throw new Error('Invalid food analysis response.');
      supplied.set(definition.key, { key: definition.key, name: definition.name, unit, amount,
        dailyValuePercent: calculateDailyValuePercent(amount, unit, definition.key),
        source: 'ai_estimate', confidence: amount === null ? null : confidence,
        note: typeof nutrient.note === 'string' ? nutrient.note.trim() : undefined });
    }
    return definitions.map(definition => supplied.get(definition.key) ?? {
      key: definition.key, name: definition.name, unit: definition.unit as NutrientUnit,
      amount: null, dailyValuePercent: null, confidence: null, source: 'ai_estimate'
    });
  };
  return { vitamins: nutrients('vitamins'), minerals: nutrients('minerals'), otherNutrients: nutrients('otherNutrients') };
}

export function normalizePhotoViews(value: unknown): { views?: FoodPhotoViews } {
  return value === 'top' || value === 'top_side' ? { views: value } : {};
}

/** The answer of the run for the missing nutrients: all 40 rows, and how many batches are still missing. */
export function normalizeCompletedNutrients(value: unknown): { micronutrients: MicronutrientProfile; missing: number } {
  const raw = record(value);
  if (raw.kind !== 'nutrients_completed' || typeof raw.missing !== 'number' || !Number.isInteger(raw.missing) || raw.missing < 0 || raw.missing > 6)
    throw new Error('Invalid food analysis response.');
  return { micronutrients: normalizeMicronutrients(record(raw.micronutrients))!, missing: raw.missing };
}

/** Takes over the nutrients and nothing else. The run is used up, and once nothing is missing, so is the warning about it. */
export function withCompletedNutrients(food: ScannedFood, { micronutrients, missing }: ReturnType<typeof normalizeCompletedNutrients>): ScannedFood {
  return { ...food, micronutrients, missingNutrients: undefined,
    warnings: missing ? food.warnings : food.warnings.filter(warning => !MISSING_NUTRIENTS_WARNINGS.includes(warning)) };
}

/** Validates untrusted backend JSON. Missing nutrients remain unknown, including confidence. */
export function normalizeFoodAnalysisResult(value: unknown): FoodAnalysisResult {
  const raw = record(value);
  if (typeof raw.foodName !== 'string' || !raw.foodName.trim() || typeof raw.servingDescription !== 'string' || !raw.servingDescription.trim())
    throw new Error('Invalid food analysis response.');
  const fat = analysisNumber(raw.fat);
  const cacheMatch = normalizeCacheMatch(raw.cacheMatch);
  const missingNutrients = normalizeMissingNutrients(raw.missingNutrients);
  return { foodName: raw.foodName.trim().slice(0, 200), servingDescription: raw.servingDescription.trim().slice(0, 300),
    servingWeightGrams: analysisNumber(raw.servingWeightGrams, 10_000), calories: analysisNumber(raw.calories, 20_000),
    protein: analysisNumber(raw.protein), carbs: analysisNumber(raw.carbs), fat,
    ingredients: analysisTextList(raw.ingredients), overallConfidence: analysisNumber(raw.overallConfidence, 1),
    cookingFat: normalizeCookingFat(raw.cookingFat, fat), warnings: analysisTextList(raw.warnings),
    micronutrients: normalizeMicronutrients(raw.micronutrients), analysisProvider: optionalProvenance(raw.analysisProvider),
    analysisModel: optionalProvenance(raw.analysisModel), ...normalizePhotoViews(raw.views), ...(cacheMatch ? { cacheMatch } : {}),
    ...(missingNutrients ? { missingNutrients } : {}) };
}

/** Pure conversion only. The transport is supplied later by the trusted backend integration. */
export function adaptFoodAnalysisResultToScannedFood(response: unknown, scanId: string = crypto.randomUUID()): ScannedFood {
  const result = normalizeFoodAnalysisResult(response);
  return { scanId, source: 'ai_estimate', analyzedAt: new Date().toISOString(), name: result.foodName,
    subtitle: result.servingDescription, servingWeightGrams: result.servingWeightGrams ?? null,
    calories: result.calories, protein: result.protein, carbs: result.carbs, fat: result.fat,
    confidence: result.overallConfidence ?? null, glycemicIndex: null, ingredients: result.ingredients,
    suggestedMealType: 'lunch', cookingFat: result.cookingFat ?? null, warnings: result.warnings ?? [],
    micronutrients: result.micronutrients, analysisProvider: result.analysisProvider, analysisModel: result.analysisModel,
    ...normalizePhotoViews(result.views), ...(result.cacheMatch ? { cacheMatch: result.cacheMatch } : {}),
    ...(result.missingNutrients ? { missingNutrients: result.missingNutrients } : {}) };
}
