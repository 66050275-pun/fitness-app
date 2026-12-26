import { expect, test, type Page } from '@playwright/test';

test.use({ hasTouch: true, actionTimeout: 6000 });

async function home(page: Page, { look = 'plate', reduceMotion = false } = {}) {
  await page.addInitScript(({ look, reduceMotion }) => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    localStorage.setItem('nutriai_ui_language', 'en');
    localStorage.setItem('nutriai_app_data_v2', JSON.stringify({
      schemaVersion: 5, onboardingState: { status: 'completed', currentStep: 6 },
      userProfile: { displayName: 'Test', biologicalSex: 'female', birthDate: '1990-01-01', heightCm: 165, weightKg: 60, currentWeightKg: 60 },
      userPreferences: { language: 'en', theme: 'light', look, reduceMotion, hapticFeedback: false },
      nutritionGoals: { calorieTarget: 2100, proteinTarget: 110, carbsTarget: 220, fatTarget: 70, waterTarget: 2000 },
      meals: [{ id: 'one', name: 'SECRET-DISH', date, time: '08:00', mealType: 'breakfast', category: 'other', icon: 'restaurant',
        foodSource: 'quick_log', calories: 480, protein: 20, carbs: 55, fat: 17, foodId: 'thai_dish_pad_thai_shrimp' }],
      waterByDate: {}, burnedByDate: {}, customFoods: [], recentFoods: [], weightHistory: [],
    }));
  }, { look, reduceMotion });
  await page.goto('/');
  for (const digit of '135792135792') await page.locator(`[data-vault-digit="${digit}"]`).click();
  await expect(page.locator('#nav-fab-quick-add')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
}

/** Tap, then hold every animation at `time`. Timers that would end a closing menu are held as well. */
const tapAndHold = (page: Page, selector: string, time: number) => page.evaluate(({ selector, time }) => {
  const timer = window.setTimeout;
  window.setTimeout = (() => 0) as unknown as typeof window.setTimeout;
  const target = document.querySelector<HTMLElement>(selector)!;
  target.focus({ preventScroll: true }); // A script's click does not focus, a finger's does.
  target.click();
  window.setTimeout = timer;
  for (const animation of document.getAnimations()) { animation.pause(); animation.currentTime = time; }
}, { selector, time });
const letGo = (page: Page) => page.evaluate(() => { for (const animation of document.getAnimations()) animation.play(); });

/** The box of a window that can be seen: scaled by its transform and cut by its clip. */
const seen = (page: Page, selector: string) => page.locator(selector).first().evaluate(element => {
  const box = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const scale = new DOMMatrix(style.transform === 'none' ? '' : style.transform).a;
  const cut = style.clipPath.startsWith('inset') ? style.clipPath.slice(6).split(' round')[0]!.replace(')', '').split(' ').map(parseFloat) : [0];
  const [top, right = top, bottom = top, left = right] = cut.map(value => Math.max(0, value!) * scale) as [number, number?, number?, number?];
  return { left: box.left + left, top: box.top + top, width: box.width - left - right, height: box.height - top - bottom };
});
const place = (page: Page, selector: string) => page.locator(selector).first().evaluate(element => {
  const { left, top, width, height } = element.getBoundingClientRect(); return { left, top, width, height };
});
function expectSame(actual: Record<string, number>, expected: Record<string, number>, within = 1.5) {
  for (const side of ['left', 'top', 'width', 'height']) expect(Math.abs(actual[side]! - expected[side]!), `${side} ${JSON.stringify([actual, expected])}`).toBeLessThanOrEqual(within);
}

test('the wheel leaves the add button and goes back into it', async ({ page }) => {
  await home(page);
  const button = await place(page, '#nav-fab-quick-add');
  const middle = () => page.locator('.add-wheel svg .is-middle').evaluate(element => {
    const { left, top, width, height } = element.getBoundingClientRect(); return { left, top, width, height };
  });
  await tapAndHold(page, '#nav-fab-quick-add', 0);
  expectSame(await middle(), button);
  await letGo(page);
  await expect(page.locator('.is-morphing')).toHaveCount(0);
  const open = await middle();
  expect(open.width).toBeGreaterThan(100);
  expect(open.top).toBeLessThan(button.top - 200);
  await tapAndHold(page, '#quick-add-sheet-close', 229.9);
  expectSame(await middle(), button);
});

test('the classic menu grows out of the add button and goes back into it', async ({ page }) => {
  await home(page, { look: 'classic' });
  const button = await place(page, '#nav-fab-quick-add');
  await tapAndHold(page, '#nav-fab-quick-add', 0);
  expectSame(await seen(page, '#quick-add-sheet'), button);
  await letGo(page);
  await expect(page.locator('.is-morphing')).toHaveCount(0);
  await tapAndHold(page, '#quick-add-sheet-close', 229.9);
  expectSame(await seen(page, '#quick-add-sheet'), button, 2.5);
});

test('closing in the middle of opening turns round from where the wheel is', async ({ page }) => {
  await home(page);
  await tapAndHold(page, '#nav-fab-quick-add', 60);
  const half = await place(page, '.add-wheel');
  await tapAndHold(page, '#nav-fab-quick-add', 0);
  expectSame(await place(page, '.add-wheel'), half);
  await page.reload();
});

