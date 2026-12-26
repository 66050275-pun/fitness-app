import test, { after, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { API, ACCOUNT, BILLING, DONE, EMAIL, LINES, ME, PIN, PUBLIC, TOKEN, announce, elements, emit, except, healthy, scrolled, service, settle, type Asked } from './support/billing.ts';

const vault = await import('../src/services/privateStorage.ts');
const { setLanguage } = await import('../src/i18n/index.ts');
const billing = await import('../src/services/billingClient.ts');
const screens = await import('../src/screens/profile/aiCreditsController.ts');
const { renderAICreditsScreen } = await import('../src/screens/profile/AICreditsScreen.ts');
const { privateStorage } = vault;
const { applyLook } = await import('../src/utils/look.ts');
/** ai-credits-screen-classic.test.ts runs all of this again in the other look. */
applyLook((globalThis as { testLook?: 'plate' | 'classic' }).testLook ?? 'plate');
const SESSION = 'nutriai_billing_session', LINK = 'nutriai_billing_link', SECOND = 1000;
const signIn = () => privateStorage.setItem(SESSION, JSON.stringify({ api: API, token: TOKEN }));
/** The words on screen: tags removed and the escaping undone. */
const words = (html = renderAICreditsScreen()) => html.replace(/<!--.*?-->/gs, ' ').replace(/<[^>]*>/g, ' ').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const shows = (...parts: string[]) => { for (const part of parts) assert.ok(words().includes(part), `"${part}" is missing in: ${words()}`); };
const hides = (...parts: string[]) => { for (const part of parts) assert.ok(!words().includes(part), `"${part}" is in: ${words()}`); };
const tag = (id: string) => new RegExp(`<[^>]*\\bid="${id}"[^>]*>`).exec(renderAICreditsScreen())?.[0] ?? '';
const attribute = (id: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag(id))?.[1]?.replace(/&amp;/g, '&');
const credits = () => window.aiCredits;
const submitted = { preventDefault() {} } as Event;
const input = (id: string, value: string) => { const field = { id, value, focus() { focused.push(id); } }; elements.set(id, field); return field; };
const focused: string[] = [];
/** What a step can give the focus to. A test that asks for it puts these on the page. */
const places = (...ids: string[]) => { for (const id of ids) elements.set(id, { id, focus() { focused.push(id); (document as unknown as { activeElement: unknown }).activeElement = { id }; } }); };
const TITLE = 'credits-title', NOTICE = 'credits-notice';
/** An answer that a test gives later. */
const waiting = (path: string) => { let give = (_: object) => {}; except(path, () => new Promise(resolve => { give = resolve; })); return (answer: object) => give(answer); };
const tab = () => new Promise(resolve => setTimeout(resolve, 5));
let renders = 0;
/** What the app has drawn last. */
let drawn = '';
const calls = (...ids: string[]) => ids.map(id => attribute(id, 'onclick')?.replace('window.aiCredits.', '') ?? attribute(id, 'onsubmit')?.replace('window.aiCredits.', ''));

/** The app opens the screen, and tells the controller with every drawing whether it is there. */
const visit = async () => { screens.syncAICredits(true); await settle(); };
const leave = () => screens.syncAICredits(false);
const enter = async (code: string) => { input('credits-code', code); credits().submitCode(submitted); await settle(); };

before(async () => { await vault.createPrivateVault(PIN); screens.bindAICreditsHandlers(() => { renders++; drawn = renderAICreditsScreen(); screens.refreshAICredits(); }); });
after(async () => { leave(); mock.timers.reset(); if (vault.isVaultUnlocked()) await vault.lockPrivateStorage(); });
beforeEach(() => {
  leave(); setLanguage('en'); announce(BILLING); service.asked.length = 0; service.aborted = 0; service.answer = healthy; elements.clear(); focused.length = 0; scrolled.length = 0;
  screens.forgetCredits(); (document as unknown as { activeElement: unknown }).activeElement = null;
  privateStorage.removeItem(SESSION); privateStorage.removeItem(LINK);
});

// ------------------------------------------------- signed out

test('signed out: what credits are for, what the server keeps, and a button for each way in', async () => {
  await visit();
  shows('AI credits', 'Scanning with AI uses credits. The food library, manual entry and everything offline stay free and need no account.', 'New accounts get 15 trial credits.', 'That shows when you used AI, not what you ate.');
  assert.deepEqual(service.asked.map(asked => asked.path), ['/v1/public']);
  assert.deepEqual([attribute('credits-privacy', 'href'), attribute('credits-privacy', 'target'), attribute('credits-privacy', 'rel')], [`${API}/privacy?lang=en`, '_blank', 'noopener noreferrer']);
  assert.ok(tag('credits-google') && tag('credits-email'));
  except('/v1/public', { body: { ...PUBLIC, providers: ['google'], trialCredits: 0 } }); leave(); await visit();
  assert.ok(tag('credits-google') && !tag('credits-email')); hides('trial credits');
  except('/v1/public', { body: { ...PUBLIC, providers: ['email'] } }); leave(); await visit(); assert.ok(!tag('credits-google') && tag('credits-email')); hides('Signing in is not possible right now.');
  except('/v1/public', { body: { ...PUBLIC, providers: [] } }); leave(); await visit(); assert.ok(!tag('credits-google') && !tag('credits-email')); shows('Signing in is not possible right now. Try again later.');
  setLanguage('th'); service.answer = healthy; leave(); await visit();
  shows('เครดิต AI', 'การสแกนด้วย AI ใช้เครดิต ส่วนคลังอาหาร การกรอกเอง และทุกอย่างที่ใช้แบบออฟไลน์ยังฟรีและไม่ต้องมีบัญชี'); assert.equal(attribute('credits-privacy', 'href'), `${API}/privacy?lang=th`);
});

test('the Google button is a link that opens a tab in the click itself, with the hash and without the secret', async () => {
  await visit(); const html = renderAICreditsScreen();
  assert.match(tag('credits-google'), /^<a /); assert.deepEqual([attribute('credits-google', 'target'), attribute('credits-google', 'rel')], ['_blank', 'noopener noreferrer']);
  const href = attribute('credits-google', 'href')!; assert.match(href, /^https:\/\/billing\.example\/signin\/google\?link=[A-Za-z0-9_-]{43}&lang=en$/);
  credits().openedGoogle();
  assert.equal(renderAICreditsScreen(), html, 'the link is still there while the browser follows it');
  const { secret } = JSON.parse(privateStorage.getItem(LINK)!); assert.ok(!href.includes(secret) && !html.includes(secret));
  await settle(); mockless(); input('credits-code', ''); await new Promise(resolve => setTimeout(resolve, 5));
  shows('Enter the 6-digit code', 'Open the page again'); assert.ok(!renderAICreditsScreen().includes(secret));
  // A pasted code can have spaces in it: they are taken out, and the field must not cut its end off before.
  assert.deepEqual([attribute('credits-code', 'inputmode'), attribute('credits-code', 'autocomplete'), Number(attribute('credits-code', 'maxlength')) > 8], ['numeric', 'one-time-code', true]);
  assert.ok(renderAICreditsScreen().match(/data-preserve-draft/g)!.length === 1); const clockLabel = { textContent: '' }; elements.set('credits-time-left', clockLabel); screens.refreshAICredits(); assert.equal(clockLabel.textContent, 'A code works for 10 minutes.', 'when it began, only the page knows');
  assert.equal(attribute('credits-reopen', 'href'), href); assert.ok(!tag('credits-resend'));
  await enter('123456'); assert.deepEqual(service.asked.find(asked => asked.path === '/v1/links/complete')!.body, { secret, code: '123456' });
  shows('12', EMAIL); assert.ok(billing.hasBillingSession());
});
const mockless = () => { mock.timers.reset(); };

test('a code by mail: sent, counted down, sent again after a minute, and over after ten', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.parse('2026-12-25T09:00:00Z') });
  try {
    await visit(); input('credits-email', EMAIL); input('credits-code', ''); credits().sendEmail(submitted); await settle();
    shows('Enter the 6-digit code', 'If a mail could be sent, it arrives in a minute.');
    shows('At most 3 mails an hour go to one address.'); assert.ok(tag('credits-resend') && !tag('credits-reopen'));
    assert.deepEqual(focused, ['credits-code']); assert.ok(!renderAICreditsScreen().includes(EMAIL), 'the address is not repeated');
    const left = { textContent: '' }, resend = { hidden: true }; elements.set('credits-time-left', left); elements.set('credits-resend', resend);
    screens.refreshAICredits(); assert.deepEqual([left.textContent, resend.hidden], ['Time left: 10:00', true]);
    const drawn = renders; mock.timers.tick(59 * SECOND); assert.deepEqual([left.textContent, resend.hidden, renders], ['Time left: 9:01', true, drawn], 'the clock does not draw the screen again');
    mock.timers.tick(SECOND); assert.deepEqual([left.textContent, resend.hidden], ['Time left: 9:00', false]);
    credits().sendAgain(); await settle(); const mails = service.asked.filter(asked => asked.path === '/v1/links/email');
    assert.equal(mails.length, 2); assert.deepEqual(mails[0]!.body, mails[1]!.body); shows('If a new mail could be sent, it arrives in a minute.'); screens.refreshAICredits(); assert.equal(left.textContent, 'A code works for 10 minutes.', 'nobody knows whether there was another mail');
    places(TITLE); mock.timers.tick(10 * 60 * SECOND); await settle(); assert.equal(focused.at(-1), TITLE); shows('This code no longer works. Start again.', 'New accounts get'); assert.equal(privateStorage.getItem(LINK), null);
  } finally { leave(); mock.timers.reset(); }
});

