import test, { after, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { API, ACCOUNT, BILLING, CONFIG, DONE, EMAIL, LINES, ME, PIN, PUBLIC, TOKEN, announce, except, healthy, plain, service, settle, type Asked } from './support/billing.ts';

const vault = await import('../src/services/privateStorage.ts');
const { setLanguage } = await import('../src/i18n/index.ts');
const bridge = await import('../src/services/streamlitFoodAnalysis.ts');
const { getFoodAnalysisBackend } = await import('../src/services/foodAnalysisBackend.ts');
const billing = await import('../src/services/billingClient.ts');
const { privateStorage } = vault;
const SESSION = 'nutriai_billing_session', LINK = 'nutriai_billing_link', MINUTE = 60_000;
const code = (wanted: string) => (error: unknown) => error instanceof billing.BillingError && error.code === wanted;
const paths = () => service.asked.map(asked => `${asked.method} ${asked.path}`);
const signIn = () => privateStorage.setItem(SESSION, JSON.stringify({ api: API, token: TOKEN }));
const secret = () => JSON.parse(privateStorage.getItem(LINK)!).secret as string;
const hash = (value: string) => createHash('sha256').update(Buffer.from(value, 'base64url')).digest('base64url');

before(async () => { await vault.createPrivateVault(PIN); });
after(async () => { mock.timers.reset(); if (vault.isVaultUnlocked()) await vault.lockPrivateStorage(); });
beforeEach(() => {
  announce(BILLING); service.asked.length = 0; service.aborted = 0; service.answer = healthy;
  privateStorage.removeItem(SESSION); privateStorage.removeItem(LINK);
});

// ------------------------------------------------- is there a credit system at all?

test('only a complete and safe announcement switches credits on, and it never touches the scan settings', () => {
  const label = getFoodAnalysisBackend()!.label;
  for (const mode of ['optional', 'required']) { announce({ ...BILLING, mode }); assert.deepEqual([bridge.isBillingAvailable(), bridge.getBillingConfig()], [true, { ...BILLING, mode }]); }
  for (const bad of [undefined, null, 'x', [], {}, { ...BILLING, mode: 'off' }, { ...BILLING, mode: undefined }, { ...BILLING, protocol: 'credits-v2' }, { ...BILLING, protocol: undefined },
    ...['http://billing.example', 'https://billing.example/', 'https://billing.example/v1', 'https://billing.example?x=1', 'https://billing.example#x', 'https://user:pw@billing.example', 'https://billing.example:443',
      'https://Billing.example', ' https://billing.example', 'https://billing.example "onclick=1', 'javascript:alert(1)', 'billing.example', '', 5, null].map(apiUrl => ({ ...BILLING, apiUrl }))]) {
    announce(bad);
    assert.deepEqual([bridge.isBillingAvailable(), bridge.getBillingConfig()], [false, null], JSON.stringify(bad));
    assert.equal(getFoodAnalysisBackend()!.label, label, 'scans stay as they are');
  }
  announce({ ...BILLING, apiUrl: 'https://billing.example:8443' }); assert.equal(bridge.getBillingConfig()!.apiUrl, 'https://billing.example:8443');
  announce(BILLING, { ready: false, model: null }); assert.equal(bridge.isBillingAvailable(), true, 'the account works while the AI has a break');
  assert.equal(CONFIG.version.length, 24);
});

test('without a credit system nothing is asked', async () => {
  signIn(); announce();
  for (const ask of [() => billing.getPublic(), () => billing.getAccount(), () => billing.getHistory(), () => billing.getScanToken('job-1'), () => billing.startEmailLink(EMAIL), () => billing.signOut(true)])
    await assert.rejects(ask(), code('unavailable'));
  assert.deepEqual([service.asked.length, billing.hasBillingSession()], [0, false]);
});

// ------------------------------------------------- how it asks

test('every request is private, short and goes to the one address', async () => {
  signIn(); await billing.getAccount(); await billing.getScanToken('job-1');
  for (const { options } of service.asked)
    assert.deepEqual([options.credentials, options.cache, options.referrerPolicy, options.redirect], ['omit', 'no-store', 'no-referrer', 'error']);
  const [me, token] = service.asked as [Asked, Asked];
  assert.deepEqual([me.method, me.path, me.body, me.options.headers], ['GET', '/v1/me', null, { Authorization: `Bearer ${TOKEN}` }]);
  assert.deepEqual([token.method, token.path, token.body, token.options.headers], ['POST', '/v1/scan-token', { jobId: 'job-1' }, { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }]);
  await billing.getPublic(); assert.deepEqual(service.asked[2]!.options.headers, {}, 'who is not asked for does not say who they are');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    service.answer = () => 'silence';
    const asked = billing.getPublic(); const refused = assert.rejects(asked, code('unavailable'));
    mock.timers.tick(7_999); assert.equal(service.aborted, 0);
    mock.timers.tick(1); await refused; assert.equal(service.aborted, 1);
  } finally { mock.timers.reset(); }
});

