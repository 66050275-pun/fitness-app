const selector = '.plate-table .plate-item > button[data-peek-title]';
const dish = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLButtonElement>(selector) : null;

/** Delegated to the current app so replacing a meal photo does not lose the gesture. */
export function bindPlatePeek(app: HTMLElement, signal: AbortSignal, motion: () => boolean, feedback: () => void) {
  let timer = 0;
  let frame = 0;
  let press: { x: number; y: number; id: number } | null = null;
  let held: HTMLButtonElement | null = null;
  let anchor: HTMLButtonElement | null = null;
  let pill: HTMLElement | null = null;

  function hide() {
    clearTimeout(timer);
    press = null;
    anchor = null;
    pill?.remove();
    pill = null;
  }

  function schedule(button: HTMLButtonElement, hold: boolean) {
    clearTimeout(timer);
    anchor = button;
    timer = window.setTimeout(() => {
      if (!button.isConnected || button.closest('[inert]') || !isVisible(button)) return hide();
      if (hold) held = button;
      pill = document.createElement('div');
      pill.className = 'plate-peek-pill';
      // The button already exposes the meal name and macros to assistive technology.
      pill.setAttribute('aria-hidden', 'true');
      const title = document.createElement('strong');
      title.textContent = button.dataset.peekTitle ?? '';
      pill.append(title);
      for (const macro of button.dataset.peekMacros?.split(' · ') ?? []) {
        if (!macro) continue;
        if (pill.childElementCount > 1) pill.append(' · ');
        const part = document.createElement('span');
        part.textContent = macro;
        pill.append(part);
      }
      app.append(pill);
      const box = button.getBoundingClientRect();
      const x = box.left + (box.width - pill.offsetWidth) / 2;
      const above = box.top - pill.offsetHeight - 8;
      const top = app.querySelector('.plate-header')?.getBoundingClientRect().bottom ?? 0;
      pill.style.left = Math.max(12, Math.min(x, window.innerWidth - 12 - pill.offsetWidth)) + 'px';
      pill.style.top = Math.max(8, Math.min(above >= top ? above : box.bottom + 8, window.innerHeight - pill.offsetHeight - 8)) + 'px';
      feedback();
    }, hold ? 260 : 320);
  }

  function isVisible(button: HTMLElement) {
    const box = button.getBoundingClientRect();
    return box.bottom > 0 && box.top < window.innerHeight && box.width > 0;
  }

  function glint(event: PointerEvent) {
    if (frame || !motion() || !(event.target instanceof Element)) return;
    const glass = event.target.closest('.plate-table .plate-stage')?.querySelector<HTMLElement>('.plate-glass');
    if (!glass) return;
    const { clientX, clientY } = event;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!glass.isConnected || !motion()) return;
      const rect = glass.getBoundingClientRect();
      const angle = Math.atan2(clientY - rect.top - rect.height / 2, clientX - rect.left - rect.width / 2);
      glass.style.setProperty('--glint-x', (50 + 47 * Math.cos(angle)) + '%');
      glass.style.setProperty('--glint-y', (50 + 47 * Math.sin(angle)) + '%');
    });
  }

  document.addEventListener('pointerdown', event => {
    hide();
    held = null;
    glint(event);
    const button = dish(event.target);
    if (!button || event.button !== 0 || !event.isPrimary) return;
    press = { x: event.clientX, y: event.clientY, id: event.pointerId };
    schedule(button, true);
  }, { signal, passive: true });
  app.addEventListener('pointermove', event => {
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) hide();
    glint(event);
  }, { signal, passive: true });
  document.addEventListener('pointerup', event => {
    if (press?.id !== event.pointerId) return;
    press = null;
    if (!held) hide();
  }, { signal });
  document.addEventListener('pointercancel', hide, { signal });
  app.addEventListener('pointerover', event => {
    const button = dish(event.target);
    if (event.pointerType !== 'mouse' || event.buttons || !button || button === anchor) return;
    hide();
    schedule(button, false);
  }, { signal });
  app.addEventListener('pointerout', event => {
    if (event.pointerType === 'mouse' && anchor && dish(event.target) === anchor && dish(event.relatedTarget) !== anchor) hide();
  }, { signal });
  app.addEventListener('focusin', event => {
    const button = dish(event.target);
    if (!press && button?.matches(':focus-visible')) { hide(); schedule(button, false); }
  }, { signal });
  app.addEventListener('focusout', event => { if (anchor && event.target === anchor) hide(); }, { signal });
  app.addEventListener('contextmenu', event => {
    if ((press || held) && dish(event.target)) event.preventDefault();
  }, { signal });
  app.addEventListener('click', event => {
    // Suppress only the synthetic click belonging to a completed long press. Enter still opens details.
    if (held && event.detail && dish(event.target) === held) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else hide();
    held = null;
  }, { signal, capture: true });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); }, { signal });
  document.addEventListener('scroll', hide, { signal, capture: true, passive: true });
  document.addEventListener('visibilitychange', hide, { signal });
  window.addEventListener('resize', hide, { signal });
  signal.addEventListener('abort', () => { hide(); held = null; cancelAnimationFrame(frame); });
  return () => {
    if (anchor && (!anchor.isConnected || anchor.closest('[inert]'))) hide();
    if (!held?.isConnected) held = null;
  };
}
