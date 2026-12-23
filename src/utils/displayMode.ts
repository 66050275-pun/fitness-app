import { store } from '../store/appState.ts';

/** Detailed mode shows side photos and every analysis detail. Simple mode keeps the scan screens short. */
export function isDetailedMode(): boolean {
  return store.getState().userPreferences?.detailedMode === true;
}

export function toggleDetailedMode(): void {
  store.updateUserPreferences({ detailedMode: !isDetailedMode() });
}
