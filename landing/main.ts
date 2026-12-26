import '@fontsource/anuphan/400.css';
import '@fontsource/anuphan/600.css';
import '@fontsource/k2d/600.css';
import '@fontsource/k2d/700.css';
import '@fontsource/k2d/800.css';
import './style.css';
import logo from './logo.svg';
import { calculate, dishes, goals, initial, macros, shares } from './demo';

const site = document.querySelector<HTMLElement>('#site')!;
const storageKey = 'nutriai_landing_language';
let lang: 'en' | 'th' = 'en';
try {
  if (localStorage.getItem(storageKey) === 'th') lang = 'th';
} catch {
  /* Private browsing */
}
const t = (en: string, th: string) => (lang === 'en' ? en : th);
const appUrl =
  import.meta.env.VITE_APP_URL ||
  (import.meta.env.DEV ? location.protocol + '//' + location.hostname + ':5173/' : './app/');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const paths = {
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  open: 'M5 19 19 5M6 5h13v13',
  play: 'M7 4v16l13-8z',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20',
  shield: 'M12 2 3 6v5q0 7 9 11 9-4 9-11V6zM8 12l3 3 5-6',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3M4 10h16v11H4zM12 14v3',
  wifi: 'M2 8q10-8 20 0M5 12q7-6 14 0M9 16q3-3 6 0M12 20h.1M2 2l20 20',
  reset: 'M3 11a9 9 0 1 1 2 7M3 4v7h7',
  flame: 'M12 2c1 5-6 7-6 13a7 7 0 0 0 14-1c0-3-1-5-3-7q0 4-2 4Q16 6 12 2Z',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  menu: 'M3 7h18M3 17h18',
  spark: 'M10 3q0 10 9 10-9 0-9 9 0-9-9-9 9 0 9-10ZM19 1v7M15.5 4.5h7',
  protein: 'M7 12C6 8 10 3 15 3a6 6 0 0 1 6 6c0 5-5 9-9 8ZM8 14l-4 3a2 2 0 1 0 1 3 2 2 0 1 0 3-1l2-3',
  carbs:
    'M3 21 17 7m-3 3q-1-7 7-7 0 8-7 7ZM8 16q-6 0-5-7 6 1 5 7Zm0 0q7-1 7 5-7 1-7-5Zm4-4q-6 0-4-8 5 2 4 8Zm0 0q7-1 8 4-7 2-8-4Z',
  fat: 'M12 2C10 6 5 10 5 15a7 7 0 0 0 14 0c0-5-5-9-7-13ZM9 15q0 2 2 3',
};
const icon = (name: keyof typeof paths) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
const macroNames = () => [t('Protein', 'โปรตีน'), t('Carbs', 'คาร์บ'), t('Fat', 'ไขมัน')];
const g = () => t('g', 'ก.');
const unit = () => t('kcal', 'กิโลแคลอรี');
const format = (value: number) => Math.round(value).toLocaleString('en-US');
const art = (index: number) => `<span aria-hidden="true" class="dish food${index}"></span>`;
const brand = () => `<a class="brand" href="#top"><img src="${logo}" width="40" height="40" alt="">NutriAI</a>`;
const openApp = () => `<a class="btn primary app-link">${t('Open App', 'เปิดแอป')} ${icon('open')}</a>`;
const links = () =>
  `<a href="#features">${t('Features', 'ฟีเจอร์')}</a><a href="#demo">${t('Live Demo', 'ทดลองใช้')}</a><a href="#privacy">${t('Privacy', 'ความเป็นส่วนตัว')}</a>`;
const languages = () =>
  `<div class="langs">${icon('globe')}${(['en', 'th'] as const)
    .map((l) => `<button lang="${l}" data-lang="${l}" aria-pressed="${lang === l}">${l.toUpperCase()}</button>`)
    .join('<i></i>')}</div>`;

