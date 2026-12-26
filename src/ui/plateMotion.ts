import type { AppState } from '../types/index.ts';
import { isPlateLook } from '../utils/look.ts';
import { isFinished } from '../utils/mealPrep.ts';
import { formatDisplayNumber } from '../utils/safeNumbers.ts';
import { shareTagPosition } from '../utils/shareTagPosition.ts';
import { plateHaptic, type PlateFeedback } from './plateHaptics.ts';
import { bindPlatePeek } from './platePeek.ts';

const ease = 'cubic-bezier(0.16, 1, 0.3, 1)';
const animations = new Set<Animation>();
const frames = new Map<Element, () => void>();
let media: MediaQueryList;
let locking = false;
let reduced = false;
let haptics = false;
let session: AbortController | undefined;
let checkPeek: (() => void) | undefined;
const moving = () => !locking && !reduced && !media.matches;
const feel = (kind: PlateFeedback) => plateHaptic(kind, haptics && moving());

function animate(node: Element | null, keys: Keyframe[], duration: number, delay = 0) {
  if (!moving() || !node?.animate) return;
  const animation = node.animate(keys, { duration, delay, easing: ease, fill: 'backwards' });
  animations.add(animation);
  animation.onfinish = animation.oncancel = () => animations.delete(animation);
}

// Numbers and conic masks need intermediate values even on browsers without typed CSS properties.
function tween(node: HTMLElement, duration: number, paint: (progress: number) => void) {
  const start = performance.now();
  let frame = 0;
  function tick(now: number) {
    const t = Math.min(1, Math.max(0, (now - start) / duration));
    if (!node.isConnected || !moving() || t === 1) { finish(); return; }
    paint(1 - (1 - t) ** 3);
    frame = requestAnimationFrame(tick);
  }
  function finish() {
    cancelAnimationFrame(frame);
    frames.delete(node);
    if (node.isConnected) paint(1);
  }
  frames.get(node)?.();
  frames.set(node, finish);
  tick(start);
}

function stopMotion() {
  for (const animation of animations) animation.cancel();
  animations.clear();
  for (const finish of frames.values()) finish();
}

type Box = { x: number; y: number; size: number };
type Table = { day: string; width: number; items: Map<string, Box>; kcal?: number };
let table: Table | undefined;

function syncTable(stage: HTMLElement, day: string) {
  // Offset geometry ignores the page's own slide and any in-flight transforms.
  const width = stage.offsetWidth;
  const previous = table?.day === day && table.width === width ? table : undefined;
  const items = new Map<string, Box>();
  const nodes = stage.querySelectorAll<HTMLElement>('.plate-item, .plate-glass');
  for (const node of nodes) {
    items.set(node.dataset.dishId === undefined ? 'glass' : 'meal:' + node.dataset.dishId,
      { x: node.offsetLeft, y: node.offsetTop, size: node.offsetWidth });
  }
  const glass = stage.querySelector<HTMLElement>('.plate-glass');
  const kcal = glass ? Number(glass.dataset.kcal) : undefined;
  table = { day, width, items, kcal };
  if (!moving() || !width) return;
  let delay = 0;
  for (const node of nodes) {
    const id = node === glass ? 'glass' : 'meal:' + node.dataset.dishId;
    const next = items.get(id)!;
    const old = previous?.items.get(id);
    if (!old) {
      if (node !== glass) {
        animate(node, [{ opacity: 0, transform: 'scale(0.92)' }, { opacity: 1, transform: 'none' }], 280 - delay, delay);
        delay += 35;
      }
    } else if (next.size && (old.x !== next.x || old.y !== next.y || old.size !== next.size)) {
      const dx = old.x - next.x + (old.size - next.size) / 2;
      const dy = old.y - next.y + (old.size - next.size) / 2;
      animate(node, [{ transform: `translate(${dx}px,${dy}px) scale(${old.size / next.size})` }, { transform: 'none' }], 360);
    }
  }
  const from = previous?.kcal;
  const number = glass?.querySelector('strong');
  if (number && from !== undefined && kcal !== undefined && from !== kcal) {
    tween(number, 360, t => { number.textContent = formatDisplayNumber(from + (kcal - from) * t, 0); });
  }
}