test('a mail address that is none, and a code that is none, are said right there', async () => {
  await visit(); input('credits-email', 'nothing'); credits().sendEmail(submitted); await settle();
  shows('This is not an email address.'); assert.equal(service.asked.length, 1);
  except('/v1/links/email', { status: 400, body: { code: 'email_invalid' } }); input('credits-email', 'a@b'); credits().sendEmail(submitted); await settle(); shows('This is not an email address.');
  assert.match(tag('credits-email'), /aria-invalid="true" aria-describedby="credits-notice"/); assert.match(renderAICreditsScreen(), /id="credits-email-form-submit"/);
  except('/v1/links/email', 'offline'); input('credits-code', ''); credits().sendEmail(submitted); await settle(); shows('No answer came. If a mail arrives, type its code here. If not, send a new code.');
  assert.ok(tag('credits-code') && !tag('credits-code').includes('aria-invalid')); assert.equal(focused.at(-1), 'credits-code'); const again = { hidden: true }; elements.set('credits-resend', again); screens.refreshAICredits(); assert.equal(again.hidden, false, 'at once: there may have been no mail at all');
  service.answer = healthy; credits().sendAgain(); await settle(); assert.deepEqual(service.asked.filter(asked => asked.path === '/v1/links/email').slice(-2).map(asked => asked.body!.email), ['a@b', 'a@b']); hides('No answer came.');
  (await billing.startGoogleLink()).opened(); leave(); service.answer = healthy; await visit(); service.asked.length = 0;
  await enter('12 34'); shows('Enter all 6 digits.'); assert.equal(service.asked.length, 0);
  await enter(' 123 456 '); assert.equal(service.asked[0]!.body!.code, '123456');
});

