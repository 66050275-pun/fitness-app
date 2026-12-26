/** Where each plate goes on Home's table. Area follows calories. Pure and deterministic: no DOM, clock or random numbers. */
export interface TableDish { id: string; kcal: number | null; /** Width of its label, about, in the same units. */ label?: number }
/** `text` is the middle of the label beside the dish. Without room for one, the label is drawn on the dish. */
export interface PlacedDish extends TableDish { x: number; y: number; d: number; text: { x: number; y: number } | null }
export interface TableLayout { width: number; height: number; plate: { x: number; y: number; d: number } | null; dishes: PlacedDish[] }

export const TABLE_WIDTH = 390;
export const TABLE_MAX_HEIGHT = 400;
const LABEL_HEIGHT = 22;
/** Above this the page's header is over the table. */
const LABEL_TOP = 44;
const GAP = 6;
const EDGE = 8;
/** 72px keeps the calorie label readable and the target larger than 48px, also at 320px wide. */
const MIN_DISH = 72;
/** The number of calories left has to fit on the empty plate. */
const MIN_PLATE = 136;
const MAX_PLATE = 225; // Compact Home: 25% smaller, without shrinking the tap targets for meal dishes.

function place(dishes: readonly TableDish[], left: number, scale: number, start = -135, pull = 0.97): TableLayout {
  const plateR = left > 0 ? Math.min(MAX_PLATE, Math.max(MIN_PLATE, 2 * scale * Math.sqrt(left))) / 2 : 0;
  const nodes = dishes.map((dish, i) => {
    const r = Math.max(MIN_DISH / 2, scale * Math.sqrt(Math.max(0, dish.kcal ?? 0)));
    // The first meal is at `start`, the top left, then clockwise.
    const angle = (start + i * 360 / dishes.length) * Math.PI / 180;
    return { r, x: Math.cos(angle) * (plateR + r), y: Math.sin(angle) * (plateR + r) };
  });
  for (let round = 0; round < 400; round += 1) {
    for (const node of nodes) { node.x *= 0.985; node.y *= pull; }        // pull together, usually more in height than in width
    for (let i = 0; i < nodes.length; i += 1) {
      const a = nodes[i]!;
      for (let j = i + 1; j < nodes.length; j += 1) {
        const b = nodes[j]!;
        const dx = b.x - a.x; const dy = b.y - a.y; const distance = Math.hypot(dx, dy) || 0.01;
        const push = (a.r + b.r + GAP - distance) / 2;
        if (push > 0) { a.x -= dx / distance * push; a.y -= dy / distance * push; b.x += dx / distance * push; b.y += dy / distance * push; }
      }
      if (plateR) {                                                       // a dish may slide a little under the glass plate
        const distance = Math.hypot(a.x, a.y) || 0.01; const need = plateR + a.r * 0.8;
        if (distance < need) { a.x *= need / distance; a.y *= need / distance; }
      }
    }
  }
  return arrange(dishes, nodes, plateR);
}

function arrange(dishes: readonly TableDish[], nodes: readonly { x: number; y: number; r: number }[], plateR: number): TableLayout {
  const top = Math.min(-plateR, ...nodes.map(node => node.y - node.r)) - EDGE;
  const bottom = Math.max(plateR, ...nodes.map(node => node.y + node.r)) + EDGE;
  // The table is as wide as the screen; what stands on it is centred together, so the empty plate may be beside the middle.
  const left0 = Math.min(plateR ? -plateR : Infinity, ...nodes.map(node => node.x - node.r));
  const right0 = Math.max(plateR, ...nodes.map(node => node.x + node.r));
  const middle = nodes.length ? TABLE_WIDTH / 2 - (left0 + right0) / 2 : TABLE_WIDTH / 2;
  return { width: TABLE_WIDTH, height: bottom - top, plate: plateR ? { x: middle, y: -top, d: plateR * 2 } : null,
    dishes: nodes.map((node, i) => ({ ...dishes[i]!, x: middle + node.x, y: node.y - top, d: node.r * 2, text: null })) };
}

