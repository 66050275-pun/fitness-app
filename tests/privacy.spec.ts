import { test, expect, type FrameLocator, type Page, type Route } from '@playwright/test';
const pin = '135792';
const wrongPin = '246813';
const attack = `');window.__injected=1;//\"><img src=x onerror="window.__injected=1">`;
// Written out in full, not built from vite.config.ts: any change to what the page may load must be made here too.
const policy = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://images.openfoodfacts.org/images/products/ https://static.openfoodfacts.org/images/products/",
  'font-src data:',
  "connect-src 'self' https://world.openfoodfacts.org/cgi/search.pl"
    + ' https://huggingface.co/onnx-community/dinov2-small/resolve/8b1f705a3a7f6f062f6bdd21986c1583d3ef105d/onnx/model_quantized.onnx'
    + ' https://us.aws.cdn.hf.co https://us.gcp.cdn.hf.co https://cas-bridge.xethub.hf.co',
  "object-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  'worker-src blob:',
].join('; ');

async function enterPin(app: Page | FrameLocator, digits: string) {
  await expect(app.locator('#vault-keypad')).toBeVisible();
  for (const digit of digits) await app.locator(`[data-vault-digit="${digit}"]`).click();
}
/** Creating a vault asks for the PIN twice. */
async function createVault(app: Page | FrameLocator) {
  await enterPin(app, pin);
  await expect(app.locator('#vault-heading')).toContainText('Re-enter your passcode');
  await enterPin(app, pin);
  await expect(app.locator('#vault-lock:visible, #plate-lock:visible')).toBeVisible();
}
const billingAddress = 'https://billing.example';
/** The Streamlit page as it is with credits switched on: its policy names the service (allow_address in backend/billing_settings.py),
 * and the bridge announces it. Everything the service answers is made up. */
