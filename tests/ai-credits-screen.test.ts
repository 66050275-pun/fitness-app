import test, { after, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { API, ACCOUNT, BILLING, DONE, EMAIL, LINES, ME, PIN, PUBLIC, TOKEN, announce, elements, emit, except, healthy, scrolled, service, settle, type Asked } from './support/billing.ts';

const vault = await import('../src/services/privateStorage.ts');
const { setLanguage } = await import('../src/i18n/index.ts');
const billing = await import('../src/services/billingClient.ts');
const screens = await import('../src/screens/profile/aiCreditsController.ts');
const { renderAICreditsScreen } = await import('../src/screens/profile/AICreditsScreen.ts');
const { privateStorage } = vault;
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
let renders = 0;

/** The app opens the screen, and tells the controller with every drawing whether it is there. */
const visit = async () => { screens.syncAICredits(true); await settle(); };
const leave = () => screens.syncAICredits(false);
const enter = async (code: string) => { input('credits-code', code); credits().submitCode(submitted); await settle(); };

before(async () => { await vault.createPrivateVault(PIN); screens.bindAICreditsHandlers(() => { renders++; screens.refreshAICredits(); }); });
after(async () => { leave(); mock.timers.reset(); if (vault.isVaultUnlocked()) await vault.lockPrivateStorage(); });
beforeEach(() => {
  leave(); setLanguage('en'); announce(BILLING); service.asked.length = 0; service.aborted = 0; service.answer = healthy; elements.clear(); focused.length = 0; scrolled.length = 0;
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
  except('/v1/public', { body: { ...PUBLIC, providers: ['email'] } }); leave(); await visit(); assert.ok(!tag('credits-google') && tag('credits-email'));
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
  assert.deepEqual([attribute('credits-code', 'inputmode'), attribute('credits-code', 'autocomplete'), attribute('credits-code', 'maxlength')], ['numeric', 'one-time-code', '6']);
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
    assert.deepEqual(focused, ['credits-code']); assert.ok(!renderAICreditsScreen().includes(EMAIL), 'the address is not repeated');
    const left = { textContent: '' }, resend = { hidden: true }; elements.set('credits-time-left', left); elements.set('credits-resend', resend);
    screens.refreshAICredits(); assert.deepEqual([left.textContent, resend.hidden], ['Time left: 10:00', true]);
    const drawn = renders; mock.timers.tick(59 * SECOND); assert.deepEqual([left.textContent, resend.hidden, renders], ['Time left: 9:01', true, drawn], 'the clock does not draw the screen again');
    mock.timers.tick(SECOND); assert.deepEqual([left.textContent, resend.hidden], ['Time left: 9:00', false]);
    credits().sendAgain(); await settle(); const mails = service.asked.filter(asked => asked.path === '/v1/links/email');
    assert.equal(mails.length, 2); assert.deepEqual(mails[0]!.body, mails[1]!.body); shows('If a new mail could be sent, it arrives in a minute.'); screens.refreshAICredits(); assert.equal(left.textContent, 'Time left: 10:00');
    mock.timers.tick(10 * 60 * SECOND); await settle(); shows('This code no longer works. Start again.', 'New accounts get'); assert.equal(privateStorage.getItem(LINK), null);
  } finally { leave(); mock.timers.reset(); }
});

test('a mail address that is none, and a code that is none, are said right there', async () => {
  await visit(); input('credits-email', 'nothing'); credits().sendEmail(submitted); await settle();
  shows('This is not an email address.'); assert.equal(service.asked.length, 1);
  except('/v1/links/email', { status: 400, body: { code: 'email_invalid' } }); input('credits-email', 'a@b'); credits().sendEmail(submitted); await settle(); shows('This is not an email address.');
  except('/v1/links/email', 'offline'); credits().sendEmail(submitted); await settle(); shows('Credits cannot be loaded right now.'); assert.ok(tag('credits-email'), 'it can be tried again');
  (await billing.startGoogleLink()).opened(); leave(); service.answer = healthy; await visit(); service.asked.length = 0;
  await enter('12 34'); shows('Enter all 6 digits.'); assert.equal(service.asked.length, 0);
  await enter(' 123 456 '); assert.equal(service.asked[0]!.body!.code, '123456');
});

