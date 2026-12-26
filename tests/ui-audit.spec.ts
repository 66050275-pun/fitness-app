import { expect, test, type Locator, type Page } from '@playwright/test';

/** What the audit of every screen of 26 December 2026 found (UI-01 to UI-38), so that none of it comes back unseen. */
test.use({ hasTouch: true, actionTimeout: 6000 });

type Look = 'plate' | 'classic';
type Setup = { look?: Look; theme?: 'light' | 'dark'; language?: 'en' | 'th'; width?: number; height?: number; workouts?: boolean };
/** The smallest area a finger gets. The design guide asks for 44 to 48px; the audit asked for 36. */
const FINGER = 44;

const run = (page: Page, name: string, ...args: unknown[]) =>
  page.evaluate(({ name, args }) => { (window as unknown as Record<string, (...args: unknown[]) => void>)[name](...args); }, { name, args });
const settle = (page: Page) => page.evaluate(() => { for (const animation of document.getAnimations()) animation.finish(); });

async function start(page: Page, { look = 'classic', theme = 'light', language = 'en', width = 360, height = 800, workouts = true }: Setup = {}) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(({ look, theme, language, workouts }) => {
    if (localStorage.getItem('seeded')) return;
    localStorage.setItem('seeded', '1');
    localStorage.setItem('nutriai_ui_language', language);
    const day = (back: number) => { const date = new Date(); date.setDate(date.getDate() - back);
      return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-'); };
    const value = (key: string, name: string, amount: number, unit: string) => ({ key, name, amount, unit, source: 'database' });
    const micronutrients = { vitamins: [value('vitamin_b9', 'Vitamin B9 (Folate)', 120, 'mcg_DFE')], minerals: [value('sodium', 'Sodium', 900, 'mg'), value('potassium', 'Potassium', 300, 'mg')],
      otherNutrients: [value('fiber', 'Dietary Fiber', 4, 'g')] };
    const meal = (id: string, back: number) => ({ id, date: day(back), time: '08:00', name: 'Rolled Oats', mealType: 'breakfast', foodId: 'food-rolled-oats', foodSource: 'built_in',
      category: 'NutriAI Whole Grains • 50 g (1/2 cup dry)', icon: 'grain', calories: 480, protein: 20.25, carbs: 55.5, fat: 17.75, micronutrients });
    const set = { setNumber: 1, weightKg: 50, reps: 10, completed: true, restSeconds: 60, isPersonalRecord: true };
    localStorage.setItem('nutriai_app_data_v2', JSON.stringify({ schemaVersion: 5, onboardingState: { status: 'completed', currentStep: 6 },
      userProfile: { displayName: 'Test', biologicalSex: 'female', birthDate: '1990-01-01', heightCm: 165, weightKg: 60, currentWeightKg: 60 },
      userPreferences: { language, theme, look, reduceMotion: true, hapticFeedback: false },
      nutritionGoals: { calorieTarget: 2100, proteinTarget: 110, carbsTarget: 220, fatTarget: 70, waterTarget: 2000 },
      meals: [0, 1, 2, 3, 4, 5, 6].map(back => meal(`m${back}`, back)),
      weightHistory: [{ id: 'w1', weightKg: 60, date: day(0), time: '08:00', note: 'After a long gym session' }, { id: 'w2', weightKg: 61, date: day(5), time: '08:00' }]
    }));
    if (workouts) localStorage.setItem('nutriai_workout_history', JSON.stringify([{ id: 'done', name: 'Push Day', workoutType: 'push-day', status: 'completed', startedAt: `${day(1)}T09:00:00`, finishedAt: `${day(1)}T09:40:00`, durationSeconds: 2400,
        exercises: [{ exerciseId: 'ex-0', exerciseName: 'Barbell Bench Press', muscleGroups: 'Chest', sets: [set] }], completedSetCount: 1, totalVolume: 500, estimatedCalories: 230 }]));
  }, { look, theme, language, workouts });
  await page.goto('/');
  for (const digit of '135792135792') await page.locator(`[data-vault-digit="${digit}"]`).click();
  await expect(page.locator('#nav-fab-quick-add')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}
const profile = async (page: Page, subpage: string) => { await run(page, 'navigateApp', 'profile'); await run(page, 'openProfileSubpage', subpage); await settle(page); };
const go = async (page: Page, screen: string) => { await run(page, 'navigateApp', screen); await settle(page); };

/** The contrast of the words with what is drawn behind them, as WCAG counts it. Glass lets the page through, so the background is read from a picture. */
const contrast = async (locator: Locator, pseudo?: string) => {
  const picture = (await locator.screenshot({ animations: 'disabled' })).toString('base64');
  return locator.evaluate(async (element, { pseudo, picture }) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(picture), letter => letter.charCodeAt(0))]));
    const pen = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    pen.drawImage(image, 0, 0);
    const { data } = pen.getImageData(0, 0, image.width, image.height);
    const words = (getComputedStyle(element, pseudo).color.match(/[\d.]+/g) ?? []).map(Number);
    // What is behind is what looks least like the words.
    const pixels = Array.from({ length: data.length / 4 }, (_, at) => [data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!]);
    const apart = pixels.map(pixel => Math.hypot(...pixel.map((part, at) => part - words[at]!)));
    const far = apart.reduce((most, next) => Math.max(most, next), 0) * 0.8;
    const rest = pixels.filter((_, at) => apart[at]! >= far);
    const behind = [0, 1, 2].map(at => rest.reduce((sum, pixel) => sum + pixel[at]!, 0) / rest.length);
    let strength = words[3] ?? 1;
    for (let node: Element | null = element; node; node = node.parentElement) strength *= Number(getComputedStyle(node).opacity);
    const light = (color: number[]) => { const [r, g, b] = color.map(part => { const value = part / 255; return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const [a, b] = [light(behind.map((part, at) => words[at]! * strength + part * (1 - strength))), light(behind)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }, { pseudo, picture });
};

/** Words that were cut in the middle to fit: a word has to stand on one line. Thai is cut into words by the browser. */
const brokenWords = (locator: Locator) => locator.evaluate(element => {
  const words: string[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const segmenter = new Intl.Segmenter(document.documentElement.lang, { granularity: 'word' });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement!.closest('.material-symbols-outlined, .sr-only')) continue;
    for (const word of node.textContent!.matchAll(/[\d.,]+/g)) add(node, word.index, word[0]);
    for (const { segment, index, isWordLike } of segmenter.segment(node.textContent!)) if (isWordLike) add(node, index, segment);
  }
  function add(node: Node, index: number, word: string) {
    const range = document.createRange(); range.setStart(node, index); range.setEnd(node, index + word.length);
    if (new Set(Array.from(range.getClientRects(), rect => Math.round(rect.top))).size > 1) words.push(word);
  }
  return words;
});

