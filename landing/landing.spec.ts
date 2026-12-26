import { expect, test } from '@playwright/test';

test('portions, macros, removal, reset and language are independent from the vault', async ({ page }) => {
  const loaded: string[] = [];
  page.on('request', (request) => loaded.push(request.url()));
  await page.goto('/');
  await page.locator('.intro a[href="#demo"]').click();
  const remaining = page.locator('#remaining');
  await expect(remaining).toHaveText('1,020');
  await page.locator('[data-part="0.5"]').click();
  await expect(remaining).toHaveText('1,295');
  await expect(page.locator('.bars .protein b')).toHaveText('25 g');
  await page.locator('[data-part="0.25"]').click();
  await expect(remaining).toHaveText('1,432');
  await page.locator('[data-toggle="1"]').click();
  await expect(remaining).toHaveText('1,726');
  await page.locator('[data-toggle="1"]').click();
  await expect(remaining).toHaveText('1,138');
  await page.locator('header [data-lang=th]').click();
  await expect(remaining).toHaveText('1,138');
  await expect(page.locator('.portion h3')).toHaveText('ข้าวมันไก่');
  await page.locator('[data-reset]').click();
  await expect(remaining).toHaveText('1,020');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'th');
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(['nutriai_landing_language']);
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
  expect(loaded.every((url) => url.startsWith('http://127.0.0.1:4184/') && !/\/app\/|\.wasm/.test(url))).toBe(
    true,
  );
});

test('responsive navigation, keyboard, reduced motion and real screenshots', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  for (const lang of ['en', 'th']) {
    await page.locator('header [data-lang=' + lang + ']').click();
    for (const width of [320, 375, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.body.scrollWidth), lang + width).toBe(width);
    }
    for (const img of await page.locator('.feature img').all()) {
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(390);
    }
  }
  await page.setViewportSize({ width: 375, height: 844 });
  const menu = page.locator('.menu');
  await menu.press('Enter');
  await expect(page.locator('#links')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#links')).toBeHidden();
  await page.locator('[data-part="0.5"]').press('Enter');
  await expect(page.locator('#remaining')).toHaveText('1,295');
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('the standalone Open App link reaches the PIN screen', async ({ page }) => {
  await page.goto('/');
  const destination = await page.locator('header .app-link').getAttribute('href');
  test.skip(destination !== './app/', 'External app deployment');
  await page.locator('header .app-link').click();
  await expect(page.locator('#vault-keypad')).toBeVisible();
});