test('every way a code can fail has its own words', async () => {
  const start = async () => { service.answer = healthy; privateStorage.removeItem(SESSION); (await billing.startGoogleLink()).opened(); leave(); await visit(); };
  await start(); except('/v1/links/complete', { status: 400, body: { code: 'code_wrong', left: 4 } }); const field = input('credits-code', '111111'); credits().submitCode(submitted); await settle();
  shows('This code is not right. Tries left: 4', 'Enter the 6-digit code'); assert.deepEqual([field.value, focused.at(-1), scrolled], ['', 'credits-code', [0]]);
  assert.match(renderAICreditsScreen(), /role="alert"[^>]*>\s*(?:<[^>]*>\s*)*[^<]*(?:<\/span>\s*)?(?:<span[^>]*>)?This code is not right/);
  for (const [answer, text] of [[{ code: 'link_expired' }, 'This code no longer works. Start again.'], [{ code: 'too_many_tries' }, 'This code no longer works. Start again.'],
    [{ code: 'use_first_method', provider: 'google' }, 'This account was made with Google. Use that to sign in.'], [{ code: 'use_first_method', provider: 'email' }, 'This account was made with an email code. Use that to sign in.']] as const) {
    await start(); except('/v1/links/complete', { status: 410, body: answer }); await enter('111111');
    shows(text, 'New accounts get 15 trial credits.'); assert.ok(!tag('credits-code'), text);
  }
  await start(); except('/v1/links/complete', 'offline'); await enter('111111'); shows('Credits cannot be loaded right now. The rest of the app works as usual.', 'Enter the 6-digit code');
  await start(); credits().startOver(); await settle(); assert.deepEqual([privateStorage.getItem(LINK), !!tag('credits-google')], [null, true]);
});

test('a sign-in on its way survives a lock', async () => {
  await visit(); input('credits-email', EMAIL); credits().sendEmail(submitted); await settle(); const before = privateStorage.getItem(LINK);
  emit('nutriai:lock-start'); await vault.lockPrivateStorage(); leave(); emit('nutriai:lock-end'); await vault.unlockPrivateVault(PIN); await visit();
  shows('Enter the 6-digit code'); assert.equal(privateStorage.getItem(LINK), before);
  // The address is forgotten, so a new code starts with typing it again.
  credits().sendAgain(); await settle(); assert.ok(tag('credits-email') && !tag('credits-code'));
});

// ------------------------------------------------- signed in

test('signed in: one balance, its parts, the price, the address and the history', async () => {
  signIn(); await visit();
  assert.deepEqual(service.asked.map(asked => asked.path), ['/v1/me', '/v1/history']);
  assert.equal(/id="credits-balance"[^>]*>\s*([^<]*?)\s*</.exec(renderAICreditsScreen())![1], '12');
  shows('Trial credits: 12', 'One AI photo scan uses 3 credits.', EMAIL, 'Ways to sign in: Google', 'Food scan', 'Canceled by you: 3 credits used', 'Something went wrong: 3 credits returned', 'Trial credits', '+15', 'Sign out on this device', 'Sign out everywhere', 'Delete account');
  hides('expire', 'running'); assert.ok(!renderAICreditsScreen().includes(TOKEN)); assert.ok(!tag('credits-more'));
  except('/v1/me', { body: { ...ME, account: { ...ACCOUNT, providers: ['google', 'email'] }, wallet: { monthly: 0, other: 0, total: 0, held: 3, nextExpiry: null } } }); leave(); await visit();
  assert.equal(/id="credits-balance"[^>]*>\s*([^<]*?)\s*</.exec(renderAICreditsScreen())![1], '0'); shows('3 more credits are set aside for a scan that is running.', 'Ways to sign in: Google, email'); hides('Trial credits:');
  except('/v1/me', { body: { ...ME, wallet: { monthly: 0, other: 1234, total: 1234, held: 0, nextExpiry: { credits: 20, at: '2027-01-02T12:00:00Z' } } } }); leave(); await visit(); shows('1,234', '20 credits expire on January 2, 2027');
  setLanguage('th'); shows('20 เครดิตหมดอายุวันที่ 2 มกราคม 2027', 'สแกนอาหาร', 'คุณยกเลิก: ใช้ไป 3 เครดิต', 'ระบบผิดพลาด: คืนให้ 3 เครดิต', 'เครดิตทดลองใช้');
});

