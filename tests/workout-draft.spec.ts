import { expect, test, type Locator, type Page } from '@playwright/test';

test.use({ hasTouch: true, actionTimeout: 6000 });

type AppWindow = Window & { navigateApp(screen: string): void; selectWorkoutType(id: string): void; startWorkout(): void };
const enterPin = async (page: Page, digits = '135792') => { for (const digit of digits) await page.locator(`[data-vault-digit="${digit}"]`).click(); };

/** The app with a Push Day workout that has just been started. */
async function train(page: Page, { look = 'plate', language = 'en' } = {}) {
  await page.addInitScript(({ look, language }) => {
    if (localStorage.getItem('seeded')) return;
    localStorage.setItem('seeded', '1');
    localStorage.setItem('nutriai_ui_language', language);
    localStorage.setItem('nutriai_app_data_v2', JSON.stringify({ schemaVersion: 5, onboardingState: { status: 'completed', currentStep: 6 },
      userProfile: { displayName: 'Test', biologicalSex: 'female', birthDate: '1990-01-01', heightCm: 165, weightKg: 60, currentWeightKg: 60 },
      userPreferences: { language, theme: 'light', look, reduceMotion: true, hapticFeedback: false } }));
  }, { look, language });
  await page.goto('/');
  await enterPin(page, '135792135792');
  await expect(page.locator('#nav-fab-quick-add')).toBeVisible();
  await page.evaluate(() => { const app = window as unknown as AppWindow; app.navigateApp('fitness'); app.selectWorkoutType('push-day'); app.startWorkout(); });
  await expect(page.locator('#active-workout-timer-display')).toBeVisible();
}
const question = (page: Page) => page.locator('#unfinished-workout-backdrop');
/** The new look has no lock button on a workout, so this presses the one that its other pages press. */
const lock = async (page: Page) => { await page.locator('#vault-lock').dispatchEvent('click'); await expect(page.locator('#vault-heading')).toBeVisible(); };
const weight = (page: Page, set: number) => page.locator(`#active-set-weight-0-${set}`);
/** Types and leaves the field. The new look draws the page again a moment later, which a script could type into. */
const enter = async (field: Locator, value: string) => { await field.fill(value); await field.evaluate(input => { input.blur(); return new Promise(done => { setTimeout(done); }); }); };
const openFields = async (page: Page, look: string) => { if (look === 'plate') await page.locator('.plate-details summary').first().click(); };

for (const look of ['plate', 'classic']) {
  test(`${look}: a workout goes on after the lock, and only an answer closes the question`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await train(page, { look, language: 'th' });
    await openFields(page, look);
    await enter(weight(page, 0), '42.5');
    await enter(page.locator('#active-set-reps-0-0'), '9');
    await page.locator('#active-set-complete-0-0').click();
    if (look === 'classic') await page.locator('#rest-timer-back').click();
    await lock(page);
    // Nothing of it can be read from the outside.
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/workout_draft|42\.5/);
    await enterPin(page);

    await expect(question(page)).toBeVisible();
    await expect(page.locator('#unfinished-workout-resume')).toHaveText('ทำต่อ');
    await expect(page.locator('#unfinished-workout-discard')).toHaveText('ทิ้ง');
    await expect(page.locator('#unfinished-workout-resume')).toBeFocused();
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.dispatchEvent(new Event('backbutton')));
    await question(page).click({ position: { x: 20, y: 120 } });
    await expect(question(page)).toBeVisible();

    await page.locator('#unfinished-workout-resume').click();
    await expect(question(page)).toHaveCount(0);
    await expect(page.locator('#active-set-complete-0-0')).toHaveAttribute('aria-pressed', 'true');
    await openFields(page, look);
    await expect(weight(page, 0)).toHaveValue('42.5');
    await expect(page.locator('#active-set-reps-0-0')).toHaveValue('9');
    expect(errors).toEqual([]);
  });
}

test('a weight that was only typed is not lost when the app locks by itself', async ({ page }) => {
  await page.clock.install();
  await train(page);
  await openFields(page, 'plate');
  await weight(page, 1).fill('37.5'); // The field is never left.
  await page.clock.fastForward('05:01');
  await expect(page.locator('#vault-heading')).toBeVisible();
  await enterPin(page);
  await page.locator('#unfinished-workout-resume').click();
  await openFields(page, 'plate');
  await expect(weight(page, 1)).toHaveValue('37.5');
});

test('a phone that slept for an hour does not add the hour', async ({ page }) => {
  await page.clock.install();
  await train(page);
  await page.clock.fastForward('01:00:00');
  await expect(page.locator('#vault-heading')).toBeVisible();
  await page.clock.fastForward('30:00');
  await enterPin(page);
  await page.locator('#unfinished-workout-resume').click();
  // Five minutes until the lock was due, and the seconds that this test itself takes.
  await expect(page.locator('#active-workout-timer-display')).toHaveText(/^05:[0-2]\d$/);
  await page.locator('#active-set-complete-0-0').click();
  await page.locator('#active-workout-finish').click();
  await expect(page.locator('main')).toContainText('5 min');
});

test('a summary that is not saved yet waits as well, also when the page was closed', async ({ page }) => {
  await train(page);
  await page.locator('#active-set-complete-0-0').click();
  await page.locator('#active-workout-finish').click();
  await expect(page.locator('#vault-save-state')).toHaveText(/Saved/);
  await page.reload();
  await enterPin(page);
  await expect(question(page)).toContainText('This workout is not saved yet');
  await page.locator('#unfinished-workout-resume').click();
  await expect(page.locator('main')).toContainText('Total Sets');
  await lock(page); await enterPin(page);
  await page.locator('#unfinished-workout-discard').click();
  await expect(question(page)).toHaveCount(0);
  await expect(page.locator('#nav-fab-quick-add')).toBeVisible();
  await lock(page); await enterPin(page);
  await expect(page.locator('#nav-fab-quick-add')).toBeVisible();
  await expect(question(page)).toHaveCount(0);
});