let wheelOpen = false;
let fabOpen = false;
function syncWheel(app: HTMLElement, open: boolean) {
  const wheel = app.querySelector('.plate-add-layer .add-wheel');
  if (wheel && !wheelOpen && moving()) {
    // Use the positions laid out by --x and --y so the radius stays in CSS.
    let delay = 0;
    for (const button of wheel.querySelectorAll<HTMLElement>('.plate-add')) {
      const center = button.dataset.quickAddAction === 'scan-food';
      const x = (wheel.clientWidth - button.offsetWidth) / 2 - button.offsetLeft;
      const y = (wheel.clientHeight - button.offsetHeight) / 2 - button.offsetTop;
      animate(button, [{ transform: center ? 'scale(0.9)' : `translate(${x}px,${y}px) scale(0.45)`, opacity: center ? 1 : 0 },
        { transform: 'none', opacity: 1 }], 220, center ? 0 : delay);
      if (!center) delay += 16;
    }
    if (!fabOpen) feel('selection');
  }
  if (open !== fabOpen) {
    animate(app.querySelector('.app-nav-fab > .material-symbols-outlined'),
      [{ transform: open ? 'rotate(0deg)' : 'rotate(45deg)' }, { transform: open ? 'rotate(45deg)' : 'rotate(0deg)' }], 220);
  }
  wheelOpen = !!wheel;
  fabOpen = open;
}

let water: { day: string; amount: number } | undefined;
function syncWater(app: HTMLElement, day: string) {
  const drop = app.querySelector<HTMLElement>('.plate-water-drop');
  const amount = Number(drop?.parentElement?.dataset.waterMl);
  if (drop && water?.day === day && water.amount !== amount && moving()) {
    const ripple = document.createElement('span');
    ripple.className = 'plate-water-ripple';
    drop.append(ripple);
    ripple.onanimationend = ripple.onanimationcancel = () => ripple.remove();
    animate(drop.querySelector('svg'), [{ transform: 'translateY(0)' }, { transform: 'translateY(-4px)' }, { transform: 'translateY(0)' }], 220);
    feel('commit');
  }
  water = drop ? { day, amount } : undefined;
}

let shares = new Map<string, number>();
function paintShare(plate: HTMLElement, fraction: number) {
  plate.style.setProperty('--share', (fraction * 100).toFixed(1) + '%');
  plate.classList.toggle('is-unsliced', fraction === 0 || fraction === 1);
  const tag = plate.nextElementSibling as HTMLElement | null;
  if (tag) Object.assign(tag.style, shareTagPosition(fraction));
  shares.set(plate.id, fraction);
  return tag;
}

/** A slider follows the finger directly. Don't replay its movement on change. */
export function previewPlateShare(plate: HTMLElement, fraction: number, kcal: number | null) {
  if (!isPlateLook()) return;
  frames.get(plate)?.();
  const tag = paintShare(plate, fraction);
  if (tag) tag.textContent = kcal === null ? '?' : formatDisplayNumber(kcal, 0);
}

function syncShares(app: HTMLElement) {
  const old = shares;
  shares = new Map();
  for (const plate of app.querySelectorAll<HTMLElement>('.plate-shared .share-plate')) {
    const to = parseFloat(plate.style.getPropertyValue('--share')) / 100;
    const from = old.get(plate.id);
    shares.set(plate.id, to);
    if (from !== undefined && from !== to && moving()) {
      tween(plate, 240, t => paintShare(plate, t === 1 ? to : from + (to - from) * t));
    }
  }
}

let boxes = new Map<string, boolean[]>();
function snapBox(box: HTMLElement) {
  box.classList.add('is-just-eaten');
  box.onanimationend = box.onanimationcancel = () => box.classList.remove('is-just-eaten');
}

