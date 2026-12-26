import { expect, test, type Page } from '@playwright/test';

test.use({ hasTouch: true, actionTimeout: 6000 });

async function home(page: Page, language: 'th' | 'en', theme: 'dark' | 'light') {
  await page.addInitScript(({ language, theme }) => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    const nutrition = { calories: 480, protein: 20, carbs: 55, fat: 17 };
    const meal = { ...nutrition, date, category: 'other', icon: 'restaurant', foodSource: 'quick_log' };
    localStorage.setItem('nutriai_ui_language', language);
    localStorage.setItem('nutriai_app_data_v2', JSON.stringify({
      schemaVersion: 5, onboardingState: { status: 'completed', currentStep: 6 },
      userProfile: { displayName: 'Test', biologicalSex: 'female', birthDate: '1990-01-01', heightCm: 165, weightKg: 60, currentWeightKg: 60 },
      userPreferences: { language, theme, look: 'plate', reduceMotion: false, hapticFeedback: true },
      nutritionGoals: { calorieTarget: 2100, proteinTarget: 110, carbsTarget: 220, fatTarget: 70, waterTarget: 2000 },
      meals: [{ ...meal, id: 'one', name: 'ข้าวผัด <rice>', time: '08:00', mealType: 'breakfast', foodId: 'thai_dish_pad_thai_shrimp' },
        { ...meal, id: 'two', name: 'Curry', time: '12:00', mealType: 'lunch', foodId: 'thai_dish_som_tum_thai' }],
      mealPrepBatches: [{ id: 'batch', name: 'Rice', cookedOn: date, ingredients: [{ id: 'rice', name: 'Rice', nutrition }], shares: [1, 1] }],
      sharedTableDraft: { id: 'table', people: 4, mealType: 'dinner', date, updatedAt: now.toISOString(),
        dishes: [{ id: 'curry', name: 'Curry', totalNutrition: nutrition, choice: { kind: 'equal' } }] },
      waterByDate: {}, burnedByDate: {}, customFoods: [], recentFoods: [], weightHistory: [],
    }));
  }, { language, theme });
  await page.goto('/');
  for (const digit of '135792135792') await page.locator(`[data-vault-digit="${digit}"]`).click();
  await expect(page.locator('#plate-meal-one')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => {
    navigator.vibrate = pattern => { document.documentElement.dataset.vibration = String(pattern); return true; };
  });
}

test('plate header, preview, short tap and lock on a Thai phone', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-25T12:00:00Z'));
  await home(page, 'th', 'light');
  await expect(page.locator('.plate-date h1')).toHaveText('ศุกร์ 25 ธ.ค.');
  for (const width of [320, 375, 396, 430, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const bounds = await page.evaluate(() => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(document.querySelector('.plate-date h1')!);
      const date = text.getBoundingClientRect();
      return [date.left - rect('.plate-tabs').right, rect('.plate-header-actions').left - date.right,
        Math.min(...[...document.querySelectorAll('.plate-table .plate-item')].map(item => item.getBoundingClientRect().top)) - rect('.plate-tabs').bottom];
    });
    expect(Math.min(...bounds), String(width)).toBeGreaterThanOrEqual(0);
  }
  const item = page.locator('#plate-meal-one');
  const peek = page.locator('.plate-peek-pill');
  const touch = await page.context().newCDPSession(page);
  const box = (await item.boundingBox())!;
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
  await expect(peek).toContainText('ข้าวผัด <rice>');
  await expect(peek).toContainText('โปรตีน 20');
  await expect(page.locator('html')).toHaveAttribute('data-vibration', '8');
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('#meal-detail-modal-backdrop')).toHaveCount(0);
  await expect(peek).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => window.scrollBy(0, 40));
  await expect(peek).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await item.tap();
  await expect(page.locator('#meal-detail-modal-backdrop')).toBeVisible();
  await page.locator('#meal-detail-modal-backdrop .plate-head button').first().click();
  await item.hover();
  await expect(peek).toBeVisible();
  // Lock without first sending a pointerdown, which would dismiss the preview itself.
  await page.evaluate(() => document.getElementById('plate-lock')!.click());
  await expect(page.locator('#vault-keypad')).toBeVisible();
  await expect(peek).toHaveCount(0);
  await expect(page.locator('[data-peek-title]')).toHaveCount(0);
});