test('the page has what the state says, and its buttons call what they are named after', async () => {
  await visit(); assert.deepEqual(calls('credits-google', 'credits-email-form'), ['openedGoogle()', 'sendEmail(event)']); assert.match(tag('credits-title'), /^<h1 .*tabindex="-1"/); assert.match(renderAICreditsScreen(), /onclick="window\.goBackFromProfileSubpage\(\)"/);
  input('credits-email', EMAIL); credits().sendEmail(submitted); await settle(); assert.equal(drawn, renderAICreditsScreen(), 'nothing is drawn too early'); assert.ok(!/disabled/.test(/<[^>]*id="credits-code-form-submit"[^>]*>/.exec(drawn)![0]));
  assert.deepEqual(calls('credits-code-form', 'credits-resend', 'credits-start-over'), ['submitCode(event)', 'sendAgain()', 'startOver()']);
  // Back to the start and once more: over its limit the service sends no other mail, so the last code has to go on working.
  credits().startOver(); await settle(); credits().sendEmail(submitted); await settle(); const mails = service.asked.filter(asked => asked.path === '/v1/links/email'); assert.deepEqual([mails.length, mails[1]!.body!.link], [2, mails[0]!.body!.link]);
  billing.dropLink(); signIn(); except('/v1/history', { body: { entries: LINES, next: 'page2' } }); leave(); await visit(); assert.equal(drawn, renderAICreditsScreen());
  assert.deepEqual(calls('credits-sign-out', 'credits-sign-out-all', 'credits-delete', 'credits-more'), ['signOut(false)', 'signOut(true)', 'askDelete()', 'moreHistory()']); assert.match(tag('credits-history-title'), /tabindex="-1"/);
  except('/v1/me', { body: { ...ME, account: { ...ACCOUNT, providers: ['google', 'email'] } } }); leave(); await visit(); credits().askDelete(); await settle(); assert.deepEqual(calls('credits-mail-me', 'credits-start-over', 'credits-google'), ['mailMe()', 'retry()', 'openedGoogle()']); assert.match(tag('credits-delete-title'), /tabindex="-1"/);
  const give = waiting('/v1/links/email'); credits().mailMe(); await settle(); assert.match(tag('credits-google'), /aria-disabled="true"/); give({ status: 202, body: {} }); await settle();
  except('/v1/me', 'offline'); billing.dropLink(); leave(); await visit(); assert.deepEqual(calls('credits-retry'), ['retry()']);
  // A way in that is off is not offered, and one that has just been switched off says so.
  service.answer = healthy; leave(); await visit(); except('/v1/public', { body: { ...PUBLIC, providers: ['email'] } }); credits().askDelete(); await settle(); assert.ok(!tag('credits-google')); shows('Signing in is not possible right now. Try again later.');
  privateStorage.removeItem(SESSION); service.answer = healthy; leave(); await visit(); service.answer = (asked: Asked) => (asked.path === '/v1/links/email' ? { status: 404, body: { code: 'provider_off' } } : asked.path === '/v1/public' ? { body: { ...PUBLIC, providers: ['google'] } } : healthy(asked)); credits().sendEmail(submitted); await settle();
  shows('This way to sign in is switched off right now. Use another one or try again later.'); assert.ok(tag('credits-google') && !tag('credits-email'));
});

test('every way a code can fail has its own words', async () => {
  const start = async () => { service.answer = healthy; privateStorage.removeItem(SESSION); (await billing.startGoogleLink()).opened(); leave(); await visit(); };
  await start(); except('/v1/links/complete', { status: 400, body: { code: 'code_wrong', left: 4 } }); const field = input('credits-code', '111111'); credits().submitCode(submitted); await settle();
  shows('This code is not right. Tries left: 4', 'Enter the 6-digit code'); assert.deepEqual([field.value, focused.at(-1), scrolled], ['', 'credits-code', [0]]);
  assert.match(renderAICreditsScreen(), /role="alert"[^>]*>\s*(?:<[^>]*>\s*)*[^<]*(?:<\/span>\s*)?(?:<span[^>]*>)?This code is not right/);
  const give = waiting('/v1/links/complete'); input('credits-code', '222222'); credits().submitCode(submitted); await settle(); hides('Tries left'); give({ status: 400, body: { code: 'code_wrong', left: 3 } }); await settle(); shows('Tries left: 3');
  for (const [answer, text] of [[{ code: 'link_expired' }, 'This code no longer works. Start again.'], [{ code: 'too_many_tries' }, 'This code no longer works. Start again.'],
    [{ code: 'use_first_method', provider: 'google' }, 'This account was made with Google. Use that to sign in.'], [{ code: 'use_first_method', provider: 'email' }, 'This account was made with an email code. Use that to sign in.']] as const) {
    await start(); except('/v1/links/complete', { status: 410, body: answer }); await enter('111111');
    shows(text, 'New accounts get 15 trial credits.'); assert.ok(!tag('credits-code'), text);
  }
  await start(); except('/v1/links/complete', 'offline'); await enter('111111'); places(NOTICE); await start(); except('/v1/links/complete', 'offline'); await enter('111111'); shows('That did not work. You can try again.', 'Enter the 6-digit code'); assert.deepEqual([focused.at(-1), tag('credits-code').includes('aria-invalid')], [NOTICE, false]);
  await start(); credits().startOver(); await settle(); assert.deepEqual([privateStorage.getItem(LINK), !!tag('credits-google')], [null, true]);
});

test('a sign-in on its way survives a lock', async () => {
  await visit(); input('credits-email', EMAIL); credits().sendEmail(submitted); await settle(); const before = privateStorage.getItem(LINK);
  emit('nutriai:lock-start'); await vault.lockPrivateStorage(); leave(); emit('nutriai:lock-end'); await vault.unlockPrivateVault(PIN); await visit();
  shows('Enter the 6-digit code'); assert.equal(privateStorage.getItem(LINK), before);
  assert.ok(tag('credits-resend') && !tag('credits-reopen'));
  // The address is forgotten, so a new code starts with typing it again. The last mail stays good for that.
  places(TITLE, 'credits-email'); credits().sendAgain(); await settle(); assert.ok(tag('credits-email') && !tag('credits-code')); shows('Type your email again to get a new code.'); assert.equal(focused.at(-1), 'credits-email');
  service.asked.length = 0; input('credits-email', EMAIL); credits().sendEmail(submitted); await settle(); assert.equal(JSON.parse(privateStorage.getItem(LINK)!).secret, JSON.parse(before!).secret);
});

// ------------------------------------------------- signed in

test('signed in: one balance, its parts, the price, the address and the history', async () => {
  signIn(); await visit();
  assert.deepEqual(service.asked.map(asked => asked.path), ['/v1/me', '/v1/history']);
  assert.equal(/id="credits-balance"[^>]*>\s*([^<]*?)\s*</.exec(renderAICreditsScreen())![1], '12');
  shows('12 credits', 'One AI photo scan uses 3 credits.', EMAIL, 'Ways to sign in: Google', 'Food scan', 'Canceled by you: 3 credits used', 'Something went wrong: 3 credits returned', 'Trial credits', '+15', 'Sign out on this device', 'Sign out everywhere', 'Delete account');
  hides('expire', 'running', 'Trial credits: '); shows('What the server keeps', 'Dec 25, 2026'); assert.ok(!renderAICreditsScreen().includes(TOKEN)); assert.ok(!tag('credits-more'));
  except('/v1/me', { body: { ...ME, account: { ...ACCOUNT, providers: ['google', 'email'] }, wallet: { monthly: 0, other: 0, total: 0, held: 3, nextExpiry: null } } }); leave(); await visit();
  assert.equal(/id="credits-balance"[^>]*>\s*([^<]*?)\s*</.exec(renderAICreditsScreen())![1], '0'); shows('3 more credits are set aside for a scan that is running.', 'Ways to sign in: Google, email'); 
  except('/v1/me', { body: { ...ME, wallet: { monthly: 0, other: 1234, total: 1234, held: 0, nextExpiry: { credits: 20, at: '2027-01-02T12:00:00Z' } } } }); leave(); await visit(); shows('1,234', '20 credits expire on January 2, 2027');
  setLanguage('th'); shows('20 เครดิตหมดอายุวันที่ 2 มกราคม 2027', 'สแกนอาหาร', 'คุณยกเลิก: ใช้ไป 3 เครดิต', 'ระบบผิดพลาด: คืนให้ 3 เครดิต', 'เครดิตทดลองใช้');
});

