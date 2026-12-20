// K 線圖族群標籤＋同族群名單（web/grouppanel.js）畫面檢查：本機假網站＋假資料（假自選股資料庫在瀏覽器端攔截）
//   node tools/perf/grouppanel.mjs <網站根目錄> [輸出資料夾=/tmp/group]
//   1. 單獨開 chart.html：名稱旁有產業別標籤；點了在原畫面展開同族群名單（現價、漲跌、狀態、星星、買賣點、高檔），可排序；點一列換股（換 #代號、不重載），◀ ▶ 照族群順序；☆ 加入自選股不換股
//   2. 手機：名單是底部抽屜（有遮罩），點一列換股後抽屜收起
//   3. 別頁的 K 線圖視窗（StockViewer）：點族群裡的一檔 → 外層上一檔／下一檔照族群順序；「回到原名單順序」換回原本名單
//   375／1280 截圖；沒有 JS 錯誤
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { startMock, SESSION_INIT, WATCH } from './mock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/group';
fs.mkdirSync(OUT, { recursive: true });
const m = await startMock({ root, net: { rtt: 2, bw: 1e9, lines: { cold: 5, hot: 2 }, sb: 2, sbBig: 2, stat: 1, api: 2 } });
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };
const b = await chromium.launch({ args: ['--ignore-certificate-errors'] });
const IND = { '24': '半導體', '25': '電腦及週邊', '26': '光電', '27': '通信網路', '28': '電子零組件', '29': '電子通路', '30': '資訊服務', '31': '其他電子', '32': '文化創意', '33': '農業科技' };
const SCAN = m.plan.scan, byC = new Map(SCAN.map(r => [r[0], r]));
const groupOrder = code => { const k = byC.get(code)[3]; return SCAN.filter(r => r[3] === k).sort((a, b) => b[15] - a[15]).map(r => r[0]); };
const HOLD = new Map(m.plan.strat.near.brkHold.list.map(y => [y[0], y]));
// 測試股：在完整持有名單裡、而且是高檔買點的那一檔（名單裡會有「還沒賣」和「高檔」）
const C0 = [...HOLD.values()].find(y => y[4] >= 0.3)[0];

function fakeDB(seed) {
  const DB = { rows: seed.map((c, i) => ({ id: i + 1, code: c, name: '測試' + c, grp: '自選股1', note: null, created_at: '2026-12-01T00:00:00Z' })), groups: ['自選股1', '自選股2'], id: 100 };
  const CORS = { 'access-control-allow-origin': 'https://localhost:8443', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS', 'content-type': 'application/json' };
  const handler = async route => { const req = route.request(), u = new URL(req.url()), meth = req.method(), tbl = u.pathname.split('/').pop();
    if (meth === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (tbl === 'settings') return meth === 'GET' ? route.fulfill({ status: 200, headers: CORS, body: JSON.stringify([{ watch_groups: DB.groups }]) }) : route.fulfill({ status: 201, headers: CORS, body: '[]' });
    if (meth === 'GET') return route.fulfill({ status: 200, headers: CORS, body: JSON.stringify(DB.rows) });
    if (meth === 'POST') { const body = JSON.parse(req.postData() || '{}'); for (const r of Array.isArray(body) ? body : [body]) DB.rows.push({ id: ++DB.id, grp: '自選股1', note: null, created_at: new Date().toISOString(), ...r }); return route.fulfill({ status: 201, headers: CORS, body: '' }); }
    if (meth === 'DELETE') return route.fulfill({ status: 204, headers: CORS });
    return route.continue(); };
  return { DB, handler };
}
async function page(WD) {
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: WD, height: WD < 600 ? 760 : 900 }, isMobile: WD < 600, hasTouch: WD < 600 });
  await ctx.addInitScript(SESSION_INIT); await ctx.addInitScript(() => { try { localStorage.setItem('tf', 'd'); localStorage.removeItem('waLast'); localStorage.removeItem('gpSort'); } catch (e) { } });
  const F = fakeDB(WATCH.slice(0, 3)); await ctx.route(/127\.0\.0\.1:8444\/rest\/v1\/(watchlist|settings)/, F.handler);
  await ctx.route(/\/data\/groups\/chain\.json/, r => r.fulfill({ status: 404, body: 'nf' })); // 這裡只測官方產業別（產業鏈標籤見 chainpanel.mjs）
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push('pageerror ' + e.message)); p.on('console', c => { if (c.type() === 'error' && !/favicon|Failed to load resource/.test(c.text())) errs.push(c.text()); });
  return { ctx, p, errs, DB: F.DB };
}
const titleOf = f => f.evaluate(() => { const t = document.querySelector('#title .cd'), l = document.querySelector('#loading'); return t && l && l.classList.contains('hidden') ? t.textContent : ''; }).catch(() => '');
const waitTitle = async (f, code, to = 15000) => { const end = Date.now() + to; while (Date.now() < end) { if ((await titleOf(f)).includes(code)) return true; await new Promise(r => setTimeout(r, 40)); } return false; };
const waitTag = (f, to = 15000) => f.waitForSelector('#gptags [data-gp]', { timeout: to }).then(() => true, () => false);
const tapOn = async (WD, loc) => { if (WD < 600) await loc.tap(); else await loc.click(); };

