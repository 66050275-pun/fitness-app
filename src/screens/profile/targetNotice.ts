/** Says what a saved goal or activity level did to the daily targets, with a way back. */
import { tr } from '../../i18n/index.ts';
import { store, type TargetUpdate } from '../../store/appState.ts';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';

const whole = (value: number) => formatDisplayNumber(value, 0);

export function announceTargetUpdate(update: TargetUpdate | null): void {
  if (!update || update.status === 'unchanged') return;
  const close = () => store.closeProfileConfirmModal();

  if (update.status === 'updated') {
    const { previous, next, maintenance, adjustment } = update;
    const difference = `${adjustment > 0 ? '+' : adjustment < 0 ? '−' : '±'}${whole(Math.abs(adjustment))}`;
    store.openProfileConfirmModal({
      icon: 'track_changes',
      title: tr('Daily target updated'),
      message: tr('{0} → {1} kcal a day: about {2} kcal used, {3} for your goal. Protein {4} g · Carbs {5} g · Fat {6} g.',
        whole(previous.calorieTarget), whole(next.calorieTarget), whole(maintenance), difference,
        whole(next.proteinTarget), whole(next.carbsTarget), whole(next.fatTarget)),
      cancelLabel: tr('Keep {0} kcal', whole(previous.calorieTarget)),
      onCancel: () => { store.updateNutritionGoals(previous); close(); },
      confirmLabel: tr('OK'),
      confirmColorClass: 'bg-primary text-white',
      onConfirm: close,
    });
    return;
  }

  const missing = update.status === 'missing_profile';
  store.openProfileConfirmModal({
    icon: 'info',
    title: tr('Daily target not changed'),
    message: missing
      ? tr('Automatic estimates need your age, height, weight and a female or male calculation profile.')
      : tr("This plan's protein and fat targets do not fit your estimated energy. Review your goal or set the target yourself."),
    cancelLabel: tr('Close'),
    confirmLabel: missing ? tr('Add details') : tr('Set target'),
    confirmColorClass: 'bg-primary text-white',
    onConfirm: () => {
      close();
      store.closeQuickAdd();
      store.setScreen('profile');
      store.setProfileSubpage(missing ? 'personal_info' : 'nutrition_goals');
    },
  });
}
