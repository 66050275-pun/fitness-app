// Two loopback origins and a temporary browser profile. Never use a real vault.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({ acceptDownloads: true });
  page.setDefaultTimeout(20000);
  const port = Number(process.env.PORT || 8080);
  const pin = '135792';
  async function visit(host) {
    const origin = `http://${host}:${port}`;
    assert.equal((await page.request.get(origin + '/_stcore/health')).status(), 200);
    await page.goto(origin);
    const app = page.frameLocator('iframe[srcdoc]').first();
    await app.locator('#vault-restore').waitFor({ state: 'attached' });
    return app;
  }
  async function unlock(app, digits) {
    for (const digit of digits) await app.locator(`[data-vault-digit="${digit}"]`).click();
    await app.locator('#vault-lock:visible, #plate-lock:visible').first().waitFor();
  }
  async function backup(app) {
    const download = page.waitForEvent('download');
    await app.locator('body').evaluate(() => window.exportAppData());
    return readFile(await (await download).path());
  }
  const oldApp = await visit('127.0.0.1');
  await unlock(oldApp, pin + pin);
  const file = await backup(oldApp);
  const newApp = await visit('localhost');
  await newApp.locator('#vault-restore').setInputFiles({ name: 'test.json', mimeType: 'application/json', buffer: file });
  await newApp.locator('#vault-restore').waitFor({ state: 'detached' });
  await unlock(newApp, pin);
  const restored = await backup(newApp);
  const original = JSON.parse(file);
  assert.equal(original.format, "nutriai-encrypted-vault");
  assert.ok(original.salt && original.ciphertext);
  assert.equal(JSON.parse(restored).salt, original.salt);
  console.log('Web health, vault creation, encrypted download and restore on another origin passed.');
} finally {
  await browser.close();
}