test('answers are read as they are', async () => {
  signIn();
  assert.deepEqual(await billing.getPublic(), { providers: ['google', 'email'], price: 3, trialCredits: 15 });
  assert.deepEqual(await billing.getAccount(), { account: ACCOUNT, wallet: ME.wallet, price: 3 });
  assert.deepEqual(await billing.getHistory(), { lines: LINES, next: null });
  except('/v1/history', { body: { entries: Array(30).fill(LINES[0]), next: 'x' } }); assert.equal((await billing.getHistory()).lines.length, 30);
  except('/v1/history', { body: { entries: [], next: '1766650000000000_trial' } });
  assert.deepEqual(await billing.getHistory('17666_a b&c'), { lines: [], next: '1766650000000000_trial' });
  assert.equal(service.asked.at(-1)!.path, '/v1/history?before=17666_a%20b%26c');
  assert.deepEqual(await billing.getScanToken('job-1'), { token: 'aaa.bbb.ccc', price: 3, expiresAt: '2026-12-25T09:05:00Z' });
  const nextExpiry = { credits: 5, at: '2027-01-02T00:00:00Z' };
  except('/v1/me', { body: { ...ME, wallet: { ...ME.wallet, held: 3, nextExpiry } } });
  assert.deepEqual((await billing.getAccount()).wallet, { ...ME.wallet, held: 3, nextExpiry });
});

test('an answer that does not fit is an error and not a guess', async () => {
  signIn();
  const wallet = (more: object) => ({ ...ME, wallet: { ...ME.wallet, ...more } }), account = (more: object) => ({ ...ME, account: { ...ACCOUNT, ...more } });
  const bad: [string, () => Promise<unknown>, unknown[]][] = [
    ['/v1/public', () => billing.getPublic(), [null, [], 'x', '<html>', {}, { ...PUBLIC, providers: 'google' }, { ...PUBLIC, providers: ['apple'] }, { ...PUBLIC, providers: ['google', 'google'] }, { ...PUBLIC, price: 3 },
      { ...PUBLIC, price: { foodScan: 0 } }, { ...PUBLIC, price: { foodScan: '3' } }, { ...PUBLIC, trialCredits: -1 }, { ...PUBLIC, trialCredits: 1.5 }, { ...PUBLIC, trialCredits: undefined }]],
    ['/v1/me', () => billing.getAccount(), [{}, { ...ME, wallet: null }, wallet({ total: '12' }), wallet({ total: null }), wallet({ total: -1 }), wallet({ total: 13 }), wallet({ held: 0.5 }), wallet({ monthly: undefined }),
      wallet({ nextExpiry: undefined }), wallet({ nextExpiry: { credits: 0, at: '2027-01-02T00:00:00Z' } }), wallet({ nextExpiry: { credits: 5, at: 'soon' } }), { ...ME, account: undefined }, account({ email: 5 }), account({ email: 'x' }),
      account({ email: `${'a'.repeat(250)}@b.example` }), account({ providers: [] }), account({ deleteAfter: undefined }), account({ deleteAfter: '2027' }), account({ createdAt: null }), { ...ME, price: null }]],
    ['/v1/history', () => billing.getHistory(), [{}, { entries: {}, next: null }, { entries: LINES }, { entries: LINES, next: 5 }, { entries: Array(31).fill(LINES[0]), next: null }, ...[{ at: 1 }, { kind: 'photo_scan' }, { credits: null },
      { returned: 4 }, { returned: -1 }, { reason: 5 }, { reason: 'Something <b>else</b>' }].map(more => ({ entries: [{ ...LINES[0], ...more }], next: null }))]],
    ['/v1/scan-token', () => billing.getScanToken('job-1'), [{}, { token: '', price: 3, expiresAt: '2026-12-25T09:05:00Z' }, { token: 'a b', price: 3, expiresAt: '2026-12-25T09:05:00Z' }, { token: 'a.b.c', price: 0, expiresAt: '2026-12-25T09:05:00Z' }, { token: 'a.b.c', price: 3, expiresAt: '' }]],
    ['/v1/account/keep', () => billing.keepAccount(), [{}, { deletionStopped: 'yes' }]],
  ];
  for (const [path, ask, answers] of bad) for (const body of answers) { except(path, { body }); await assert.rejects(ask(), code('unavailable'), `${path} ${JSON.stringify(body)}`); }
  for (const answer of ['offline' as const, { status: 500, body: { code: 'server_error' } }, { status: 503, body: { code: 'unavailable' } }, { status: 404, body: 'x' }, { status: 400, body: { code: 'something_new' } }, { status: 200, body: '' }]) {
    except('/v1/me', answer); await assert.rejects(billing.getAccount(), code('unavailable'), JSON.stringify(answer));
  }
  assert.equal(billing.hasBillingSession(), true, 'trouble does not sign anybody out');
});

