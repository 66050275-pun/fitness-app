/**
 * Quick Add in the plate look: one wheel cut into parts. Scanning is the middle, four ways to log food are the ring, and
 * four more actions are the rim along the bottom. "More" puts the six Special Program tools in the place of the ring.
 *
 * All sizes are percent of the wheel's width, with the middle at 50, 50 and angles clockwise from the right. An SVG draws
 * the parts. Each button covers the whole wheel and is cut to its part, so a tap answers exactly where the part is drawn.
 */
import { trHtml } from '../../i18n/index.ts';
import { renderFilledIcon } from '../Plate/plateIcons.ts';
import { QUICK_ADD_ACTIONS, type QuickAddActionId } from './quickAddActions.ts';
import { SPECIAL_PROGRAM_ACTIONS } from './specialProgramActions.ts';

export const MIDDLE_RADIUS = 15.2;
export const RING = { inner: 16.4, outer: 35.6 } as const;
export const RIM = { inner: 36.7, outer: 50, from: 172, sweep: -164 } as const;
/** Half of the line between two parts. It is as wide at the rim as at the middle. */
const HALF_GAP = 0.45;
const STEP = 4;

type Point = readonly [number, number];
export interface PartShape { points: readonly Point[]; /** Where its icon and word stand. */ center: Point; path: string }

const point = (radius: number, degrees: number): Point =>
  [50 + radius * Math.cos(degrees * Math.PI / 180), 50 + radius * Math.sin(degrees * Math.PI / 180)];
const text = ([x, y]: Point) => `${x.toFixed(2)} ${y.toFixed(2)}`;

/** One part of a ring between two radii and two angles, `from` smaller than `to`. */
export function partShape(inner: number, outer: number, from: number, to: number): PartShape {
  const inset = (radius: number) => Math.asin(HALF_GAP / radius) * 180 / Math.PI;
  const arc = (radius: number, start: number, end: number) => {
    const steps = Math.max(2, Math.ceil(Math.abs(end - start) / STEP));
    return Array.from({ length: steps + 1 }, (_, i) => point(radius, start + (end - start) * i / steps));
  };
  const [o, i] = [inset(outer), inset(inner)];
  const outside = arc(outer, from + o, to - o);
  const inside = arc(inner, to - i, from + i);
  const large = to - from > 180 ? 1 : 0;
  return {
    points: [...outside, ...inside],
    center: point((inner + outer) / 2, (from + to) / 2),
    path: `M${text(outside[0]!)}A${outer} ${outer} 0 ${large} 1 ${text(outside.at(-1)!)}L${text(inside[0]!)}A${inner} ${inner} 0 ${large} 0 ${text(inside.at(-1)!)}Z`,
  };
}

/** `count` equal parts of the ring, the first one on top, then clockwise. */
export function ringShapes(count: number): PartShape[] {
  const size = 360 / count;
  return Array.from({ length: count }, (_, i) => partShape(RING.inner, RING.outer, -90 + (i - 0.5) * size, -90 + (i + 0.5) * size));
}

/** `count` equal parts of the rim, from left to right along the bottom. */
export function rimShapes(count: number): PartShape[] {
  const size = RIM.sweep / count;
  return Array.from({ length: count }, (_, i) => partShape(RIM.inner, RIM.outer, RIM.from + (i + 1) * size, RIM.from + i * size));
}

/** A word is a box and a part is not: away from the corner it would touch. By position in the ring of tools, and in the rim. */
const TOOL_NUDGE: readonly Point[] = [[0, 0], [1.2, -0.6], [-0.4, -1.4], [0, 0], [0.7, -1.4], [-1.2, -0.6]];
const RIM_NUDGE: readonly Point[] = [[0.1, -1.6], [0.6, -0.6], [-0.6, -0.6], [-0.5, -1.6]];
const nudged = ([x, y]: Point, [dx, dy]: Point = [0, 0]): Point => [x + dx, y + dy];

/** Clockwise from the top. */
const RING_ACTIONS: readonly QuickAddActionId[] = ['search-food', 'quick-log', 'create-food', 'scan-barcode'];
/** From left to right. */
const RIM_ACTIONS: readonly QuickAddActionId[] = ['meal-prep', 'log-weight', 'more', 'shared-table'];

const icon = (name: string) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
const clip = (shape: PartShape) => `clip-path:polygon(${shape.points.map(([x, y]) => `${x.toFixed(2)}% ${y.toFixed(2)}%`).join(',')})`;
/** Icon and word in the middle of a part. A word may stand on two lines. */
const face = (picture: string, label: string, [x, y]: Point) =>
  `<span class="wheel-face" style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%">${picture}<span class="wheel-label">${trHtml(label)}</span></span>`;

interface Part { kind: 'ring' | 'rim'; shape: PartShape; html: string }

