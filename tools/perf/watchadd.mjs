// 「加入自選股」（web/watchadd.js）畫面檢查：本機假網站＋假自選股資料庫（瀏覽器端攔截 watchlist／settings，記得加入／移除／新分頁）
//   node tools/perf/watchadd.mjs <網站根目錄> [輸出資料夾=/tmp/watchadd]
//   1. 雷達今日買點列的小 ☆：點一下加到上次的分頁、出現「已加入」提示（可復原）、不會同時打開 K 線圖；長按跳分頁選單
//   2. K 線圖彈窗：☆ 按鈕跳選單、加入／移除、＋新分頁；上一檔／下一檔星星跟著換、不再讀 watchlist
//   3. 自選股頁：彈窗裡加入後，外層這一組馬上多一列（不整頁重載）
//   4. 雷達全市場名單、模擬投資今日買點：每列有星星；舊網址 buy.html 轉到雷達今日買點（風險提醒、策略規則）；375／1280 截圖；沒有 JS 錯誤
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { startMock, SESSION_INIT, WATCH, SITE } from './mock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/watchadd';
fs.mkdirSync(OUT, { recursive: true });
const m = await startMock({ root, net: { rtt: 2, bw: 1e9, lines: { cold: 5, hot: 2 }, sb: 2, sbBig: 2, stat: 1, api: 2 } });
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };
const b = await chromium.launch({ args: ['--ignore-certificate-errors'] });

// 假資料庫（每個 context 一份）
function fakeDB(seed) {
  const DB = { rows: seed.map((c, i) => ({ id: i + 1, code: c, name: '測試' + c, grp: '自選股1', note: null, created_at: '2026-12-01T00:00:00Z' })), groups: ['自選股1', '自選股2'], gets: 0, id: 100 };
  const CORS = { 'access-control-allow-origin': SITE, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS', 'content-type': 'application/json' };
  const handler = async route => { const req = route.request(), u = new URL(req.url()), P = u.searchParams, meth = req.method(), tbl = u.pathname.split('/').pop();
    if (meth === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const eq = k => { const v = P.get(k); return v && v.startsWith('eq.') ? v.slice(3) : null; };
    if (tbl === 'settings') { if (meth === 'GET') return route.fulfill({ status: 200, headers: CORS, body: JSON.stringify([{ watch_groups: DB.groups }]) });
      const body = JSON.parse(req.postData() || '{}'); const o = Array.isArray(body) ? body[0] : body; if (o.watch_groups) DB.groups = o.watch_groups; return route.fulfill({ status: 201, headers: CORS, body: '[]' }); }
    if (meth === 'GET') { DB.gets++; return route.fulfill({ status: 200, headers: CORS, body: JSON.stringify(DB.rows) }); }
    if (meth === 'POST') { const body = JSON.parse(req.postData() || '{}'); for (const r of Array.isArray(body) ? body : [body]) { if (DB.fail) return route.fulfill({ status: 500, headers: CORS, body: JSON.stringify({ message: '假的失敗' }) });
        if (DB.rows.some(x => x.code === r.code && x.grp === (r.grp || '自選股1'))) return route.fulfill({ status: 409, headers: CORS, body: JSON.stringify({ code: '23505', message: 'duplicate key' }) });
        DB.rows.push({ id: ++DB.id, grp: '自選股1', note: null, created_at: new Date().toISOString(), ...r }); } return route.fulfill({ status: 201, headers: CORS, body: '' }); }
    if (meth === 'DELETE') { const c = eq('code'), g = eq('grp'), id = eq('id'); DB.rows = DB.rows.filter(x => !((c == null || x.code === c) && (g == null || x.grp === decodeURIComponent(g)) && (id == null || String(x.id) === id))); return route.fulfill({ status: 204, headers: CORS }); }
    if (meth === 'PATCH') return route.fulfill({ status: 204, headers: CORS });
    return route.continue(); };
  return { DB, handler };
}
async function page(WD, seed) {
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: WD, height: 800 }, isMobile: WD < 600, hasTouch: WD < 600 });
  await ctx.addInitScript(SESSION_INIT); await ctx.addInitScript(() => { try { localStorage.setItem('tf', 'd'); localStorage.removeItem('waLast'); } catch (e) { } });
  const F = fakeDB(seed); await ctx.route(/127\.0\.0\.1:\d+\/rest\/v1\/(watchlist|settings)/, F.handler);
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push('pageerror ' + e.message)); p.on('console', c => { if (c.type() === 'error' && !/favicon|Failed to load resource/.test(c.text())) errs.push(c.text()); });
  return { ctx, p, errs, DB: F.DB };
}
const frame = p => p.frames().find(f => /chart\.html/.test(f.url()));
const ready = async (p, code, to = 15000) => { const end = Date.now() + to; while (Date.now() < end) { const f = frame(p);
  if (f && await f.evaluate(c => { const t = document.querySelector('#title .cd'), l = document.querySelector('#loading'); return !!(t && t.textContent.includes(c) && l && l.classList.contains('hidden') && document.querySelector('[data-wa-chart]')); }, code).catch(() => false)) return f; await p.waitForTimeout(30); } return null; };