test('the table, wheel, water, shares, fridge and weights settle on the recorded values', async ({ page }) => {
  await home(page, 'en', 'dark');
  const glass = page.locator('.plate-table .plate-glass');
  const kcal = Number(await glass.getAttribute('data-kcal'));
  const startFlip = await page.evaluate(() => {
    window.deleteMeal('two');
    const plate = document.querySelector('.plate-table .plate-glass')!;
    return { kcal: plate.querySelector('strong')!.textContent, durations: plate.getAnimations().map(a => a.effect!.getTiming().duration) };
  });
  expect(startFlip.kcal).toBe(kcal.toLocaleString('en-US'));
  expect(startFlip.durations).toContain(360);
  await expect(glass.locator('strong')).toHaveText((kcal + 480).toLocaleString('en-US'));
  const delays = await page.evaluate(() => {
    document.getElementById('nav-fab-quick-add')!.click();
    return Array.from(document.querySelectorAll('.wheel-part.is-ring'), item => item.getAnimations()[0]?.effect!.getTiming().delay);
  });
  expect(delays).toEqual([40, 56, 72, 88]);
  await expect(page.locator('.add-wheel button.wheel-part')).toHaveCount(9);
  // After More only the ring is new.
  const moved = await page.evaluate(() => {
    document.getElementById('quick-add-more')!.click();
    return ['ring', 'rim', 'middle'].map(kind => [...document.querySelectorAll(`.wheel-part.is-${kind}`)].filter(item => item.getAnimations().length).length);
  });
  expect(moved).toEqual([6, 0, 0]);
  await page.locator('#quick-add-sheet-close').click();
  await page.locator('#dashboard-water-add').click();
  await expect(page.locator('.plate-water')).toHaveAttribute('data-water-ml', '250');
  await expect(page.locator('.plate-water')).toHaveCSS('--water-fill', '12.5%');
  await expect(page.locator('html')).toHaveAttribute('data-vibration', '14');
  await page.evaluate(() => window.openSharedTableToday());
  await page.locator('#shared-quarter-curry').click();
  const initialShare = await page.evaluate(() => {
    document.getElementById('shared-half-curry')!.click();
    return getComputedStyle(document.querySelector('.share-plate')!).getPropertyValue('--share');
  });
  expect(initialShare).toBe('25%');
  await expect(page.locator('.share-plate')).toHaveCSS('--share', '50%');
  await expect(page.locator('.plate-share-tag')).toHaveText('240');
  await page.locator('#shared-percent-curry').click();
  await page.locator('#shared-slider-curry').press('End');
  await expect(page.locator('.share-plate')).toHaveCSS('--share', '100%');
  await expect(page.locator('.plate-share-tag')).toHaveText('480');
  await page.evaluate(() => window.navigateApp('mealPrep'));
  await page.evaluate(() => document.addEventListener('animationstart', event => {
    if (event.animationName === 'plate-box-snap' && event.target instanceof Element) {
      document.documentElement.dataset.snap = event.target.closest('.plate-shelf') ? 'shelf' : 'empty';
    }
  }));
  for (const target of ['shelf', 'empty']) {
    await page.locator('#meal-prep-log-batch').click();
    await page.locator('#meal-prep-log-confirm').click();
    await expect(page.locator('html')).toHaveAttribute('data-snap', target);
  }
  const sweep = await page.evaluate(() => {
    window.navigateApp('profile');
    window.openProfileSubpage('weight_history');
    return document.querySelector('.weight-dial-scale')!.getAnimations().map(a => a.effect!.getTiming().duration);
  });
  expect(sweep).toContain(420);
  await expect(page.locator('.weight-dial .weight-needle')).toBeVisible();
  await page.evaluate(() => { window.navigateApp('fitness'); window.selectWorkoutType('push-day'); window.startWorkout(); });
  const stage = page.locator('.set-stage');
  const start = Number(await stage.getAttribute('data-weight'));
  await page.locator('#active-weight-up').click();
  await expect(stage).toHaveAttribute('data-weight', String(start + 2.5));
  await expect(page.locator('html')).toHaveAttribute('data-vibration', '10,24,14');
  await page.locator('#active-weight-down').click();
  await expect(stage).toHaveAttribute('data-weight', String(start));
  await page.locator('#active-set-done').click();
  await expect(page.locator('html')).toHaveAttribute('data-vibration', '14');
});

test('reduced motion keeps previews and water usable without vibration or movement', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await home(page, 'en', 'light');
  for (const source of ['system', 'app']) {
    if (source === 'app') {
      await page.evaluate(() => window.toggleAppReduceMotion());
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    }
    await page.locator('#dashboard-water-add').click();
    await expect(page.locator('.plate-water-ripple')).toHaveCount(0);
    await page.locator('#plate-meal-one').hover();
    await expect(page.locator('.plate-peek-pill')).toContainText('Protein 20');
    await page.locator('#nav-fab-quick-add').click();
    await expect(page.locator('.add-wheel')).toBeVisible();
    expect(await page.locator('.add-wheel').evaluate(node => node.getAnimations({ subtree: true }).length)).toBe(0);
    await page.locator('#quick-add-sheet-close').click();
    await expect(page.locator('html')).not.toHaveAttribute('data-vibration', /.+/);
  }
  await page.evaluate(() => { window.toggleAppReduceMotion(); window.setAppLook('classic'); });
  await expect(page.locator('.plate-table, .plate-water, [data-peek-title]')).toHaveCount(0);
  await page.locator('#nav-fab-quick-add').click();
  await expect(page.locator('.quick-add-action-grid')).toBeVisible();
  await expect(page.locator('.add-wheel')).toHaveCount(0);
  await expect(page.locator('html')).not.toHaveAttribute('data-vibration', /.+/);
});