// ------------------------------------------------- signing in

test('the Google page gets the hash of a secret, and the secret stays in the vault', async () => {
  await vault.flushPrivateStorage(); // Saving needs random bytes too.
  const random = crypto.getRandomValues.bind(crypto), given: Buffer[] = [];
  crypto.getRandomValues = (<T extends ArrayBufferView>(bytes: T) => { random(bytes as never); given.push(Buffer.from(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength)); return bytes; }) as typeof crypto.getRandomValues;
  let link; try { link = await billing.startGoogleLink(); } finally { crypto.getRandomValues = random; }
  assert.equal(privateStorage.getItem(LINK), null, 'nothing is kept before the page is opened');
  link.opened();
  const kept = JSON.parse(privateStorage.getItem(LINK)!), url = new URL(link.href);
  assert.match(kept.secret, /^[A-Za-z0-9_-]{43}$/); assert.deepEqual([given.length, given[0]!.length, given[0]!.toString('base64url')], [1, 32, kept.secret], 'all of it is random');
  assert.deepEqual([url.origin + url.pathname, [...url.searchParams]], [`${API}/signin/google`, [['link', hash(kept.secret)], ['lang', 'en']]]);
  assert.ok(!link.href.includes(kept.secret) && plain.size === 0 && service.asked.length === 0);
  assert.ok(!JSON.stringify(billing.pendingLink()).includes(kept.secret), 'a screen never gets the secret');
  const { expiresAt, ...waiting } = billing.pendingLink()!;
  // The service counts its 10 minutes from the moment its page shows the code, and gives 10 more before that.
  assert.deepEqual(waiting, { provider: 'google', purpose: 'sign_in', isExact: false }); assert.ok(Math.abs(expiresAt - Date.now() - 20 * MINUTE) < 2000);
  assert.notEqual((await billing.startGoogleLink()).href, link.href, 'every sign-in has its own secret');
  const again = await billing.reopenGoogleLink(); assert.equal(again!.href, link.href); again!.opened(); assert.equal(secret(), kept.secret);
  await vault.lockPrivateStorage(); await vault.unlockPrivateVault(PIN);
  assert.equal(secret(), kept.secret, 'a sign-in on its way survives a lock');
  setLanguage('th'); assert.ok((await billing.startGoogleLink()).href.endsWith('&lang=th')); setLanguage('en');
  (await billing.startGoogleLink('delete')).opened(); (await billing.reopenGoogleLink())!.opened(); assert.equal(billing.pendingLink()!.purpose, 'delete', 'a code for deleting stays one');
});

test('a mail is asked for with the hash, and a new code belongs to the same sign-in', async () => {
  await billing.startEmailLink(`  ${EMAIL} `);
  assert.deepEqual([paths(), service.asked[0]!.body], [['POST /v1/links/email'], { link: hash(secret()), email: EMAIL, language: 'en' }]);
  assert.ok(!privateStorage.getItem(LINK)!.includes(EMAIL), 'the address is not kept');
  const first = secret(); await billing.startEmailLink(EMAIL);
  // Over its limit the service sends nothing and says nothing. Then the code of the first mail has to go on working.
  assert.deepEqual([secret(), service.asked[1]!.body!.link], [first, hash(first)]);
  assert.equal(billing.pendingLink()!.isExact, false, 'so nobody knows when the last code ends');
  billing.dropLink(); assert.equal(billing.pendingLink(), null);
  setLanguage('th'); await billing.startEmailLink(EMAIL); setLanguage('en'); assert.notEqual(secret(), first); assert.equal(service.asked.at(-1)!.body!.language, 'th');
  assert.deepEqual([billing.pendingLink()!.isExact, Math.abs(billing.pendingLink()!.expiresAt - Date.now() - 10 * MINUTE) < 2000], [true, true]);
  // Another purpose or another way in is another sign-in.
  const second = secret(); await billing.startEmailLink(EMAIL, 'delete'); const third = secret(); assert.notEqual(third, second); (await billing.startGoogleLink('delete')).opened(); const fourth = secret(); await billing.startEmailLink(EMAIL, 'delete'); assert.notEqual(secret(), fourth); billing.dropLink();
  except('/v1/links/email', { status: 400, body: { code: 'email_invalid' } }); await assert.rejects(billing.startEmailLink('x'), code('email_invalid'));
  except('/v1/links/email', { status: 404, body: { code: 'provider_off' } }); await assert.rejects(billing.startEmailLink(EMAIL), code('provider_off'));
  assert.equal(billing.pendingLink(), null);
});

