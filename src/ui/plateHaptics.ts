import { Capacitor } from '@capacitor/core';
import { isPlateLook } from '../utils/look.ts';
import { nativeHaptics } from './nativeHaptics.ts';

const patterns = { selection: 8, commit: 14, plateClink: [10, 24, 14] };
export type PlateFeedback = keyof typeof patterns;

export function plateHaptic(kind: PlateFeedback, enabled: boolean): void {
  if (!enabled || !isPlateLook() || document.documentElement.classList.contains('reduce-motion')
    || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const fallback = () => {
    try { navigator.vibrate?.(patterns[kind]); } catch { /* Vibration is optional in embedded browsers. */ }
  };
  try {
    if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Haptics')) {
      void nativeHaptics.impact({ style: 'LIGHT' }).catch(fallback);
    } else fallback();
  } catch { fallback(); }
}