// ---------- 1、2：單獨開 chart.html ----------
for (const WD of [1280, 375]) {
  console.log(`單獨開 K 線圖（${WD}px）`);
  const { ctx, p, errs, DB } = await page(WD); const G0 = groupOrder(C0), gname = IND[byC.get(C0)[3]];
  await p.goto('https://localhost:8443/chart.html#' + C0); ok(await waitTitle(p, C0), `打開 ${C0}`); ok(await waitTag(p), '名稱旁有族群標籤');
  const tag = (await p.textContent('#gptags [data-gp]')).trim(); ok(tag.startsWith(gname), `標籤：「${tag}」（官方產業別，和雷達名單同一份）`);
  { const s2 = SCAN.find(r => !r[2] && r[0] !== C0); await p.evaluate(c => { location.hash = c; }, s2[0]); await waitTitle(p, s2[0]); await waitTag(p);
    ok((await p.textContent('#gptags [data-gp]')).trim().startsWith(IND[s2[3]]), `上櫃股 ${s2[0]} 也有標籤：${(await p.textContent('#gptags [data-gp]')).trim()}`);
    await p.evaluate(c => { location.hash = c; }, C0); await waitTitle(p, C0); await waitTag(p); }
  await p.evaluate(() => { window.__mark = 1; });
  await tapOn(WD, p.locator('#gptags [data-gp]').first()); await p.waitForSelector('#gpanel:not(.hidden) .gprow'); await p.waitForTimeout(800);
  const rows = await p.$$eval('#gpanel .gprow', a => a.map(x => ({ c: x.dataset.gpcode, on: x.classList.contains('on'), wa: !!x.querySelector('[data-wa]'), st: (x.querySelector('.tag') || {}).textContent || '', star: !!x.querySelector('.rstar'), bs: (x.querySelector('.rbs') || {}).textContent || '', px: x.querySelectorAll('.rn')[0].textContent, ch: x.querySelectorAll('.rn')[1].textContent })));
  ok(rows.length === G0.length && JSON.stringify(rows.map(r => r.c)) === JSON.stringify(G0), `同族群名單 ${rows.length} 檔（${gname}，預設照成交值排序，和假資料一致）`);
  ok(rows.every(r => r.wa && r.st && r.px !== '—' && /%/.test(r.ch)), '每列有 ☆、K 棒狀態、現價、今日漲跌'); ok(rows.filter(r => r.star).length >= rows.length * 0.9, `日／週星星：${rows.filter(r => r.star).length} 列`);
  ok(rows.find(r => r.c === C0).on, `目前這一檔（${C0}）有標出來`);
  const held = rows.filter(r => HOLD.has(r.c)); ok(held.length > 0 && held.every(r => /買點 \d+\/\d+，還沒賣/.test(r.bs)), `買賣點標籤：持有中 ${held.length} 檔都寫「買點 M/D，還沒賣」（例：${held[0] && held[0].bs}）`);
  ok(/高檔/.test(rows.find(r => r.c === C0).bs), `高檔買點標記：${rows.find(r => r.c === C0).bs}`);
  ok(rows.filter(r => !HOLD.has(r.c) && r.bs).every(r => /開盤買|盤中買點|收盤買點/.test(r.bs)), '其他有標籤的都是買點（沒有就不顯示）');
  const pos = await p.$eval('#gpanel', e => getComputedStyle(e).position), back = await p.$eval('#gpback', e => !e.classList.contains('hidden'));
  ok(WD < 600 ? pos === 'fixed' && back : pos !== 'fixed' && !back, WD < 600 ? '手機：底部抽屜（fixed）＋遮罩' : '電腦：在原畫面標題下方展開（不是抽屜）');
  await p.screenshot({ path: `${OUT}/chart_panel_${WD}.png` });
  // 排序：漲跌
  await tapOn(WD, p.locator('#gpanel [data-gpsort=chg]')); await p.waitForTimeout(300);
  const chs = await p.$$eval('#gpanel .gprow', a => a.map(x => parseFloat(x.querySelectorAll('.rn')[1].textContent.replace('−', '-'))));
  ok(chs.every((v, i) => i === 0 || v <= chs[i - 1] + 1e-9), `依漲跌排序：${chs.slice(0, 3).join('%、')}%…`);
  await tapOn(WD, p.locator('#gpanel [data-gpsort=rk]')); await p.waitForTimeout(300);
  const rks = await p.$$eval('#gpanel .gprow', a => a.map(x => x.dataset.gpcode)); const wantRk = SCAN.filter(r => r[3] === byC.get(C0)[3]).sort((a, b) => (a[14] ?? 9) - (b[14] ?? 9)).map(r => r[0]);
  ok(JSON.stringify(rks) === JSON.stringify(wantRk), '依強度排序（前 N% 小的在前）');
  await tapOn(WD, p.locator('#gpanel [data-gpsort=val]')); await p.waitForTimeout(300);
  // ☆：加入自選股、不換股
  const cs = G0.find(c => c !== C0 && !DB.rows.some(r => r.code === c)); const st = p.locator(`#gpanel .gprow[data-gpcode="${cs}"] [data-wa]`); await st.scrollIntoViewIfNeeded(); await tapOn(WD, st); await p.waitForTimeout(500);
  ok(DB.rows.some(r => r.code === cs) && (await titleOf(p)).includes(C0) && await st.evaluate(e => e.classList.contains('on')), `點 ☆ ${cs}：加入自選股、變 ★，K 線圖沒換股`);
  await p.evaluate(() => { const t = document.getElementById('watoast'); if (t) t.classList.remove('on'); });
  // 點一列換股
  const i0 = G0.indexOf(C0), c2 = G0[(i0 + 3) % G0.length]; const row = p.locator(`#gpanel .gprow[data-gpcode="${c2}"]`); await row.scrollIntoViewIfNeeded(); await tapOn(WD, row.locator('.cd'));
  ok(await waitTitle(p, c2), `點 ${c2} 那一列：K 線圖換到 ${c2}`); ok(await p.evaluate(() => window.__mark === 1 && location.hash), `換 #代號、沒有重新載入頁面（${await p.evaluate(() => location.hash)}）`);
  if (WD < 600) ok(await p.$eval('#gpanel', e => e.classList.contains('hidden')), '手機：換股後抽屜收起');
  else ok(await p.$eval(`#gpanel .gprow[data-gpcode="${c2}"]`, e => e.classList.contains('on')), '電腦：名單還開著、標出新的這一檔');
  await p.waitForSelector('#gptags .gpnav'); ok(/\d+\/\d+/.test(await p.textContent('#gptags .gpnav')), `標籤旁出現族群順序 ${(await p.textContent('#gptags .gpnav')).trim()}`);
  await p.screenshot({ path: `${OUT}/chart_switch_${WD}.png` });
  // ◀ ▶ 照族群順序
  const i2 = G0.indexOf(c2); await tapOn(WD, p.locator('#gptags [data-gpstep="1"]')); ok(await waitTitle(p, G0[(i2 + 1) % G0.length]), `▶：下一檔是族群裡的 ${G0[(i2 + 1) % G0.length]}`);
  await waitTag(p); await tapOn(WD, p.locator('#gptags [data-gpstep="-1"]')); ok(await waitTitle(p, c2), `◀：回到 ${c2}`);
  await waitTag(p); await tapOn(WD, p.locator('#gptags [data-gprestore]')); await p.waitForTimeout(200); ok(!(await p.$('#gptags .gpnav')), '✕：不再照族群順序');
  if (WD < 600) { await tapOn(WD, p.locator('#gptags [data-gp]').first()); await p.waitForSelector('#gpanel:not(.hidden)'); await p.locator('#gpback').click({ position: { x: 20, y: 20 } }); await p.waitForTimeout(200); ok(await p.$eval('#gpanel', e => e.classList.contains('hidden')), '手機：點遮罩收起抽屜'); }
  ok(!errs.length, '沒有 JS 錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' | ') : ''));
  await ctx.close();
}

// ---------- 3：別頁的 K 線圖視窗（StockViewer）----------
const frame = p => p.frames().find(f => /chart\.html/.test(f.url()));
for (const WD of [1280, 375]) {
  console.log(`雷達的 K 線圖視窗（${WD}px）`);
  const { ctx, p, errs } = await page(WD); const ORIG = WATCH.slice(0, 6), start = ORIG.find(c => byC.has(c)), G0 = groupOrder(start);
  await p.goto('https://localhost:8443/radar.html'); await p.waitForSelector('#rtabs'); await p.waitForTimeout(1200);
  await p.evaluate(L => StockViewer.open(L[0], L.map(c => ({ code: c, name: '測試' + c }))), [start, ...ORIG.filter(c => c !== start)]);
  let f = null; for (let k = 0; k < 300 && !f; k++) { f = frame(p); if (!f) await p.waitForTimeout(50); }
  ok(!!f && await waitTitle(f, start), `視窗打開 ${start}`); ok(await waitTag(f), '視窗裡也有族群標籤');
  await tapOn(WD, f.locator('#gptags [data-gp]').first()); await f.waitForSelector('#gpanel:not(.hidden) .gprow'); await p.waitForTimeout(500);
  await p.screenshot({ path: `${OUT}/viewer_panel_${WD}.png` });
  const i0 = G0.indexOf(start), c2 = G0[(i0 + 2) % G0.length]; const row = f.locator(`#gpanel .gprow[data-gpcode="${c2}"]`); await row.scrollIntoViewIfNeeded(); await tapOn(WD, row.locator('.cd'));
  ok(await waitTitle(f, c2), `點族群裡的 ${c2}：視窗換到這一檔`);
  await p.waitForTimeout(300); const svt = await p.textContent('.svt'); ok(new RegExp(`${G0.indexOf(c2) + 1} / ${G0.length}`).test(svt) && /族群/.test(svt), `外層標題改成族群順序：${svt.trim()}`);
  await tapOn(WD, p.locator('.sv [data-sv=next]')); const n1 = G0[(G0.indexOf(c2) + 1) % G0.length]; ok(await waitTitle(f, n1), `下一檔照族群順序：${n1}`);
  await tapOn(WD, p.locator('.sv [data-sv=prev]')); ok(await waitTitle(f, c2), `上一檔照族群順序：${c2}`);
  await f.waitForSelector('#gptags [data-gprestore]'); ok(/族群順序/.test(await f.textContent('#gptags')), '視窗標籤旁寫「族群順序」＋「回到原名單順序」');
  await p.screenshot({ path: `${OUT}/viewer_group_${WD}.png` });
  await tapOn(WD, f.locator('#gptags [data-gprestore]')); ok(await waitTitle(f, start), `回到原名單順序：${c2} 不在原名單，回到原本那一檔 ${start}`);
  await p.waitForTimeout(300); ok(new RegExp(`1 / ${ORIG.length}`).test(await p.textContent('.svt')) && !/族群/.test(await p.textContent('.svt')), `外層標題回到原名單：${(await p.textContent('.svt')).trim()}`);
  await tapOn(WD, p.locator('.sv [data-sv=next]')); ok(await waitTitle(f, ORIG.filter(c => c !== start)[0]), `下一檔照原名單：${ORIG.filter(c => c !== start)[0]}`);
  ok(!(await f.$('#gptags .gpnav')), '視窗裡不再寫族群順序');
  ok(!errs.length, '沒有 JS 錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' | ') : ''));
  await ctx.close();
}
await b.close(); await m.close();
console.log(fails ? `\n${fails} 項沒通過` : '\n全部通過'); process.exit(fails ? 1 : 0);