test('a mail can arrive although the answer does not, so its sign-in is kept before asking', async () => {
  except('/v1/links/email', 'offline'); await assert.rejects(billing.startEmailLink(EMAIL), code('unavailable'));
  assert.deepEqual([billing.pendingLink()!.provider, hash(secret())], ['email', service.asked[0]!.body!.link]);
  service.answer = healthy; const kept = secret(); await billing.completeLink('123456'); assert.deepEqual(service.asked.at(-1)!.body, { secret: kept, code: '123456' });
  // Back to the start: over its limit the service sends no other mail, and the last code still works.
  billing.dropLink(); await billing.startEmailLink(EMAIL); const last = secret(); billing.setLinkAside();
  assert.equal(billing.pendingLink(), null); await assert.rejects(billing.completeLink('123456'), code('link_expired'));
  await billing.startEmailLink(EMAIL); assert.deepEqual([secret(), billing.pendingLink()!.isExact], [last, false]);
  (await billing.startGoogleLink()).opened(); billing.setLinkAside(); assert.equal(privateStorage.getItem(LINK), null, 'a new page of Google always has a new code');
  // One wrong address in between: the sign-in of the last mail is still there.
  await billing.startEmailLink(EMAIL); billing.setLinkAside(); const kept2 = secret(); except('/v1/links/email', { status: 400, body: { code: 'email_invalid' } }); await assert.rejects(billing.startEmailLink('a@b'), code('email_invalid')); assert.equal(billing.pendingLink(), null); service.answer = healthy; await billing.startEmailLink(EMAIL); assert.equal(secret(), kept2);
  // Somebody has pressed the Google button while the mail was on its way: a refusal of the mail does not touch that.
  let refuse = (_: { status: number; body: unknown }) => {}; except('/v1/links/email', () => new Promise(resolve => { refuse = resolve; }));
  const mail = assert.rejects(billing.startEmailLink('x@y'), code('email_invalid')); await settle(2); (await billing.startGoogleLink()).opened(); const google = secret(); refuse({ status: 400, body: { code: 'email_invalid' } }); await mail; assert.equal(secret(), google);
});

test('a sign-in that ran out while nobody looked is mentioned once', () => {
  const now = Date.now(), link = { api: API, secret: 'x'.repeat(43), provider: 'email', purpose: 'sign_in' }, put = (more: object) => privateStorage.setItem(LINK, JSON.stringify({ ...link, ...more }));
  put({ expiresAt: now - MINUTE }); assert.deepEqual([billing.hasLinkJustEnded(), billing.hasLinkJustEnded(), privateStorage.getItem(LINK)], [true, false, null]);
  for (const more of [{ expiresAt: now + MINUTE }, { expiresAt: now - 61 * MINUTE }, { expiresAt: now - MINUTE, aside: true }, { expiresAt: now - MINUTE, api: 'https://other.example' }]) { put(more); assert.equal(billing.hasLinkJustEnded(), false, JSON.stringify(more)); }
  privateStorage.removeItem(LINK); assert.equal(billing.hasLinkJustEnded(), false);
});