test('the history says what happened, in the numbers of the server', async () => {
  signIn(); const line = { at: '2026-12-20T09:00:00Z', credits: 5, returned: 0, reason: null };
  except('/v1/history', asked => ({ body: asked.path.includes('before=page2') ? { entries: [{ ...line, kind: 'grant', credits: 50 }], next: null }
    : { entries: [{ ...line, kind: 'expired', credits: 7 }, { ...line, kind: 'adjustment', credits: 2 }, { ...line, kind: 'food_scan', returned: 5, reason: 'not_started' }, { ...line, kind: 'food_scan' }], next: 'page2' } }));
  await visit(); shows('Expired: 7 credits', 'Corrected by NutriAI', '+2', 'Stopped before the AI started: 5 credits returned', 'Food scan', '−5'); hides('Something went wrong'); assert.ok(tag('credits-more'));
  credits().moreHistory(); await settle(); shows('Expired: 7 credits', 'Credits added', '+50'); assert.ok(!tag('credits-more'));
  except('/v1/history', { body: { entries: [], next: null } }); leave(); await visit(); shows('Nothing here yet.');
  except('/v1/history', 'offline'); leave(); await visit(); shows('12', 'The history cannot be loaded right now.');
  service.answer = healthy; credits().moreHistory(); await settle(); shows('Food scan'); hides('The history cannot be loaded right now.');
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

test('signing out, here and everywhere', async () => {
  signIn(); await visit(); credits().signOut(false); await settle(); assert.ok(tag('credits-google')); assert.equal(billing.hasBillingSession(), false); hides(EMAIL);
  signIn(); leave(); await visit(); except('/v1/signout', 'offline'); credits().signOut(true); await settle(); shows('That did not work. You are still signed in.', '12');
  service.answer = healthy; credits().signOut(true); await settle(); shows('You are signed out on all devices.'); assert.ok(tag('credits-google'));
});

// ------------------------------------------------- deleting the account

test('deleting: what is lost, a new sign-in, the day, and a way back', async () => {
  signIn(); await visit(); credits().askDelete(); await settle();
  shows('12 unused credits', 'You have 7 days to change your mind', 'It does not touch the diary and body data on this device', 'Data & Privacy', 'Sign in again first, so that nobody else can delete it.');
  assert.equal(focused.length, 0); assert.ok(tag('credits-google')); assert.ok(!tag('credits-mail-me'), 'only the ways this account has');
  const href = attribute('credits-google', 'href')!; credits().openedGoogle(); await new Promise(resolve => setTimeout(resolve, 5)); await settle(); assert.match(href, /link=/);
  shows('Enter the 6-digit code', 'Delete my account'); await enter('123456');
  shows('Your account will be deleted on January 1, 2027. Sign in before then to keep it.', 'Keep my account'); hides('12', EMAIL); assert.deepEqual([billing.hasBillingSession(), privateStorage.getItem(LINK)], [false, null]);
  credits().keep(); await settle(); shows('Sign in to keep your account.'); assert.ok(tag('credits-google'));
  credits().openedGoogle(); await new Promise(resolve => setTimeout(resolve, 5)); except('/v1/links/complete', { body: { ...DONE, deletionStopped: true } }); await enter('123456'); shows('Your account will not be deleted.', '12');
});

test('deleting with a code by mail goes to the address of the account', async () => {
  signIn(); except('/v1/me', { body: { ...ME, account: { ...ACCOUNT, providers: ['email'] } } }); await visit(); credits().askDelete(); await settle();
  assert.ok(!tag('credits-google')); shows(`Send a code to ${EMAIL}`); credits().mailMe(); await settle();
  assert.equal(service.asked.find(asked => asked.path === '/v1/links/email')!.body!.email, EMAIL); shows('Delete my account');
  credits().startOver(); await settle(); shows('12'); assert.equal(privateStorage.getItem(LINK), null);
});

test('what can stop a deletion', async () => {
  const start = async () => { service.answer = healthy; signIn(); (await billing.startGoogleLink('delete')).opened(); leave(); await visit(); shows('Delete my account'); };
  for (const [status, code, text] of [[403, 'other_account', 'That sign-in belongs to another account. Nothing was deleted.'], [409, 'open_hold', 'A scan is still running. Try again in a few minutes.'], [410, 'link_expired', 'This code no longer works. Start again.']] as const) {
    await start(); except('/v1/account/delete', { status, body: { code } }); await enter('123456'); shows(text, '12'); assert.ok(billing.hasBillingSession(), code);
  }
  await start(); except('/v1/account/delete', { status: 401, body: { code: 'session_invalid' } }); await enter('123456'); shows('You are signed out. Sign in to see your credits.');
  // Without a session there is nothing that this code could delete.
  service.answer = healthy; (await billing.startGoogleLink('delete')).opened(); privateStorage.removeItem(SESSION); leave(); await visit(); assert.ok(tag('credits-google') && !tag('credits-code'));
  billing.dropLink(); signIn(); except('/v1/me', { body: { ...ME, account: { ...ACCOUNT, deleteAfter: '2027-01-01T09:00:00Z' } } }); leave(); await visit(); shows('Your account will be deleted on January 1, 2027.', 'Keep my account'); assert.ok(!tag('credits-delete'));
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
