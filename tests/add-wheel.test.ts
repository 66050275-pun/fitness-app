import test from 'node:test';
import assert from 'node:assert/strict';
import './support/app-modules.ts';
import { setLanguage } from '../src/i18n/index.ts';
import { MIDDLE_RADIUS, RIM, RING, renderAddWheel, rimShapes, ringShapes, type PartShape } from '../src/components/BottomSheets/addWheel.ts';
import { QUICK_ADD_ACTIONS } from '../src/components/BottomSheets/quickAddActions.ts';
import { SPECIAL_PROGRAM_ACTIONS } from '../src/components/BottomSheets/specialProgramActions.ts';

setLanguage('en');
const isInside = (shape: PartShape, x: number, y: number) => {
  let inside = false;
  shape.points.forEach(([ax, ay], i) => {
    const [bx, by] = shape.points.at(i - 1)!;
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  });
  return inside;
};

test('no point of the wheel belongs to two parts, and every part has its own middle', () => {
  for (const count of [4, 6]) {
    const shapes = [...ringShapes(count), ...rimShapes(4)];
    for (let x = 0; x <= 100; x += 0.5) for (let y = 0; y <= 100; y += 0.5) {
      const hits = shapes.filter(shape => isInside(shape, x, y)).length + (Math.hypot(x - 50, y - 50) < MIDDLE_RADIUS ? 1 : 0);
      assert.ok(hits <= 1, `${x}, ${y}`);
    }
    for (const shape of shapes) assert.ok(isInside(shape, ...shape.center));
  }
});

test('the ring starts on top and goes clockwise; the rim goes from left to right along the bottom', () => {
  const [top, right, bottom, left] = ringShapes(4).map(shape => shape.center);
  assert.ok(top![1] < 30 && right![0] > 70 && bottom![1] > 70 && left![0] < 30);
  const rim = rimShapes(4).map(shape => shape.center);
  assert.ok(rim.every(([x, y], i) => y > 50 && (i === 0 || x > rim[i - 1]![0])));
  for (const shape of ringShapes(6)) for (const [x, y] of shape.points) {
    const radius = Math.hypot(x - 50, y - 50);
    assert.ok(radius > RING.inner - 0.01 && radius < RING.outer + 0.01);
  }
  assert.ok(RING.outer < RIM.inner && MIDDLE_RADIUS < RING.inner);
});

test('the wheel has all nine actions, and More puts the tools in the ring while the rim stays', () => {
  const actions = (html: string) => [...html.matchAll(/<button[^>]*data-quick-add-action="([\w-]+)"/g)].map(match => match[1]);
  const primary = renderAddWheel('primary', false, true);
  assert.deepEqual(actions(primary).sort(), QUICK_ADD_ACTIONS.map(action => action.id).sort());
  assert.match(primary, /data-quick-add-action="more" aria-pressed="false"/);

  const open = renderAddWheel('special', true, true);
  assert.deepEqual(actions(open), ['meal-prep', 'log-weight', 'more', 'shared-table']);
  assert.match(open, /data-quick-add-action="more" aria-pressed="true"/);
  assert.match(open, /id="quick-add-middle"[^>]*onclick="window\.backQuickAddMenu\(\)"/);
  for (const tool of SPECIAL_PROGRAM_ACTIONS) assert.ok(open.includes(`window.selectSpecialProgramTool('${tool.id}')`));

  const locked = renderAddWheel('special', false, true);
  assert.doesNotMatch(locked, /selectSpecialProgramTool/);
  assert.equal(locked.match(/is-locked/g)!.length, 6);
  assert.match(locked, /id="quick-add-middle"[^>]*onclick="window\.openSpecialProgramGoalSettings\(\)"/);
});
