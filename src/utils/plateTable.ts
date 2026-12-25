/** Where each plate goes on Home's table. Area follows calories. Pure and deterministic: no DOM, clock or random numbers. */
export interface TableDish { id: string; kcal: number | null }
export interface PlacedDish extends TableDish { x: number; y: number; d: number }
export interface TableLayout { width: number; height: number; plate: { x: number; y: number; d: number } | null; dishes: PlacedDish[] }

export const TABLE_WIDTH = 390;
export const TABLE_MAX_HEIGHT = 400;
const GAP = 6;
const EDGE = 8;
/** 72px keeps the calorie label readable and the target larger than 48px, also at 320px wide. */
const MIN_DISH = 72;
/** The number of calories left has to fit on the empty plate. */
const MIN_PLATE = 136;
const MAX_PLATE = 300;

function place(dishes: readonly TableDish[], left: number, scale: number): TableLayout {
  const plateR = left > 0 ? Math.min(MAX_PLATE, Math.max(MIN_PLATE, 2 * scale * Math.sqrt(left))) / 2 : 0;
  const nodes = dishes.map((dish, i) => {
    const r = Math.max(MIN_DISH / 2, scale * Math.sqrt(Math.max(0, dish.kcal ?? 0)));
    const angle = (-135 + i * (360 / dishes.length)) * Math.PI / 180;   // the first meal is at the top left, then clockwise
    return { r, x: Math.cos(angle) * (plateR + r), y: Math.sin(angle) * (plateR + r) };
  });
  const limit = TABLE_WIDTH / 2 - EDGE;
  for (let round = 0; round < 400; round += 1) {
    for (const node of nodes) { node.x *= 0.985; node.y *= 0.97; }        // pull together, more in height than in width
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
      a.x = Math.min(limit - a.r, Math.max(a.r - limit, a.x));
    }
  }
  const top = Math.min(-plateR, ...nodes.map(node => node.y - node.r)) - EDGE;
  const bottom = Math.max(plateR, ...nodes.map(node => node.y + node.r)) + EDGE;
  const middle = TABLE_WIDTH / 2;
  return { width: TABLE_WIDTH, height: bottom - top, plate: plateR ? { x: middle, y: -top, d: plateR * 2 } : null,
    dishes: nodes.map((node, i) => ({ ...dishes[i]!, x: middle + node.x, y: node.y - top, d: node.r * 2 })) };
}

function fits(layout: TableLayout): boolean {
  if (layout.height > TABLE_MAX_HEIGHT) return false;
  return layout.dishes.every((a, i) => layout.dishes.slice(i + 1).every(b => Math.hypot(a.x - b.x, a.y - b.y) > (a.d + b.d) / 2 - 3)
    && (!layout.plate || Math.hypot(a.x - layout.plate.x, a.y - layout.plate.y) > (layout.plate.d + a.d * 0.7) / 2));
}

/** `dishes` in the order they were eaten, at most six. `left` is calories left for the day; 0 or less leaves no empty plate. */
export function layoutTable(dishes: readonly TableDish[], left: number): TableLayout {
  let scale = 4.4;
  let layout = place(dishes, left, scale);
  while (!fits(layout) && scale > 1) { scale *= 0.96; layout = place(dishes, left, scale); }
  return layout;
}