function syncPrep(app: HTMLElement, batches: AppState['mealPrepBatches']) {
  const old = boxes;
  boxes = new Map();
  for (const shelf of app.querySelectorAll<HTMLElement>('.plate-shelf')) {
    const id = shelf.dataset.batchId!;
    const before = old.get(id);
    boxes.set(id, Array.from(shelf.querySelectorAll<HTMLElement>('.prep-box'), (box, index) => {
      const eaten = box.classList.contains('is-eaten');
      if (moving() && eaten && before?.[index] === false) snapBox(box);
      return eaten;
    }));
  }
  // The final box removes its shelf. Acknowledge it where the finished batch moved.
  if (moving() && old.size && batches.some(batch => old.has(batch.id) && isFinished(batch))) {
    const target = app.querySelector<HTMLElement>('.plate-prep .plate-empty .prep-box, .plate-prep .plate-details summary > :first-child');
    if (target) snapBox(target);
  }
}

let weight: { set: string; kg: number; loads: string[] } | undefined;
let reading: string | undefined;
function syncScales(app: HTMLElement) {
  const stage = app.querySelector<HTMLElement>('.set-stage');
  if (stage) {
    const discs = [...stage.querySelectorAll<HTMLElement>('[data-plate-load]')];
    const loads = discs.map(disc => disc.dataset.plateLoad!);
    const set = stage.dataset.set!;
    const kg = Number(stage.dataset.weight);
    if (weight?.set === set && weight.kg !== kg) {
      const before = weight.loads;
      const changed = discs.filter((_, index) => loads[index] !== before[index]).at(-1) ?? discs.at(-1);
      // Individual scale leaves the centring translate on the disc intact.
      animate(changed ?? null, [{ scale: '1.14' }, { scale: '1' }], 220);
      animate(stage.querySelector('p strong'), [{ transform: 'translateY(-4px)' }, { transform: 'none' }], 180);
      feel('plateClink');
    }
    weight = { set, kg, loads };
  } else weight = undefined;
  const dial = app.querySelector('.weight-dial');
  const next = dial?.querySelector('strong')?.textContent ?? undefined;
  if (next !== reading && dial?.querySelector('.weight-needle')) {
    animate(dial.querySelector('.weight-dial-scale'), [{ transform: 'rotate(-18deg)' }, { transform: 'rotate(0deg)' }], 420);
  }
  reading = next;
}

function reset() {
  session?.abort();
  session = undefined;
  checkPeek = undefined;
  stopMotion();
  table = water = weight = reading = undefined;
  shares.clear();
  boxes.clear();
  wheelOpen = fabOpen = haptics = false;
}

export function initPlateMotion() {
  media = window.matchMedia('(prefers-reduced-motion: reduce)');
  media.addEventListener('change', () => { if (media.matches) stopMotion(); });
  document.addEventListener('nutriai:lock-start', () => { locking = true; reset(); });
  document.addEventListener('nutriai:lock-end', () => { locking = false; });
}

/** ScreenTransitions may replace just the dialogs or nav. Only compare measurements on a new screen tree. */
export function syncPlateMotion(app: HTMLElement, state: AppState) {
  if (!isPlateLook() || locking) { if (session) reset(); return; }
  reduced = state.userPreferences.reduceMotion;
  haptics = state.userPreferences.hapticFeedback;
  if (reduced) stopMotion();
  if (!session) {
    session = new AbortController();
    checkPeek = bindPlatePeek(app, session.signal, moving, () => feel('selection'));
    app.addEventListener('click', event => {
      const button = event.target instanceof Element && event.target.closest('button');
      if (!button) return;
      if (button.matches('.set-chips button[aria-pressed="false"], [data-complete-set]')) feel('commit');
      if (button.matches('.plate-tabs button:not([aria-current]), [id^="settings-theme-"][aria-pressed="false"]')) feel('selection');
    }, { signal: session.signal, capture: true });
  }
  checkPeek?.();
  syncWheel(app, state.quickAddOpen);
  const view = app.querySelector<HTMLElement>('#app-screen > :first-child');
  if (!view || view.dataset.plateSynced) return;
  view.dataset.plateSynced = 'true';
  const stage = view.querySelector<HTMLElement>('.plate-table .plate-stage');
  if (stage) syncTable(stage, state.selectedDate);
  syncWater(view, state.selectedDate);
  syncShares(view);
  syncPrep(view, state.mealPrepBatches);
  syncScales(view);
}
