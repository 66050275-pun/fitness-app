import type { FoodDefinition, FoodPortionOption, NutritionValues } from '../types/index.ts';
import { THAI_SINGLE_DISH_CATALOG } from '../data/thaiFoodCatalog.ts';
import { safeOpenFoodFactsImageUrl } from '../utils/openFoodFactsImage.ts';

const OFF_ORIGIN = 'https://world.openfoodfacts.org';
const SEARCH_TIMEOUT_MS = 12_000;
const PRODUCT_FIELDS = [
  'code', 'product_name', 'product_name_en', 'product_name_th', 'brands',
  'nutriments', 'nutrition_data_per', 'product_quantity_unit',
  'serving_quantity_unit', 'countries_tags', 'image_front_small_url', 'image_small_url',
  'quantity', 'product_quantity', 'serving_size', 'serving_quantity'
].join(',');

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonObject : null;
}

function plainText(value: unknown, maximumLength = 200): string {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maximumLength)
    : '';
}

function nutrient(value: unknown, maximum: number): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= maximum ? parsed : null;
}

function nutritionFromProduct(nutriments: JsonObject): NutritionValues {
  let calories = nutrient(nutriments['energy-kcal_100g'], 1_000);
  if (calories === null) {
    // OFF's normalized energy_100g is kJ, regardless of the original label unit.
    const kilojoules = nutrient(nutriments['energy-kj_100g'], 4_184)
      ?? nutrient(nutriments.energy_100g, 4_184);
    if (kilojoules !== null) calories = Math.round((kilojoules / 4.184) * 10) / 10;
  }
  const sodiumGrams = nutrient(nutriments.sodium_100g, 100);
  return {
    calories,
    protein: nutrient(nutriments.proteins_100g, 100),
    carbs: nutrient(nutriments.carbohydrates_100g, 100),
    fat: nutrient(nutriments.fat_100g, 100),
    fiber: nutrient(nutriments.fiber_100g, 100),
    sugar: nutrient(nutriments.sugars_100g, 100),
    sodium: sodiumGrams === null ? null : Math.round(sodiumGrams * 1_000 * 100) / 100,
    calorieSource: 'database'
  };
}

function productBasisUnit(product: JsonObject): 'g' | 'ml' {
  const declaredBasis = plainText(product.nutrition_data_per).toLowerCase().replace(/\s/g, '');
  if (declaredBasis === '100ml') return 'ml';
  if (declaredBasis === '100g') return 'g';
  // A recorded nutrition basis takes priority over the package's units. If
  // absent, use recorded units without guessing from a product name/category.
  const quantityUnit = plainText(product.product_quantity_unit).toLowerCase();
  if (quantityUnit === 'g' || quantityUnit === 'kg') return 'g';
  if (quantityUnit === 'ml' || quantityUnit === 'l') return 'ml';
  const servingUnit = plainText(product.serving_quantity_unit).toLowerCase();
  return servingUnit === 'ml' || servingUnit === 'l' ? 'ml' : 'g';
}

