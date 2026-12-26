import type { sampleMenu } from './menu';

// Compute the nine serving estimates at build time to keep app services out of the page.
declare const __SAMPLE_MENU__: typeof sampleMenu;
export const shares = [0.25, 0.5, 1];
export const dishes = __SAMPLE_MENU__.map((item) => ({
  ...item,
  nutrition: (part: number) => item.portions[shares.indexOf(part)],
}));

export const macros = ['protein', 'carbs', 'fat'] as const;
export const goals = { calories: 2000, protein: 100, carbs: 250, fat: 67 };
export const initial = [1, 0.5, 1];

export function calculate(portions: number[]) {
  const total = { calories: 0, protein: 0, carbs: 0, fat: 0 };
  dishes.forEach((dish, index) => {
    if (!portions[index]) return;
    const nutrition = dish.nutrition(portions[index]);
    for (const key of ['calories', ...macros] as const) total[key] += nutrition[key] ?? 0;
  });
  return total;
}