function actionPart(id: QuickAddActionId, kind: Part['kind'], shape: PartShape, isMoreOpen: boolean, nudge?: Point): Part {
  const action = QUICK_ADD_ACTIONS.find(item => item.id === id)!;
  const pressed = id === 'more' ? ` aria-pressed="${isMoreOpen}"` : '';
  return { kind, shape, html: `<button type="button" id="quick-add-${id}" class="wheel-part is-${kind}" data-quick-add-action="${id}"${pressed} style="${clip(shape)}" onclick="window.selectQuickAddAction('${id}')" aria-describedby="quick-add-description-${id}">
      ${face(icon(action.plate?.icon ?? action.icon), action.plate?.label ?? action.label, nudged(shape.center, nudge))}
      <span id="quick-add-description-${id}" class="sr-only">${trHtml(action.description)}${action.badge ? `. ${trHtml(action.badge)}` : ''}</span></button>` };
}

function toolPart(action: typeof SPECIAL_PROGRAM_ACTIONS[number], shape: PartShape, isUnlocked: boolean, nudge?: Point): Part {
  const { id } = action;
  const center = nudged(shape.center, nudge);
  // A locked tool is no button: it is only shown, and the middle says how to get it.
  return { kind: 'ring', shape, html: isUnlocked ? `<button type="button" id="special-program-${id}" class="wheel-part is-ring is-tool" data-special-program-tool="${id}" style="${clip(shape)}" onclick="window.selectSpecialProgramTool('${id}')" aria-label="${trHtml(action.label)}" aria-describedby="special-program-description-${id}">
      ${face(icon(action.icon), action.wheelLabel, center)}<span id="special-program-description-${id}" class="sr-only">${trHtml(action.description)}</span></button>`
    : `<div class="wheel-part is-ring is-tool is-locked" role="group" aria-label="${trHtml(action.label)}, ${trHtml('Locked')}" style="${clip(shape)}">${face(icon('lock'), action.wheelLabel, center)}</div>` };
}

/** The middle keeps its id, so the keyboard stays on it when the ring changes. */
function middle(view: 'primary' | 'special', isUnlocked: boolean, scanNote: string): string {
  const [onclick, picture, label, note, extra] = view === 'primary'
    ? ["window.selectQuickAddAction('scan-food')", renderFilledIcon('photo_camera'), 'Scan Food', scanNote, ' data-quick-add-action="scan-food"']
    : isUnlocked ? ['window.backQuickAddMenu()', icon('undo'), 'wheel-back', trHtml('Back to Quick Add'), '']
      : ['window.openSpecialProgramGoalSettings()', icon('lock'), 'wheel-unlock', trHtml('Activate Mini Cut or Lean Bulk to use these tools.'), ''];
  return `<button type="button" id="quick-add-middle" class="wheel-part is-middle" style="clip-path:circle(${MIDDLE_RADIUS}% at 50% 50%)" onclick="${onclick}" aria-describedby="quick-add-middle-note"${extra}>
      ${face(picture, label, [50, 50])}<span id="quick-add-middle-note" class="sr-only">${note}</span></button>`;
}

/** `hasBackend` false: scanning still has to be set up, which only a screen reader is told here. */
export function renderAddWheel(view: 'primary' | 'special', isUnlocked: boolean, hasBackend: boolean): string {
  const isMore = view === 'special';
  const ring = ringShapes(isMore ? SPECIAL_PROGRAM_ACTIONS.length : RING_ACTIONS.length);
  const rim = rimShapes(RIM_ACTIONS.length);
  const parts = [
    ...(isMore ? SPECIAL_PROGRAM_ACTIONS.map((action, i) => toolPart(action, ring[i]!, isUnlocked, TOOL_NUDGE[i])) : RING_ACTIONS.map((id, i) => actionPart(id, 'ring', ring[i]!, false))),
    ...RIM_ACTIONS.map((id, i) => actionPart(id, 'rim', rim[i]!, isMore, RIM_NUDGE[i])),
  ];
  const scan = QUICK_ADD_ACTIONS.find(action => action.id === 'scan-food')!;
  const scanNote = `${trHtml(scan.description)}${!hasBackend && scan.badge ? `. ${trHtml(scan.badge)}` : ''}`;
  return `<div class="add-wheel" data-wheel-view="${view}">
    <svg viewBox="0 0 100 100" aria-hidden="true"><circle class="wheel-shape is-middle" cx="50" cy="50" r="${MIDDLE_RADIUS}"/>${parts.map(part => `<path class="wheel-shape is-${part.kind}" d="${part.shape.path}"/>`).join('')}</svg>
    ${middle(view, isUnlocked, scanNote)}${parts.map(part => part.html).join('')}</div>`;
}
