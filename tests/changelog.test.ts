import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './support/app-modules.ts';
import messages from '../src/i18n/messages.json' with { type: 'json' };
import { setLanguage } from '../src/i18n/index.ts';
import { APP_METADATA } from '../src/data/appConfig.ts';
import { CHANGELOG, LATEST_RELEASE, type ChangelogEntry } from '../src/data/changelog.ts';
import { formatReleaseDate } from '../src/utils/releaseDate.ts';

setLanguage('en');
const dictionary = messages as Record<string, { en: string; th: string }>;
const readJson = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const parts = (version: string) => version.split('.').map(Number);
const compareVersions = (a: string, b: string) => {
  const [x, y] = [parts(a), parts(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};
/** The words on screen: tags removed and the escaping undone. */
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&quot;/g, '"').replace(/&#039;/g, "'")
  .replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const screen = async (releases?: readonly ChangelogEntry[]) =>
  (await import('../src/screens/profile/WhatsNewScreen.ts')).renderWhatsNewScreen(releases);

test('releases run newest first, with unique semver versions and builds that follow them', () => {
  assert.equal(LATEST_RELEASE, CHANGELOG[0]);
  for (const release of CHANGELOG) {
    assert.match(release.version, /^\d+\.\d+\.\d+$/);
    const [major, minor, patch] = parts(release.version);
    if (major === 1) assert.equal(release.build, 100 + minor * 10 + patch, release.version);
  }
  for (let i = 1; i < CHANGELOG.length; i++) {
    const [above, below] = [CHANGELOG[i - 1], CHANGELOG[i]];
    assert.ok(compareVersions(above.version, below.version) > 0, `${above.version} must be newer than ${below.version}`);
    assert.ok(above.build > below.build, `the build of ${above.version} must exceed that of ${below.version}`);
  }
  // Releases already shipped stay at the bottom in this order, whatever is added on top.
  assert.deepEqual(CHANGELOG.slice(-8).map(release => release.version),
    ['1.7.0', '1.6.0', '1.5.0', '1.4.0', '1.3.0', '1.2.0', '1.1.0', '1.0.0']);
});

test('release dates are real dates that never increase down the list', () => {
  for (const { date, version } of CHANGELOG) {
    assert.match(date, /^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/, version);
    if (date.length === 10) assert.equal(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10), date, version);
  }
  for (let i = 1; i < CHANGELOG.length; i++) {
    const [above, below] = [CHANGELOG[i - 1].date, CHANGELOG[i].date];
    // A date known only to the month is compared by month.
    const length = Math.min(above.length, below.length);
    assert.ok(below.slice(0, length) <= above.slice(0, length), `${below} is listed under ${above}`);
  }
});

test('every release has a title and highlights in English and Thai', () => {
  for (const release of CHANGELOG) {
    assert.ok(release.highlights.length >= 1 && release.highlights.length <= 8, release.version);
    for (const text of [release.title, ...release.highlights]) {
      assert.ok(dictionary[text]?.en, `no English for: ${text}`);
      assert.match(dictionary[text].th, /[฀-๿]/, `no Thai for: ${text}`);
    }
  }
});

test('the app takes its version from the newest release, and the package files agree', () => {
  setLanguage('en');
  assert.equal(APP_METADATA.version, CHANGELOG[0].version);
  assert.equal(APP_METADATA.build, String(CHANGELOG[0].build));
  assert.equal(APP_METADATA.releaseDate, formatReleaseDate(CHANGELOG[0].date));
  assert.equal(readJson('../package.json').version, CHANGELOG[0].version);
  const lock = readJson('../package-lock.json');
  assert.equal(lock.version, CHANGELOG[0].version);
  assert.equal(lock.packages[''].version, CHANGELOG[0].version);
});

test('release dates read as calendar dates in both languages, in any time zone', () => {
  const zone = process.env.TZ;
  try {
    for (const timeZone of ['Pacific/Honolulu', 'Pacific/Kiritimati']) {
      process.env.TZ = timeZone;
      setLanguage('en');
      assert.equal(formatReleaseDate('2026-12-23'), '23 Dec 2026');
      assert.equal(formatReleaseDate('2026-09'), 'September 2026');
      setLanguage('th');
      assert.equal(formatReleaseDate('2026-12-23'), '23 ธ.ค. 2026');
      assert.equal(formatReleaseDate('2026-09'), 'กันยายน 2026');
    }
  } finally {
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
    setLanguage('en');
  }
  assert.equal(formatReleaseDate('2026-12-23', 'th-TH-u-ca-gregory-nu-latn'), '23 ธ.ค. 2026');
  for (const bad of ['', 'soon', '2026', '2026-13', '2026-02-30', '2026-12-23T10:00', '23/12/2026'])
    assert.equal(formatReleaseDate(bad), bad);
});

test("What's New lists every release: the newest open and marked Latest, older ones folded", async () => {
  setLanguage('en');
  const html = await screen();
  const [newest, ...older] = html.split('<details').map(words);
  assert.equal(older.length, CHANGELOG.length - 1);
  assert.equal(html.match(/<summary/g)?.length, older.length);
  assert.doesNotMatch(html, /<details[^>]*\sopen/);
  // Icon names are pictures, not words to read out.
  assert.doesNotMatch(html, /<span(?![^>]*aria-hidden="true")[^>]*material-symbols-outlined/);

  const latest = CHANGELOG[0];
  for (const line of [`v${latest.version}`, latest.title, `Released ${formatReleaseDate(latest.date)} • Build ${latest.build}`,
    'Latest', 'Key Highlights', 'Earlier updates', ...latest.highlights]) assert.ok(newest.includes(line), line);
  older.forEach((card, i) => {
    const release = CHANGELOG[i + 1];
    for (const line of [`v${release.version}`, release.title, ...release.highlights,
      `${formatReleaseDate(release.date)} • Build ${release.build} • ${release.highlights.length} update${release.highlights.length === 1 ? '' : 's'}`])
      assert.ok(card.includes(line), `${release.version}: ${line}`);
    assert.doesNotMatch(card, /Latest/, release.version);
  });
  assert.equal(words(html).match(/Latest/g)?.length, 1);
});

test("What's New reads in Thai", async () => {
  setLanguage('th');
  const text = words(await screen());
  // The top line follows the newest release, so shipping another one does not break this test.
  const latest = `เผยแพร่ ${formatReleaseDate(CHANGELOG[0]!.date)} • บิลด์ ${CHANGELOG[0]!.build}`;
  for (const line of ['มีอะไรใหม่', 'ล่าสุด', 'อัปเดตก่อนหน้า', 'จานแชร์และคลังเมนู', latest,
    '22 ธ.ค. 2026 • บิลด์ 160 • 5 อัปเดต', 'กันยายน 2026 • บิลด์ 100 • 8 อัปเดต']) assert.ok(text.includes(line), line);
  setLanguage('en');
});

test('a folded release with one line says "1 update"', async () => {
  setLanguage('en');
  const patch = { version: '1.0.1', date: '2026-10-02', build: 101, title: 'Initial Android Release',
    highlights: ['System, Light, and Dark mode theme support'] };
  assert.match(words(await screen([CHANGELOG[0], patch])), /2 Oct 2026 • Build 101 • 1 update(?!s)/);
});