test('the history says what happened, in the numbers of the server', async () => {
  signIn(); const line = { at: '2026-12-20T09:00:00Z', credits: 5, returned: 0, reason: null };
  except('/v1/history', asked => ({ body: asked.path.includes('before=page2') ? { entries: [{ ...line, kind: 'grant', credits: 50 }], next: null }
    : { entries: [{ ...line, kind: 'expired', credits: 7 }, { ...line, kind: 'adjustment', credits: 2 }, { ...line, kind: 'food_scan', returned: 5, reason: 'not_started' }, { ...line, kind: 'food_scan' }, { ...line, kind: 'food_scan', reason: 'choices' }, { ...line, kind: 'food_scan', reason: 'system' }, { ...line, kind: 'food_scan', returned: 2, reason: 'system' }, { ...line, kind: 'food_scan', credits: 9, returned: 9, reason: 'stale' }, { ...line, kind: 'food_scan', credits: 9, returned: 8, reason: 'result_lost' }], next: 'page2' } }));
  await visit(); shows('Expired: 7 credits', 'Corrected by NutriAI', '+2', 'Stopped before the AI started: 5 credits returned', 'Food scan in progress: 5 credits on hold', 'Food scan: choices delivered', '−5', 'Food scan stopped. No credits could be returned.', 'Something went wrong: 2 credits returned', 'Something went wrong: 9 credits returned', 'Something went wrong: 8 credits returned'); assert.ok(tag('credits-more'));
  credits().moreHistory(); shows('Expired: 7 credits', 'Loading…'); await settle(); shows('Expired: 7 credits', 'Credits added', '+50'); assert.ok(!tag('credits-more'));
  except('/v1/history', { body: { entries: [], next: null } }); leave(); await visit(); shows('Nothing here yet.');
  except('/v1/history', 'offline'); leave(); await visit(); shows('12', 'The history cannot be loaded right now.');
  assert.ok(tag('credits-more')); shows('Try again'); service.answer = healthy; credits().moreHistory(); await settle(); shows('Food scan'); hides('The history cannot be loaded right now.');
  // A later page that fails keeps what is there. The button stays while it loads, and with it the focus.
  except('/v1/history', { body: { entries: LINES, next: 'page2' } }); leave(); await visit(); places('credits-more', 'credits-history-title'); (document as unknown as { activeElement: unknown }).activeElement = { id: 'credits-more' };
  service.asked.length = 0; except('/v1/history', 'offline'); credits().moreHistory(); assert.ok(tag('credits-more')); credits().moreHistory(); await settle(); shows('Food scan', 'The history cannot be loaded right now.'); assert.equal(service.asked.filter(asked => asked.path.includes('before=page2')).length, 1);
  except('/v1/history', { body: { entries: [], next: null } }); focused.length = scrolled.length = 0; credits().moreHistory(); await settle(); assert.deepEqual([focused, scrolled, !!tag('credits-more')], [['credits-history-title'], [], false], 'the page stays where it is');
});

test('a balance is never shown when it could not be loaded', async () => {
  signIn(); await visit(); shows('12'); except('/v1/me', 'offline'); leave(); await visit();
  shows('Credits cannot be loaded right now. The rest of the app works as usual.', 'Try again'); hides('12', EMAIL, 'Trial credits', 'Food scan'); assert.ok(!tag('credits-balance') && billing.hasBillingSession());
  service.answer = healthy; credits().retry(); await settle(); shows('12'); assert.equal(focused.at(-1), undefined);
  // While it loads there is no number either, and nothing of the last visit.
  service.answer = () => 'silence'; leave(); screens.syncAICredits(true); await settle(); hides('12', EMAIL); assert.match(renderAICreditsScreen(), /role="status"/); billing.stopBillingRequests();
});

test('a session that is over signs out one time, without a loop', async () => {
  signIn(); except('/v1/me', { status: 401, body: { code: 'session_invalid' } }); await visit(); await settle();
  assert.deepEqual(service.asked.map(asked => asked.path), ['/v1/me', '/v1/public']); shows('You are signed out. Sign in to see your credits.'); assert.ok(tag('credits-google')); assert.equal(billing.hasBillingSession(), false);
  signIn(); except('/v1/history', { status: 401, body: { code: 'session_invalid' } }); leave(); await visit(); await settle(); shows('You are signed out. Sign in to see your credits.'); assert.equal(service.asked.length, 5);
});

test('a refusal from in front of the service is no reason to begin again and again', async () => {
  except('/v1/public', { status: 401, body: { code: 'session_invalid' } }); await visit(); assert.equal(service.asked.length, 1); shows('Credits cannot be loaded right now.');
});

test('signing out, here and everywhere', async () => {
  signIn(); await visit(); service.answer = () => 'silence'; credits().signOut(false); await settle(); shows('You are signed out on this device.', 'Loading…'); billing.stopBillingRequests(); leave();
  signIn(); service.answer = healthy; await visit(); service.answer = () => 'offline'; credits().signOut(false); await settle(); shows('You are signed out on this device.', 'Credits cannot be loaded right now.'); leave(); service.answer = healthy;
  signIn(); await visit(); places(TITLE); credits().signOut(false); await settle(); assert.ok(tag('credits-google')); shows('You are signed out on this device.'); assert.equal(focused.at(-1), TITLE); assert.equal(billing.hasBillingSession(), false); hides(EMAIL);
  signIn(); leave(); await visit(); except('/v1/signout', 'offline'); credits().signOut(true); await settle(); places(NOTICE, TITLE); shows('No answer came. It is not certain that all devices are signed out. Try again.', '12');
  service.answer = healthy; credits().signOut(true); await settle(); shows('You are signed out on all devices.'); assert.ok(tag('credits-google'));
});

