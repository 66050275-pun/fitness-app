import test from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../src/i18n/index.ts';
import { buildWeeklyStory, type WeeklyStoryInput } from '../src/utils/weeklyStory.ts';
import { getWeekStartKey } from '../src/utils/dateUtils.ts';
import { sanitizeWeeklyFocusMap, withWeeklyFocus } from '../src/services/weeklyFocus.ts';
import type { MealItem, NutritionGoals, WorkoutHistoryEntry } from '../src/types/index.ts';

setLanguage('en');
const DAYS = ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21'];
const GOALS: NutritionGoals = { calorieTarget: 2000, proteinTarget: 100, carbsTarget: 250, fatTarget: 60, waterTarget: 2000 };
const BANNED = /miss|off-plan|off plan|bad|cheat|fail|burn it off|fast/i;

function meal(date: string, protein: number, calories = 500, extra: Partial<MealItem> = {}): MealItem {
  return { id: `m-${date}-${protein}-${calories}`, name: 'Synthetic meal', date, time: '12:00', mealType: 'lunch',
    category: 'other', icon: 'restaurant', calories, protein, carbs: 50, fat: 10, ...extra } as MealItem;
}
function workout(date: string): WorkoutHistoryEntry {
  return { id: `w-${date}`, name: 'Synthetic', workoutType: 'strength', status: 'completed', startedAt: `${date}T09:00:00`,
    durationSeconds: 1800, exercises: [] } as unknown as WorkoutHistoryEntry;
}
function input(over: Partial<WeeklyStoryInput> = {}): WeeklyStoryInput {
  return { meals: [], waterByDate: {}, workoutHistory: [], dayContextByDate: {}, goalsForDate: () => ({ ...GOALS }), dateKeys: DAYS, ...over };
}
const card = (story: ReturnType<typeof buildWeeklyStory>, kind: string) => story.cards.find(c => c.kind === kind);

test('an empty week gives one invitation to log, and nothing to praise or notice', () => {
  const story = buildWeeklyStory(input());
  assert.equal(story.daysWithLogs, 0);
  assert.deepEqual(story.cards.map(c => c.kind), ['try_next']);
  assert.match(story.cards[0].text, /Logging one meal/);
  assert.ok(story.focusOptions.includes('log_one_meal'));
});

test('two logged days say the data is limited, with no trend wording', () => {
  const story = buildWeeklyStory(input({ meals: [meal(DAYS[5], 80), meal(DAYS[6], 120)] }));
  const noticed = card(story, 'noticed')!;
  assert.match(noticed.text, /Only 2 day\(s\) were logged.*limited/);
  for (const c of story.cards) assert.doesNotMatch(c.text, /trend|more than|less than|improv|increas|decreas|averaged/i);
  for (const c of story.cards) assert.match(c.text, /Based on \d of 7 days\./);
});

test('missing days are not counted as zero intake', () => {
  const story = buildWeeklyStory(input({ meals: [meal(DAYS[2], 90), meal(DAYS[4], 120), meal(DAYS[6], 150)] }));
  assert.equal(story.daysWithLogs, 3);
  assert.match(card(story, 'noticed')!.text, /averaged 120 g of protein/);
  assert.equal(story.days.filter(d => !d.logged).length, 4);
});

test('context days are counted and described neutrally', () => {
  const story = buildWeeklyStory(input({
    meals: DAYS.slice(0, 4).map(d => meal(d, 100)),
    dayContextByDate: { [DAYS[1]]: 'eating_out', [DAYS[3]]: 'travel', '2026-11-01': 'travel' },
  }));
  assert.deepEqual(story.contextDays, { eating_out: 1, travel: 1, no_time_to_cook: 0 });
  const noticed = card(story, 'noticed')!;
  assert.match(noticed.text, /2 of 7 days were marked as eating out, travelling or no time to cook/);
  assert.ok(noticed.evidence.includes(DAYS[1]) && noticed.evidence.includes(DAYS[3]));
  for (const c of story.cards) assert.doesNotMatch(`${c.title} ${c.text}`, BANNED);
  assert.ok(story.focusOptions.includes('plan_eating_out'));
});

test('every card has evidence inside the week, and 2 or 3 focus options', () => {
  const cases = [input(), input({ meals: [meal(DAYS[0], 10)] }), input({ workoutHistory: [workout(DAYS[3])] }),
    input({ meals: DAYS.map(d => meal(d, 120)), waterByDate: Object.fromEntries(DAYS.map(d => [d, 8])) })];
  for (const c of cases) {
    const story = buildWeeklyStory(c);
    for (const item of story.cards) {
      assert.ok(item.evidence.length > 0, `${item.kind} has no evidence`);
      for (const key of item.evidence) assert.ok(DAYS.includes(key));
      assert.doesNotMatch(`${item.title} ${item.text}`, BANNED);
    }
    assert.ok(story.focusOptions.length >= 2 && story.focusOptions.length <= 3);
  }
});

test('goals come from goalsForDate, not constants', () => {
  const meals = DAYS.slice(0, 4).map(d => meal(d, 90));
  const low = buildWeeklyStory(input({ meals, goalsForDate: () => ({ ...GOALS, proteinTarget: 80 }) }));
  const high = buildWeeklyStory(input({ meals, goalsForDate: () => ({ ...GOALS, proteinTarget: 150 }) }));
  assert.match(card(low, 'noticed')!.text, /reached on 4 of 4 logged days/);
  assert.match(card(high, 'noticed')!.text, /reached on 0 of 4 logged days/);
  assert.ok(high.focusOptions.includes('protein_breakfast'));
  assert.ok(!low.focusOptions.includes('protein_breakfast'));
});

test('demo meals are ignored', () => {
  const story = buildWeeklyStory(input({ meals: [meal(DAYS[6], 100, 500, { foodSource: 'demo' } as Partial<MealItem>)] }));
  assert.equal(story.daysWithLogs, 0);
  assert.deepEqual(story.cards.map(c => c.kind), ['try_next']);
});

test('the week starts on Monday in local time', () => {
  assert.equal(getWeekStartKey('2026-12-21'), '2026-12-21'); // Monday
  assert.equal(getWeekStartKey('2026-12-27'), '2026-12-21'); // Sunday
  assert.equal(getWeekStartKey('2026-12-23'), '2026-12-21');
  assert.equal(getWeekStartKey('2027-01-01'), '2026-12-28'); // across a year
});

test('focus saves per week, survives reload, and a new week starts empty', () => {
  const week = getWeekStartKey('2026-12-23');
  const saved = withWeeklyFocus({}, week, 'water_by_noon');
  const reloaded = sanitizeWeeklyFocusMap(JSON.parse(JSON.stringify(saved)));
  assert.equal(reloaded[week], 'water_by_noon');
  assert.equal(reloaded[getWeekStartKey('2026-12-30')], undefined);
  assert.deepEqual(withWeeklyFocus(reloaded, week, null), {});
});

test('invalid persisted focus values are dropped; older data loads empty', () => {
  assert.deepEqual(sanitizeWeeklyFocusMap({ '2026-12-21': 'fiber_side', '2026-12': 'fiber_side', x: 'log_one_meal',
    '2026-12-28': 'skip_meals', '2027-01-04': 3 }), { '2026-12-21': 'fiber_side' });
  for (const raw of [undefined, null, 'x', [], 7]) assert.deepEqual(sanitizeWeeklyFocusMap(raw), {});
});
