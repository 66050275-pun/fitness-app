import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './support/app-modules.ts';
const { renderPlateTable } = await import('../src/components/Dashboard/PlateTable.ts');
const { renderPlateHydration } = await import('../src/components/Plate/plateHome.ts');
const { renderSetDiscs, renderWeightDial } = await import('../src/components/Plate/platePages.ts');
import { setLanguage } from '../src/i18n/index.ts';
import { applyLook } from '../src/utils/look.ts';
import { plateHaptic } from '../src/ui/plateHaptics.ts';

test('plate motion follows the layout and every selector is scoped to the plate look', () => {
  const read = (file: string) => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');
  const main = read('main.ts');
  assert.ok(main.indexOf("import './ui/plateMotion.css'") > main.indexOf("import './ui/plateLayout.css'"));
  const css = read('ui/plateMotion.css').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, rule] of css.matchAll(/([^{}]+)\{/g)) {
    if (!/^(@|from$|to$|[\d.]+%$)/.test(rule!.trim())) assert.match(rule!, /^\s*\[data-look="plate"\]/);
  }
  assert.match(css, /prefers-reduced-motion: no-preference/);
  assert.match(css, /:not\(\.reduce-motion\)/);
});

test('dish previews escape user text and distinguish unknown nutrients from zero', () => {
  const energy = { consumed: 300, target: 2000, remaining: 1700, burned: 0, missingCalories: 0, refeedCalories: 0, refeedCarbs: 0 };
  const meal = { id: 'm"1', name: 'Soup "><img onerror=1> & rice', date: '2026-12-25', time: '12:00',
    mealType: 'lunch' as const, category: 'other', icon: 'restaurant', calories: 300, fat: 0, protein: 11, carbs: 24,
    nutritionSnapshot: { calories: 300, protein: 15, carbs: null, fat: 0, fiber: null, sodium: null, sugar: null } };
  setLanguage('en');
  const html = renderPlateTable(energy, [meal]);
  assert.match(html, /data-peek-title="Soup &quot;&gt;&lt;img onerror=1&gt; &amp; rice"/);
  assert.doesNotMatch(html, /<img onerror/);
  assert.match(html, /data-dish-id="m&quot;1"/);
  assert.match(html, /data-kcal="1700"/);
  assert.match(html, /data-peek-macros="Protein 15 g · Fat 0 g"/);
  setLanguage('th');
  try { assert.match(renderPlateTable(energy, [meal]), /data-peek-macros="โปรตีน 15 ก\. · ไขมัน 0 ก\."/); }
  finally { setLanguage('en'); }
});

test('water fill stays within the pill for missing, invalid and exceeded targets', () => {
  for (const [glasses, target, expected] of [[3, 0, 0], [1, NaN, 0], [2, 2000, 25], [30, 2000, 100], [-1, 500, 0]]) {
    assert.ok(renderPlateHydration('2026-12-25', glasses, target, true, false).includes(`--water-fill:${expected}%`));
  }
});

test('the needle is outside the moving scale and weights identify the visible loads', () => {
  assert.match(renderWeightDial(65, 'kg', 'Weight'), /<g class="weight-dial-scale">.*<text.*<\/g><path class="weight-needle"/);
  assert.deepEqual([...renderSetDiscs(62.5, 8, true).matchAll(/data-plate-load="([\d.]+)"/g)].map(m => m[1]), ['20', '1.25']);
});

test('plate vibration respects the look, both motion settings and haptic preference', () => {
  const calls: unknown[] = [];
  let app = false, system = false;
  const globals = ['window', 'document', 'navigator'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  try {
    Object.defineProperties(globalThis, {
      window: { configurable: true, value: { matchMedia: () => ({ matches: system }) } },
      document: { configurable: true, value: { documentElement: { classList: { contains: () => app } } } },
      navigator: { configurable: true, value: { vibrate: (pattern: unknown) => calls.push(pattern) } },
    });
    applyLook('classic');
    plateHaptic('commit', true);
    applyLook('plate');
    plateHaptic('selection', false);
    app = true; plateHaptic('selection', true);
    app = false; system = true; plateHaptic('plateClink', true);
    assert.deepEqual(calls, []);
    system = false;
    plateHaptic('selection', true); plateHaptic('commit', true); plateHaptic('plateClink', true);
    assert.deepEqual(calls, [8, 14, [10, 24, 14]]);
  } finally {
    for (const [key, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    applyLook(null);
  }
});