function hero() {
  const total = calculate(initial);
  return `<section class="hero"><div class="wrap hero-inner">
    <div class="intro">
      <div class="eyebrow">${icon('spark')} ${t('AI-powered nutrition', 'บันทึกโภชนาการด้วย AI')}</div>
      <h1>${t('See your<br>nutrition, <em>one<br>plate at a time.</em>', 'มองเห็น<br>โภชนาการ<br><em>ทีละจาน</em>')}</h1>
      <p>${t('Track your meals, understand your nutrition, and build healthier habits with NutriAI.', 'บันทึกมื้ออาหาร เข้าใจสารอาหารที่ได้รับ และสร้างนิสัยที่ดีต่อสุขภาพไปกับ NutriAI')}</p>
      <div class="actions"><a class="btn primary" href="#demo">${icon('play')}${t('Try Live Demo', 'ลองเล่นเดโม')}</a>
      <a class="btn outline app-link">${t('Open NutriAI', 'เปิด NutriAI')}${icon('open')}</a></div>
      <div class="trust"><span>${icon('shield')}${t('Private by design', 'ข้อมูลเป็นส่วนตัว')}</span><span>${icon('wifi')}${t('Works offline', 'ใช้ออฟไลน์ได้')}</span></div>
    </div>
    <div class="scene">
      ${dishes.map((dish, i) => `<a href="#demo" class="meal m${i}" data-select="${i}" aria-label="${dish[lang]}">${art(i)}</a>`).join('')}
      <div class="glass">
        <svg class="ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="44"/><circle cx="50" cy="50" r="44" pathLength="100" stroke-dasharray="${(100 * total.calories) / goals.calories} 100"/></svg>
        ${icon('flame')}<b>${format(goals.calories - total.calories)}</b><span>${t('kcal left', 'กิโลแคลอรีที่เหลือ')}</span>
      </div>
      ${macros.map((key, i) => `<div class="tag ${key}"><i>${icon(key)}</i><div>${macroNames()[i]}<strong>${format(total[key])} ${g()}</strong></div></div>`).join('')}
    </div>
  </div></section>`;
}

let portions = [...initial];
let selected = 0;
let frame = 0;
const left = () => Math.round(goals.calories - calculate(portions).calories);

function demo() {
  const totals = calculate(portions);
  const dish = dishes[selected];
  const part = portions[selected];
  const single = dish.nutrition(part || 1);
  return `<div class="tracker">
    <div class="balance"><div><b id="remaining">${format(left())}</b> ${t('kcal left', 'กิโลแคลอรีที่เหลือ')}</div>
      <button class="reset" data-reset>${icon('reset')}${t('Reset', 'เริ่มใหม่')}</button></div>
    <div class="meter"><span style="width:${totals.calories / 20}%"></span></div>
    <div class="bars">${macros.map((key, i) => `<div class="${key}">${macroNames()[i]}<b>${format(totals[key])} ${g()}</b><div class="meter"><span style="width:${Math.min(100, (totals[key] / goals[key]) * 100)}%"></span></div></div>`).join('')}</div>
    ${dishes
      .map(
        (item, i) => `<div class="row ${i === selected ? 'selected' : ''}">
      <button data-select="${i}" aria-pressed="${i === selected}">${art(i)}<span>${item[lang]}<small>${portions[i] ? format(item.grams * portions[i]) + ' ' + g() + ' · ' + format(item.nutrition(portions[i]).calories!) + ' ' + unit() : t('Not added', 'ยังไม่ได้เพิ่ม')}</small></span></button>
      <button data-toggle="${i}" aria-label="${portions[i] ? t('Remove', 'ลบ') : t('Add', 'เพิ่ม')} ${item[lang]}">${icon(portions[i] ? 'minus' : 'plus')}</button></div>`,
      )
      .join('')}
    </div>
    <div class="portion">
      <div class="sample" style="--slice:${part * 100}%">${art(selected)}
        <div class="remaining-glass" style="--size:${Math.sqrt(left() / goals.calories)}">${icon('flame')}<b>${format(left())}</b>${t('kcal left', 'กิโลแคลอรีที่เหลือ')}</div>
      </div>
      <h3>${dish[lang]}</h3>
      <p>${part ? format(single.calories!) + ' ' + unit() + ' · ' + macros.map((key, i) => macroNames()[i] + ' ' + format(single[key]!) + ' ' + g()).join(' · ') : t('Choose a portion to add this dish', 'เลือกสัดส่วนเพื่อเพิ่มจานนี้')}</p>
      <div class="segments">${shares.map((value, i) => `<button data-part="${value}" aria-pressed="${part === value}">${['¼', '½', t('Whole', 'ทั้งจาน')][i]}</button>`).join('')}</div>
    </div>`;
}