test('the right code signs in, and a wrong one says how many tries are left', async () => {
  const start = async () => { service.answer = healthy; (await billing.startGoogleLink()).opened(); };
  await start(); const kept = secret();
  except('/v1/links/complete', { status: 400, body: { code: 'code_wrong', left: 4 } });
  await assert.rejects(billing.completeLink('111111'), (error: unknown) => code('code_wrong')(error) && (error as { left: number }).left === 4);
  assert.deepEqual([service.asked.at(-1)!.body, secret()], [{ secret: kept, code: '111111' }, kept], 'the same sign-in can be tried again');
  except('/v1/links/complete', { status: 400, body: { code: 'code_wrong', left: 0 } }); const last = privateStorage.getItem(LINK)!;
  await assert.rejects(billing.completeLink('111111'), code('too_many_tries')); assert.equal(privateStorage.getItem(LINK), null, 'no try is left'); privateStorage.setItem(LINK, last);
  service.answer = healthy; assert.deepEqual(await billing.completeLink('222222'), { deletionStopped: false, stillClosing: false });
  assert.deepEqual([JSON.parse(privateStorage.getItem(SESSION)!), privateStorage.getItem(LINK), billing.hasBillingSession()], [{ api: API, token: TOKEN }, null, true]);
  await start(); except('/v1/links/complete', { body: { ...DONE, deletionStopped: true } }); assert.deepEqual(await billing.completeLink('222222'), { deletionStopped: true, stillClosing: false });
  privateStorage.removeItem(SESSION);
  for (const [status, answer] of [[410, 'link_expired'], [410, 'too_many_tries'], [409, 'use_first_method']] as const) {
    await start(); except('/v1/links/complete', { status, body: { code: answer, provider: 'email' } });
    await assert.rejects(billing.completeLink('333333'), code(answer)); assert.deepEqual([privateStorage.getItem(LINK), billing.hasBillingSession()], [null, false], answer);
  }
  await start(); except('/v1/links/complete', { status: 409, body: { code: 'use_first_method', provider: 'email' } });
  await assert.rejects(billing.completeLink('333333'), (error: unknown) => (error as { provider: string }).provider === 'email');
  for (const body of [{ ...DONE, session: 'short' }, { ...DONE, session: undefined }, { ...DONE, account: null }, { ...DONE, isNew: 1 }, { ...DONE, trialGranted: null }, { ...DONE, deletionStopped: 'x' }]) {
    await start(); except('/v1/links/complete', { body }); await assert.rejects(billing.completeLink('222222'), code('unavailable')); assert.equal(billing.hasBillingSession(), false);
  }
  await start(); except('/v1/links/complete', 'offline'); await assert.rejects(billing.completeLink('222222'), code('unavailable')); assert.ok(billing.pendingLink(), 'no answer: the code can be sent again');
  billing.dropLink(); service.asked.length = 0; await assert.rejects(billing.completeLink('222222'), code('link_expired')); assert.equal(service.asked.length, 0);
});

test('a sign-in that is too old, or not ours, is no sign-in', () => {
  const now = Date.now(), good = { api: API, secret: 'x'.repeat(43), provider: 'google', purpose: 'sign_in', expiresAt: now + MINUTE };
  const keep = (link: unknown) => { privateStorage.setItem(LINK, typeof link === 'string' ? link : JSON.stringify(link)); return billing.pendingLink(); };
  assert.deepEqual(keep(good), { provider: 'google', purpose: 'sign_in', expiresAt: now + MINUTE, isExact: false });
  assert.ok(keep({ ...good, expiresAt: now + 19 * MINUTE }));
  for (const bad of ['', 'x', 'null', '[]', { ...good, expiresAt: now - 1 }, { ...good, expiresAt: now + 21 * MINUTE }, { ...good, provider: 'email', expiresAt: now + 11 * MINUTE }, { ...good, expiresAt: '5' }, { ...good, secret: 'short' }, { ...good, provider: 'apple' }, { ...good, purpose: 'x' }, { ...good, api: 'https://other.example' }])
    assert.deepEqual([keep(bad), privateStorage.getItem(LINK)], [null, null], JSON.stringify(bad));
});

// ------------------------------------------------- being signed in

test('a session that is over is forgotten once, and only that one', async () => {
  signIn(); except('/v1/me', { status: 401, body: { code: 'session_invalid' } });
  await assert.rejects(billing.getAccount(), code('signed_out'));
  assert.deepEqual([paths(), privateStorage.getItem(SESSION)], [['GET /v1/me'], null]);
  await assert.rejects(billing.getAccount(), code('signed_out')); assert.equal(service.asked.length, 1, 'nothing is asked without a session');
  // Somebody signed in again while the old answer was on its way.
  signIn(); let answer = (_: { status: number; body: unknown }) => {};
  except('/v1/me', () => new Promise(resolve => { answer = resolve; }));
  const late = assert.rejects(billing.getAccount(), code('signed_out')); await settle(2);
  privateStorage.setItem(SESSION, JSON.stringify({ api: API, token: 'N'.repeat(43) })); answer({ status: 401, body: { code: 'session_invalid' } }); await late;
  assert.equal(billing.hasBillingSession(), true);
});