/** The area that a finger can press, with what a control adds around itself. */
const pressArea = (locator: Locator) => locator.evaluate(element => {
  element.scrollIntoView({ block: 'center' });
  const { left, top, right, bottom } = element.getBoundingClientRect();
  const hits = (x: number, y: number) => element.contains(document.elementFromPoint(x, y));
  const [x, y] = [(left + right) / 2, (top + bottom) / 2];
  const reach = (dx: number, dy: number) => { let step = 0; while (step < 60 && hits(x + dx * (step + 1), y + dy * (step + 1))) step += 1; return step; };
  return { width: reach(-1, 0) + reach(1, 0) + 1, height: reach(0, -1) + reach(0, 1) + 1 };
});
async function fits(locator: Locator, name: string, least = FINGER) {
  expect(await locator.count(), `${name} is there`).toBeGreaterThan(0);
  for (const [index, item] of (await locator.all()).entries()) {
    const area = await pressArea(item);
    expect.soft(Math.min(area.width, area.height), `${name} ${index}: ${area.width}x${area.height}`).toBeGreaterThanOrEqual(least);
  }
}
/** Room for the longest text of a field, next to its padding and to the sign the browser draws in it. */
const fieldRoom = (locator: Locator, texts: string[], sign: number) => locator.evaluate((field, { texts, sign }) => {
  const style = getComputedStyle(field);
  const pen = document.createElement('canvas').getContext('2d')!;
  pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - sign - Math.max(...texts.map(text => pen.measureText(text).width));
}, { texts, sign });