/** Puts each label beside its dish, below it when there is room, and never over a plate or another label. */
function placeLabels(layout: TableLayout): TableLayout {
  const circles = [...layout.dishes, ...(layout.plate ? [layout.plate] : [])];
  const placed: { x: number; y: number; w: number }[] = [];
  let bottom = layout.height;
  const dishes = layout.dishes.map(dish => {
    const w = dish.label ?? 0;
    if (!w) return dish;
    const r = dish.d / 2; const under = r + LABEL_HEIGHT / 2 + 1;
    const spots = [0, -0.3, 0.3, -0.6, 0.6, -0.9, 0.9].flatMap(part => { const x = part * r; return [[x, Math.max(r * 0.55, Math.sqrt(Math.max(0, r * r - Math.max(0, Math.abs(x) - w / 2) ** 2)) + LABEL_HEIGHT / 2 + 1)] as const]; });
    const all = [...spots, [0, -under] as const, [r + w / 2 + 4, 0] as const, [-r - w / 2 - 4, 0] as const];
    const free = all.map(([dx, dy]) => ({ x: Math.min(TABLE_WIDTH - EDGE - w / 2, Math.max(EDGE + w / 2, dish.x + dx)), y: dish.y + dy, w })).find(spot =>
      spot.y > LABEL_TOP && circles.every(circle => {
        const dx = Math.max(0, Math.abs(circle.x - spot.x) - w / 2); const dy = Math.max(0, Math.abs(circle.y - spot.y) - LABEL_HEIGHT / 2 + 3);
        return Math.hypot(dx, dy) >= circle.d / 2 - 1;
      }) && placed.every(other => Math.abs(other.x - spot.x) > (other.w + w) / 2 + 6 || Math.abs(other.y - spot.y) > LABEL_HEIGHT));
    if (!free) return dish;
    placed.push(free); bottom = Math.max(bottom, free.y + LABEL_HEIGHT / 2 + 2);
    return { ...dish, text: { x: free.x, y: free.y } };
  });
  return { ...layout, height: bottom, dishes };
}

function fits(layout: TableLayout): boolean {
  if (layout.height > TABLE_MAX_HEIGHT - LABEL_HEIGHT) return false;
  if (layout.dishes.some(dish => dish.x - dish.d / 2 < EDGE - 0.5 || dish.x + dish.d / 2 > TABLE_WIDTH - EDGE + 0.5)) return false;
  return layout.dishes.every((a, i) => layout.dishes.slice(i + 1).every(b => Math.hypot(a.x - b.x, a.y - b.y) > (a.d + b.d) / 2 - 3)
    && (!layout.plate || Math.hypot(a.x - layout.plate.x, a.y - layout.plate.y) > (layout.plate.d + a.d * 0.7) / 2));
}

/** Dishes around the rim of the empty plate, each a little under it, from `start` clockwise. Null when they do not fit around. */
function placeOnRim(dishes: readonly TableDish[], left: number, scale: number, start: number, slack: number): TableLayout | null {
  const plateR = Math.min(MAX_PLATE, Math.max(MIN_PLATE, 2 * scale * Math.sqrt(left))) / 2;
  let angle = start;
  let turned = 0;
  const reach = (r: number) => plateR + r * 0.78;
  const between = (a: number, b: number) => Math.acos(Math.max(-1, Math.min(1, (reach(a) ** 2 + reach(b) ** 2 - (a + b + GAP) ** 2) / (2 * reach(a) * reach(b)))));
  const sizes = dishes.map(dish => Math.max(MIN_DISH / 2, scale * Math.sqrt(Math.max(0, dish.kcal ?? 0))));
  const nodes = sizes.map((r, i) => {
    if (i) { const step = between(sizes[i - 1]!, r) + slack; angle += step; turned += step; }
    return { r, x: Math.cos(angle) * reach(r), y: Math.sin(angle) * reach(r) };
  });
  if (nodes.length > 1 && turned + between(sizes[0]!, sizes[sizes.length - 1]!) > 2 * Math.PI) return null;
  return arrange(dishes, nodes, plateR);
}

/** `dishes` in the order they were eaten, at most six. `left` is calories left for the day; 0 or less leaves no empty plate. */
export function layoutTable(dishes: readonly TableDish[], left: number): TableLayout {
  let best: TableLayout | null = null;
  let bestScore = 0;
  for (let scale = 4; dishes.length && left > 0 && scale > 1.2 && scale > bestScore; scale *= 0.96) {
    for (let start = -165; start <= -60; start += 15) for (const slack of [0, 12, 24, 40]) {
      const layout = placeOnRim(dishes, left, scale, start * Math.PI / 180, slack * Math.PI / 180);
      if (!layout || !fits(layout)) continue;
      const labelled = placeLabels(layout);
      const score = scale * (0.65 + 0.35 * labelled.dishes.filter(dish => dish.text || !dish.label).length / dishes.length);
      if (labelled.height <= TABLE_MAX_HEIGHT && score > bestScore) { best = labelled; bestScore = score; }
    }
  }
  if (best) return best;
  let scale = 4.4;
  // Without an empty plate the dishes can stand any way round, so the way that leaves them largest is used.
  if (left <= 0 && dishes.length > 1) for (; scale > 1.2; scale *= 0.94) for (const pull of [0.97, 0.99]) for (let start = -165; start < 195; start += 60) {
    const turned = place(dishes, 0, scale, start, pull);
    if (fits(turned)) return placeLabels(turned);
  }
  scale = 4.4;
  let layout = place(dishes, left, scale);
  while (!fits(layout) && scale > 1) { scale *= 0.96; layout = place(dishes, left, scale); }
  return placeLabels(layout);
}