function features() {
  const groups = [
    [
      t('A closer look at every meal', 'รู้จักทุกมื้อให้มากขึ้น'),
      'home',
      [
        [
          t('AI Food Scanner', 'สแกนอาหารด้วย AI'),
          t(
            'Photograph a meal, adjust the portion and review the estimate before saving. Photo analysis needs an internet connection and a configured service.',
            'ถ่ายภาพ เลือกปริมาณ และตรวจค่าประมาณก่อนบันทึก การวิเคราะห์ภาพต้องใช้อินเทอร์เน็ตและบริการที่ตั้งค่าไว้',
          ),
        ],
        [
          t('Thai Food Library', 'คลังอาหารไทย'),
          t(
            'Find local favorites from boat noodles to chicken rice, with serving sizes in grams.',
            'ค้นหาเมนูคุ้นเคยตั้งแต่ก๋วยเตี๋ยวเรือถึงข้าวมันไก่ พร้อมขนาดเสิร์ฟเป็นกรัม',
          ),
        ],
        [
          t('Shared Dishes', 'จานแชร์'),
          t(
            'Split a dish equally or pick the exact percentage you ate.',
            'หารเท่ากันทั้งโต๊ะ หรือเลือกเปอร์เซ็นต์ที่กินเอง',
          ),
        ],
        [
          t('Meal Prep', 'เตรียมอาหารล่วงหน้า'),
          t(
            'Divide a recipe into boxes and log one at a time.',
            'แบ่งอาหารที่ปรุงไว้เป็นกล่อง แล้วบันทึกทีละกล่อง',
          ),
        ],
      ],
    ],
    [
      t('From the table to the gym', 'จากโต๊ะอาหารถึงยิม'),
      'fitness',
      [
        [
          t('Fitness Tracking', 'บันทึกการฝึก'),
          t(
            'Pick a routine, log weights and reps, and time your rest between sets.',
            'เลือกโปรแกรม จดน้ำหนักและจำนวนครั้ง พร้อมจับเวลาพักระหว่างเซ็ต',
          ),
        ],
        [
          t('Fill My Day', 'เติมสารอาหารวันนี้'),
          t(
            'Find foods that fit your remaining calories and protein goal.',
            'ค้นหาอาหารตามแคลอรีที่เหลือและเป้าหมายโปรตีน',
          ),
        ],
        [
          t('Weekly Insights', 'สรุปประจำสัปดาห์'),
          t(
            'Look back at seven days of meals and workouts and choose one habit to try next.',
            'ย้อนดูการกินและการฝึกตลอดเจ็ดวัน แล้วเลือกหนึ่งสิ่งที่จะลองทำต่อ',
          ),
        ],
        [
          t('AI Coach', 'โค้ช AI'),
          t(
            'Ask about your macros, hydration, or what to eat before a workout.',
            'ถามเรื่องสารอาหาร น้ำดื่ม หรือของว่างก่อนออกกำลังกาย',
          ),
        ],
      ],
    ],
  ] as const;
  return groups
    .map(
      ([heading, screen, items], index) => `<article class="feature">
    <div class="device"><img loading="lazy" width="390" height="844" src="${new URL(`./screens/${screen}-${lang}.jpg`, import.meta.url).href}" alt="${heading}"></div>
    <div><div class="eyebrow">0${index + 1} / ${index ? t('Fitness & insights', 'ฟิตเนสและภาพรวม') : t('Nutrition', 'โภชนาการ')}</div><h2>${heading}</h2>
    ${items.map(([title, body], i) => `<details name="${screen}" ${i === 0 ? 'open' : ''}><summary>${title}${icon('plus')}</summary><p>${body}</p></details>`).join('')}</div></article>`,
    )
    .join('');
}