for (const look of ['classic', 'plate'] as const) {
  test(`UI-01 ${look}: Clear Draft empties the form`, async ({ page }) => {
    await start(page, { look });
    await profile(page, 'feedback');
    await page.locator('#feedback-category-input').selectOption({ index: 1 });
    await page.locator('#feedback-subject-input').fill('A subject');
    await page.locator('#feedback-description-input').fill('Some details');
    await page.locator('#feedback-email-input').fill('a@example.com');
    await page.locator('[onclick*="clearFeedbackDraft"]').click();
    for (const field of ['subject', 'description', 'email']) await expect.soft(page.locator(`#feedback-${field}-input`)).toHaveValue('');
    expect.soft(await page.locator('#feedback-category-input').evaluate((field: HTMLSelectElement) => field.selectedIndex)).toBe(0);
    await run(page, 'navigateApp', 'dashboard');
    await profile(page, 'feedback');
    await expect(page.locator('#feedback-subject-input')).toHaveValue('');
  });

  for (const [language, width, height] of [['th', 360, 800], ['en', 390, 844], ['th', 320, 568]] as const) {
    test(`UI-02 ${look} ${language} ${width}: the tip for the next set can be read whole`, async ({ page }) => {
      await start(page, { look, language, width, height });
      await run(page, 'navigateApp', 'fitness'); await run(page, 'selectWorkoutType', 'push-day'); await run(page, 'startWorkout');
      await run(page, 'updateActiveSetInput', 0, 0, '50', '10');
      await run(page, 'completeActiveSet', 0, 0);
      if (!await page.locator('#rest-timer-dialog').isVisible()) await run(page, 'openRestTimer');
      await settle(page);
      const seen = await page.locator('.rest-timer-body').evaluate(body => {
        const tip = body.querySelector('.workout-assistant-tip')!; const box = body.getBoundingClientRect();
        body.scrollTop = body.scrollHeight;
        const end = tip.getBoundingClientRect().bottom;
        body.scrollTop = 0;
        const dial = body.querySelector('.rest-timer-dial')!.getBoundingClientRect();
        return { tip: end - box.bottom, dial: dial.top - box.top, panel: body.parentElement!.getBoundingClientRect().bottom - innerHeight, visible: tip.getBoundingClientRect().bottom - box.bottom };
      });
      expect.soft(seen.tip, 'the end of the tip can be reached').toBeLessThanOrEqual(0);
      expect.soft(seen.dial, 'the clock still starts in sight').toBeGreaterThanOrEqual(0);
      expect.soft(seen.panel, 'the window stays on the screen').toBeLessThanOrEqual(0);
      if (height >= 800) expect.soft(seen.visible, 'nothing is cut on a usual phone').toBeLessThanOrEqual(0);
    });
  }

  test(`UI-06, 14 ${look}: Quick Log shows its errors and the whole date`, async ({ page }) => {
    for (const language of ['th', 'en'] as const) {
      if (language === 'th') await start(page, { look, language }); else await run(page, 'setAppLanguage', 'en');
      await go(page, 'quickLog');
      await page.locator('#quicklog-save').click();
      await expect(page.locator('#quicklog-error-banner')).toBeFocused();
      const [banner, header] = [await page.locator('#quicklog-error-banner').boundingBox(), await page.locator('.nutrition-header').boundingBox()];
      expect.soft(banner!.y, `${language}: under the header`).toBeGreaterThanOrEqual(header!.y + header!.height);
      expect.soft(await fieldRoom(page.locator('#ql-date'), ['12/26/2026', '26/12/2026'], 26), `${language}: room for the date`).toBeGreaterThanOrEqual(0);
      expect.soft(await fieldRoom(page.locator('#ql-time'), ['10:58 PM'], 26), `${language}: room for the time`).toBeGreaterThanOrEqual(0);
      await go(page, 'dashboard');
    }
  });

  test(`UI-07, 08 ${look}: a new food's calories and portions fit`, async ({ page }) => {
    await start(page, { look, theme: 'dark', language: 'th' });
    await go(page, 'foodSearch');
    await run(page, 'openCreateCustomFood');
    await page.locator('#cf-name').fill('ทดสอบ');
    await page.locator('#cf-category').selectOption({ index: 1 });
    await run(page, 'nextCustomFoodStep'); await run(page, 'nextCustomFoodStep');
    const calculate = page.locator('#btn-calc-calories');
    await expect(calculate).toBeDisabled();
    expect.soft(await contrast(calculate), 'the button can be read before it works').toBeGreaterThanOrEqual(3);
    expect.soft(await brokenWords(calculate)).toEqual([]);
    expect.soft((await calculate.boundingBox())!.height).toBeLessThanOrEqual(56);
    await page.evaluate(() => { for (const [key, value] of [['calories', '170'], ['protein', '10'], ['carbs', '10'], ['fat', '10']]) (window as unknown as { updateCustomFoodDraftNumeric(key: string, value: string): void }).updateCustomFoodDraftNumeric(key!, value!); });
    await run(page, 'nextCustomFoodStep');
    const unit = page.locator('#cf-new-portion-unit');
    const options = await unit.locator('option').allTextContents();
    expect.soft(await fieldRoom(unit, options, 18), 'the longest unit').toBeGreaterThanOrEqual(0);
    const amount = page.locator('#cf-new-portion-equiv');
    expect.soft(await fieldRoom(amount, [await amount.getAttribute('placeholder') ?? ''], 0), 'the hint').toBeGreaterThanOrEqual(0);
    await amount.fill('30');
    await page.locator('[onclick*="addCustomFoodDraftPortion"]').click();
    await expect(page.locator('#cf-portions-list')).toContainText('30');
  });

  test(`UI-23 ${look}: only words can be cleared from the nutrient search`, async ({ page }) => {
    await start(page, { look });
    await run(page, 'openNutrientsFromMeal', 'm0'); await settle(page);
    const [search, clear] = [page.locator('#nutrient-modal-search'), page.locator('#nutrient-search-clear')];
    await expect.soft(clear).toBeHidden();
    await search.fill('sod');
    await expect(clear).toBeVisible();
    await expect(page.locator('.nutrient-row:visible')).toHaveCount(1);
    const [field, button] = [(await search.boundingBox())!, (await clear.boundingBox())!];
    expect.soft(button.y, 'inside the field').toBeGreaterThanOrEqual(field.y);
    expect.soft(button.y + button.height).toBeLessThanOrEqual(field.y + field.height);
    expect.soft(field.x + field.width - button.x - button.width).toBeGreaterThanOrEqual(2);
    // The window is drawn again when a category is chosen, and the words stay in the field.
    await page.locator('#nutrient-category-minerals').click();
    await expect(search).toHaveValue('sod');
    await expect(clear).toBeVisible();
    await clear.click();
    await expect(search).toHaveValue('');
    await expect(clear).toBeHidden();
    await expect(search).toBeFocused();
    await expect(page.locator('.nutrient-row:visible')).toHaveCount(2);
  });

  for (const language of ['en', 'th'] as const) {
    test(`UI-24 to 28, 31, 32 ${look} ${language}: what is pressed is large enough`, async ({ page }) => {
      await start(page, { look, language });
      for (const [subpage, name] of [['feedback', 'diagnostics'], ['eating_schedule', 'schedule'], ['marketing_consent', 'consent']] as const) {
        await profile(page, subpage);
        const toggle = page.locator('#app-screen [role="switch"]');
        await fits(toggle, `${name} switch`);
        for (const item of await toggle.all()) expect.soft((await item.boundingBox())!.width, `${name} is not squeezed`).toBeGreaterThanOrEqual(48);
      }
      for (const subpage of ['personal_info', 'weight_goal', 'nutrition_goals', 'activity_level', 'eating_schedule']) {
        await profile(page, subpage);
        if (look === 'classic') await fits(page.locator('#app-screen header button.bg-primary'), `Save of ${subpage}`);
      }
      await profile(page, 'personal_info');
      await fits(page.locator('#app-screen [onclick*="setPersonalHeightUnit"], #app-screen [onclick*="setPersonalWeightUnit"]'), 'unit of a measurement', 40);
      await profile(page, 'weight_history');
      if (look === 'plate') await page.locator('.plate-weight-all summary').click();
      await fits(page.locator('#app-screen [onclick*="toggleWeightDisplayUnit"]'), 'unit of the history', 40);
      await fits(page.locator('#app-screen [onclick*="editWeightEntry"], #app-screen [onclick*="confirmDeleteWeightEntry"]'), 'edit and delete');
      await profile(page, 'data_privacy');
      for (const summary of await page.locator('#app-screen summary').all()) await fits(summary, 'summary');
      await run(page, 'openWeightModal'); await settle(page);
      await fits(page.locator('#weight-unit-kg-btn, #weight-unit-lb-btn'), 'unit of a new weight', 40);
      await run(page, 'closeWeightModal');

      await go(page, 'diary');
      if (look === 'plate') await fits(page.locator('.plate-add-to button'), 'add to a meal');
      await run(page, 'openDiaryCalendar'); await settle(page);
      const calendar = page.locator('#diary-calendar-modal-backdrop');
      await fits(calendar.locator('[onclick*="goToToday"], [onclick*="changeCalendarMonth"], [onclick*="setCalendarPickerMode"]'), 'calendar head');
      await run(page, 'setCalendarPickerMode', 'monthYear'); await settle(page);
      await fits(calendar.locator('[onclick*="setCalendarViewYear"]').nth(3), 'year');
      await run(page, 'closeDiaryCalendar');
      await run(page, 'openMealDetail', 'm0'); await settle(page);
      if (look === 'plate') await page.locator('.plate-row summary').first().click(); else await expect(page.locator('#meal-detail-modal-backdrop .analysis-details')).toHaveCount(0);
      await fits(page.locator('#meal-detail-modal-backdrop [onclick*="openNutrientsFromMeal"]'), 'all nutrients');
      await run(page, 'closeMealDetail');
      await run(page, 'navigateApp', 'fitness'); await run(page, 'selectWorkoutType', 'push-day'); await settle(page);
      await fits(page.locator('.exercise-art-credit a').first(), 'credit of a picture', 36);
    });
  }

  test(`UI-37 ${look}: 1 and 0 stand in the middle of their keys`, async ({ page }) => {
    await start(page, { look });
    await page.locator('#vault-lock').dispatchEvent('click');
    await expect(page.locator('#vault-heading')).toBeVisible();
    const middle = (digit: string) => page.locator(`[data-vault-digit="${digit}"]`).evaluate(key => {
      const [outer, inner] = [key.getBoundingClientRect(), key.querySelector('.vault-pin-number')!.getBoundingClientRect()];
      return (inner.top + inner.bottom) / 2 - (outer.top + outer.bottom) / 2; });
    expect.soft(Math.abs(await middle('1') - await middle('0'))).toBeLessThanOrEqual(0.5);
    expect(Math.abs(await middle('2') - await middle('5'))).toBeLessThanOrEqual(0.5);
  });
}

