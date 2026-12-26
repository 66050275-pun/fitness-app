import { registerPlugin } from '@capacitor/core';

interface NativeHaptics {
  impact(options: { style: 'LIGHT' }): Promise<void>;
  notification(options: { type: 'ERROR' }): Promise<void>;
}
export const nativeHaptics = registerPlugin<NativeHaptics>('Haptics');
