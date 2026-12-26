import type { AppLook } from '../types/index.ts';

/** The look of everyone who has not chosen one in App Settings. Change this one line to make the classic look the default. */
export const DEFAULT_LOOK: AppLook = 'plate';

/** The choice itself is in the encrypted preferences. This copy only colours the lock screen, like the language. */
const LOOK_KEY = 'nutriai_ui_look';
const isLook = (value: unknown): value is AppLook => value === 'plate' || value === 'classic';
export function normalizeLook(value: unknown): AppLook | null { return isLook(value) ? value : null; }

let look: AppLook = DEFAULT_LOOK;
function paint(): void {
  const root = typeof document === 'undefined' ? undefined : document.documentElement;
  if (root?.dataset) root.dataset.look = look;
}
try { look = normalizeLook(localStorage.getItem(LOOK_KEY)) ?? DEFAULT_LOOK; } catch { /* The default works without browser storage. */ }
paint();

/** "plate" is the glass plate look; "classic" is the green look the app had before. Separate from light and dark. */
export function getLook(): AppLook { return look; }
export function isPlateLook(): boolean { return look === 'plate'; }

export function applyLook(choice: AppLook | null | undefined): void {
  look = choice ?? DEFAULT_LOOK;
  try { if (choice) localStorage.setItem(LOOK_KEY, choice); else localStorage.removeItem(LOOK_KEY); } catch { /* Never store private data here. */ }
  paint();
}

/** The colour of the browser's own bar. */
export function browserBarColor(dark: boolean): string {
  if (look === 'plate') return dark ? '#172c24' : '#e5ebde';
  return dark ? '#121e19' : '#effdf4';
}