// ------------------------------------------------- deleting the account

test('deleting: what is lost, a new sign-in, the day, and a way back', async () => {
  signIn(); await visit(); credits().askDelete(); await settle(); hides('Signing in is not possible right now.');
  shows('12 unused credits', 'You have 7 days to change your mind', 'It does not touch the diary and body data on this device', 'Data & Privacy', 'Sign in again first, so that nobody else can delete it.');
  assert.equal(focused.length, 0); assert.ok(tag('credits-google')); assert.ok(!tag('credits-mail-me'), 'only the ways this account has');
  const href = attribute('credits-google', 'href')!; credits().openedGoogle(); await new Promise(resolve => setTimeout(resolve, 5)); await settle(); assert.match(href, /link=/);
  shows('Enter the 6-digit code', 'Delete my account'); await enter('123456');
  shows('Your account will be deleted on January 1, 2099. Sign in before then to keep it.', 'Keep my account'); hides('12', EMAIL); assert.deepEqual([billing.hasBillingSession(), privateStorage.getItem(LINK)], [false, null]);
  credits().keep(); await settle(); shows('Sign in to keep your account.'); assert.ok(tag('credits-google'));
  credits().openedGoogle(); await new Promise(resolve => setTimeout(resolve, 5)); except('/v1/links/complete', { body: { ...DONE, deletionStopped: true } }); await enter('123456'); shows('Your account will not be deleted.', '12');
});

test('deleting with a code by mail goes to the address of the account', async () => {
  signIn(); except('/v1/me', { body: { ...ME, account: { ...ACCOUNT, providers: ['email'] } } }); await visit(); credits().askDelete(); await settle();
  assert.ok(!tag('credits-google')); shows(`Send a code to ${EMAIL}`); credits().mailMe(); await settle();
  assert.equal(service.asked.find(asked => asked.path === '/v1/links/email')!.body!.email, EMAIL); shows('Delete my account');
  credits().sendAgain(); await settle(); assert.equal(billing.pendingLink()!.purpose, 'delete'); shows('Delete my account');
  credits().startOver(); await settle(); shows('12'); assert.equal(billing.pendingLink(), null);
  // After a lock the address comes from the account.
  credits().askDelete(); await settle(); hides('Signing in is not possible right now.'); credits().mailMe(); await settle(); leave(); await visit(); service.asked.length = 0; credits().sendAgain(); await settle();
  assert.deepEqual(service.asked.map(asked => asked.path), ['/v1/me', '/v1/links/email']); assert.equal(service.asked[1]!.body!.email, EMAIL); shows('Delete my account');
});

test('what can stop a deletion', async () => {
  const start = async () => { service.answer = healthy; signIn(); (await billing.startGoogleLink('delete')).opened(); leave(); await visit(); shows('Delete my account'); };
  for (const [status, code, text] of [[403, 'other_account', 'That sign-in belongs to another account. Nothing was deleted.'], [409, 'open_hold', 'A scan is still running. Try again in a few minutes.'], [410, 'link_expired', 'This code no longer works. Start again.']] as const) {
    await start(); except('/v1/account/delete', { status, body: { code } }); await enter('123456'); shows(text, '12'); assert.ok(billing.hasBillingSession(), code);
  }
  await start(); except('/v1/account/delete', { status: 401, body: { code: 'session_invalid' } }); await enter('123456'); shows('You are signed out. Sign in to see your credits.');
  // Without a session there is nothing that this code could delete.
  service.answer = healthy; (await billing.startGoogleLink('delete')).opened(); privateStorage.removeItem(SESSION); leave(); await visit(); assert.ok(tag('credits-google') && !tag('credits-code'));
  billing.dropLink(); signIn(); except('/v1/me', { body: { ...ME, account: { ...ACCOUNT, deleteAfter: '2099-01-01T09:00:00Z' } } }); leave(); await visit(); shows('Your account will be deleted on January 1, 2099.', 'Keep my account'); assert.ok(!tag('credits-delete'));
  service.answer = healthy; credits().keep(); await settle(); assert.ok(service.asked.some(asked => asked.path === '/v1/account/keep')); shows('Your account will not be deleted.');
});

// ------------------------------------------------- locking, and what must never be there

test('after a lock nothing of the account is left, and what was running is stopped', async () => {
  signIn(); await visit(); shows('12'); service.answer = () => 'silence'; leave(); screens.syncAICredits(true); await settle(); assert.equal(service.aborted, 0);
  emit('nutriai:lock-start'); await settle(); assert.equal(service.aborted, 1);
  assert.deepEqual(screens.creditsState(), screens.EMPTY_CREDITS); hides('12', EMAIL);
  // Another visit was open when it locked: the answer that comes late changes nothing.
  emit('nutriai:lock-end'); service.answer = healthy; leave(); screens.syncAICredits(true); emit('nutriai:lock-start'); await settle(); assert.deepEqual(screens.creditsState(), screens.EMPTY_CREDITS);
  emit('nutriai:lock-end');
});

test('a lock that fails asks nothing, however often it is tried', async () => {
  signIn(); await visit(); shows('12'); service.asked.length = 0;
  for (let i = 0; i < 5; i++) { emit('nutriai:lock-start'); emit('nutriai:lock-end'); await settle(); }
  assert.equal(service.asked.length, 0); hides('12', EMAIL); shows('Try again'); credits().retry(); await settle(); shows('12');
});