test('only looking at a balance writes nothing, so two open tabs stay out of conflict', async () => {
  signIn(); await vault.flushPrivateStorage(); const seen: string[] = []; const stop = vault.onSaveStatus(status => seen.push(status)); seen.length = 0;
  (await billing.startGoogleLink('delete')).opened(); await vault.flushPrivateStorage(); seen.length = 0;
  await billing.getAccount(); await billing.getHistory(); except('/v1/me', { status: 401, body: { code: 'session_invalid' } }); await assert.rejects(billing.getAccount(), code('signed_out')); billing.pendingLink(); await vault.flushPrivateStorage(); stop();
  assert.deepEqual([seen, billing.hasBillingSession(), privateStorage.getItem(LINK)], [[], false, null]);
  privateStorage.setItem('profile', 'x'); await vault.lockPrivateStorage(); await vault.unlockPrivateVault(PIN); assert.equal(privateStorage.getItem(SESSION), null, 'the next save leaves it out');
});

test('a session belongs to the address it came from', async () => {
  signIn(); announce({ ...BILLING, apiUrl: 'https://other.example' });
  assert.equal(billing.hasBillingSession(), false); await assert.rejects(billing.getAccount(), code('signed_out')); assert.equal(service.asked.length, 0);
  announce(BILLING); assert.equal(billing.hasBillingSession(), true); privateStorage.removeItem(SESSION);
  // The address changes while a code is being checked.
  (await billing.startGoogleLink()).opened(); let answer = (_: object) => {}; except('/v1/links/complete', () => new Promise(resolve => { answer = resolve; }));
  const done = billing.completeLink('123456'); await settle(2); announce({ ...BILLING, apiUrl: 'https://other.example' }); answer({ body: DONE }); await done;
  assert.equal(billing.hasBillingSession(), false); announce(BILLING); assert.equal(billing.hasBillingSession(), true);
  for (const bad of ['', 'null', TOKEN, JSON.stringify({ api: API }), JSON.stringify({ api: API, token: 'a b' })]) { privateStorage.setItem(SESSION, bad); assert.equal(billing.hasBillingSession(), false, bad); }
});

test('what the service refuses is passed on', async () => {
  signIn();
  except('/v1/scan-token', { status: 402, body: { code: 'insufficient_credits', balance: 2 } });
  await assert.rejects(billing.getScanToken('job-1'), (error: unknown) => code('insufficient_credits')(error) && (error as { balance: number }).balance === 2);
  except('/v1/scan-token', { status: 402, body: { code: 'insufficient_credits' } }); await assert.rejects(billing.getScanToken('job-1'), code('unavailable'));
  except('/v1/scan-token', { status: 403, body: { code: 'account_closing' } }); await assert.rejects(billing.getScanToken('job-1'), code('account_closing'));
});

test('signing out here works without the service, everywhere only with it', async () => {
  signIn(); service.answer = () => 'offline'; await billing.signOut(false); await settle();
  assert.deepEqual([billing.hasBillingSession(), service.asked[0]!.path, service.asked[0]!.body, service.asked[0]!.options.headers.Authorization], [false, '/v1/signout', { everywhere: false }, `Bearer ${TOKEN}`]);
  signIn(); await assert.rejects(billing.signOut(true), code('unavailable')); assert.equal(billing.hasBillingSession(), true, 'the other devices are still signed in');
  service.answer = healthy; await billing.signOut(true); assert.deepEqual([billing.hasBillingSession(), service.asked.at(-1)!.body], [false, { everywhere: true }]);
});

test('deleting the account needs a new sign-in and ends this one', async () => {
  signIn(); const start = async () => { service.answer = healthy; (await billing.startGoogleLink('delete')).opened(); };
  await start(); const kept = secret(); assert.equal(billing.pendingLink()!.purpose, 'delete');
  await assert.rejects(billing.completeLink('123456'), code('link_expired')); assert.equal(service.asked.length, 0, 'a code for deleting signs nobody in');
  assert.equal(await billing.requestDeletion('123456'), '2027-01-01T09:00:00Z');
  assert.deepEqual([service.asked[0]!.path, service.asked[0]!.body, privateStorage.getItem(LINK), billing.hasBillingSession()], ['/v1/account/delete', { secret: kept, code: '123456' }, null, false]);
  signIn(); await assert.rejects(billing.requestDeletion('123456'), code('link_expired'));
  for (const [status, answer, left] of [[403, 'other_account', false], [409, 'open_hold', false], [410, 'too_many_tries', false], [400, 'code_wrong', true]] as const) {
    await start(); except('/v1/account/delete', { status, body: { code: answer, left: 3 } });
    await assert.rejects(billing.requestDeletion('123456'), code(answer)); assert.deepEqual([!!billing.pendingLink(), billing.hasBillingSession()], [left, true], answer);
  }
  await start(); except('/v1/account/delete', { status: 401, body: { code: 'session_invalid' } }); await assert.rejects(billing.requestDeletion('123456'), code('signed_out')); assert.equal(billing.hasBillingSession(), false);
  signIn(); service.answer = healthy; assert.equal(await billing.keepAccount(), true); assert.equal(service.asked.at(-1)!.path, '/v1/account/keep');
});