for (const language of ['en', 'th'] as const) for (const theme of ['light', 'dark'] as const) {
  test(`UI-09 to 11, 21, 34 classic ${language} ${theme}: words stand out from what is behind them`, async ({ page }) => {
    await start(page, { theme, language });
    const reads = async (locator: Locator, name: string, least = 4.5) => { expect.soft(await contrast(locator.first()), name).toBeGreaterThanOrEqual(least); };
    await profile(page, 'data_privacy');
    await reads(page.locator('#app-screen .text-xs.uppercase', { hasText: /Deletion|ลบ/ }), 'the title over the deletions');
    await reads(page.locator('[onclick*="confirmDeleteAllLocalData"] span'), 'Delete All Local Data');
    await profile(page, 'nutrition_goals');
    await reads(page.locator('#water-glasses-preview'), 'glasses of water');
    await profile(page, 'terms_of_use');
    await reads(page.locator('#app-screen .uppercase', { hasText: /Draft|ร่าง/ }), 'Draft');
    await go(page, 'insights');
    await reads(page.locator('#app-screen span', { hasText: /^(Tap bar to inspect day|แตะแท่ง.*)$/ }), 'how to read the chart');
    const badges = page.locator('#app-screen .rounded-full.uppercase.border');
    expect(await badges.count()).toBeGreaterThan(1);
    for (const badge of await badges.all()) await reads(badge, `badge ${await badge.textContent()}`);
    await run(page, 'openMealDetail', 'm0'); await settle(page);
    const meal = page.locator('#meal-detail-modal-backdrop');
    await reads(meal.locator('[onclick*="deleteMeal"] span').nth(1), 'Remove Meal');
    for (const label of await meal.locator('.ui-stat-grid .uppercase').all()) await reads(label, `meal: ${await label.textContent()}`);
    await run(page, 'openNutrientsFromMeal', 'm0'); await settle(page);
    const nutrients = page.locator('#nutrient-detail-modal-backdrop');
    await reads(nutrients.locator('label[for="nutrient-modal-search"]'), 'Search nutrients');
    expect.soft(await contrast(page.locator('#nutrient-modal-search'), '::placeholder'), 'the hint in the search').toBeGreaterThanOrEqual(4.5);
    for (const label of await nutrients.locator('.ui-stat-grid .uppercase').all()) await reads(label, `nutrients: ${await label.textContent()}`);
    await run(page, 'closeNutrientModal'); await run(page, 'closeMealDetail');
    await run(page, 'openSetPortion', 'food-rolled-oats'); await settle(page);
    for (const label of await page.locator('.ui-dialog-panel .ui-stat-grid .uppercase').all()) await reads(label, `portion: ${await label.textContent()}`);
  });
}

