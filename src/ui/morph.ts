import { canMorph, poseStyle, startPose, wheelStart, type Box } from './morphGeometry.ts';

export const OPEN_MS = 280;
export const CLOSE_MS = 230;
const FADE_MS = 160;
/** Half of the way in the first 50 ms, then it settles. It never goes past its place. */
const EASE = 'cubic-bezier(0.25, 1, 0.5, 1)';
/** Going back is more even, so the eye can follow it to the button. */
const EASE_BACK = 'cubic-bezier(0.5, 1, 0.89, 1)';
/** The clip ends this far outside a window, so its shadow comes in with it. */
const SHADOW = 24;
const SCRIM = 'rgb(14 40 26 / 0.3)';
/** Rows further down come in together: they are below the part that is open by then. */
const STAGGERED = 5;

/** Something that was tapped: how to find it again on a page that was drawn anew. No element and no text is kept. */
export interface Place { box: Box; id: string; action: string | null; /** Where the window it was in came from. */ parent: Place | null }
/** What an empty copy of a window needs: its box and its paint, nothing of its content. */
export interface Shell { box: Box; paint: Partial<CSSStyleDeclaration>; dim: string; transform: string; clipPath: string }

const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });
const corners = (style: CSSStyleDeclaration) => [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius];

function boxOf(element: Element): Box {
  const { left, top, width, height } = element.getBoundingClientRect();
  const corner = getComputedStyle(element).borderTopLeftRadius;
  const radius = parseFloat(corner) * (corner.endsWith('%') ? Math.min(width, height) / 100 : 1);
  return { left, top, width, height, radius: Math.min(Math.max(radius || 0, 12), width / 2, height / 2) };
}
/** A dish on the table is its round plate. The words beside it are not part of it. */
const pictureOf = (element: Element) => element.matches('.plate-item > button') ? element.querySelector('.plate-dish') ?? element : element;

export function placeOf(element: HTMLElement, parent: Place | null = null): Place {
  return { box: boxOf(pictureOf(element)), id: element.id, action: element.getAttribute('onclick'), parent };
}

/** Where a window goes back to, or null when nothing of it can be seen now. */
export function homeOf(place: Place | null): Box | null {
  if (!place) return null;
  const near = (box: Box) => Math.hypot(box.left - place.box.left, box.top - place.box.top);
  const named = place.id ? document.getElementById(place.id) : null;
  const found = named ? [named] : place.id || !place.action ? []
    : Array.from(document.querySelectorAll('#app [onclick]')).filter(element => element.getAttribute('onclick') === place.action);
  const box = found.map(element => boxOf(pictureOf(element))).filter(item => canMorph(item, viewport())).sort((a, b) => near(a) - near(b))[0];
  return box ?? homeOf(place.parent);
}

/** The settled window, as a style that can be mixed with a pose. */
const settled = (radii: string[]) => ({ transform: 'translate(0px, 0px) scale(1)',
  clipPath: `inset(-${SHADOW}px -${SHADOW}px -${SHADOW}px -${SHADOW}px round ${radii.map(radius => `${(parseFloat(radius) || 0) + SHADOW}px`).join(' ')})` });

/**
 * Windows grow out of what was tapped and shrink back into it. Opening moves the real window. Closing never waits: the window
 * is gone at once and an empty shell with its colour goes back. Quick Add stays until it is back, because it has no private text.
 */
export class WindowMorph {
  private running = new Set<Animation>();
  private shell: HTMLElement | null = null;

  /** A window went away in this moment, so the page is still dimmed. */
  get isLeaving() { return !!this.shell?.isConnected; }

  private play(element: Element | null | undefined, keys: Keyframe[], duration: number, { delay = 0, easing = EASE, stay = false } = {}) {
    if (!element) return;
    const animation = element.animate(keys, { duration, delay, easing, fill: stay ? 'both' : 'backwards' });
    this.running.add(animation);
    if (!stay) animation.onfinish = () => this.running.delete(animation);
    animation.oncancel = () => this.running.delete(animation);
  }

  /** Everything stops at its end, and nothing of a closing window is left. */
  cancel() {
    for (const animation of [...this.running]) animation.cancel();
    this.running.clear();
    this.shell?.remove(); this.shell = null;
    document.querySelectorAll('.is-morphing').forEach(layer => layer.classList.remove('is-morphing'));
  }

  /** Not after a cancel: something else has started by then. */
  private then(done: () => void) {
    void Promise.all([...this.running].map(animation => animation.finished)).then(done, () => { /* cancelled */ });
  }

  private icon(open: boolean) {
    const angle = ['rotate(0deg)', 'rotate(45deg)'];
    this.play(document.querySelector('#nav-fab-quick-add > .material-symbols-outlined'), (open ? angle : angle.reverse()).map(transform => ({ transform })), open ? OPEN_MS : CLOSE_MS, { easing: open ? EASE : EASE_BACK, stay: !open });
  }

