import { test, expect } from '@playwright/test';

for (const look of ['plate', 'classic'] as const) {
  test(`${look}: edit a meal through Diary, keep one record, and show the new day and amount`, async ({ page }) => {
    test.setTimeout(90_000);
    page.setDefaultTimeout(15_000);
    await page.addInitScript(look => {
      const date = new Date();
      const localKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      localStorage.setItem('nutriai_app_data_v2', JSON.stringify({
        schemaVersion: 9, onboardingState: { status: 'completed', currentStep: 6 },
        userProfile: { displayName: 'SYNTHETIC-MEAL-EDIT', biologicalSex: 'female', birthDate: '1990-01-01', heightCm: 165, weightKg: 60 },
        userPreferences: { language: 'en', reduceMotion: true, theme: 'light', look },
        meals: [{ id: 'synthetic-edit', foodId: 'synthetic-food', foodName: 'Rice test', name: 'Rice test', category: '350 g',
          date: localKey(date), time: '12:30', mealType: 'lunch', loggedAt: date.toISOString(), foodSource: 'custom', icon: 'restaurant',
          calories: 600, protein: 24, carbs: 0, fat: 20,
          nutritionSnapshot: { calories: 600, protein: 24, carbs: null, fat: 20, fiber: 4, sodium: 1200 },
          portion: { foodId: 'synthetic-food', quantity: 350, unit: 'g', baseAmount: 350, baseUnit: 'g', servingDescription: '350 g' } }],
        customFoods: [], recentFoods: [], waterByDate: {}, burnedByDate: {}, weightHistory: []
      }));
    }, look);
    // Synthetic fixture never uses the user's real diary or contacts a billing service.
    await page.route('**/*', route => route.request().url().startsWith('http://127.0.0.1:4173/') ? route.continue() : route.abort());
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/');
    await expect(page.locator('#vault-keypad')).toBeVisible();
    for (let i = 0; i < 2; i++) {
      for (const digit of '135792') await page.locator(`[data-vault-digit="${digit}"]`).click();
      if (i === 0) await expect(page.locator('#vault-heading')).toContainText('Re-enter your passcode');
    }
    await page.locator('#nav-tab-diary').click();
    const meal = page.locator('#diary-meal-synthetic-edit');
    await expect(meal).toBeVisible();
    await meal.click();
    await page.locator('#meal-detail-edit').click();
    const edit = page.locator('#set-portion-modal-backdrop');
    await expect(edit).toBeVisible();
    await expect(page.locator('#meal-edit-name')).toHaveValue('Rice test');
    await expect(page.locator('#set-portion-qty-input')).toHaveValue('350');
    await expect(page.locator('#meal-edit-carbs')).toHaveValue('');

    await page.locator('#set-portion-qty-input').fill('175');
    await expect(page.locator('#meal-edit-calories')).toHaveValue('300');
    await expect(page.locator('#meal-edit-protein')).toHaveValue('12');
    await edit.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(edit).toBeHidden();
    await expect(page.locator('#meal-detail-modal-backdrop')).toBeVisible();
    await page.locator('#meal-detail-edit').click();
    await expect(page.locator('#set-portion-qty-input')).toHaveValue('350');

    await page.locator('#set-portion-qty-input').fill('175');
    await page.locator('#meal-edit-name').fill('Corrected rice');
    await page.locator('#meal-edit-protein').fill('');
    await page.locator('#meal-edit-carbs').fill('0');
    await page.locator('#meal-edit-fat').fill('-2');
    await expect(page.locator('#set-portion-submit-btn')).toBeDisabled();
    await page.locator('#meal-edit-fat').fill('10');
    await expect(page.locator('#set-portion-submit-btn')).toBeEnabled();

    const yesterday = await page.evaluate(() => {
      const d = new Date(); d.setDate(d.getDate() - 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    });
    await page.locator('#set-portion-date').fill(yesterday);
    await page.locator('#set-portion-time').fill('18:40');
    await edit.getByRole('button', { name: /^dinner$/i }).click();
    await page.locator('#set-portion-submit-btn').click();
    await expect(edit).toBeHidden();
    await expect(meal).toHaveCount(1);
    await expect(meal).toContainText('Corrected rice');
    await expect(meal).toContainText('300');
    await meal.click();
    await expect(page.locator('#meal-detail-modal-backdrop')).toContainText('Edited after logging');
    await expect(page.locator('#meal-detail-modal-backdrop')).toContainText('175 g');
    await page.locator('#meal-detail-edit').click();
    await expect(page.locator('#set-portion-date')).toHaveValue(yesterday);
    await expect(page.locator('#set-portion-time')).toHaveValue('18:40');
    await expect(page.locator('#meal-edit-protein')).toHaveValue('');
    await expect(page.locator('#meal-edit-carbs')).toHaveValue('0');
    await edit.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(errors).toEqual([]);
  });
}