test('UI-22 classic dark: a pointer does not turn a quiet button white', async ({ page }) => {
  await start(page, { theme: 'dark' });
  for (const [subpage, button] of [['feedback', '[onclick*="clearFeedbackDraft"]'], ['nutrition_goals', '#app-screen main button.w-full.border'], ['weight_history', '[onclick*="editWeightEntry"]'], ['weight_goal', '#app-screen main button.border']] as const) {
    await profile(page, subpage);
    const target = page.locator(button).first();
    await target.scrollIntoViewIfNeeded(); await target.hover(); await settle(page);
    expect.soft(await contrast(target), `${subpage} under the pointer`).toBeGreaterThanOrEqual(4.5);
  }
});

for (const language of ['en', 'th'] as const) for (const width of [360, 390]) {
  test(`UI-04, 12, 13, 15, 17, 33 classic ${language} ${width}: nothing is cut or falls out of its place`, async ({ page }) => {
    await start(page, { language, width, height: 844 });
    await go(page, 'dashboard');
    const heights = await page.locator('.app-nav-destination').evaluateAll(tabs => tabs.map(tab => tab.getBoundingClientRect().height));
    expect.soft(Math.max(...heights) - Math.min(...heights), `tabs are level: ${heights}`).toBeLessThanOrEqual(1);
    expect.soft(await page.locator('.app-nav-label').evaluateAll(labels => labels.filter(label => label.scrollWidth > label.clientWidth + 1 || label.getClientRects().length > 1).map(label => label.textContent))).toEqual([]);

    await profile(page, 'weight_history');
    const out = await page.locator('[onclick*="confirmDeleteWeightEntry"]').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().right - button.parentElement!.parentElement!.getBoundingClientRect().right));
    expect.soft(Math.max(...out), 'delete stays in its card').toBeLessThanOrEqual(-8);
    for (const [subpage, field] of [['weight_goal', '#weight-goal-target-input, #target-weight-input, input[type="number"]'], ['nutrition_goals', '#goal-water-input']] as const) {
      await profile(page, subpage);
      const [end, unit] = await page.locator('#app-screen').locator(field).first().evaluate(input => { const box = input.getBoundingClientRect();
        return [box.right - parseFloat(getComputedStyle(input).paddingRight), input.parentElement!.querySelector('span')!.getBoundingClientRect().left]; });
      expect.soft(end, `${subpage}: the arrows stay clear of the unit`).toBeLessThanOrEqual(unit);
    }

    await go(page, 'insights');
    const days = await page.locator('#app-screen .insights-chart-canvas').first().locator('button').evaluateAll(bars => bars.map(bar => bar.lastElementChild!.textContent!.trim()));
    expect(days).toHaveLength(7);
    if (language === 'th') { expect.soft(new Set(days).size, `each day has its own letters: ${days}`).toBe(7); expect.soft(days.filter(day => !/[ก-ฮ]/.test(day))).toEqual([]); }

    await go(page, 'fitness'); await run(page, 'setFitnessPlannerMode', 'workouts');
    expect.soft(await page.locator('[onclick*="openPersonalRecordDetail"] span.uppercase').first().evaluate(name => name.scrollWidth - name.clientWidth), 'the name of the exercise').toBeLessThanOrEqual(0);
    await run(page, 'openSetPortion', 'food-rolled-oats'); await settle(page);
    expect.soft(await brokenWords(page.locator('.ui-dialog-panel .ui-stat-grid')), 'the portion').toEqual([]);
    await run(page, 'closeSetPortionModal');
    await run(page, 'openMealDetail', 'm0'); await settle(page);
    expect.soft(await brokenWords(page.locator('#meal-detail-modal-backdrop .ui-stat-grid')), 'the meal').toEqual([]);
  });
}