const svOpen = p => p.evaluate(() => { const s = document.querySelector('.sv'); return !!(s && !s.classList.contains('hidden')); });

for (const WD of [375, 1280]) {
  console.log(`雷達今日買點（${WD}px）`);
  const { ctx, p, errs, DB } = await page(WD, WATCH.slice(0, 3));
  const tap = async (loc) => { if (WD < 600) await loc.tap(); else await loc.click(); };
  await p.goto(`${SITE}/radar.html`); await p.waitForSelector('#brkNote .bwrap [data-wa]'); await p.waitForTimeout(1500);
  const codes = await p.$$eval('#brkNote .bwrap', a => a.map(x => x.dataset.bw)); const fresh = codes.filter(c => !DB.rows.some(r => r.code === c));
  ok(codes.length > 3 && (await p.$$('#brkNote .bwrap [data-wa]')).length === codes.length, `今日買點 ${codes.length} 列都有 ☆`);
  const inW = codes.find(c => DB.rows.some(r => r.code === c)); if (inW) ok(await p.$eval(`#brkNote .bwrap[data-bw="${inW}"] [data-wa]`, e => e.classList.contains('on')), `已在自選股的 ${inW} 顯示 ★`);
  const sz = await p.$eval('#brkNote [data-wa]', e => { const r = e.getBoundingClientRect(); return [r.width, r.height]; }); ok(sz[0] >= 36 && sz[1] >= 36, `星星可按範圍 ${sz.join('×')}px`);
  const c1 = fresh[0], s1 = p.locator(`#brkNote .bwrap[data-bw="${c1}"] [data-wa]`); await s1.scrollIntoViewIfNeeded(); await tap(s1); await p.waitForTimeout(400);
  ok(await s1.evaluate(e => e.classList.contains('on')) && DB.rows.some(r => r.code === c1 && r.grp === '自選股1'), `點 ☆ ${c1}：加到「自選股1」、變 ★`);
  ok(!(await svOpen(p)) && await p.$eval(`#brkNote .bwrap[data-bw="${c1}"] .bmini`, e => e.classList.contains('hidden')), '點星星沒有打開 K 線圖');
  ok(/已加入 自選股1/.test(await p.textContent('#watoast')) && await p.isVisible('#watoast [data-waundo]'), `提示：${(await p.textContent('#watoast')).trim()}`);
  await p.screenshot({ path: `${OUT}/radar_buy_toast_${WD}.png` });
  await p.click('#watoast [data-waundo]'); await p.waitForTimeout(400); ok(!DB.rows.some(r => r.code === c1) && !(await s1.evaluate(e => e.classList.contains('on'))), '按「復原」：移除、變回 ☆');
  // 長按（手機）／右鍵（電腦）：跳分頁選單
  const c2 = fresh[1], s2 = p.locator(`#brkNote .bwrap[data-bw="${c2}"] [data-wa]`); await s2.scrollIntoViewIfNeeded();
  if (WD < 600) { const bb = await s2.boundingBox(); const cdp = await ctx.newCDPSession(p); const pt = { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] }); await p.waitForTimeout(700); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
  else await s2.click({ button: 'right' });
  await p.waitForTimeout(300); const popT = await p.$eval('.wapop', e => e.innerText).catch(() => '');
  ok(/自選股1[\s\S]*自選股2[\s\S]*新分頁/.test(popT), `${WD < 600 ? '長按' : '右鍵'}：跳分頁選單（${popT.replace(/\s+/g, ' ').slice(0, 50)}）`);
  ok(!(await svOpen(p)), '長按／右鍵沒有打開 K 線圖'); await p.screenshot({ path: `${OUT}/radar_buy_menu_${WD}.png` });
  await p.locator('.wapop [data-wag="1"]').click(); await p.waitForTimeout(300); ok(DB.rows.some(r => r.code === c2 && r.grp === '自選股2') && await p.isVisible('.wapop'), '選單裡點「自選股2」：加入，選單還開著');
  await p.mouse.click(5, 300); await p.waitForTimeout(200); ok(!(await p.$('.wapop')), '點外面關掉選單');
  // 小箭頭
  const c3 = fresh[2]; if (WD >= 600) { await tap(p.locator(`#brkNote .bwrap[data-bw="${c3}"] [data-wa-m]`)); await p.waitForTimeout(200); ok(!!(await p.$('.wapop')), '點小箭頭：跳選單'); await p.keyboard.press('Escape'); await p.waitForTimeout(100); }
  else ok(!(await p.isVisible(`#brkNote .bwrap[data-bw="${c3}"] [data-wa-m]`)), '手機不顯示小箭頭（用長按）');
  // 上次加的分頁＝自選股2
  const c4 = fresh[3]; await tap(p.locator(`#brkNote .bwrap[data-bw="${c4}"] [data-wa]`)); await p.waitForTimeout(400); ok(DB.rows.some(r => r.code === c4 && r.grp === '自選股2'), '再點另一檔 ☆：加到上次加的「自選股2」');
  // 失敗還原
  DB.fail = true; const c5 = fresh[4], s5 = p.locator(`#brkNote .bwrap[data-bw="${c5}"] [data-wa]`); await tap(s5); await p.waitForTimeout(500); DB.fail = false;
  ok(!(await s5.evaluate(e => e.classList.contains('on'))) && /失敗/.test(await p.textContent('#watoast')), `寫入失敗：星星還原、提示「${(await p.textContent('#watoast')).trim().slice(0, 20)}」`);

  console.log(`K 線圖彈窗（${WD}px）`);
  const gets0 = DB.gets; const k = codes.indexOf(c1);
  await tap(p.locator(`#brkNote .bwrap[data-bw="${c1}"] .brow b:not(.upc)`).first()); let f = await ready(p, c1); ok(!!f, `點整列：K 線圖打開 ${c1}`);
  ok(/☆ 加入自選股/.test(await f.textContent('[data-wa-chart]')), `標題的按鈕：${await f.textContent('[data-wa-chart]')}`);
  await f.click('[data-wa-chart]'); await f.waitForSelector('.wapop'); await p.screenshot({ path: `${OUT}/chart_menu_${WD}.png` });
  await f.click('.wapop [data-wag="0"]'); await p.waitForTimeout(300); ok(DB.rows.some(r => r.code === c1 && r.grp === '自選股1') && /★ 自選股1/.test(await f.textContent('[data-wa-chart]')), `選單點「自選股1」：加入（${await f.textContent('[data-wa-chart]')}）`);
  await f.click('.wapop [data-wanew-open]'); await f.fill('.wapop .wanew input', '觀察名單'); await f.click('.wapop .wanew [type=submit]'); await p.waitForTimeout(500);
  ok(DB.groups.includes('觀察名單') && DB.rows.some(r => r.code === c1 && r.grp === '觀察名單'), '＋新分頁「觀察名單」：新增並加入');
  ok(/★ 自選股1 等 2 個/.test(await f.textContent('[data-wa-chart]')), `兩組都有：${await f.textContent('[data-wa-chart]')}`); await p.screenshot({ path: `${OUT}/chart_newgroup_${WD}.png` });
  await f.click('.wapop [data-wag="0"]'); await p.waitForTimeout(300); ok(!DB.rows.some(r => r.code === c1 && r.grp === '自選股1') && /★ 觀察名單/.test(await f.textContent('[data-wa-chart]')), `再點「自選股1」：移除（${await f.textContent('[data-wa-chart]')}）`);
  await f.click('[data-wa-chart]'); await p.waitForTimeout(100); ok(!(await f.$('.wapop')), '再按一次按鈕：選單關掉');
  // 上一檔／下一檔：星星照清單更新，不再讀 watchlist
  const nx = codes[(k + 1) % codes.length]; await p.click('.sv [data-sv=next]'); f = await ready(p, nx); const want = DB.rows.some(r => r.code === nx);
  ok(!!f && /★/.test(await f.textContent('[data-wa-chart]')) === want, `下一檔 ${nx}：${await f.textContent('[data-wa-chart]')}（${want ? '在' : '不在'}自選股）`);
  const pv = codes[k]; await p.click('.sv [data-sv=prev]'); f = await ready(p, pv); ok(!!f && /觀察名單/.test(await f.textContent('[data-wa-chart]')), `上一檔回 ${pv}：${await f.textContent('[data-wa-chart]')}`);
  const nGet = DB.gets - gets0; ok(nGet <= 1, `換股時沒有再讀 watchlist（打開彈窗後共讀 ${nGet} 次）`);
  // 外層雷達的星星也跟著（BroadcastChannel）
  await p.click('.sv [data-sv=x]'); await p.waitForTimeout(300); ok(await p.$eval(`#brkNote .bwrap[data-bw="${c1}"] [data-wa]`, e => e.classList.contains('on')), `關掉彈窗：雷達列 ${c1} 也是 ★`);
  // 全市場名單
  await p.click('#rtabs [data-tab=list]'); await p.waitForSelector('#rlist .rrow.tap [data-wa]'); await p.waitForTimeout(300);
  const n1 = (await p.$$('#rlist .rrow.tap')).length, n2 = (await p.$$('#rlist .rrow.tap [data-wa]')).length; ok(n1 > 0 && n1 === n2, `選股篩選名單 ${n1} 列都有 ☆`);
  const rc = await p.$eval('#rlist .rrow.tap', e => e.dataset.code); await tap(p.locator(`#rlist .rrow.tap[data-code="${rc}"] [data-wa]`)); await p.waitForTimeout(400);
  ok(DB.rows.some(r => r.code === rc) && !(await svOpen(p)), `名單列點 ☆ ${rc}：加入、沒有開 K 線圖`); await p.screenshot({ path: `${OUT}/radar_list_${WD}.png` });
  ok(!errs.length, '沒有 JS 錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' | ') : ''));
  await ctx.close();

  console.log(`自選股頁：彈窗裡加入、外層即時更新（${WD}px）`);
  { const { ctx, p, errs, DB } = await page(WD, WATCH.slice(0, 4));
    await p.goto(`${SITE}/watch.html`); await p.waitForSelector('#ll .lrow'); await p.waitForTimeout(800);
    await p.evaluate(() => { window.__mark = 1; }); const n0 = (await p.$$('#ll .lrow')).length;
    const c0 = await p.$eval('#ll .lrow', e => e.dataset.code); await (WD < 600 ? p.tap(`#ll .lrow[data-code="${c0}"] .lnm`) : p.click(`#ll .lrow[data-code="${c0}"] .lnm`));
    let f = await ready(p, c0); if (f) await f.waitForFunction(() => { const b = document.querySelector('[data-wa-chart]'); return b && b.textContent !== '☆ 自選股'; }, null, { timeout: 5000 }).catch(() => { }); /* 圖比自選股清單先到 */ ok(!!f && /★ 自選股1/.test(await f.textContent('[data-wa-chart]')), `彈窗 ${c0}：${f ? await f.textContent('[data-wa-chart]') : '—'}`);
    // 在彈窗裡換到不在清單的股票（#代號），加入自選股1
    const nc = WATCH[10]; await f.evaluate(c => { location.hash = c; }, nc); f = await ready(p, nc); ok(!!f && /☆/.test(await f.textContent('[data-wa-chart]')), `換到 ${nc}：☆（不在自選股）`);
    await f.click('[data-wa-chart]'); await f.click('.wapop [data-wag="0"]'); await p.waitForTimeout(1200);
    const n1 = (await p.$$('#ll .lrow')).length; ok(n1 === n0 + 1 && !!(await p.$(`#ll .lrow[data-code="${nc}"]`)) && await p.evaluate(() => window.__mark === 1), `外層自選股1 ${n0} → ${n1} 列，沒有整頁重載`);
    await f.click('.wapop [data-wag="0"]'); await p.waitForTimeout(1200); ok(!(await p.$(`#ll .lrow[data-code="${nc}"]`)), '彈窗裡移除：外層那一列消失');
    await f.click('.wapop [data-wanew-open]'); await f.fill('.wapop .wanew input', '新組'); await f.click('.wapop .wanew [type=submit]'); await p.waitForTimeout(1200);
    ok(/新組/.test(await p.textContent('#wgroups')), '彈窗裡新增分頁：外層分頁列多了「新組」'); await p.screenshot({ path: `${OUT}/watch_live_${WD}.png` });
    ok(!errs.length, '沒有 JS 錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' | ') : '')); await ctx.close(); }

  console.log(`舊網址 buy.html → 雷達「今日買點」分頁（${WD}px；今日買點頁 2026-12-21 併進雷達；模擬投資今日買點的星星在 tools/perf/paperbuy.mjs 檢查）`);
  { const { ctx, p, errs } = await page(WD, []); const C = WATCH.slice(3, 6);
    await p.route(/127\.0\.0\.1:\d+\/rest\/v1\/daily_plan_public.*sells/, r => { if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': SITE, 'access-control-allow-headers': '*' } });
      return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': SITE, 'content-type': 'application/json' }, body: JSON.stringify([{ d: m.plan.d, sells: C.map((c, i) => ({ code: c, name: '測試' + c, types: i ? ['top', 'hot'] : ['top'], close: 100, chg: -0.04, val20: 5e8 })) }]) }); });
    await p.goto(`${SITE}/buy.html#sell`); await p.waitForURL(/radar\.html\?tab=buy#sell$/, { timeout: 10000 }).catch(() => {});
    ok(/radar\.html\?tab=buy#sell$/.test(p.url()), `buy.html#sell 轉到 ${p.url().replace(/^https:\/\/localhost:\d+\//, '')}`);
    await p.waitForSelector('#brkNote .bwrap', { timeout: 15000 }).catch(() => {}); await p.waitForSelector('#slist tr td', { timeout: 10000 }).catch(() => {});
    ok(await p.$eval('#rtabs [data-tab=buy]', e => e.classList.contains('on')) && !(await p.$eval('#tabBuy', e => e.classList.contains('hidden'))), '打開的是「今日買點」分頁');
    const nr = (await p.$$('#slist tr [data-risk]')).length; ok(await p.$eval('#riskBlock', e => e.open) && nr === C.length && nr > 0, `「今日風險提醒」自動展開、${nr} 檔（原本在今日買點頁）`);
    const nbw = (await p.$$('#brkNote .bwrap')).length, nst = (await p.$$('#brkNote .bwrap [data-wa]')).length; ok(nbw > 0 && nbw === nst, `今日買點 ${nbw} 列、${nst} 顆星星`);
    await (WD < 600 ? p.tap(`#slist [data-risk="${C[1]}"]`) : p.click(`#slist [data-risk="${C[1]}"]`)); await p.waitForTimeout(800);
    ok(await p.evaluate(() => document.body.classList.contains('svopen')) && /2 \/ 3/.test(await p.textContent('.sv .svt').catch(() => '')), `風險提醒點股票：在原頁開 K 線圖、上一檔／下一檔照這張表（${(await p.textContent('.sv .svt').catch(() => '')).trim()}）`);
    await p.evaluate(() => StockViewer.close()); await p.screenshot({ path: `${OUT}/radar_risk_${WD}.png`, fullPage: true });
    await p.goto(`${SITE}/buy.html#strat`); await p.waitForURL(/radar\.html\?tab=buy#strat$/, { timeout: 10000 }).catch(() => {}); await p.waitForTimeout(2500);
    ok(await p.$eval('#stratBlock', e => e.open).catch(() => false) && /什麼時候買/.test(await p.textContent('#stratRules')), 'buy.html#strat：打開「策略規則與回測成績」（什麼時候買、什麼時候賣）');
    await p.goto(`${SITE}/buy.html`); await p.waitForURL(/radar\.html\?tab=buy$/, { timeout: 10000 }).catch(() => {}); ok(/radar\.html\?tab=buy$/.test(p.url()), 'buy.html 轉到 radar.html?tab=buy');
    ok(!errs.length, '沒有 JS 錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' | ') : '')); await p.unrouteAll({ behavior: 'ignoreErrors' }); await ctx.close(); }
}
await b.close(); await m.close();
console.log(fails ? `\n${fails} 項沒通過` : '\n全部通過'); process.exit(fails ? 1 : 0);