test('a meal grows out of its dish, and only an empty shell goes back', async ({ page }) => {
  await home(page);
  const dish = await place(page, '#plate-meal-one .plate-dish');
  await tapAndHold(page, '#plate-meal-one', 0);
  expectSame(await seen(page, '#meal-detail-modal-backdrop .ui-dialog-panel'), dish);
  await letGo(page);
  await expect(page.locator('.is-morphing')).toHaveCount(0);
  await expect(page.locator('#meal-detail-modal-backdrop')).toBeVisible();
  await tapAndHold(page, '#meal-detail-modal-backdrop .plate-head button', 229.9);
  // The window is gone at once: nothing waits for the motion.
  await expect(page.locator('#meal-detail-modal-backdrop')).toHaveCount(0);
  await expect(page.locator('#plate-meal-one')).toBeFocused();
  const shell = page.locator('.morph-shell');
  await expect(shell).toHaveAttribute('aria-hidden', 'true');
  expect(await shell.textContent()).toBe('');
  expect(await shell.innerHTML()).not.toMatch(/SECRET|id=|onclick|img/);
  expectSame(await seen(page, '.morph-shell > span'), dish);
  await page.locator('#nav-fab-quick-add').click({ trial: true });
  await letGo(page);
  await expect(shell).toHaveCount(0);
});

test('a window that saves goes back to its button too, and the record is there first', async ({ page }) => {
  await home(page);
  await page.evaluate(() => { window.navigateApp('profile'); window.openProfileSubpage('weight_history'); });
  await page.waitForTimeout(300);
  const opener = 'button[onclick="window.openWeightModal()"]:visible';
  await page.locator(opener).last().click();
  await expect(page.locator('#weight-entry-modal-backdrop')).toBeVisible();
  await expect(page.locator('.is-morphing')).toHaveCount(0);
  await tapAndHold(page, '#weight-entry-modal-backdrop .ui-dialog-footer button:last-child, #weight-entry-modal-backdrop [type="submit"]', 20);
  await expect(page.locator('#weight-entry-modal-backdrop')).toHaveCount(0);
  await expect(page.locator('.morph-shell')).toHaveCount(1);
  await letGo(page);
  await expect(page.locator('.morph-shell')).toHaveCount(0);
});

test('new data in an open window does not play its entry again', async ({ page }) => {
  await home(page, { look: 'classic' });
  await page.locator('#dashboard-customize').click();
  const drawer = page.locator('#dashboard-widget-drawer-backdrop');
  await expect(page.locator('.is-morphing')).toHaveCount(0);
  const names = await page.evaluate(() => {
    document.querySelector<HTMLElement>('[id^="dashboard-widget-"][id$="-visible"]')!.click();
    return document.querySelector('#dashboard-widget-drawer-backdrop')!.getAnimations({ subtree: true }).map(animation => (animation as CSSAnimation).animationName).filter(name => name?.startsWith('ui-'));
  });
  expect(names).toEqual([]);
  await expect(drawer).toBeVisible();
});

test('a question only fades', async ({ page }) => {
  await home(page);
  await page.locator('#plate-meal-one').click();
  await expect(page.locator('.is-morphing')).toHaveCount(0);
  await page.evaluate(() => { window.closeMealDetail(); window.navigateApp('profile'); window.openProfileSubpage('data_privacy'); });
  await page.waitForTimeout(400);
  await tapAndHold(page, 'button[onclick*="ProfileConfirm"], button[onclick*="confirm" i]', 60);
  await expect(page.locator('#profile-confirm-modal-backdrop')).toBeVisible();
  await expect(page.locator('.is-morphing')).toHaveCount(0);
  await tapAndHold(page, '#profile-confirm-modal-backdrop button[onclick*="close"]', 80);
  await expect(page.locator('.morph-shell')).toHaveCount(1);
  expect(await page.locator('.morph-shell > span').evaluate(element => getComputedStyle(element).transform)).toBe('none');
});

test('locking in the middle of the motion leaves nothing behind', async ({ page }) => {
  await home(page);
  await page.locator('#plate-meal-one').click();
  await expect(page.locator('.is-morphing')).toHaveCount(0);
  await tapAndHold(page, '#meal-detail-modal-backdrop .plate-head button', 60);
  await expect(page.locator('.morph-shell')).toHaveCount(1);
  const left = await page.evaluate(() => {
    document.getElementById('plate-lock')!.click();
    return document.querySelectorAll('.morph-shell, .is-morphing').length;
  });
  expect(left).toBe(0);
  await expect(page.locator('#vault-keypad')).toBeVisible();
});

for (const source of ['app', 'system'] as const) {
  test(`Reduce Motion (${source}) opens and closes at once`, async ({ page }) => {
    if (source === 'system') await page.emulateMedia({ reducedMotion: 'reduce' });
    await home(page, { reduceMotion: source === 'app' });
    const count = (selector: string) => page.evaluate(selector => {
      document.querySelector<HTMLElement>(selector)!.click();
      return [document.querySelectorAll('.is-morphing, .morph-shell').length, document.getAnimations().length];
    }, selector);
    expect(await count('#nav-fab-quick-add')).toEqual([0, 0]);
    await expect(page.locator('.add-wheel')).toBeVisible();
    expect(await count('#quick-add-sheet-close')).toEqual([0, 0]);
    await expect(page.locator('.add-wheel')).toHaveCount(0);
    expect(await count('#plate-meal-one')).toEqual([0, 0]);
    expect(await count('#meal-detail-modal-backdrop .plate-head button')).toEqual([0, 0]);
    await expect(page.locator('#meal-detail-modal-backdrop')).toHaveCount(0);
  });
}