test('UI-05 plate: the way to every weight does not turn upside down', async ({ page }) => {
  await start(page, { look: 'plate', language: 'th' });
  await profile(page, 'weight_history');
  await page.locator('.plate-weight-all summary').click();
  await settle(page);
  expect(await page.locator('.plate-weight-all summary u').evaluate(line => getComputedStyle(line).transform)).toBe('none');
  await run(page, 'openMealDetail', 'm0'); await settle(page);
  await page.locator('.plate-row summary').first().click(); await settle(page);
  // An arrow still turns.
  expect(await page.locator('.plate-row summary').first().locator('> :last-child').evaluate(arrow => getComputedStyle(arrow).transform)).not.toBe('none');
});

for (const width of [320, 360, 390]) {
  test(`plate ${width}: the weight of a set stands on one line`, async ({ page }) => {
    await start(page, { look: 'plate', width });
    await run(page, 'navigateApp', 'fitness'); await run(page, 'selectWorkoutType', 'push-day'); await run(page, 'startWorkout');
    for (const weight of ['50', '52.5', '102.5', '51.25']) {
      await run(page, 'updateActiveSetInput', 0, 0, weight, '10');
      const number = page.locator('.set-stage > p > strong');
      await expect(number).toHaveText(weight);
      expect.soft(await brokenWords(number), weight).toEqual([]);
      expect.soft(await number.evaluate(line => { const range = document.createRange(); range.selectNodeContents(line); return innerWidth - range.getBoundingClientRect().right; }), `${weight} is whole`).toBeGreaterThanOrEqual(4);
    }
  });
}