test('a deletion without an answer is remembered until it is certain, also through a lock', async () => {
  const over = { status: 401, body: { code: 'session_invalid' } }, said = (wanted: boolean) => (error: unknown) => code('signed_out')(error) && !!(error as { deletionAsked?: boolean }).deletionAsked === wanted;
  const lose = async (how: 'offline' | { body: object } = 'offline') => { signIn(); service.answer = healthy; (await billing.startGoogleLink('delete')).opened(); except('/v1/account/delete', how); await assert.rejects(billing.requestDeletion('123456'), code('unavailable')); assert.ok(Math.abs(billing.deletionAskedAt()! - Date.now()) < 1000); };
  const relock = async () => { await vault.lockPrivateStorage(); await vault.unlockPrivateVault(PIN); };
  // It has happened: every session is over. That is all this device ever hears of it, so it keeps it for the 7 days.
  await lose(); const asked = billing.deletionAskedAt()!; await relock(); assert.equal(billing.deletionAskedAt(), asked);
  except('/v1/me', over); await assert.rejects(billing.getAccount(), said(true)); assert.deepEqual([billing.hasBillingSession(), billing.deletionAskedAt(), billing.pendingLink()], [false, null, null]);
  assert.deepEqual(billing.closingAccount(), { on: new Date(asked + 7 * 24 * 60 * MINUTE).toISOString(), isCertain: false });
  await lose({ body: { deleteAfter: 'soon' } }); except('/v1/account/delete', over); await assert.rejects(billing.requestDeletion('123456'), said(true), 'the same code again');
  // The session is still good. That proves nothing while the request may be on its way, so the client does not decide.
  await lose(); service.answer = healthy; await billing.getAccount(); assert.ok(billing.deletionAskedAt()); billing.dropDeletionRequest(); assert.equal(billing.deletionAskedAt(), null); except('/v1/me', over); await assert.rejects(billing.getAccount(), said(false)); assert.equal(billing.closingAccount(), null);
  // Signed out for another reason, or refused.
  signIn(); service.answer = healthy; (await billing.startGoogleLink('delete')).opened(); except('/v1/account/delete', over); await assert.rejects(billing.requestDeletion('123456'), said(false)); assert.equal(billing.closingAccount(), null);
  signIn(); service.answer = healthy; (await billing.startGoogleLink('delete')).opened(); except('/v1/account/delete', { status: 400, body: { code: 'code_wrong', left: 3 } }); await assert.rejects(billing.requestDeletion('123456'), code('code_wrong')); assert.deepEqual([billing.deletionAskedAt(), billing.hasBillingSession()], [null, true]);
  await lose(); except('/v1/account/delete', { status: 400, body: { code: 'code_wrong', left: 3 } }); await assert.rejects(billing.requestDeletion('123456'), code('code_wrong')); assert.ok(billing.deletionAskedAt(), 'this one was refused, and the one before is as uncertain as it was');
  // The vault locks in the middle.
  signIn(); service.answer = healthy; (await billing.startGoogleLink('delete')).opened(); except('/v1/account/delete', () => 'silence'); const locked = assert.rejects(billing.requestDeletion('123456'), code('stopped')); await settle(2); billing.stopBillingRequests(); await locked; await relock(); assert.ok(billing.deletionAskedAt() && billing.pendingLink());
});