test('what was asked for goes on when the screen is left, and whoever comes back hears of it', async () => {
  const back = async (answer: () => void) => { await settle(); leave(); screens.syncAICredits(true); await settle(); assert.match(renderAICreditsScreen(), /Loading…/); answer(); await settle(); };
  // A sign-in.
  (await billing.startGoogleLink()).opened(); await visit(); let give = waiting('/v1/links/complete'); input('credits-code', '123456'); credits().submitCode(submitted); await back(() => { const answer = give; service.answer = healthy; answer({ body: { ...DONE, deletionStopped: true } }); }); shows('12', 'Your account will not be deleted.');
  // Everywhere.
  give = waiting('/v1/signout'); credits().signOut(true); await back(() => { const answer = give; service.answer = healthy; answer({ status: 204 }); }); shows('You are signed out on all devices.', 'New accounts get');
  // A mail, and then a wrong code.
  give = waiting('/v1/links/email'); input('credits-email', EMAIL); credits().sendEmail(submitted); await back(() => { const answer = give; service.answer = healthy; answer({ status: 202, body: {} }); }); assert.ok(tag('credits-code'));
  give = waiting('/v1/links/complete'); credits().submitCode(submitted); await back(() => { const answer = give; service.answer = healthy; answer({ status: 400, body: { code: 'code_wrong', left: 2 } }); }); shows('This code is not right. Tries left: 2', 'Enter the 6-digit code');
  // A deletion: the day must not get lost, and it is there until the vault locks.
  billing.dropLink(); signIn(); (await billing.startGoogleLink('delete')).opened(); service.answer = healthy; leave(); await visit(); give = waiting('/v1/account/delete'); credits().submitCode(submitted); await back(() => { const answer = give; service.answer = healthy; answer({ body: { deleteAfter: '2099-01-01T09:00:00Z' } }); });
  shows('Your account will be deleted on January 1, 2099.', 'Keep my account'); leave(); await visit(); shows('Your account will be deleted on January 1, 2099.'); credits().keep(); await settle(); shows('Sign in to keep your account.'); assert.ok(tag('credits-google'));
});

test('a deletion without an answer: the app finds out how it stands', async () => {
  const lose = async () => { service.answer = healthy; signIn(); (await billing.startGoogleLink('delete')).opened(); leave(); await visit(); };
  const MAYBE = 'If you asked to delete your account, it will be deleted 7 days after that. Sign in before then only if you want to keep it.', UNSURE = 'No answer came, so it is not certain yet whether your account will be deleted. Look here again in a few minutes.';
  const over = { status: 401, body: { code: 'session_invalid' } }, two = (me: object | 'offline') => { service.answer = (asked: Asked) => (asked.path === '/v1/account/delete' ? 'offline' : asked.path === '/v1/me' ? me as never : healthy(asked)); };
  const relock = async () => { emit('nutriai:lock-start'); await vault.lockPrivateStorage(); leave(); emit('nutriai:lock-end'); await vault.unlockPrivateVault(PIN); await visit(); };
  await lose(); two(over); await enter('123456'); shows(MAYBE, 'New accounts get'); hides('Sign in to see your credits.');
  leave(); await visit(); shows(MAYBE); (await billing.startGoogleLink()).opened(); leave(); await visit();
  // What went wrong just now is more important than what may happen in 7 days.
  except('/v1/links/complete', { status: 409, body: { code: 'use_first_method', provider: 'email' } }); await enter('123456'); shows('This account was made with an email code. Use that to sign in.'); hides(MAYBE);
  (await billing.startGoogleLink()).opened(); leave(); await visit(); service.answer = healthy; await enter('123456'); shows('12', 'This sign-in did not stop a deletion.'); credits().signOut(false); await settle(); leave(); await visit(); hides(MAYBE);
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
  try {
    // The session is good, but the request may still be on its way: a minute later the account is gone.
    await lose(); two({ body: ME }); await enter('123456'); shows(UNSURE, '12', 'Delete account'); assert.equal(billing.pendingLink(), null);
    await relock(); shows(UNSURE); two(over); emit('visibilitychange'); await settle(); shows(MAYBE);
    // Or it never arrived.
    await lose(); two({ body: ME }); await enter('123456'); mock.timers.tick(119 * SECOND); leave(); await visit(); shows(UNSURE); mock.timers.tick(SECOND); emit('visibilitychange'); await settle(); shows('Your account is not being deleted. Your request did not arrive. You can try again.', '12'); leave(); await visit(); hides('Your request did not arrive.');
    // Asked again since: that code is a good one, also after a lock.
    await lose(); two({ body: ME }); await enter('123456'); mock.timers.tick(SECOND); (await billing.startGoogleLink('delete')).opened(); await relock(); shows('Enter the 6-digit code', 'Delete my account'); billing.dropLink();
  } finally { mock.timers.reset(); }
  await lose(); two('offline'); await enter('123456'); shows(UNSURE, 'Try again'); hides('12');
  await relock(); shows(UNSURE); assert.ok(!tag('credits-code')); two(over); credits().retry(); await settle(); shows(MAYBE);
  // Left while the app finds out.
  await lose(); two('offline'); await enter('123456'); const give = waiting('/v1/me'); credits().retry(); await settle(); leave(); give(over); await settle(); service.answer = healthy; await visit(); shows(MAYBE);
});

test('the day of a deletion is there until a sign-in has stopped it', async () => {
  const day = 'Your account will be deleted on January 1, 2099.'; signIn(); (await billing.startGoogleLink('delete')).opened(); await visit(); await enter('123456'); shows(day, 'Use another account'); assert.deepEqual(calls('credits-keep', 'credits-another'), ['keep()', 'useAnother()']);
  emit('nutriai:lock-start'); assert.deepEqual(screens.creditsState(), screens.EMPTY_CREDITS); await vault.lockPrivateStorage(); leave(); emit('nutriai:lock-end'); await vault.unlockPrivateVault(PIN); await visit(); shows(day);
  // The button alone stops nothing.
  credits().keep(); await settle(); shows('Sign in to keep your account.', 'New accounts get'); leave(); await visit(); shows(day); credits().keep(); await settle(); credits().openedGoogle(); await tab(); credits().startOver(); await settle(); shows(day);
  credits().useAnother(); await settle(); hides('Sign in to keep your account.'); credits().openedGoogle(); await tab(); await enter('123456'); shows('12', 'This sign-in did not stop a deletion. To keep another account, sign in with that one.'); credits().signOut(false); await settle(); shows(day);
  credits().keep(); await settle(); credits().openedGoogle(); await tab(); except('/v1/links/complete', { body: { ...DONE, deletionStopped: true } }); await enter('123456'); shows('Your account will not be deleted.'); credits().signOut(false); await settle(); hides(day); shows('New accounts get');
});

