import { tr } from '../i18n/index.ts';
import type { DayContextId } from '../types/index.ts';

/**
 * Short, practical tips for a day that did not go to plan.
 * No fasting, no "burning it off", no good/bad food labels and no diagnosis.
 */
export const DAY_CONTEXT_META: Record<DayContextId, { label: string; icon: string; tips: readonly string[] }> = {
  eating_out: { label: 'Eating out', icon: 'celebration', tips: [
    'Look at the menu first and choose a dish you will enjoy.',
    'Add a vegetable or protein dish to share if one is on offer.',
    'Eat at your own pace and stop when you feel comfortably full.',
  ] },
  travel: { label: 'Travelling', icon: 'flight', tips: [
    'Pack a simple snack, such as fruit or nuts, for long stretches.',
    'Keep a water bottle with you and sip through the day.',
    'On the road, pick the most filling option that is available.',
  ] },
  no_time_to_cook: { label: 'No time to cook', icon: 'timer', tips: [
    'Pair a ready meal with eggs, yoghurt or tofu for extra protein.',
    'Frozen or pre-cut vegetables make a side dish with no prep.',
    'Log a quick meal now so the rest of the day stays simple.',
  ] },
};

export function getDayContextTips(id: DayContextId): string[] {
  return DAY_CONTEXT_META[id].tips.map(tip => tr(tip));
}