test('an account that is about to go is known until its day, or until a sign-in has stopped that', async () => {
  const remove = async () => { signIn(); service.answer = healthy; (await billing.startGoogleLink('delete')).opened(); await billing.requestDeletion('123456'); }, enter = async (more = {}) => { (await billing.startGoogleLink()).opened(); except('/v1/links/complete', { body: { ...DONE, ...more } }); return billing.completeLink('123456'); };
  const closing = { on: '2027-01-01T09:00:00Z', isCertain: true }; mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-25T09:00:00Z') });
  try {
    await remove(); assert.deepEqual([billing.closingAccount(), billing.hasBillingSession()], [closing, false]);
    // Another account: that one still goes, also after signing out of this one.
    assert.deepEqual([await enter(), billing.closingAccount(), billing.hasBillingSession()], [{ deletionStopped: false, stillClosing: true }, closing, true]);
    await billing.signOut(false); assert.deepEqual([billing.closingAccount(), billing.hasBillingSession()], [closing, false]); await enter(); service.answer = healthy; await billing.signOut(true); assert.deepEqual(billing.closingAccount(), closing);
    await enter(); except('/v1/me', { status: 401, body: { code: 'session_invalid' } }); await assert.rejects(billing.getAccount(), code('signed_out')); assert.deepEqual(billing.closingAccount(), closing);
    mock.timers.setTime(Date.parse('2027-01-01T08:59:59Z')); assert.ok(billing.closingAccount()); mock.timers.setTime(Date.parse('2027-01-01T09:00:00Z')); assert.equal(billing.closingAccount(), null); mock.timers.setTime(Date.parse('2026-12-25T09:00:00Z'));
    assert.deepEqual([await enter({ deletionStopped: true }), billing.closingAccount()], [{ deletionStopped: true, stillClosing: false }, null]); await billing.signOut(false); assert.equal(privateStorage.getItem(SESSION), null);
    await remove(); announce({ ...BILLING, apiUrl: 'https://other.example' }); assert.equal(billing.closingAccount(), null);
  } finally { mock.timers.reset(); }
});

test('signing out and dropping a sign-in are saved', async () => {
  const relock = async () => { await vault.lockPrivateStorage(); await vault.unlockPrivateVault(PIN); };
  signIn(); await vault.flushPrivateStorage(); service.answer = () => 'offline'; await billing.signOut(false); await settle(); await relock(); assert.equal(billing.hasBillingSession(), false);
  signIn(); await vault.flushPrivateStorage(); service.answer = healthy; await billing.signOut(true); await relock(); assert.equal(billing.hasBillingSession(), false);
  (await billing.startGoogleLink()).opened(); await vault.flushPrivateStorage(); billing.dropLink(); await relock(); assert.equal(billing.pendingLink(), null);
  privateStorage.setItem(LINK, JSON.stringify({ api: API, secret: 'x'.repeat(43), provider: 'email', purpose: 'sign_in', expiresAt: Date.now() - 5000 })); await vault.flushPrivateStorage(); assert.equal(billing.hasLinkJustEnded(), true); await relock(); assert.equal(billing.hasLinkJustEnded(), false, 'said once');
});

// ------------------------------------------------- locking

test('a lock stops what is running, and nothing arrives afterwards', async () => {
  signIn(); service.answer = () => 'silence';
  const asked = [billing.getAccount(), billing.getHistory()].map(request => assert.rejects(request, code('stopped'))); await settle(2);
  billing.stopBillingRequests(); await Promise.all(asked); assert.equal(service.aborted, 2);
  // The answer is here already when the vault locks: it still changes nothing.
  (await billing.startGoogleLink()).opened(); service.answer = healthy; const late = assert.rejects(billing.completeLink('123456'), code('stopped')); billing.stopBillingRequests(); await late;
  await vault.lockPrivateStorage(); service.asked.length = 0;
  for (const ask of [() => billing.getPublic(), () => billing.getAccount(), () => billing.completeLink('123456')]) await assert.rejects(ask(), code('stopped'));
  assert.deepEqual([service.asked.length, billing.hasBillingSession(), billing.pendingLink()], [0, false, null]);
  await vault.unlockPrivateVault(PIN); assert.equal(billing.hasBillingSession(), true);
});

test('neither the token, a code nor an address is ever printed or kept in the open', async () => {
  const printed: unknown[] = []; const methods = ['log', 'info', 'warn', 'error', 'debug'] as const;
  const originals = methods.map(name => console[name]); methods.forEach(name => { console[name] = (...items: unknown[]) => { printed.push(...items); }; });
  try {
    await billing.startEmailLink(EMAIL); await billing.completeLink('654321'); await billing.getAccount();
    for (const answer of ['offline' as const, { status: 500, body: `${EMAIL} ${TOKEN}` }]) { service.answer = () => answer; await assert.rejects(billing.getAccount(), (error: Error) => !`${error.message}${error.stack}${JSON.stringify(error)}`.includes(TOKEN) && !error.message.includes(EMAIL)); }
  } finally { methods.forEach((name, index) => { console[name] = originals[index]!; }); }
  assert.deepEqual([printed, [...plain]], [[], [['nutriai_ui_language', 'en']]]);
});
