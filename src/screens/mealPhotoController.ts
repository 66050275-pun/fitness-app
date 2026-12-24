/** Window bindings for meal photos: the "Add photo" rows, meal details, the viewer and the settings. */
import { tr } from '../i18n/index.ts';
import { store } from '../store/appState.ts';
import { isVaultUnlocked } from '../services/privateStorage.ts';
import { onMealPhotosChange } from '../services/mealPhotoStore.ts';
import type { PhotoSlot } from '../services/mealPhotoDrafts.ts';
import { hydrateMealPhotos } from '../ui/mealPhotoHydration.ts';
import type { FullPhotoDays } from '../types/index.ts';

declare global {
  interface Window {
    pickMealPhoto: (id: string, camera: boolean) => void;
    pickedMealPhoto: (target: string, input: HTMLInputElement) => void;
    removeMealPhotoDraft: (slot: PhotoSlot) => void;
    removeMealPhoto: (mealId: string) => void;
    openMealPhoto: (photoId: string, name: string) => void;
    closeMealPhoto: () => void;
    setFullPhotoDays: (days: string) => void;
    confirmDeleteFullPhotos: () => void;
    confirmDeleteAllPhotos: () => void;
  }
}

const SLOTS: readonly string[] = ['portion', 'quickLog', 'sharedDish', 'mealPrep'] satisfies PhotoSlot[];

function ask(title: string, message: string, confirmLabel: string, onConfirm: () => void): void {
  store.openProfileConfirmModal({ title, message, confirmLabel, confirmColorClass: 'bg-error text-white',
    onConfirm: () => { store.closeProfileConfirmModal(); onConfirm(); } });
}

export function bindMealPhotos(): void {
  const focus = (id: string) => document.getElementById(id)?.focus({ preventScroll: true });
  window.pickMealPhoto = (id, camera) => {
    // Not `disabled` while a photo is being prepared: that would throw the keyboard focus to the dialog's Close button.
    if (document.getElementById(`${id}-${camera ? 'take' : 'choose'}`)?.getAttribute('aria-disabled')) return;
    const input = document.getElementById(`${id}-${camera ? 'camera' : 'gallery'}`);
    if (input instanceof HTMLInputElement) input.click();
  };
  window.pickedMealPhoto = (target, input) => {
    const file = input.files?.[0]; input.value = '';
    if (!file || !isVaultUnlocked()) return;
    if (target.startsWith('meal:')) void store.changeMealPhoto(target.slice(5), file);
    else if (SLOTS.includes(target)) void store.choosePhotoDraft(target as PhotoSlot, file);
  };
  window.removeMealPhotoDraft = slot => { store.removePhotoDraft(slot); focus(`meal-photo-${slot}-choose`); };
  window.removeMealPhoto = mealId => { store.removeMealPhoto(mealId); focus('meal-photo-detail-choose'); };
  window.openMealPhoto = (photoId, name) => store.openMealPhotoViewer(photoId, name);
  window.closeMealPhoto = () => store.closeMealPhotoViewer();
  window.setFullPhotoDays = days => store.updateUserPreferences({ fullPhotoDays: Number(days) as FullPhotoDays });
  window.confirmDeleteFullPhotos = () => ask(tr('Delete full-size photos now?'),
    tr('The small photos on your meals stay. Full-size photos cannot be brought back.'), tr('Delete full-size photos'), () => { void store.deleteFullMealPhotos(); });
  window.confirmDeleteAllPhotos = () => ask(tr('Delete all meal photos?'),
    tr('Your meals stay. Their photos cannot be brought back.'), tr('Delete all meal photos'), () => { void store.deleteAllPhotos(); });
  onMealPhotosChange(() => { if (isVaultUnlocked()) hydrateMealPhotos(true); });
}