/** Written units, by the unit they are counted in. */
const WRITTEN_UNITS: Readonly<Record<string, readonly ['g' | 'ml', number]>> = {
  g: ['g', 1], gram: ['g', 1], grams: ['g', 1], กรัม: ['g', 1], kg: ['g', 1000], กก: ['g', 1000],
  ml: ['ml', 1], มล: ['ml', 1], l: ['ml', 1000], ลิตร: ['ml', 1000]
};
const WRITTEN = `(${Object.keys(WRITTEN_UNITS).sort((a, b) => b.length - a.length).join('|')})(?![a-zก-๙])`;
const AMOUNT = '([0-9]+(?:[.,][0-9]+)?)';
/** "4 x 90 g" and "90 g x 4": what somebody opens is one of them. */
const MULTIPACK = [new RegExp(`(?:^|[^0-9.,])[0-9]+ ?[x×*] ?${AMOUNT} ?${WRITTEN}`), new RegExp(`${AMOUNT} ?${WRITTEN} ?[x×*] ?[0-9]`)];
/** "1 bottle (350 ml)" is the whole package and "0.5 bag (30 g)" half of it. A cup is a measure, so it is not one of these. */
const PACKAGE_SERVING = /(?:^|[ ,(])([0-9]+(?:\.[0-9]+)?)(?:\/([0-9]+))? ?(?:bottle|can|bag|box|pack|package|packet|carton|container|sachet|pouch|tray|bowl|piece|bar|bun|roll|ขวด|กระป๋อง|ถุง|กล่อง|ซอง|ห่อ|ถ้วย|แพ็ค|แพ็ก|ชิ้น)(?![a-z])/;

/** Records with one gram or less mostly mean something else: "1,000 ml" is read as 1 ml. */
function size(value: unknown): number | null {
  const amount = nutrient(value, 100_000);
  return amount !== null && amount > 1 ? amount : null;
}

const WRITTEN_SIZE = new RegExp(`${AMOUNT} ?${WRITTEN}`, 'g');

/** The unit of a stored amount. Some records have none and only say "25 g" in words. */
function sizeUnit(declared: unknown, amount: number | null, text: string): string {
  const unit = plainText(declared).toLowerCase();
  if (unit || amount === null) return unit;
  for (const [, written, name] of text.matchAll(WRITTEN_SIZE)) {
    const [base, factor] = WRITTEN_UNITS[name!]!;
    if (Number(written!.replace(',', '.')) * factor === amount) return base;
  }
  return '';
}

/** One serving, and what one package holds, in the unit of the nutrition. Null when unknown or measured in the other unit:
 * without a density, 200 ml says nothing about grams. */
export function productSizes(product: JsonObject, unit: 'g' | 'ml'): { packageSize: number | null; servingSize: number | null } {
  const servingText = plainText(product.serving_size).toLowerCase();
  const serving = size(product.serving_quantity);
  const servingSize = sizeUnit(product.serving_quantity_unit, serving, servingText) === unit ? serving : null;
  const text = plainText(product.quantity).toLowerCase();
  const multipack = MULTIPACK[0]!.exec(text) ?? MULTIPACK[1]!.exec(text);
  let amount = size(product.product_quantity);
  let measured = sizeUnit(product.product_quantity_unit, amount, text);
  if (multipack) {
    const [base, factor] = WRITTEN_UNITS[multipack[2]!]!;
    amount = Number(multipack[1]!.replace(',', '.')) * factor || null;
    measured = base;
  }
  if (amount !== null) {
    // 245 ml on the package and a serving of 245 g: whoever entered it meant the same can.
    return { packageSize: measured === unit || amount === servingSize ? amount : null, servingSize };
  }
  const written = PACKAGE_SERVING.exec(servingText);
  const share = written ? Number(written[1]) / Number(written[2] ?? 1) : 0;
  if (!servingSize || !(share >= 0.05 && share <= 1)) return { packageSize: null, servingSize };
  return { packageSize: share === 1 ? servingSize : Math.round(servingSize / share), servingSize };
}

/** More than this, and people share it or put it away: a big bag, a loaf of bread, oil by its calories, fish sauce by its salt.
 * Tried on 8,669 Thai products: 4,899 become one piece, and nearly all sauces, flours and coffee powders do not. */
const WHOLE_LIMITS = { size: 650, calories: 700, sodium: 3_000, servings: 5 };

/** Most packaged food from a shop is eaten in one go, so one piece comes first. For the rest it is one serving. */
function offPortions(unit: 'g' | 'ml', { calories, sodium }: NutritionValues, packageSize: number | null, servingSize: number | null): FoodPortionOption[] {
  const option = (id: string, name: FoodPortionOption['unit'], quantity: number, amount: number): FoodPortionOption => ({
    id, label: name === unit ? `${quantity} ${unit}` : `${quantity} ${name} (${amount} ${unit})`, unit: name,
    dimension: name === unit ? unit === 'ml' ? 'volume' : 'mass' : name === 'serving' ? 'serving' : 'count',
    quantity, equivalentBaseAmount: amount, equivalentBaseUnit: unit
  });
  // Sizes turned over from ounces have a long tail: 623.6895 ml.
  const [whole, some] = [packageSize, servingSize].map(value => value && Math.round(value * 10) / 10 || null);
  const piece = whole ? [option('piece', 'piece', 1, whole)] : [];
  const serving = some && some !== whole ? [option('serving', 'serving', 1, some)] : [];
  const hundred = option(`100${unit}`, unit, 100, 100);
  const inPackage = (value: number | null | undefined) => (value ?? 0) * (whole ?? 0) / 100;
  const isWhole = !!whole && whole <= WHOLE_LIMITS.size && inPackage(calories) <= WHOLE_LIMITS.calories
    && inPackage(sodium) <= WHOLE_LIMITS.sodium
    // A serving that is larger than its package: one of the two is wrong, or it is one of several small packs.
    && (!some || (whole / some <= WHOLE_LIMITS.servings && some <= whole * 1.5));
  return isWhole ? [...piece, ...serving, hundred] : serving.length ? [...serving, ...piece, hundred] : [hundred, ...piece];
}

interface OffProduct {
  barcode: string;
  name: string;
  aliases: string[];
  brand: string;
  unit: 'g' | 'ml';
  nutrition: NutritionValues;
  previewImageUrl?: string;
  packageSize: number | null;
  servingSize: number | null;
}

// GTIN formats only: never create random IDs for unidentified records.
const isBarcode = (value: string): boolean => /^(?:\d{8}|\d{12,14})$/.test(value);

function offFood({ barcode, name, aliases, brand, unit, nutrition, previewImageUrl, packageSize, servingSize }: OffProduct, retrievedAt: string): FoodDefinition {
  const searchAliases = [...new Set(aliases.filter(alias => alias && alias !== name))];
  return {
    id: `off_${barcode}`,
    name,
    ...(searchAliases.length ? { searchAliases } : {}),
    ...(brand ? { brand } : {}),
    ...(previewImageUrl ? { previewImageUrl } : {}),
    barcode,
    category: 'Packaged Foods',
    source: 'database',
    calorieSource: 'database',
    dataProvenance: {
      provider: 'open_food_facts',
      url: `${OFF_ORIGIN}/product/${barcode}`,
      license: 'ODbL-1.0',
      retrievedAt
    },
    nutritionBasis: { amount: 100, unit },
    nutrition,
    portionOptions: offPortions(unit, nutrition, packageSize, servingSize),
    icon: unit === 'ml' ? 'water_drop' : 'nutrition',
    createdAt: retrievedAt,
    updatedAt: retrievedAt
  };
}

/** backend/off_library.py has the same parser. tests/fixtures/off-products.json holds both to the same results. */
export function foodFromProduct(raw: unknown, retrievedAt: string): FoodDefinition | null {
  const product = asObject(raw);
  if (!product) return null;
  const barcode = plainText(product.code);
  if (!isBarcode(barcode)) return null;
  if (!Array.isArray(product.countries_tags) || !product.countries_tags.includes('en:thailand')) return null;
  const name = plainText(product.product_name_en)
    || plainText(product.product_name)
    || plainText(product.product_name_th);
  if (!name) return null;
  const unit = productBasisUnit(product);
  return offFood({
    barcode, name,
    aliases: [plainText(product.product_name), plainText(product.product_name_th), plainText(product.product_name_en)],
    brand: plainText(product.brands, 160),
    unit, ...productSizes(product, unit),
    nutrition: nutritionFromProduct(asObject(product.nutriments) ?? {}),
    previewImageUrl: safeOpenFoodFactsImageUrl(product.image_front_small_url, barcode)
      ?? safeOpenFoodFactsImageUrl(product.image_small_url, barcode)
  }, retrievedAt);
}

/** A product from our server's copy (backend/off_search.py). Only known fields in range are taken. */
export function foodFromCopy(raw: unknown): FoodDefinition | null {
  const product = asObject(raw);
  const barcode = plainText(product?.barcode);
  const name = plainText(product?.name);
  const unit = asObject(product?.nutritionBasis)?.unit;
  const values = asObject(product?.nutrition);
  const retrievedAt = asObject(product?.dataProvenance)?.retrievedAt;
  if (!product || !values || !isBarcode(barcode) || !name || (unit !== 'g' && unit !== 'ml')
    || typeof retrievedAt !== 'string' || Number.isNaN(Date.parse(retrievedAt))) return null;
  return offFood({
    barcode, name, unit, packageSize: size(product.packageSize), servingSize: size(product.servingSize),
    aliases: Array.isArray(product.searchAliases) ? product.searchAliases.slice(0, 3).map(alias => plainText(alias)) : [],
    brand: plainText(product.brand, 160),
    nutrition: {
      calories: nutrient(values.calories, 1_000), protein: nutrient(values.protein, 100), carbs: nutrient(values.carbs, 100),
      fat: nutrient(values.fat, 100), fiber: nutrient(values.fiber, 100), sugar: nutrient(values.sugar, 100),
      sodium: nutrient(values.sodium, 100_000), calorieSource: 'database'
    },
    previewImageUrl: safeOpenFoodFactsImageUrl(product.previewImageUrl, barcode)
  }, new Date(retrievedAt).toISOString());
}

/**
 * Offline seeding and explicitly requested public product searches.
 * This service does not write IndexedDB, localStorage, or user profile data.
 * Saved remote foods must go through the app's existing encrypted vault.
 */
export class ThaiFoodService {
  public static async seedThaiFoods(
    saveFoodItem: (food: FoodDefinition) => Promise<void>,
    existingFoodIds: Set<string>
  ): Promise<number> {
    let importedCount = 0;
    for (const food of THAI_SINGLE_DISH_CATALOG) {
      if (existingFoodIds.has(food.id)) continue;
      await saveFoodItem(structuredClone(food));
      // Update only after successful persistence, making repeated calls with
      // the same ID set idempotent without marking failed writes as imported.
      existingFoodIds.add(food.id);
      importedCount += 1;
    }
    return importedCount;
  }

  public static async searchOpenFoodFactsThailand(
    query: string,
    signal?: AbortSignal
  ): Promise<FoodDefinition[]> {
    if (signal?.aborted) throw new DOMException('Search cancelled', 'AbortError');
    const search = query.trim().slice(0, 120);
    if (!search) return [];
    const url = new URL('/cgi/search.pl', OFF_ORIGIN);
    url.search = new URLSearchParams({
      search_terms: search,
      search_simple: '1',
      action: 'process',
      json: '1',
      // Fetch extra candidates because incomplete or duplicate records are
      // discarded below; the user still sees a small, manageable result list.
      page_size: '30',
      tagtype_0: 'countries',
      tag_contains_0: 'contains',
      tag_0: 'thailand',
      fields: PRODUCT_FIELDS
    }).toString();

    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(cancel, SEARCH_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) throw new Error(`Open Food Facts search failed (${response.status})`);
      const data = asObject(await response.json());
      if (!data || !Array.isArray(data.products)) throw new Error('Invalid Open Food Facts response');
      const retrievedAt = new Date().toISOString();
      const result: FoodDefinition[] = [];
      const seen = new Set<string>();
      for (const product of data.products.slice(0, 30)) {
        const food = foodFromProduct(product, retrievedAt);
        if (food && !seen.has(food.id)) {
          result.push(food);
          seen.add(food.id);
          if (result.length >= 15) break;
        }
      }
      return result;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
    }
  }
}
