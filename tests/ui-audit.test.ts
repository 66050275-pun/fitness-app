import assert from 'node:assert/strict';
import test from 'node:test';
import './support/app-modules.ts';
import messages from '../src/i18n/messages.json' with { type: 'json' };
import { setLanguage } from '../src/i18n/index.ts';
import { foodLabel, portionLabel } from '../src/i18n/foodLabels.ts';
import { BUILT_IN_FOOD_DEFINITIONS } from '../src/data/foodDefinitions.ts';
import { NUTRIENT_REFERENCE_DICTIONARY } from '../src/data/nutrientReferenceValues.ts';
import { evaluateNutrientStatus } from '../src/utils/nutrientCalculations.ts';

const reference = (key: string) => Object.values(NUTRIENT_REFERENCE_DICTIONARY).find(item => item.key === key)!;

test('the advice on a nutrient names its unit in the language of the app, apart from the number', () => {
  const advice = (key: string, amount: number) => evaluateNutrientStatus(amount, reference(key).defaultUnit, reference(key)).guidance;
  setLanguage('th');
  assert.match(advice('sodium', 9000), /2300 มก\./);
  assert.match(advice('sodium', 2200), /2300 มก\./);
  assert.match(advice('vitamin_b9', 500), /400 ไมโครกรัม DFE/);
  setLanguage('en');
  assert.match(advice('sodium', 9000), /reference of 2300 mg\./);
  assert.match(advice('vitamin_b9', 500), /\(400 µg DFE\)/);
});

test('no nutrient shows the name its unit has in the code', () => {
  for (const { key, defaultUnit } of Object.values(NUTRIENT_REFERENCE_DICTIONARY)) {
    const text = (messages as Record<string, { en: string; th: string }>)[defaultUnit];
    assert.ok(text, `${key}: ${defaultUnit}`);
    assert.doesNotMatch(text.en + text.th, /_/, key);
  }
});

test('the maker of the app’s own foods is written in Thai', () => {
  setLanguage('th');
  const own = BUILT_IN_FOOD_DEFINITIONS.filter(food => food.brand?.startsWith('NutriAI ') || food.brand === 'Whole Grains');
  assert.ok(own.length >= 3);
  for (const food of own) assert.match(foodLabel(food, food.brand!), /[ก-๙]/, food.brand);
  setLanguage('en');
  assert.equal(foodLabel(own[0]!, own[0]!.brand!), own[0]!.brand);
});

test('the portion of an older meal is written in Thai, with the maker of the food in it', () => {
  const portion = { foodId: 'food-rolled-oats', quantity: 1, unit: 'serving', baseAmount: 1, baseUnit: 'serving', servingDescription: 'NutriAI Whole Grains • 50 g (1/2 cup dry)' } as const;
  setLanguage('th');
  assert.doesNotMatch(portionLabel(portion, true), /Whole Grains|cup/);
  assert.equal(portionLabel(portion), portion.servingDescription);
  setLanguage('en');
  assert.equal(portionLabel(portion, true), portion.servingDescription);
});