test('what happened while the screen was closed is said once, afterwards', async () => {
  const away = async (answer: () => void) => { await settle(); leave(); answer(); await settle(); service.answer = healthy; await visit(); }; const start = async () => { service.answer = healthy; signIn(); (await billing.startGoogleLink('delete')).opened(); leave(); await visit(); input('credits-code', '123456'); };
  await start(); let give = waiting('/v1/account/delete'); credits().submitCode(submitted); await away(() => give({ status: 409, body: { code: 'open_hold' } })); shows('A scan is still running. Try again in a few minutes.', '12'); leave(); await visit(); hides('A scan is still running.');
  give = waiting('/v1/signout'); credits().signOut(true); await away(() => give({ status: 500, body: {} })); shows('No answer came. It is not certain that all devices are signed out. Try again.', '12');
  except('/v1/me', { body: { ...ME, account: { ...ACCOUNT, deleteAfter: '2099-01-01T09:00:00Z' } } }); leave(); await visit(); give = waiting('/v1/account/keep'); credits().keep(); await away(() => give({ body: { deletionStopped: true } })); shows('Your account will not be deleted.');
  give = waiting('/v1/signout'); credits().signOut(true); await settle(); leave(); give({ status: 500, body: {} }); await settle(); emit('nutriai:lock-start'); emit('nutriai:lock-end'); service.answer = healthy; await visit(); hides('No answer came.');
  // Not after a lock.
  give = waiting('/v1/signout'); credits().signOut(true); await settle(); emit('nutriai:lock-start'); emit('nutriai:lock-end'); await settle(); service.answer = healthy; leave(); await visit(); hides('No answer came.');
});

test('a code that ran out while nobody looked is mentioned', async () => {
  privateStorage.setItem(LINK, JSON.stringify({ api: API, secret: 'x'.repeat(43), provider: 'google', purpose: 'sign_in', expiresAt: Date.now() - 5000 }));
  await visit(); shows('This code no longer works. Start again.', 'New accounts get'); leave(); await visit(); hides('This code no longer works.');
});

test('while something runs, nothing else begins', async () => {
  await visit(); let give = waiting('/v1/links/email'); input('credits-email', EMAIL); credits().sendEmail(submitted); await settle();
  // The page behind the link would show a code that this app has no secret for.
  assert.match(tag('credits-google'), /role="link" aria-disabled="true"/); assert.ok(!/href|onclick|onauxclick/.test(tag('credits-google'))); assert.match(tag('credits-email-form-submit'), /disabled/); assert.equal(attribute('credits-privacy', 'href'), `${API}/privacy?lang=en`);
  give({ status: 202, body: {} }); await settle(); assert.ok(tag('credits-code')); leave(); service.answer = healthy; billing.dropLink(); await visit(); assert.match(tag('credits-google'), /onauxclick="event\.button === 1 &amp;&amp; |onauxclick="event\.button === 1 && /);
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() });
  try {
    signIn(); (await billing.startGoogleLink('delete')).opened(); leave(); await visit(); const link = privateStorage.getItem(LINK); give = waiting('/v1/account/delete'); input('credits-code', '123456'); credits().submitCode(submitted); await settle(); const asked = service.asked.length;
    credits().startOver(); credits().signOut(false); credits().sendAgain(); credits().askDelete(); mock.timers.tick(21 * 60 * SECOND); await settle();
    assert.deepEqual([privateStorage.getItem(LINK), billing.hasBillingSession(), service.asked.length], [link, true, asked]); assert.match(tag('credits-start-over'), /disabled/); give({ body: { deleteAfter: '2099-01-01T09:00:00Z' } }); await settle(); shows('Your account will be deleted on January 1, 2099.');
  } finally { leave(); mock.timers.reset(); }
});

test('an answer that comes after leaving or after a lock changes nothing', async () => {
  const away = [leave, () => { emit('nutriai:lock-start'); }];
  for (const go of away) for (const [path, body, signedIn] of [['/v1/public', PUBLIC, false], ['/v1/me', ME, true], ['/v1/history', { entries: LINES, next: null }, true]] as const) for (const answer of [{ body }, { status: 500, body: {} }]) {
    if (signedIn) signIn(); else privateStorage.removeItem(SESSION);
    const give = waiting(path); leave(); screens.syncAICredits(true); await settle(); go(); give(answer); await settle(); assert.deepEqual(screens.creditsState(), screens.EMPTY_CREDITS, path);
  }
});

test('the balance is asked for again when the user comes back to the app, and before deleting', async () => {
  signIn(); await visit(); shows('12'); service.asked.length = 0; emit('visibilitychange'); await settle(); assert.deepEqual(service.asked.map(asked => asked.path), ['/v1/me'], 'nothing has changed'); shows('Food scan');
  const nine = { ...ME, wallet: { ...ME.wallet, other: 9, total: 9 } }; except('/v1/me', { body: nine }); emit('visibilitychange'); await settle(); shows('9 credits'); hides('12 credits');
  except('/v1/me', { body: { ...nine, wallet: { ...nine.wallet, held: 3 } } }); emit('visibilitychange'); await settle(); shows('3 more credits are set aside');
  // The answer comes when the user has gone on to something else, or has left.
  service.answer = healthy; credits().retry(); await settle(); for (const answer of [{ body: nine }, { status: 500, body: {} }]) {
    const give = waiting('/v1/me'); emit('visibilitychange'); await settle(); service.answer = healthy; credits().askDelete(); await settle(); shows('12 unused credits'); give(answer); await settle(); shows('12 unused credits'); credits().openedGoogle(); await tab(); shows('Delete my account'); credits().startOver(); await settle();
    const later = waiting('/v1/me'); emit('visibilitychange'); await settle(); leave(); later(answer); await settle(); assert.deepEqual(screens.creditsState(), screens.EMPTY_CREDITS); service.answer = healthy; await visit();
  }
  (await billing.startGoogleLink()).opened(); leave(); await visit(); service.asked.length = 0; emit('visibilitychange'); await settle(); assert.equal(service.asked.length, 0, 'not in another step'); billing.dropLink(); leave(); await visit();
  Object.assign(document, { hidden: true }); service.asked.length = 0; emit('visibilitychange'); await settle(); Object.assign(document, { hidden: false }); assert.equal(service.asked.length, 0);
  service.answer = healthy; credits().askDelete(); await settle(); shows('12 unused credits'); credits().retry(); await settle();
  places(TITLE); except('/v1/me', 'offline'); credits().askDelete(); await settle(); shows('Credits cannot be loaded right now.', 'Try again'); hides('12'); assert.equal(focused.at(-1), TITLE);
  service.answer = healthy; credits().retry(); await settle(); except('/v1/me', 'offline'); emit('visibilitychange'); await settle(); shows('Credits cannot be loaded right now.'); hides('12');
  service.answer = healthy; credits().retry(); await settle(); except('/v1/me', { status: 401, body: { code: 'session_invalid' } }); emit('visibilitychange'); await settle(); shows('You are signed out. Sign in to see your credits.');
  service.answer = healthy; signIn(); leave(); await visit(); except('/v1/me', { status: 401, body: { code: 'session_invalid' } }); credits().askDelete(); await settle(); shows('You are signed out. Sign in to see your credits.');
});

