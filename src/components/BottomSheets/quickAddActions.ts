/**
 * App-owned actions for the center navigation button.
 * Labels stay as translation keys; rendering uses the currently selected language.
 * Routing belongs to window.selectQuickAddAction so the menu remains presentation-only.
 */
export type QuickAddActionId =
  | 'scan-food'
  | 'scan-barcode'
  | 'search-food'
  | 'quick-log'
  | 'create-food'
  | 'log-weight'
  | 'meal-prep'
  | 'shared-table'
  | 'more';

export interface QuickAddAction {
  readonly id: QuickAddActionId;
  readonly icon: string;
  readonly label: string;
  readonly description: string;
  /** The plate look: a word or two that fits on a round button, and its own icon. */
  readonly plate?: { readonly label: string; readonly icon?: string };
  readonly badge?: 'Setup pending' | 'Prototype';
}

/** Six standard destinations in a grid, then full-width Meal prep, Shared dishes and More rows. */
export const QUICK_ADD_ACTIONS: readonly QuickAddAction[] = [
  {
    id: 'scan-food',
    icon: 'photo_camera',
    label: 'Scan Food',
    description: 'Identify a meal with your camera',
    badge: 'Setup pending',
  },
  {
    id: 'scan-barcode',
    plate: { label: 'plate-add-barcode' },
    icon: 'barcode_scanner',
    label: 'Scan Barcode',
    description: 'Scan a packaged food label',
    badge: 'Prototype',
  },
  {
    id: 'search-food',
    plate: { label: 'plate-add-search' },
    icon: 'search',
    label: 'Search Food',
    description: 'Find food from the nutrition database',
  },
  {
    id: 'quick-log',
    plate: { label: 'Quick Log', icon: 'edit' },
    icon: 'edit_note',
    label: 'Quick Log',
    description: 'Enter calories and macros manually',
  },
  {
    id: 'create-food',
    plate: { label: 'Create Food', icon: 'ramen_dining' },
    icon: 'add_box',
    label: 'Create Food',
    description: 'Create foods with custom portions (e.g. scoops, bowls, slices)',
  },
  {
    id: 'log-weight',
    plate: { label: 'plate-add-weight', icon: 'balance' },
    icon: 'monitor_weight',
    label: 'Log Weight',
    description: 'Record current body weight',
  },
  {
    id: 'meal-prep',
    plate: { label: 'plate-add-prep', icon: 'ac_unit' },
    icon: 'kitchen',
    label: 'Meal prep',
    description: 'Log a box from food you cooked ahead',
  },
  {
    id: 'shared-table',
    plate: { label: 'Shared dishes' },
    icon: 'groups',
    label: 'Shared dishes',
    description: 'Log your share of dishes everyone ate from',
  },
  {
    id: 'more',
    plate: { label: 'plate-add-more', icon: 'pending' },
    icon: 'more_horiz',
    label: 'More',
    description: 'Explore Special Program tools for Mini Cut and Lean Bulk',
  },
];