for (const language of ['en', 'th'] as const) {
  test(`UI-29 plate ${language}: how full you are has room beside its words`, async ({ page }) => {
    await start(page, { look: 'plate', language });
    await run(page, 'openMealDetail', 'm0'); await settle(page);
    const chips = page.locator('[aria-labelledby="detail-checkin-fullness-label"] > button');
    await expect(chips).toHaveCount(5);
    const gaps = await chips.evaluateAll(items => items.map(chip => { const range = document.createRange(); range.selectNodeContents(chip);
      return Math.min(...Array.from(range.getClientRects(), line => Math.min(line.left - chip.getBoundingClientRect().left, chip.getBoundingClientRect().right - line.right))); }));
    expect.soft(Math.min(...gaps), `beside the words: ${gaps.map(gap => gap.toFixed(1))}`).toBeGreaterThanOrEqual(2);
    for (const chip of await chips.all()) expect.soft(await brokenWords(chip)).toEqual([]);
  });

  test(`UI-03, 16, 18 to 20, 35, 36 ${language}: the words are right`, async ({ page }) => {
    await start(page, { language });
    await run(page, 'openPersonalRecordDetail', 'Barbell Bench Press');
    const record = page.locator('#app-screen');
    await expect.soft(record).toContainText(language === 'th' ? /50 กก\. ×\s*10/ : /50 kg ×\s*10/);
    await expect.soft(record).not.toContainText(/50\s?k ×|50 พัน/);
    if (language === 'en') await expect.soft(record).not.toContainText('1 sessions');
    expect.soft((await record.innerText()).match(language === 'th' ? /ค่าเริ่มต้น/gi : /Baseline/gi) ?? []).toHaveLength(1);

    await profile(page, 'nutrition_goals');
    await page.locator('#goal-water-input').fill('2500');
    await expect.soft(page.locator('#water-glasses-preview')).toHaveText(language === 'th' ? /^~10 แก้วมาตรฐาน$/ : /^~10 standard glasses$/);
    await profile(page, 'app_settings');
    await expect.soft(page.locator('#app-screen')).toContainText(language === 'th' ? 'โหมดสว่าง' : 'Light Mode');
    await expect.soft(page.locator('#app-screen')).not.toContainText('สว่าง โหมด');

    await go(page, 'insights');
    const insights = page.locator('#app-screen');
    await expect.soft(insights).not.toContainText(/mcg_|mg_|µg_/);
    await expect.soft(insights).toContainText(language === 'th' ? /400 ไมโครกรัม DFE/ : /400 µg DFE/);
    if (language === 'th') await expect.soft(insights).not.toContainText(/\d\s?(mg|mcg|g)(?![a-z])/);

    await run(page, 'openFoodInfo', 'food-rolled-oats');
    await expect.soft(page.locator('#food-info-title')).toHaveText(language === 'th' ? 'ข้าวโอ๊ตรีดแผ่น' : 'Rolled Oats');
    if (language === 'th') await expect.soft(page.locator('#food-info-backdrop')).not.toContainText('Open Database License');
    await run(page, 'closeFoodInfo');
    await run(page, 'openSetPortion', 'food-rolled-oats');
    if (language === 'th') await expect.soft(page.locator('.ui-dialog-panel').last()).not.toContainText('Whole Grains');
    await run(page, 'closeSetPortionModal');

    await run(page, 'navigateApp', 'fitness'); await run(page, 'selectWorkoutType', 'push-day'); await run(page, 'startWorkout');
    await run(page, 'updateActiveSetInput', 0, 0, '50', '10'); await run(page, 'completeActiveSet', 0, 0); await run(page, 'finishActiveWorkout');
    const confirm = page.locator('[onclick*="confirmFinish"], [onclick*="ConfirmFinish"]').first();
    if (await confirm.isVisible()) await confirm.click();
    await expect(record).toContainText(language === 'th' ? '500 กก.' : '500 kg');
    await expect.soft(record).not.toContainText(language === 'th' ? 'ยังไม่มีปริมาณการฝึก' : 'did not complete weighted volume');
    await expect.soft(record).toContainText(language === 'th' ? '30 วินาที' : '30 seconds');
  });
}

test('UI-30, 32 classic: Lock and Choose a Workout are large enough', async ({ page }) => {
  await start(page, { workouts: false });
  await fits(page.locator('#vault-lock'), 'Lock', 40);
  await go(page, 'fitness');
  await fits(page.locator('#app-screen button', { hasText: 'Choose a Workout' }), 'Choose a Workout');
});

test('UI-36: the summary of a month reads as Thai', async ({ page }) => {
  await start(page, { language: 'th' });
  await go(page, 'fitness'); await run(page, 'setFitnessPlannerMode', 'program'); await settle(page);
  await expect(page.locator('.planner-summary-header h4')).toHaveText(/^\s*สรุปเดือน[ก-๙]+\s*$/);
});

test('UI-38: the page brings its own icon', async ({ page }) => {
  const missing: string[] = [];
  page.on('response', response => { if (response.status() === 404) missing.push(response.url()); });
  await page.goto('/');
  await expect(page.locator('link[rel="icon"]')).toHaveCount(1);
  expect(missing).toEqual([]);
});