test('a scan that ends while the screen is open changes the numbers where they are', async () => {
  signIn(); const older = LINES.map(line => ({ ...line, at: line.at.replace('-25T', '-20T') }));
  service.answer = asked => asked.path.startsWith('/v1/history') ? { body: asked.path.includes('before') ? { entries: older, next: null } : { entries: LINES, next: 'more' } } : healthy(asked);
  await visit(); credits().moreHistory(); await settle(); assert.equal(screens.creditsState().history.lines.length, 8); focused.length = 0; scrolled.length = 0; const steps: string[] = [];
  const fresh = [{ ...LINES[0]!, at: '2026-12-25T10:00:00Z' }, ...LINES.slice(0, 3)]; service.answer = asked => asked.path === '/v1/me' ? { body: { ...ME, wallet: { ...ME.wallet, other: 9, total: 9 } } } : asked.path === '/v1/history' ? { body: { entries: fresh, next: 'more' } } : healthy(asked);
  emit('nutriai:credits-used'); steps.push(screens.creditsState().step); await settle(); shows('9 credits'); hides('12 credits'); assert.deepEqual([steps, focused, scrolled], [['account'], [], []]);
  assert.deepEqual([screens.creditsState().history.lines.map(line => line.at), screens.creditsState().history.next], [[...fresh, LINES[3]!, ...older].map(line => line.at), null]);
  service.answer = () => 'offline'; emit('nutriai:credits-used'); await settle(); shows('9 credits'); leave(); service.asked.length = 0; emit('nutriai:credits-used'); await settle(); assert.equal(service.asked.length, 0);
});

test('another address while the screen is open starts it again', async () => {
  signIn(); await visit(); shows('12'); service.asked.length = 0; announce({ ...BILLING, mode: 'required' }); await settle(); assert.ok(service.asked.some(asked => asked.path === '/v1/me')); shows('12');
  service.asked.length = 0; announce({ ...BILLING, mode: 'required' }, { model: 'vision-2' }); await settle(); assert.equal(service.asked.length, 0, 'another change does not touch it'); leave(); announce(BILLING); await settle(); assert.equal(service.asked.length, 0, 'nor is anything asked while it is closed');
});

test('the focus goes to what is new', async () => {
  places(TITLE, NOTICE, 'credits-delete-title', 'credits-history-title'); signIn(); await visit(); assert.deepEqual([focused, scrolled], [[], []], 'the app itself does that when a screen opens');
  credits().askDelete(); await settle(); assert.deepEqual([focused, scrolled], [['credits-delete-title'], [0]]); screens.refreshAICredits(); assert.equal(focused.length, 1, 'once'); credits().retry(); await settle(); assert.equal(focused.at(-1), TITLE);
  except('/v1/signout', 'offline'); credits().signOut(true); await settle(); assert.equal(focused.at(-1), NOTICE, 'the button may be far below the message'); assert.match(tag(NOTICE), /tabindex="-1"/);
  (await billing.startGoogleLink()).opened(); service.answer = healthy; privateStorage.removeItem(SESSION); leave(); await visit(); places(TITLE); await enter('123456'); assert.equal(focused.at(-1), TITLE);
  (await billing.startGoogleLink()).opened(); privateStorage.removeItem(SESSION); leave(); await visit(); credits().openedGoogle(); places('credits-code'); await tab(); assert.equal(focused.at(-1), 'credits-code'); focused.length = 0; credits().startOver(); await settle(); assert.equal(focused.at(-1), TITLE);
});

test('leaving the screen forgets it, and an answer that comes late does not bring it back', async () => {
  signIn(); await visit(); leave(); assert.deepEqual(screens.creditsState(), screens.EMPTY_CREDITS);
  let answer = (_: object) => {}; except('/v1/me', () => new Promise(resolve => { answer = resolve; })); screens.syncAICredits(true); await settle(); leave(); answer({ body: ME }); await settle();
  assert.deepEqual(screens.creditsState(), screens.EMPTY_CREDITS);
});

test('two presses are one', async () => {
  (await billing.startGoogleLink()).opened(); await visit(); input('credits-code', '123456'); credits().submitCode(submitted); credits().submitCode(submitted); await settle();
  assert.equal(service.asked.filter(asked => asked.path === '/v1/links/complete').length, 1);
  credits().signOut(true); credits().signOut(true); credits().askDelete(); await settle(); assert.equal(service.asked.filter(asked => asked.path === '/v1/signout').length, 1);
});

test('no screen speaks of buying, plans, prices in money or ads, and user text is escaped', async () => {
  const seen: string[] = []; const look = () => { for (const language of ['en', 'th'] as const) { setLanguage(language); seen.push(words()); } setLanguage('en'); };
  const nasty = `"><img/src=x>@${'evil'}.example`;
  for (const answer of [healthy, (asked: Asked) => (asked.path === '/v1/me' ? { body: { ...ME, account: { ...ACCOUNT, email: nasty, providers: ['google', 'email'] }, wallet: { ...ME.wallet, nextExpiry: { credits: 5, at: '2027-01-02T00:00:00Z' } } } } : healthy(asked)), () => 'offline' as const]) {
    service.answer = answer; privateStorage.removeItem(SESSION); leave(); look(); await visit(); look();
    signIn(); leave(); await visit(); look(); assert.ok(!renderAICreditsScreen().includes('<img'), 'escaped');
    credits().askDelete(); await settle(); look(); assert.ok(!renderAICreditsScreen().includes('<img'), 'escaped');
    (await billing.startGoogleLink('delete')).opened(); leave(); await visit(); look(); await enter('123456'); look(); billing.dropLink();
  }
  assert.ok(seen.length > 20);
  for (const text of seen) assert.doesNotMatch(text, /top.?up|\bpro\b|\bbaht\b|฿|\bads?\b|advert|never expire|\bbuy\b|purchase|เติม|โปร(?!ไฟล์|ด)|บาท|โฆษณา|ไม่หมดอายุ|ไม่มีวันหมดอายุ|ซื้อ/i);
  for (const text of seen) assert.doesNotMatch(text, /\{\d\}|undefined|null|NaN/);
});