function render() {
  cancelAnimationFrame(frame);
  document.documentElement.lang = lang;
  document
    .querySelector('meta[name=description]')!
    .setAttribute(
      'content',
      t(
        'Explore Thai meals, split dishes and see daily calories and macros change in NutriAI’s interactive glass plate demo.',
        'ลองแบ่งจานอาหารไทยและดูแคลอรีกับสารอาหารที่เปลี่ยนไปด้วยเดโมจานแก้วของ NutriAI',
      ),
    );
  document.title = 'NutriAI — ' + t('See your nutrition, one plate at a time', 'มองเห็นโภชนาการทีละจาน');
  site.innerHTML = `<header><div class="wrap bar">${brand()}<nav id="links">${links()}</nav>${languages()}${openApp()}
    <button class="menu" aria-label="${t('Menu', 'เมนู')}" aria-controls="links" aria-expanded="false">${icon('menu')}</button></div></header>
    <main>${hero()}
    <section id="demo" class="wrap section"><div class="eyebrow">${icon('spark')} ${t('Live demo', 'ทดลองใช้')}</div>
      <h2>${t('Build your plate', 'จัดจานของคุณ')}</h2>
      <p>${t('Pick a dish and change your share. Watch the numbers update.', 'เลือกจานแล้วปรับสัดส่วนที่กิน เพื่อดูแคลอรีและสารอาหารที่เปลี่ยนไป')}</p>
      <div class="board">${demo()}</div>
      <small>${t('Sample day • 2,000 kcal goal • Estimated values only • Your demo stays on this page', 'วันตัวอย่าง • เป้าหมาย 2,000 กิโลแคลอรี • ตัวเลขเป็นค่าประมาณ • ข้อมูลทดลองอยู่ในหน้านี้เท่านั้น')}</small>
      <div class="sr" role="status"></div>
    </section>
    <section id="features" class="wrap">${features()}</section>
    <section id="privacy"><div class="wrap privacy-inner"><div class="seal">${icon('lock')}</div>
      <div><div class="eyebrow">${icon('shield')} ${t('Privacy', 'ความเป็นส่วนตัว')}</div><h2>${t('Your data stays yours.', 'ข้อมูลของคุณอยู่ในมือคุณ')}</h2>
      <p>${t('Your diary stays on your device, protected with AES-256-GCM encryption and a six-digit PIN. Export an encrypted backup before switching devices.', 'ไดอารีเก็บในอุปกรณ์ของคุณ เข้ารหัสด้วย AES-256-GCM และป้องกันด้วย PIN 6 หลัก ส่งออกไฟล์สำรองที่เข้ารหัสก่อนเปลี่ยนอุปกรณ์')}</p>
      <p>${t('Photo analysis asks for consent before sending images to the online service. You can always log meals manually offline.', 'การวิเคราะห์ภาพจะขอความยินยอมก่อนส่งภาพไปยังบริการออนไลน์ คุณบันทึกอาหารเองแบบออฟไลน์ได้เสมอ')}</p></div></div></section>
    <section class="wrap section final"><h2>${t('Every healthy habit starts with one plate.', 'เริ่มนิสัยที่ดีจากอาหารหนึ่งจาน')}</h2>${openApp()}</section></main>
    <footer class="wrap bar">${brand()}<nav>${links()}</nav>${languages()}</footer>`;
  site.querySelectorAll<HTMLAnchorElement>('.app-link').forEach((a) => (a.href = appUrl));
}

