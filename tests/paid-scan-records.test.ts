import test, { after, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { IDBObjectStore } from 'fake-indexeddb';
import { API, BILLING, ME, PIN, TOKEN, announce, except, healthy, service, settle, type Asked } from './support/billing.ts';

const vault = await import('../src/services/privateStorage.ts');
const records = await import('../src/services/paidScanRecords.ts');
const credits = await import('../src/services/scanCredits.ts');
const { privateStorage } = vault;
const KEY = 'nutriai_paid_scan', SESSION = 'nutriai_billing_session', MINUTE = 60_000;
const record = (jobId: string, more = {}) => ({ jobId, resumeKey: 'k'.repeat(43), startedAt: Date.now(), price: 3, ...more });
const signIn = () => privateStorage.setItem(SESSION, JSON.stringify({ api: API, token: TOKEN }));
const wallet = (total: number, held = 0) => ({ body: { ...ME, wallet: { ...ME.wallet, other: total, total, held } } });

before(async () => { await vault.createPrivateVault(PIN); });
after(async () => { mock.timers.reset(); if (vault.isVaultUnlocked()) await vault.lockPrivateStorage(); });
beforeEach(() => { announce(BILLING); service.asked.length = 0; service.answer = healthy; privateStorage.removeItem(KEY); privateStorage.removeItem(SESSION); credits.forgetScanCredits(); });

test('a scan that is on its way survives a lock, and is in no backup', async () => {
  await records.keepPaidScan(record('job-1')); await records.keepPaidScan(record('job-2'));
  await vault.lockPrivateStorage(); assert.deepEqual(records.paidScans(), []); await vault.unlockPrivateVault(PIN);
  assert.deepEqual(records.paidScans().map(item => item.jobId), ['job-1', 'job-2']); assert.equal(records.findPaidScan('job-2')!.price, 3); assert.ok(vault.DEVICE_ONLY_KEYS.includes(KEY));
  records.forgetPaidScan('job-1'); records.forgetPaidScan('nobody'); assert.deepEqual(records.paidScans().map(item => item.jobId), ['job-2']); records.forgetPaidScan('job-2'); assert.equal(privateStorage.getItem(KEY), null);
  for (let i = 0; i < 12; i++) await records.keepPaidScan(record(`job-${i}`)); assert.deepEqual([records.paidScans().length, records.paidScans()[0]!.jobId], [10, 'job-2']);
});

test('only what can still be asked for counts', () => {
  const now = Date.now(), put = (value: unknown) => privateStorage.setItem(KEY, typeof value === 'string' ? value : JSON.stringify(value));
  put([record('young', { startedAt: now - 24 * MINUTE }), record('old', { startedAt: now - 25 * MINUTE }), record('future', { startedAt: now + 5 * MINUTE }), record('bad id!'), record('key', { resumeKey: 'short' }), record('price', { price: '3' }), record('time', { startedAt: 'x' }), null, 5]);
  assert.deepEqual(records.paidScans().map(item => item.jobId), ['young']);
  for (const bad of ['', 'x', 'null', '{}', '5']) { put(bad); assert.deepEqual(records.paidScans(), [], bad); }
});

test('what cannot be saved is not kept, and the caller hears of it', async () => {
  const { put } = IDBObjectStore.prototype; IDBObjectStore.prototype.put = () => { throw new DOMException('full', 'QuotaExceededError'); };
  try { await assert.rejects(records.keepPaidScan(record('job-1'))); assert.equal(privateStorage.getItem(KEY), null); } finally { IDBObjectStore.prototype.put = put; }
  await vault.retryPrivateStorage(); await records.keepPaidScan(record('job-2')); assert.equal(records.paidScans().length, 1);
});

test('who pays with credits', () => {
  assert.equal(credits.paysWithCredits(), false, 'signed out, and credits are optional'); signIn(); assert.equal(credits.paysWithCredits(), true);
  announce({ ...BILLING, mode: 'required' }); assert.equal(credits.paysWithCredits(), true); privateStorage.removeItem(SESSION); assert.equal(credits.paysWithCredits(), true); assert.equal(credits.creditsProblem(), 'account');
  announce(); signIn(); assert.equal(credits.paysWithCredits(), false, 'without the owner’s switch there are no credits');
});

test('price and balance come from the service, and what is not known is not claimed', async () => {
  signIn(); assert.deepEqual([credits.scanPrice(), credits.hasEnoughCredits(), credits.creditsProblem()], [null, false, null]);
  assert.equal(await credits.readScanCredits(), null); assert.deepEqual([credits.scanPrice(), credits.hasEnoughCredits(), credits.creditsProblem()], [3, true, null]);
  except('/v1/me', wallet(2)); assert.equal(await credits.readScanCredits(), 'no_credits'); assert.deepEqual([credits.scanPrice(), credits.hasEnoughCredits(), credits.creditsProblem()], [3, false, 'no_credits']);
  except('/v1/me', wallet(3)); assert.equal(await credits.readScanCredits(), null);
  except('/v1/me', 'offline'); assert.equal(await credits.readScanCredits(), 'service'); assert.deepEqual([credits.scanPrice(), credits.hasEnoughCredits(), credits.creditsProblem()], [null, false, 'service']);
  except('/v1/me', { status: 401, body: { code: 'session_invalid' } }); assert.equal(await credits.readScanCredits(), 'account'); assert.deepEqual([credits.paysWithCredits(), credits.scanPrice()], [false, null]);
  service.asked.length = 0; assert.equal(await credits.readScanCredits(), 'account'); assert.equal(service.asked.length, 0);
});

test('credits that are still held are waited for before it says that there are too few', async () => {
  signIn(); mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let answers = [wallet(0, 3), wallet(3)]; service.answer = (asked: Asked) => (asked.path === '/v1/me' ? answers.shift()! : healthy(asked));
    let said: unknown = 'waiting'; const asking = credits.readScanCredits().then(answer => { said = answer; }); await settle(); assert.equal(said, 'waiting'); assert.equal(credits.creditsProblem(), null); mock.timers.tick(3000); await asking; assert.equal(said, null);
    answers = [wallet(0, 3), wallet(0, 3), wallet(0, 3)]; const other = credits.readScanCredits(); for (let i = 0; i < 2; i++) { await settle(); mock.timers.tick(3000); } assert.equal(await other, 'no_credits'); assert.equal(answers.length, 0);
    // Forgotten in the middle, for example by a lock: a late answer brings nothing back.
    answers = [wallet(9)]; const late = credits.readScanCredits(); credits.forgetScanCredits(); assert.equal(await late, 'service'); assert.equal(credits.scanPrice(), null);
  } finally { mock.timers.reset(); }
});