async function openWithCredits(page: Page): Promise<{ app: FrameLocator; asked: string[] }> {
  const asked: string[] = [];
  let isSignedIn = false;
  await page.route(`${billingAddress}/**`, async (route: Route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    asked.push(`${request.method()} ${path}`);
    expect(request.headers().cookie).toBeUndefined(); expect(request.headers().referer).toBeUndefined();
    const account = { email: attack.replace(/\s/g, '') + '@example.test', providers: ['email'], createdAt: '2026-12-01T08:00:00Z', deleteAfter: null };
    const answers: Record<string, unknown> = {
      '/v1/public': { providers: ['google', 'email'], price: { foodScan: 3 }, trialCredits: 15 }, '/v1/links/email': {},
      '/v1/links/complete': { session: 'S'.repeat(43), account, isNew: true, trialGranted: true },
      '/v1/me': { account, wallet: { monthly: 0, other: 15, total: 15, held: 0, nextExpiry: null }, price: { foodScan: 3 }, trialCredits: 15 },
      '/v1/history': { entries: [{ at: '2026-12-25T09:00:00Z', kind: 'trial', credits: 15, returned: 0, reason: null }], next: null },
    };
    if (path === '/v1/links/complete') isSignedIn = true;
    if (path === '/v1/me') { expect(isSignedIn).toBe(true); expect(request.headers().authorization).toBe(`Bearer ${'S'.repeat(43)}`); }
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Headers': 'authorization, content-type' }, body: JSON.stringify(answers[path] ?? {}) });
  });
  await page.route('**/bridge-fixture.html', route => route.fulfill({ contentType: 'text/html', body: `<script>
    addEventListener('message', event => {
      if (event.data?.type !== 'hello') return;
      event.source.postMessage({ channel: 'nutriai-food-analysis-v1', frame: 'frame-1', type: 'config', config: { ready: true, provider: 'Maxplus', model: 'vision-1',
        accessCodeRequired: false, notice: { en: 'Notice', th: 'Notice' }, version: 'a'.repeat(24), billing: { mode: 'optional', apiUrl: '${billingAddress}', protocol: 'credits-v1' } } }, event.origin);
    });</script>` }));
  await page.route('**/inline-fixture.html', async route => {
    const response = await route.fetch(), body = await response.text(), changed = body.replace(/connect-src( [^;"<>]+);/, `connect-src$1 ${billingAddress};`)
      .replace('</body>', '<iframe title="nutriai_food_bridge" src="/bridge-fixture.html" hidden></iframe></body>');
    expect(changed).not.toBe(body);
    await route.fulfill({ response, body: changed });
  });
  await page.goto('/inline-fixture.html');
  return { app: page.frameLocator('#preview'), asked };
}
/** Anything that leaves this app's own server, and the dish recogniser, which only a photo scan may load. */
function watchRequests(page: Page): string[] {
  const unexpected: string[] = [];
  page.on('request', request => {
    if (/^https?:/.test(request.url()) && (!request.url().startsWith('http://127.0.0.1:4173/') || request.url().includes('.wasm')))
      unexpected.push(request.url());
  });
  return unexpected;
}

test('mobile preview migrates, encrypts, locks and safely renders personal fields', async ({ page }) => {
  const errors: string[] = [];
  const external = watchRequests(page);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(({ attack }) => {
    // Only synthetic test information is used.
    if (!localStorage.getItem('fixture-seeded')) {
      localStorage.setItem('fixture-seeded', 'yes');
      localStorage.setItem('nutriai_app_data_v2', JSON.stringify({ schemaVersion: 5,
        userProfile: { displayName: 'PRIVATE-BROWSER-TEST', biologicalSex: 'female', birthDate: '1990-01-01', heightCm: 165, weightKg: 60 },
        onboardingState: { status: 'completed', currentStep: 6 }, meals: [], customFoods: [], recentFoods: [],
        waterByDate: {}, burnedByDate: {}, weightHistory: [] }));
      localStorage.setItem('nutriai_feedback_draft', JSON.stringify({ subject: attack, description: attack, email: 'synthetic@example.test' }));
    }
  }, { attack });
  await page.goto('/');
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(1);
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', policy);
  await expect(page.locator('#vault-keypad')).toBeVisible();
  await page.keyboard.press('Escape');
  await createVault(page);
  await page.evaluate(() => (window as any).navigateApp('profile'));
  await expect(page.locator('#app')).toContainText('PRIVATE-BROWSER-TEST');
  const result = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => { const req = indexedDB.open('nutriai_private_vault', 1); req.onsuccess = () => resolve(req.result); });
    const encrypted = await new Promise<string>(resolve => {
      const tx = db.transaction('vault', 'readonly'); const req = tx.objectStore('vault').get('current');
      tx.oncomplete = () => { db.close(); resolve(JSON.stringify(req.result)); };
    });
    return { encrypted, legacy: localStorage.getItem('nutriai_app_data_v2'), feedback: localStorage.getItem('nutriai_feedback_draft') };
  });
  expect(result.legacy).toBeNull(); expect(result.feedback).toBeNull();
  expect(result.encrypted).not.toContain('PRIVATE-BROWSER-TEST'); expect(result.encrypted).not.toContain('synthetic@example.test');
  await page.evaluate(() => (window as any).navigateApp('coach'));
  await page.locator('#chat-input').fill(attack);
  await page.locator('#chat-input').press('Enter');
  await expect(page.locator('#chat-messages-container')).toContainText(attack);
  expect(await page.evaluate(() => (window as any).__injected)).toBeUndefined();
  await page.evaluate(() => (window as any).navigateApp('profile'));
  await page.evaluate(() => (window as any).openProfileSubpage('feedback'));
  await expect(page.locator('#feedback-subject-input')).toHaveValue(attack);
  expect(await page.evaluate(() => (window as any).__injected)).toBeUndefined();
  for (const screen of ['dashboard', 'diary', 'fitness', 'insights', 'scanner', 'foodResult', 'foodSearch', 'quickLog', 'profile', 'coach']) {
    await page.evaluate(screen => (window as any).navigateApp(screen), screen);
    await expect(page.locator('#app')).not.toBeEmpty();
  }
  await page.evaluate(() => (window as any).navigateApp('profile'));
  for (const subpage of ['personal_info', 'weight_goal', 'nutrition_goals', 'activity_level', 'weight_history', 'eating_schedule', 'health_connections', 'app_settings', 'whats_new', 'feedback', 'help_center', 'terms_of_use', 'privacy_policy', 'marketing_consent', 'health_disclaimer', 'data_privacy']) {
    await page.evaluate(subpage => (window as any).openProfileSubpage(subpage), subpage);
    await expect(page.locator('#app')).not.toBeEmpty();
  }
  // Without credits there is neither the screen nor a word about buying them.
  await page.evaluate(() => (window as any).goBackFromProfileSubpage());
  await expect(page.locator('#profile-row-data-privacy')).toBeVisible(); await expect(page.locator('#profile-row-ai-credits')).toHaveCount(0);
  await page.evaluate(() => (window as any).openProfileSubpage('ai_credits'));
  await expect(page.locator('#profile-row-data-privacy')).toBeVisible(); await expect(page.locator('#credits-title')).toHaveCount(0);
  // The plate look has its lock on Home, Fitness and Data & Privacy.
  await page.evaluate(() => (window as any).navigateApp('dashboard'));
  await page.locator('#vault-lock:visible, #plate-lock:visible').click();
  await expect(page.locator('#vault-keypad')).toBeVisible();
  await expect(page.locator('#app')).not.toContainText('PRIVATE-BROWSER-TEST');
  await enterPin(page, wrongPin);
  await expect(page.locator('#vault-error')).toContainText('Incorrect');
  await enterPin(page, pin);
  await expect(page.locator('#vault-lock:visible, #plate-lock:visible')).toBeVisible();
  await page.clock.install();
  await page.clock.fastForward(5 * 60 * 1000 + 2000);
  await expect(page.locator('#vault-keypad')).toBeVisible();
  await enterPin(page, pin);
  await expect(page.locator('#vault-lock:visible, #plate-lock:visible')).toBeVisible();
  await page.reload();
  await expect(page.locator('#vault-keypad')).toBeVisible();
  await expect(page.locator('#app')).not.toContainText('PRIVATE-BROWSER-TEST');
  expect(errors).toEqual([]); expect(external).toEqual([]);
});

