/** Local smoke through the real built mobile UI. Launch with chromium from FITNESS_CHROMIUM_PATH. */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
const root = path.resolve('dist');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.wasm': 'application/wasm', '.webp': 'image/webp' };
const server = http.createServer((req,res) => {
  const address = new URL(req.url, 'http://localhost');
  const file = path.join(root, address.pathname === '/' ? 'index.html' : address.pathname);
  res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).on('error',()=>{ res.statusCode=404;res.end(); }).pipe(res);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({ ...(process.env.FITNESS_CHROMIUM_PATH ? { executablePath:process.env.FITNESS_CHROMIUM_PATH } : {}), args:['--no-sandbox','--disable-dev-shm-usage'] });
try {
  for (const [lang, theme, look, width, height, count] of [
    ['th','light','plate',390,664,0],
    ['en','dark','plate',320,568,5],
    ['en','light','classic',390,664,5],
  ]) {
    const context = await browser.newContext({ viewport:{ width,height }, locale:lang, isMobile: true, hasTouch:true, deviceScaleFactor:1 });
    await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    const page = await context.newPage();
    const errors = []; page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(({lang,theme,look,count})=>{
      const date = new Date().toISOString().slice(0,10);
      localStorage.setItem('nutriai_ui_language',lang);
      localStorage.setItem('nutriai_app_data_v2',JSON.stringify({
        schemaVersion:5,onboardingState:{status:'completed',currentStep:6},
        userProfile:{displayName:'Test',biologicalSex:'female',birthDate:'1990-01-01',heightCm:165,weightKg:60,currentWeightKg:60},
        userPreferences:{language:lang,theme,look,reduceMotion:true},
        nutritionGoals:{calorieTarget:2100,proteinTarget:110,carbsTarget:220,fatTarget:70,waterTarget:2000},
        meals:Array.from({length:count},(_,i)=>({id:'meal'+i,name:'Meal '+i,date,time:'12:00',mealType:'lunch',category:'other',icon:'restaurant',foodSource:'quick_log',calories:100,protein:10,carbs:20,fat:5})),
        waterByDate:{},burnedByDate:{},weightHistory:[],customFoods:[],recentFoods:[]
      }));
    },{lang,theme,look,count});
    await page.goto(origin+'/');
    for (const digit of '135792135792') await page.locator(`[data-vault-digit="${digit}"]`).click();
    await page.locator('#dashboard-log-meal').waitFor();
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:`/tmp/nutriai-round3-${lang}-${theme}-${look}-home.png`});
    assert.deepEqual(await page.locator('.app-nav-destination').evaluateAll(items=>items.map(item=>item.dataset.tab)),['dashboard','diary','insights','fitness']);
    await page.locator('#nav-tab-fitness').click();
    assert.equal(await page.locator('#nav-tab-fitness').getAttribute('aria-current'),'page');
    assert.equal(await page.locator('#nav-tab-dashboard').getAttribute('aria-current'),null);
    await page.locator('#nav-tab-dashboard').click();
    await page.locator('#dashboard-open-coach').click();
    await page.locator('#chat-input').waitFor();
    await page.locator('#nav-tab-dashboard').click();
    if (look==='plate' && count===0) {
      await page.evaluate(()=>window.scrollTo(0,0));
      const b=await page.evaluate(()=>Object.fromEntries(['.plate-table .plate-glass','#dashboard-water-add','#dashboard-log-meal','.app-bottom-nav'].map(s=>[s,document.querySelector(s).getBoundingClientRect().toJSON()])));
      console.log('first fold bounds',JSON.stringify(b));
      assert.ok(b['.plate-table .plate-glass'].width<240);
      assert.ok(b['.plate-table .plate-glass'].top>=0);
      assert.ok(b['#dashboard-water-add'].bottom<=b['.app-bottom-nav'].top);
      assert.ok(b['#dashboard-log-meal'].bottom<=b['.app-bottom-nav'].top);
    }
    await page.locator('#nav-fab-quick-add').click();
    assert.deepEqual(await page.locator('.quick-add-primary [data-quick-add-action]').evaluateAll(items=>items.map(item=>item.dataset.quickAddAction)),['scan-food','search-food','quick-log']);
    assert.equal(await page.locator('.quick-add-secondary [data-quick-add-action]').count(),6);
    const tileWidths=await page.locator('[data-quick-add-action]').evaluateAll(items=>items.map(item=>item.getBoundingClientRect().width));
    assert.ok(Math.min(...tileWidths)>70, `Narrow tiles: ${tileWidths}`);
    await page.screenshot({path:`/tmp/nutriai-round3-${lang}-${theme}-${look}-quickadd.png`});
    await page.locator('[data-quick-add-action="search-food"]').click();
    await page.locator('#food-search-input').waitFor();
    await page.locator('#food-entry-back').click();
    await page.locator('#nav-tab-dashboard').click().catch(()=>{});
    if (count>=5) {
      assert.ok(await page.locator('#dashboard-backup').isVisible());
      await page.locator('#dashboard-backup-open').click();
      await page.locator('#backup-export').waitFor();
      const download = page.waitForEvent('download');
      await page.locator('#backup-export').click();
      const file=await download; assert.match(file.suggestedFilename(),/^nutriai-encrypted-.*\.json$/);
      assert.equal(await file.failure(),null);
      await page.waitForFunction(()=>document.querySelector('#backup-last-export').textContent.includes('Last backup export:'));
    } else assert.equal(await page.locator('#dashboard-backup').count(),0);
    assert.equal(errors.length,0,errors.join('\n'));
    console.log('Passed',lang,theme,look,width,height);
    await context.close();
  }
} finally { await browser.close(); server.close(); }