test('what is forgotten stays forgotten, also when an error comes late', async () => {
  signIn(); except('/v1/me', 'offline'); assert.equal(await credits.readScanCredits(), 'service'); credits.forgetScanCredits(); assert.equal(credits.creditsProblem(), null);
  let fail!: (reply: { status: number }) => void; except('/v1/me', () => new Promise(resolve => { fail = resolve; })); const late = credits.readScanCredits(); await settle();
  credits.forgetScanCredits(); fail({ status: 500 }); assert.equal(await late, 'service'); assert.equal(credits.creditsProblem(), null);
});

test('a ticket is asked for once, and again when it is older than four minutes', async () => {
  signIn(); let now = 1000; const real = performance.now.bind(performance); performance.now = () => now;
  try {
    const ticket = credits.createScanTicket(); assert.match(ticket.resumeKey, /^[A-Za-z0-9_-]{43}$/); assert.match(ticket.jobId, /^[a-f0-9-]{36}$/);
    assert.equal((await ticket.token()).price, 3); now += 4 * MINUTE; await ticket.token(); assert.deepEqual(service.asked.map(asked => asked.body), [{ jobId: ticket.jobId }]);
    now += 1; await ticket.token(); assert.deepEqual(service.asked.map(asked => asked.body!.jobId), [ticket.jobId, ticket.jobId]);
    assert.notEqual(credits.createScanTicket().resumeKey, ticket.resumeKey);
    for (const [answer, problem] of [[{ status: 402, body: { code: 'insufficient_credits', balance: 1 } }, 'no_credits'], [{ status: 403, body: { code: 'account_closing' } }, 'account'], ['offline', 'service'], [{ status: 401, body: { code: 'session_invalid' } }, 'account']] as const) {
      except('/v1/scan-token', answer as never); signIn(); await assert.rejects(credits.createScanTicket().token(), (error: unknown) => credits.problemOf(error) === problem);
    }
  } finally { performance.now = real; }
});
