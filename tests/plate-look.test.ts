import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { layoutTable, TABLE_MAX_HEIGHT, TABLE_WIDTH } from '../src/utils/plateTable.ts';

test('no two plates cover each other and none leaves the table, on 1,000 made-up days', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let day = 0; day < 1000; day += 1) {
    const dishes = Array.from({ length: Math.floor(random() * 7) }, (_, i) => ({ id: `m${i}`, kcal: random() < 0.07 ? null : Math.round(20 + random() * 1100) }));
    const left = random() < 0.15 ? -random() * 400 : Math.round(random() * 2600);
    const table = layoutTable(dishes, left);
    const label = `day ${day}: ${dishes.map(dish => dish.kcal)} left ${left}`;
    assert.ok(table.height <= TABLE_MAX_HEIGHT, label);
    assert.equal(table.plate === null, left <= 0, label);
    table.dishes.forEach((a, i) => {
      assert.ok(a.x - a.d / 2 >= -0.5 && a.x + a.d / 2 <= TABLE_WIDTH + 0.5 && a.y - a.d / 2 >= -0.5 && a.y + a.d / 2 <= table.height + 0.5, label);
      for (const b of table.dishes.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= (a.d + b.d) / 2 - 3.1, label);
    });
  }
});

test('the same day always gives the same table, and more calories left give a larger empty plate', () => {
  const dishes = [{ id: 'a', kcal: 260 }, { id: 'b', kcal: 620 }, { id: 'c', kcal: 150 }];
  assert.deepEqual(layoutTable(dishes, 1070), layoutTable(dishes, 1070));
  assert.ok(layoutTable(dishes, 1070).plate!.d > layoutTable(dishes, 400).plate!.d);
  assert.ok(layoutTable(dishes, 1070).dishes[1]!.d > layoutTable(dishes, 1070).dishes[0]!.d);
});

test('an unknown look falls back to the default, and each look keeps its own markup', async () => {
  const { DEFAULT_LOOK, applyLook, getLook, normalizeLook } = await import('../src/utils/look.ts');
  assert.equal(normalizeLook('classic'), 'classic');
  assert.equal(normalizeLook('<img>'), null);
  applyLook(null);
  assert.equal(getLook(), DEFAULT_LOOK);
  applyLook('classic');
  assert.equal(getLook(), 'classic');
  applyLook(null);
});

test('the plate style sheets come last, and only style the plate look', () => {
  const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
  const main = read('main.ts');
  const order = ['liquidGlass', 'plate', 'plateFood'].map(name => main.indexOf(`import './ui/${name}.css'`));
  assert.ok(order.every((at, i) => at > (order[i - 1] ?? 0)));
  // Every selector asks for the plate look, or for a class that only plate components write.
  const own = /plate|scan-|fill-disc|diary-day-number|add-wheel|share-|prep-box|day-plates|weight-dial|weight-needle|set-disc|welcome-table|settings-look|checkin-fullness/;
  for (const file of ['plate', 'plateFood']) {
    const css = read(`ui/${file}.css`).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selector] of css.matchAll(/([^{}]+)\{/g)) if (!selector!.trim().startsWith('@')) assert.match(selector!, own, `${file}.css`);
  }
});