  /** False when there is nothing to grow from: then the window comes in as it did before. */
  open(layer: HTMLElement, place: Place | null, isDimmed: boolean): boolean {
    const panel = layer.querySelector<HTMLElement>('.ui-dialog-panel');
    const dimmed = isDimmed || this.isLeaving;
    this.cancel();
    if (!panel || !place || !canMorph(place.box, viewport())) return false;
    // Before measuring: the entry in the style sheet would move the window.
    layer.classList.add('ui-dialog-retained', 'is-morphing');
    if (!dimmed) {
      const { backgroundColor, backdropFilter } = getComputedStyle(layer);
      this.play(layer, [{ backgroundColor: 'transparent' }, { backgroundColor }], OPEN_MS);
      if (backdropFilter?.startsWith('blur')) this.play(layer, [{ backdropFilter: 'blur(0px)' }, { backdropFilter }], OPEN_MS);
    }
    if (layer.id === 'quick-add-backdrop') this.icon(true);
    const wheel = layer.querySelector<HTMLElement>('.add-wheel');
    if (wheel) this.openWheel(layer, wheel, place.box);
    else {
      this.play(panel, [poseStyle(startPose(place.box, boxOf(panel))), settled(corners(getComputedStyle(panel)))], OPEN_MS);
      this.play(panel, [{ opacity: 0 }, { opacity: 1 }], 70, { easing: 'linear' });
      const body = panel.querySelector(':scope > .ui-dialog-body');
      const rows = Array.from(panel.children).flatMap(child => child === body && child.childElementCount < 24 ? Array.from(child.children) : [child]);
      rows.forEach((row, index) => this.play(row, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], 150, { delay: 50 + Math.min(index, STAGGERED) * 16 }));
    }
    this.then(() => layer.classList.remove('is-morphing'));
    return true;
  }

  /** The button leaves its place, becomes the middle of the wheel, and the parts come out from behind it. */
  private openWheel(layer: HTMLElement, wheel: HTMLElement, button: Box) {
    const { x, y, scale, ring, rim } = wheelStart(button, boxOf(wheel));
    this.play(wheel, [{ transform: `translate(${x}px, ${y}px) scale(${scale})` }, { transform: 'none' }], OPEN_MS);
    this.play(wheel.querySelector('.wheel-part.is-middle > .wheel-face'), [{ opacity: 0 }, { opacity: 1 }], 140, { delay: 70 });
    for (const [kind, from, wait] of [['ring', ring, 40], ['rim', rim, 80]] as const) {
      for (const shape of ['.wheel-shape', '.wheel-part']) {
        wheel.querySelectorAll(`${shape}.is-${kind}`).forEach((part, index) =>
          this.play(part, [{ transform: `scale(${from})`, opacity: 0 }, { opacity: 1, offset: 0.6 }, { transform: 'none', opacity: 1 }], 200 - (wait - 40) / 2 - index * 4, { delay: wait + index * 16 }));
      }
    }
    this.play(layer.querySelector('.ui-dialog-header'), [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], 180, { delay: 80 });
  }

  /** Quick Add goes back into its button from wherever it is, also in the middle of opening. */
  exit(layer: HTMLElement, home: Box | null): boolean {
    const panel = layer.querySelector<HTMLElement>('.ui-dialog-panel');
    if (!panel || !home) return false;
    const wheel = layer.querySelector<HTMLElement>('.add-wheel');
    const now = (element: Element) => { const { transform, clipPath, opacity } = getComputedStyle(element); return { transform, clipPath, opacity }; };
    const steps: [Element, Keyframe[], number][] = [];
    const { backgroundColor, backdropFilter } = getComputedStyle(layer);
    steps.push([layer, [{ backgroundColor }, { backgroundColor: 'transparent' }], CLOSE_MS]);
    if (backdropFilter?.startsWith('blur')) steps.push([layer, [{ backdropFilter }, { backdropFilter: 'blur(0px)' }], CLOSE_MS]);
    if (wheel) {
      const shown = now(wheel);
      const parts = Array.from(wheel.querySelectorAll('.wheel-shape:not(.is-middle), .wheel-part:not(.is-middle)'), part => ({ part, from: now(part) }));
      // The wheel's own place, without the way it has already gone.
      const matrix = new DOMMatrixReadOnly(shown.transform === 'none' ? '' : shown.transform);
      const seen = boxOf(wheel);
      const width = seen.width / matrix.a;
      const place = { ...seen, left: seen.left + (seen.width - width) / 2 - matrix.e, top: seen.top + (seen.height - width) / 2 - matrix.f, width, height: width };
      const { x, y, scale, ring, rim } = wheelStart(home, place);
      steps.push([wheel, [{ transform: shown.transform }, { transform: `translate(${x}px, ${y}px) scale(${scale})` }], CLOSE_MS]);
      for (const { part, from } of parts) {
        steps.push([part, [{ transform: from.transform, opacity: from.opacity }, { transform: `scale(${part.matches('.is-rim') ? rim : ring})`, opacity: 0 }], part.matches('.is-rim') ? 130 : 160]);
      }
      const face = wheel.querySelector('.wheel-part.is-middle > .wheel-face');
      if (face) steps.push([face, [{ opacity: now(face).opacity }, { opacity: 0 }], 90]);
      const header = panel.querySelector('.ui-dialog-header');
      if (header) steps.push([header, [{ opacity: now(header).opacity }, { opacity: 0 }], 90]);
    } else {
      const { from, to } = this.back(this.measure(layer)!, home);
      steps.push([panel, [from, to], CLOSE_MS]);
      steps.push([panel, [{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], CLOSE_MS]);
      for (const child of panel.children) steps.push([child, [{ opacity: now(child).opacity }, { opacity: 0 }], 70]);
    }
    this.cancel();
    layer.classList.add('ui-dialog-retained', 'is-morphing');
    for (const [element, keys, duration] of steps) this.play(element, keys, duration, { easing: EASE_BACK, stay: true });
    this.icon(false);
    return true;
  }

  /** Quick Add fades out for the next window: only its button turns back. */
  fade() { this.cancel(); this.icon(false); }

  measure(layer: HTMLElement): Shell | null {
    const panel = layer.querySelector<HTMLElement>('.ui-dialog-panel');
    if (!panel || layer.hidden) return null;
    const style = getComputedStyle(panel);
    const seen = panel.getBoundingClientRect();
    const isMoving = layer.classList.contains('is-morphing');
    const matrix = new DOMMatrixReadOnly(isMoving && style.transform !== 'none' ? style.transform : '');
    const { backgroundColor, backgroundImage, backgroundSize, backgroundPosition, backgroundRepeat, boxShadow } = style;
    // Glass that is clear shows the page through it, so its shell stays frosted.
    const isClear = Number(/^rgba\(.*, ([\d.]+)\)$/.exec(backgroundColor)?.[1] ?? 1) < 0.95 && backgroundImage === 'none';
    return {
      box: { left: seen.left - matrix.e, top: seen.top - matrix.f, width: seen.width / matrix.a, height: seen.height / matrix.a, radius: 0 },
      paint: { backgroundColor, backgroundImage, backgroundSize, backgroundPosition, backgroundRepeat, boxShadow, borderRadius: corners(style).join(' '), ...isClear && style.backdropFilter ? { backdropFilter: style.backdropFilter } : {} },
      dim: getComputedStyle(layer).backgroundColor, transform: isMoving ? style.transform : 'none', clipPath: isMoving ? style.clipPath : 'none',
    };
  }

  private back(shell: Shell, home: Box) {
    const rest = settled((shell.paint.borderRadius ?? '').split(' '));
    return { from: shell.clipPath === 'none' ? rest : { transform: shell.transform, clipPath: shell.clipPath }, to: poseStyle(startPose(home, shell.box)) };
  }

  /** The window is already gone and its change is saved. Its empty shell goes back to where it came from, or fades. */
  leave(host: HTMLElement, shell: Shell, home: Box | null, isDimmed: boolean) {
    this.cancel();
    const root = document.createElement('div');
    root.className = 'morph-shell';
    root.setAttribute('aria-hidden', 'true');
    const dim = document.createElement('div');
    dim.style.backgroundColor = shell.dim;
    const box = document.createElement('span');
    Object.assign(box.style, shell.paint, { left: `${shell.box.left}px`, top: `${shell.box.top}px`, width: `${shell.box.width}px`, height: `${shell.box.height}px` });
    root.append(...isDimmed ? [box] : [dim, box]);
    host.append(root);
    this.shell = root;
    const duration = home ? CLOSE_MS : FADE_MS;
    // A full page has nothing behind it that is dimmed, so the page behind only darkens for a moment.
    const isPage = /^rgba\(.*, 0\)$|^transparent$/.test(shell.dim);
    if (isPage) dim.style.backgroundColor = SCRIM;
    this.play(dim, isPage ? [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 0 }] : [{ opacity: 1 }, { opacity: 0 }], duration, { easing: EASE_BACK, stay: true });
    if (home) {
      const { from, to } = this.back(shell, home);
      this.play(box, [from, to], duration, { easing: EASE_BACK, stay: true });
      this.play(box, [{ opacity: 1 }, { opacity: 1, offset: 0.55 }, { opacity: 0 }], duration, { easing: 'linear', stay: true });
    } else this.play(box, [{ opacity: 1 }, { opacity: 0 }], duration, { easing: 'ease-out', stay: true });
    this.then(() => { if (this.shell === root) this.cancel(); });
  }
}