function update(button: HTMLElement) {
  const before = Number(document.querySelector('#remaining')!.textContent!.replaceAll(',', ''));
  const { select, toggle, part, reset } = button.dataset;
  if (select !== undefined) selected = Number(select);
  if (toggle !== undefined) {
    selected = Number(toggle);
    portions[selected] = portions[selected] ? 0 : 1;
  }
  if (part !== undefined) portions[selected] = Number(part);
  if (reset !== undefined) {
    portions = [...initial];
    selected = 0;
  }
  const board = document.querySelector<HTMLElement>('.board')!;
  const previous = board.querySelector<HTMLElement>('.remaining-glass')!.style.getPropertyValue('--size');
  board.innerHTML = demo();
  const end = left();
  const counter = board.querySelector('#remaining')!;
  document.querySelector('.sr')!.textContent =
    dishes[selected][lang] + ' ' + portions[selected] * 100 + '%, ' + end + t(' kcal left', ' กิโลแคลอรีที่เหลือ');
  cancelAnimationFrame(frame);
  if (before !== end && !motion.matches && typeof board.animate === 'function') {
    board
      .querySelector('.remaining-glass')!
      .animate([{ scale: previous }, { scale: String(Math.sqrt(end / goals.calories)) }], {
        duration: 360,
        easing: 'ease-out',
      });
    const start = performance.now();
    function tick(now: number) {
      const progress = motion.matches ? 1 : Math.min(1, Math.max(0, (now - start) / 360));
      counter.textContent = format(end + (before - end) * (1 - progress) ** 3);
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    tick(start);
  }
  if (button.tagName === 'BUTTON') {
    const control = Array.from(button.attributes).find((a) => a.name.startsWith('data-'))!;
    board.querySelector<HTMLElement>(`[${control.name}="${control.value}"]`)?.focus({ preventScroll: true });
  }
}

render();
site.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLElement>('button,a');
  const menu = site.querySelector('.menu')!;
  menu.setAttribute('aria-expanded', String(menu === button && menu.getAttribute('aria-expanded') === 'false'));
  if (!button) return;
  if (menu === button && menu.getAttribute('aria-expanded') === 'true') {
    site.querySelector<HTMLElement>('#links a')?.focus({ preventScroll: true });
  }
  if (button.dataset.lang) {
    const region = button.closest('footer') ? 'footer' : 'header';
    lang = button.dataset.lang === 'th' ? 'th' : 'en';
    try {
      localStorage.setItem(storageKey, lang);
    } catch {
      /* Session only */
    }
    render();
    site.querySelector<HTMLElement>(region + ' [aria-pressed=true]')?.focus({ preventScroll: true });
  } else if (button.matches('[data-part],[data-toggle],[data-select],[data-reset]')) update(button);
});
document.addEventListener('keydown', (event) => {
  const menu = site.querySelector<HTMLElement>('.menu[aria-expanded=true]');
  if (menu && event.key === 'Escape') {
    menu.setAttribute('aria-expanded', 'false');
    menu.focus();
  }
});
site.addEventListener('pointermove', (event) => {
  if (motion.matches || !(event.target as Element).closest('.scene')) return;
  const glass = site.querySelector<HTMLElement>('.glass')!;
  const rect = glass.getBoundingClientRect();
  const angle = Math.atan2(event.clientY - rect.y - rect.height / 2, event.clientX - rect.x - rect.width / 2);
  glass.style.setProperty('--x', 50 + 48 * Math.cos(angle) + '%');
  glass.style.setProperty('--y', 50 + 48 * Math.sin(angle) + '%');
});
