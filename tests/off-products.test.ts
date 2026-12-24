import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { foodFromProduct, productSizes } from '../src/services/thaiFoodService.ts';

interface Fixture { name: string; product: unknown; expected: Record<string, unknown> | null }
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/off-products.json', import.meta.url), 'utf8')) as Fixture[];

/** The part of a food that backend/off_library.py saves as well. tests/test_off_library.py reads the same fixtures. */
function parsed(product: unknown) {
  const food = foodFromProduct(product, '2026-01-01T00:00:00.000Z');
  if (!food) return null;
  const { calories, protein, carbs, fat, fiber, sugar, sodium } = food.nutrition;
  return {
    barcode: food.barcode, name: food.name, brand: food.brand ?? null, unit: food.nutritionBasis?.unit,
    ...productSizes(product as Record<string, unknown>, food.nutritionBasis.unit as 'g' | 'ml'),
    nutrition: { calories, protein, carbs, fat, fiber, sugar, sodium }, imageUrl: food.previewImageUrl ?? null
  };
}

for (const { name, product, expected } of fixtures) {
  test(`Open Food Facts product: ${name}`, () => assert.deepEqual(parsed(product), expected));
}
