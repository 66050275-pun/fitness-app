import test from 'node:test';
import assert from 'node:assert/strict';
import { canMorph, poseStyle, startPose, wheelStart, type Box, type Pose } from '../src/ui/morphGeometry.ts';
import { MIDDLE_RADIUS, RIM, RING } from '../src/components/BottomSheets/addWheel.ts';

const box = (left: number, top: number, width: number, height: number, radius = 0): Box => ({ left, top, width, height, radius });
/** What is left to see of the panel in a pose: its scaled box, cut by the clip. */
function visible(panel: Box, pose: Pose) {
  const [top, right, bottom, left] = pose.inset;
  return [panel.left + pose.x + left * pose.scale, panel.top + pose.y + top * pose.scale,
    (panel.width - left - right) * pose.scale, (panel.height - top - bottom) * pose.scale].map(value => Math.round(value * 100) / 100);
}
const phone = { width: 390, height: 844 };

test('a window starts exactly on what was tapped, whatever its shape', () => {
  const sheet = box(0, 300, 390, 544, 34);
  const page = box(0, 0, 390, 844);
  const small = box(25, 400, 340, 180, 24);
  const cases: [string, Box, Box][] = [
    ['round button to sheet', box(169, 764, 52, 52, 26), sheet],
    ['round dish to full page', box(40, 210, 118, 118, 59), page],
    ['wide row to sheet', box(12, 420, 366, 72, 28), sheet],
    ['row to a low window', box(40, 120, 300, 170, 28), small],
    ['small link to a wide, low window', box(300, 90, 46, 46, 23), small],
  ];
  for (const [name, origin, panel] of cases) {
    const pose = startPose(origin, panel);
    assert.deepEqual(visible(panel, pose), [origin.left, origin.top, origin.width, origin.height], name);
    assert.ok(pose.scale > 0 && pose.scale <= 1, name);
    assert.ok(pose.inset.every(value => value >= 0), name);
    // The corner is drawn before it is scaled, so it has to look like the button's own.
    assert.equal(Math.round(pose.radius * pose.scale * 100) / 100, origin.radius, name);
  }
});

test('a button larger than its window keeps the window at its own size, on the middle of the button', () => {
  const origin = box(0, 100, 800, 120, 20);
  const panel = box(197, 300, 406, 90, 24);
  const pose = startPose(origin, panel);
  assert.equal(pose.scale, 1);
  assert.deepEqual(visible(panel, pose), [197, 100, 406, 90]);
});

test('a pose is one transform and one rounded clip, so words are never stretched', () => {
  assert.deepEqual(poseStyle({ x: 12, y: -4.5, scale: 0.25, inset: [0, 8, 40, 8], radius: 104 }),
    { transform: 'translate(12px, -4.5px) scale(0.25)', clipPath: 'inset(0px 8px 40px 8px round 104px)' });
});

test('only a target that can be seen is a place to grow from', () => {
  assert.equal(canMorph(box(169, 764, 52, 52, 26), phone), true);
  assert.equal(canMorph(box(12, 820, 366, 72), phone), false, 'mostly below the screen');
  assert.equal(canMorph(box(12, -60, 366, 72), phone), false, 'mostly above the screen');
  assert.equal(canMorph(box(0, 0, 0, 0), phone), false, 'not on the page');
  assert.equal(canMorph(box(0, 0, 390, 844), phone), false, 'the whole screen');
  assert.equal(canMorph(null, phone), false);
});

test('the wheel starts as the add button: its middle covers the button, ring and rim are behind the middle', () => {
  for (const width of [312, 382, 409]) {
    const wheel = box((430 - width) / 2, 180, width, width);
    const button = box(189, 768, 52, 52, 26);
    const start = wheelStart(button, wheel);
    const middle = width * MIDDLE_RADIUS / 100 * 2 * start.scale;
    assert.ok(Math.abs(middle - button.width) < 0.01, String(width));
    assert.ok(Math.abs(wheel.left + width / 2 + start.x - 215) < 0.01);
    assert.ok(Math.abs(wheel.top + width / 2 + start.y - 794) < 0.01);
    assert.ok(RING.outer * start.ring <= MIDDLE_RADIUS + 0.01);
    assert.ok(RIM.outer * start.rim <= MIDDLE_RADIUS + 0.01);
  }
});
