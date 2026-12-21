import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeWidgetOrder, sanitizeDayContextMap, withDayContext } from '../src/services/dayContext.ts';
import { DAY_CONTEXT_META } from '../src/data/dayContextTips.ts';
import type { DashboardWidgetId, DayContextId, PersistedAppData } from '../src/types/index.ts';

const DEFAULTS: DashboardWidgetId[] = ['energy', 'dayContext', 'macros', 'hydration', 'coach', 'meals'];

test('a context is saved per date and survives a save/load round trip', () => {
  const map = withDayContext({}, '2026-12-21', 'eating_out');
  const reloaded = sanitizeDayContextMap(JSON.parse(JSON.stringify(map)));
  assert.equal(reloaded['2026-12-21'], 'eating_out');
});

test('another date has no context', () => {
  const map = withDayContext({}, '2026-12-21', 'travel');
  assert.equal(map['2026-12-22'], undefined);
  assert.deepEqual(Object.keys(map), ['2026-12-21']);
});

test('clearing removes only that date', () => {
  let map = withDayContext({}, '2026-12-21', 'travel');
  map = withDayContext(map, '2026-12-20', 'no_time_to_cook');
  map = withDayContext(map, '2026-12-21', null);
  assert.deepEqual(map, { '2026-12-20': 'no_time_to_cook' });
});

test('setting a context leaves goals, meals, water and burned calories identical', () => {
  const data = {
    schemaVersion: 5, customFoods: [], recentFoods: [],
    meals: [{ id: 'm1', name: 'Synthetic oats', date: '2026-12-21', calories: 250 }],
    waterByDate: { '2026-12-21': 3 }, burnedByDate: { '2026-12-21': 120 },
    nutritionGoals: { calorieTarget: 2100, proteinTarget: 120 },
  } as unknown as PersistedAppData;
  const before = JSON.stringify({ g: data.nutritionGoals, m: data.meals, w: data.waterByDate, b: data.burnedByDate });
  const after = { ...data, dayContextByDate: withDayContext(data.dayContextByDate ?? {}, '2026-12-21', 'eating_out') };
  assert.equal(JSON.stringify({ g: after.nutritionGoals, m: after.meals, w: after.waterByDate, b: after.burnedByDate }), before);
});

test('invalid persisted values are dropped; older data without the field loads empty', () => {
  assert.deepEqual(sanitizeDayContextMap({
    '2026-12-21': 'travel', '2026-13': 'travel', 'not-a-date': 'eating_out',
    '2026-12-22': 'fasting', '2026-12-23': 7, '__proto__': 'travel',
  }), { '2026-12-21': 'travel' });
  for (const raw of [undefined, null, 'x', ['2026-12-21'], 42]) assert.deepEqual(sanitizeDayContextMap(raw), {});
  assert.deepEqual(withDayContext({}, 'bad', 'travel'), {});
  assert.deepEqual(withDayContext({}, '2026-12-21', 'unknown' as DayContextId), {});
});

test('existing saved Home layouts get the new widget right after energy, shown', () => {
  assert.deepEqual(mergeWidgetOrder(['meals', 'energy', 'macros', 'hydration', 'coach'], DEFAULTS),
    ['meals', 'energy', 'dayContext', 'macros', 'hydration', 'coach']);
  assert.deepEqual(mergeWidgetOrder(['macros', 'nope', 'macros'], DEFAULTS),
    ['macros', 'energy', 'dayContext', 'hydration', 'coach', 'meals']);
  assert.deepEqual(mergeWidgetOrder(null, DEFAULTS), DEFAULTS);
});

test('every context has three tips with no fasting or compensation advice', () => {
  for (const meta of Object.values(DAY_CONTEXT_META)) {
    assert.equal(meta.tips.length, 3);
    for (const tip of meta.tips) assert.doesNotMatch(tip, /fast|skip|burn|compensat|bad food|good food|cheat/i);
  }
});