test('Streamlit srcdoc preview supports secure storage and lock/unlock', async ({ page }) => {
  const external = watchRequests(page);
  await page.goto('/inline-fixture.html');
  const frame = page.frameLocator('#preview');
  await expect(frame.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(1);
  await expect(frame.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', policy);
  await createVault(frame);
  await expect(frame.locator('#app')).toContainText('Set goals in 4 steps');
  await frame.locator('#vault-lock:visible, #plate-lock:visible').click();
  await enterPin(frame, pin);
  await expect(frame.locator('#vault-lock:visible, #plate-lock:visible')).toBeVisible();
  expect(external).toEqual([]);
});

test('with credits switched on, requests go only to the announced address, and nothing of the sign-in is left in the open', async ({ page }) => {
  const external = watchRequests(page);
  const { app, asked } = await openWithCredits(page);
  await expect(app.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', policy.replace(' https://cas-bridge.xethub.hf.co', ` https://cas-bridge.xethub.hf.co ${billingAddress}`));
  await createVault(app);
  await expect(app.locator('#app')).toContainText('Set goals in 4 steps');
  const call = (name: string, ...args: unknown[]) => app.locator('body').evaluate((_, { name, args }) => { (window as any)[name](...args); }, { name, args });
  await call('navigateApp', 'profile');
  await expect(app.locator('#profile-row-ai-credits')).toBeVisible();
  // Nothing is asked before somebody opens the screen.
  expect(asked).toEqual([]);
  await app.locator('#profile-row-ai-credits').click();
  await expect(app.locator('#credits-title')).toBeFocused();
  await expect(app.locator('#credits-google')).toHaveAttribute('target', '_blank');
  await expect(app.locator('#credits-google')).toHaveAttribute('href', /^https:\/\/billing\.example\/signin\/google\?link=[\w-]{43}&lang=en$/);
  await app.locator('#credits-email').fill('synthetic@example.test');
  await app.locator('#credits-email').press('Enter');
  await expect(app.locator('#credits-code')).toBeFocused();
  await expect(app.locator('#credits-time-left')).toContainText(/Time left: (10:00|9:5\d)/);
  // The glass plate look has its lock on Home, Fitness and Data & Privacy.
  await call('navigateApp', 'dashboard');
  await app.locator('#vault-lock:visible, #plate-lock:visible').click();
  await enterPin(app, pin);
  await expect(app.locator('#vault-lock:visible, #plate-lock:visible')).toBeVisible();
  await call('navigateApp', 'profile');
  await app.locator('#profile-row-ai-credits').click();
  // As somebody pastes it from a mail.
  await app.locator('#credits-code').focus(); await app.locator('#credits-code').evaluate(field => document.execCommand('insertText', false, ' 123 456 ') && field);
  await app.locator('#credits-code').press('Enter');
  await expect(app.locator('#credits-balance')).toHaveText('15');
  await expect(app.locator('#credits-title')).toBeFocused();
  expect(await app.locator('body').evaluate(() => (window as any).__injected)).toBeUndefined();
  const open = await app.locator('body').evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, document.getElementById('app')!.outerHTML, location.href]));
  expect(open).not.toContain('S'.repeat(43)); expect(open).not.toContain('123456');
  await page.keyboard.press('Escape');
  await expect(app.locator('#profile-row-ai-credits')).toBeFocused();
  await call('openProfileSubpage', 'data_privacy');
  await call('confirmDeleteAllLocalData');
  await expect(app.locator('#profile-confirm-modal-backdrop')).toContainText('Your account for AI credits is not deleted.');
  const before = asked.length;
  await app.locator('#confirm-typing-input').fill('DELETE');
  await app.locator('#confirm-action-button').click();
  await expect(app.locator('#app')).toContainText('Set goals in 4 steps');
  await call('navigateApp', 'profile');
  await call('goBackFromProfileSubpage');
  await app.locator('#profile-row-ai-credits').click();
  await expect(app.locator('#credits-google')).toBeVisible();
  expect(asked.slice(before)).toEqual(['GET /v1/public']);
  // The owner switches credits off while the screen is open.
  await page.frames().find(frame => frame.url().endsWith('/bridge-fixture.html'))!.evaluate(() => {
    (parent.document.getElementById('preview') as HTMLIFrameElement).contentWindow!.postMessage({ channel: 'nutriai-food-analysis-v1', frame: 'frame-1', type: 'config', config: { ready: true, provider: 'Maxplus', model: 'vision-1',
      accessCodeRequired: false, notice: { en: 'Notice', th: 'Notice' }, version: 'b'.repeat(24) } }, '*');
  });
  await expect(app.locator('#profile-row-data-privacy')).toBeVisible(); await expect(app.locator('#profile-row-ai-credits')).toHaveCount(0);
  expect(new Set(external.map(address => new URL(address).origin))).toEqual(new Set([billingAddress]));
});
