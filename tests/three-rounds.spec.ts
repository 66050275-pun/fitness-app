import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'Asia/Bangkok' });

test('Thai mobile: log, edit, see covered averages, time a plank and export a local backup', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().url().startsWith('http://127.0.0.1:4173/') ? route.continue() : route.abort());
  await page.addInitScript(() => {
    if (localStorage.getItem('three-rounds-fixture')) return;
    localStorage.setItem('three-rounds-fixture', 'yes');
    const date = (days: number) => { const d = new Date(); d.setDate(d.getDate() - days); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };
    const snapshot = { calories: 400, protein: null, carbs: null, fat: null, fiber: null, sugar: null, sodium: null, calorieSource: 'manual' };
    localStorage.setItem('nutriai_ui_language', 'th');
    localStorage.setItem('nutriai_app_data_v2', JSON.stringify({ schemaVersion: 5, onboardingState: { status: 'completed', currentStep: 6 },
      userProfile: { displayName: 'Synthetic reviewer', biologicalSex: 'female', birthDate: '1998-01-01', heightCm: 165, weightKg: 60 },
      userPreferences: { language: 'th', theme: 'light', look: 'plate', reduceMotion: true },
      nutritionGoals: { calorieTarget: 1829, proteinTarget: 137, carbsTarget: 183, fatTarget: 61, waterTarget: 1950 },
      meals: [{ id: 'synthetic-yesterday', name: 'Synthetic takeaway', foodId: 'synthetic-takeaway', date: date(1), time: '12:00', mealType: 'lunch', category: 'other', icon: 'restaurant', foodSource: 'quick_log', nutritionSnapshot: snapshot, ...snapshot }],
      customFoods: [], recentFoods: [], waterByDate: {}, burnedByDate: {},
      weightHistory: [3, 8, 12].map((days, i) => ({ id: `synthetic-weight-${i}`, date: date(days), weightKg: 60 })) }));
  });
  await page.goto('/');
  for (const n of '135792135792') await page.locator(`[data-vault-digit="${n}"]`).click();
  await expect(page.locator('#nav-fab-quick-add')).toBeVisible();
  await expect(page.locator('#nav-tab-fitness')).toBeVisible();
  await expect(page.locator('#dashboard-open-coach')).toBeVisible();
  await page.locator('#nav-fab-quick-add').click();
  expect(await page.locator('.quick-add-primary [data-quick-add-action]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-quick-add-action')))).toEqual(['scan-food', 'search-food', 'quick-log']);
  await page.locator('[data-quick-add-action="search-food"]').click();
  await page.locator('#food-search-input').fill('ข้าวกะเพรา');
  await page.locator('#food-card-local-thai_dish_pad_krapow_pork_egg').click();
  await expect(page.locator('#set-portion-qty-input')).toHaveValue('350');
  await page.locator('#set-portion-submit-btn').click();
  await page.locator('#nav-tab-insights').click();
  await expect(page.locator('.day-plates-average')).toContainText('524');
  await expect(page.locator('.day-plates-average')).toContainText('2/7');
  await expect(page.locator('body')).not.toContainText('โปรตีนต่ำกว่าเป้าหมาย');
  await page.locator('#nav-tab-diary').click();
  await page.locator('[id^="diary-meal-"]').filter({ hasText: 'ข้าวกะเพราหมูสับไข่ดาว' }).click();
  await page.locator('#meal-detail-edit').click();
  await page.locator('#set-portion-qty-input').fill('175');
  await page.locator('#set-portion-submit-btn').click();
  const saved = page.locator('[id^="diary-meal-"]').filter({ hasText: 'ข้าวกะเพราหมูสับไข่ดาว' });
  await expect(saved).toHaveCount(1);
  await expect(saved).toContainText('324');
  await page.locator('#nav-tab-insights').click();
  await expect(page.locator('.day-plates-average')).toContainText('362');
  await page.locator('#nav-tab-fitness').click();
  await page.getByRole('button', { name: /ฝึกทั้งร่างกาย/ }).click();
  await expect(page.locator('body')).toContainText('แพลงก์');
  for (let i = 0; i < 8; i++) await page.locator('#workout-duration-4-down').click();
  await page.getByRole('button', { name: /เริ่มการออกกำลังกาย/ }).click();
  for (let i = 0; i < 4; i++) await page.locator('#active-next-exercise').click();
  await expect(page.locator('#active-hold-countdown')).toHaveText('00:05');
  await page.locator('#active-hold-start').click();
  await expect(page.locator('#active-set-complete-4-0')).toHaveAttribute('aria-pressed', 'true', { timeout: 12_000 });
  await page.locator('#active-workout-finish').click();
  await expect(page.locator('body')).toContainText('5 วินาที');
  await page.getByRole('button', { name: /บันทึกการออกกำลังกายและกลับหน้าหลัก/ }).click();
  await page.locator('#nav-tab-dashboard').click();
  if (await page.locator('#dashboard-tab-nutrition').isVisible()) await page.locator('#dashboard-tab-nutrition').click();
  await page.locator('#dashboard-backup-open').click();
  const download = page.waitForEvent('download');
  await page.locator('#backup-export').click();
  const file = await download;
  const content = JSON.parse(await readFile((await file.path())!, 'utf8'));
  expect(JSON.stringify(content)).not.toContain('Synthetic reviewer');
  await expect(page.locator('#backup-last-export')).not.toContainText('ยังไม่ได้');
  expect(errors).toEqual([]);
});
