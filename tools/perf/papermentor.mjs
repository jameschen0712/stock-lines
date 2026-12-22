// 模擬投資頁「開盤的單＋導師建議」、「帶入下單」、「一鍵照導師建議做」的畫面檢查（本機假網站＋假資料，不連外）
//   node tools/perf/papermentor.mjs <網站根目錄> [輸出資料夾=/tmp/papermentor] [only=today]
//   - 今日頁：截圖＋#brief 文字（新舊版比對用，印出 TODAYTXT 雜湊）
//   - 模擬頁：有賣有買、大盤全賣（stop120）、急跌買進、算不出來（沒有計畫）、沒有持股；375px／1280px
//   - 「帶入下單」實際點一次、「一鍵照導師建議做」確認視窗＋送出後結果，檢查現金和持股數字
//   時間：伺服器和瀏覽器用同一個假時鐘（tools/perf/fakeclock.mjs；PERF_NOW=2026-12-21T10:30 可以撥到指定的台北時間，沒設就是現在）
//   「現價」那段（only=price）要撥到盤前 08:30 → 盤中 10:30 → 收盤後 15:00：時間只能往前撥（往回撥的話伺服器記憶體裡的報價快取會被當成新的），
//   所以完整跑的時候另外開一個 only=price 的子程序：它一開始就把時間固定在「今天（週末就下週一）08:00」再載入假資料，不管哪天幾點跑都一樣
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { clock, nextWeekday } from './fakeclock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/papermentor', ONLY = process.argv[4] || '';
// only=price：先撥到「今天（週末就下週一）08:00」再載入假資料（假資料的交易日照載入那一刻算：最後一個收盤計畫＝前一個平日）
if (ONLY === 'price') { const d = clock.tpe().date, w = new Date(d + 'T00:00:00Z').getUTCDay(); clock.set(`${w > 0 && w < 6 ? d : nextWeekday(d)}T08:00`); }
const { startMock, SESSION_INIT, CODES, series, WATCH, SITE } = await import('./mock.mjs');
fs.mkdirSync(OUT, { recursive: true });
const m = await startMock({ root, net: { rtt: 5, bw: 1e9, lines: { cold: 10, hot: 5 }, sb: 5, sbBig: 5, stat: 1, api: 5 } });
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };
// 收盤後跑測試時，一鍵照做的確認視窗預設是「開盤預約單」：這裡測的是馬上成交（漲跌停會跳過、現金數字），所以改選「現在用最新成交價成交」（盤中沒有這個選項）
const nowMode = async p => { const r = await p.$('.vtmodal input[name="ocwhen"][value="now"]'); if (r) { await r.click(); await p.waitForTimeout(300); } };

// ---------- 假資料庫（vt_*、positions、settings）：疊在 mock.mjs 的 fetch 上面 ----------
const DB = { vt_accounts: [], vt_positions: [], vt_orders: [], vt_equity: [], vt_admins: [], positions: [], settings: [] }; let ID = 100;
const SC = { noPlan: false, up: new Set(), dn: new Set(), hist: null };
const WL = { rows: [], groups: [], writes: 0 }; const resetWL = () => { WL.rows = [...WATCH.slice(0, 6).map((c, i) => ({ id: i + 1, code: c, name: '測試' + c, grp: '自選股1', note: null, created_at: '2026-12-01' })), ...['1105', '1109'].map((c, i) => ({ id: 50 + i, code: c, name: '測試' + c, grp: '導師建議', note: '手動', created_at: '2026-12-10' }))]; WL.groups = ['自選股1', '導師建議']; WL.writes = 0; }; resetWL();
const filt = (rows, qs) => { const P = new URLSearchParams(qs); let R = rows;
  for (const [k, v] of P) { if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) continue;
    if (v.startsWith('eq.')) R = R.filter(r => String(r[k]) === decodeURIComponent(v.slice(3)));
    else if (v.startsWith('in.(')) { const S = v.slice(4, -1).split(','); R = R.filter(r => S.includes(String(r[k]))); }
    else if (v === 'is.null') R = R.filter(r => r[k] == null);
    else if (v.startsWith('like.')) { const re = new RegExp('^' + decodeURIComponent(v.slice(5)).split('*').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$'); R = R.filter(r => re.test(r[k] || '')); } }
  const lim = P.get('limit'); return lim ? R.slice(0, +lim) : R; };
const INNER = globalThis.fetch;
globalThis.fetch = async (u, init = {}) => {
  const href = String(u instanceof URL ? u.href : u.url || u);
  const mm = href.match(/^https:\/\/db\.test\/rest\/v1\/(\w+)\??(.*)$/);
  if (mm && SC.hist && mm[1] === 'daily_plan' && /select=d,dipBuy/.test(mm[2])) return new Response(JSON.stringify(SC.hist), { headers: { 'Content-Type': 'application/json' } });
  if (mm && SC.noPlan && /^daily_plan/.test(mm[1])) return new Response('[]', { headers: { 'Content-Type': 'application/json' } });
  if (mm && DB[mm[1]]) { const [, t, qs] = mm; const method = (init.method || (u.method) || 'GET').toUpperCase(); const J = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
    if (method === 'GET') return J(filt(DB[t], qs));
    if (method === 'POST') { const rows = JSON.parse(init.body); const on = new URLSearchParams(qs).get('on_conflict'); const out = [];
      for (const r of rows) { if (on) { const ks = on.split(','); const e = DB[t].find(x => ks.every(k => String(x[k]) === String(r[k]))); if (e) { Object.assign(e, r); out.push(e); continue; } }
        const n = { id: ++ID, created_at: new Date().toISOString(), ...r }; DB[t].push(n); out.push(n); } return J(out); }
    if (method === 'PATCH') { const b = JSON.parse(init.body); for (const r of filt(DB[t], qs)) Object.assign(r, b); return J([]); }
    if (method === 'DELETE') { const del = new Set(filt(DB[t], qs)); DB[t] = DB[t].filter(r => !del.has(r)); return J([]); } }
  const res = await INNER(u, init);
  // 假 Yahoo 日線只有 41 根，把脈要 60 根以上：前面接上同一支假股票更早的日線（指數用第一根的值往前補平）
  if (href.includes('FinanceChartService.ApacLibraCharts') && href.includes('period=d')) { const j = await res.json(); for (const x of j) { const q = x.chart.indicators.quote[0], T = x.chart.timestamp; const d0 = new Date(T[0] * 1000).toISOString().slice(0, 10);
      const sym = x.symbol, c = sym.startsWith('^') ? null : sym.split('.')[0]; let pre = c ? series(c).filter(r => r.d < d0).slice(-260) : [];
      if (!c) { const D = series('1101').filter(r => r.d < d0).slice(-260); pre = D.map((r, i) => { const v = q.close[0] * (0.93 + 0.07 * i / D.length); return { d: r.d, o: v, h: v * 1.003, l: v * 0.997, c: v, v: 3e8 }; }); }
      x.chart.timestamp = [...pre.map(r => Date.parse(r.d + 'T01:00:00Z') / 1000), ...T]; for (const [k, f] of [['open', 'o'], ['high', 'h'], ['low', 'l'], ['close', 'c'], ['volume', 'v']]) q[k] = [...pre.map(r => f === 'v' ? Math.round(r.v / 1000) : r[f]), ...q[k]]; }
    return new Response(JSON.stringify(j), { headers: { 'Content-Type': 'application/json' } }); }
  if (href.includes('StockServices.stockList') && (SC.up.size || SC.dn.size)) { const j = await res.json(); for (const q of j) { const c = q.systexId;
      if (SC.up.has(c)) { const lu = +(+q.regularMarketPreviousClose * 1.1).toFixed(2); q.price = String(lu); q.limitUpPrice = String(lu); }
      if (SC.dn.has(c)) { const ld = +(+q.regularMarketPreviousClose * 0.9).toFixed(2); q.price = String(ld); q.limitDownPrice = String(ld); } }
    return new Response(JSON.stringify(j), { headers: { 'Content-Type': 'application/json' } }); }
  return res;
};
const PAPER = await import(pathToFileURL(path.join(root, 'functions/api/paper.js')).href);
const ENV = { SUPABASE_SERVICE_KEY: 'test', SUPABASE_URL: 'https://db.test' };
const callPaper = async (method, qs = '', body) => { const req = new Request(`${SITE}/api/paper` + qs, { method, headers: { Authorization: 'Bearer ' + 'x'.repeat(60), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return method === 'POST' ? PAPER.onRequestPost({ request: req, env: ENV }) : PAPER.onRequestGet({ request: req, env: ENV }); };

// ---------- 情境 ----------
const plan = m.plan, MK0 = JSON.parse(JSON.stringify(plan.strat.mkt));
// 歷史計畫（shared/advice.js loadPlanHist）：預設前一天還沒急跌觸發 → 計畫日如果 dipBuy 就是觸發日（隔天開盤是急跌買進唯一會買的那天）
const dayBefore = (d, n = 1) => new Date(Date.parse(d + 'T00:00:00Z') - n * 864e5).toISOString().slice(0, 10);
const HIST0 = [{ d: dayBefore(plan.d), dipBuy: false, dipExit: false, stop120: false, above60: true, dipList: [] }]; SC.hist = HIST0;
let SETCASH = 300000; // 瀏覽器讀到的帳戶現金（settings.cash）；頁首「總資產」存的時候改這個
// 假計畫沒有 strat.brk（買的候選名單）：補 15 檔（第 3 檔收盤漲停）
plan.strat.brk = CODES.slice(200, 215).map((c, i) => ({ code: c, name: '測試' + c, close: series(c).at(-1).c, val20: 1e9 - i, chg: i === 2 ? 0.099 : 0.03 }));
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const resetAcct = (cash, pos) => { DB.vt_accounts = [{ id: 1, user_id: 'u1', email: 'u@test', season: 1, start_cash: 1000000, cash, started_at: '2026-11-01T00:00:00Z', active: true, start_ix: 9000 }];
  DB.vt_positions = pos.map(p => ({ account_id: 1, user_id: 'u1', signal: 'none', first_buy: '2026-11-20', ...p })); DB.vt_equity = [];
  // 模擬持股都是照導師買的（買單備註「一鍵照導師建議」）→ 導師分類成突破持股（shared/advice.js）；SEED 筆是這些舊買單，後面只看新下的
  DB.vt_orders = pos.map(p => ({ id: ++ID, account_id: 1, user_id: 'u1', code: p.code, name: p.name, side: 'buy', shares: p.shares, status: 'filled', filled_d: '2026-11-20', note: NOSEED.has(p.code) ? '自己買的 〔分類:自己判斷〕' : '一鍵照導師建議', created_at: '2026-11-20T01:00:00Z' })); SEED = DB.vt_orders.length; };
let SEED = 0, NOSEED = new Set(); const NEWO = () => DB.vt_orders.slice(SEED);
// 找出假資料裡「月線跌破季線」的股票當賣點、沒有的當續抱（用伺服器真正的把脈算）
const pick = CODES.slice(0, 60).map((c, i) => ({ code: c, name: '測試' + c, shares: 1000 + (i % 3) * 500, cost: 50000 }));
resetAcct(300000, pick); const probe = await (await callPaper('GET', '?pulse=1')).json();
const red = probe.pulse.mentor.rows.filter(x => x.action === 'sell').map(x => x.code);
const calm = probe.pulse.mentor.rows.filter(x => x.action === 'hold' && x.level === 'green').map(x => x.code);
console.log(`假資料：賣點 ${red.length} 檔、沒事 ${calm.length} 檔`);
const posOf = codes => codes.map((c, i) => { const card = probe.pulse.cards.find(x => x.code === c); const sh = i === 1 ? 1500 : 1000; return { code: c, name: card.name, shares: sh, cost: Math.round(card.price * sh * 0.95) }; });
const BASE = posOf([...red.slice(0, 2), ...calm.slice(0, 3)]);
DB.positions = BASE.map((p, i) => ({ id: i + 1, user_id: 'u1', code: p.code, name: p.name, shares: p.shares, buy_price: p.cost / p.shares, buy_date: '2026-11-20', sell_date: null, note: '導師（突破新高）' }));
DB.settings = [{ user_id: 'u1', capital: 1000000, cash: 300000 }];

let b = await chromium.launch({ args: ['--ignore-certificate-errors'] });
const errs = [];
async function page(WD) {
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: WD, height: 900 }, isMobile: WD < 600, hasTouch: WD < 600, deviceScaleFactor: 1 });
  await ctx.addInitScript(SESSION_INIT); await clock.page(ctx); // 瀏覽器和伺服器同一個時鐘
  await ctx.route('**/api/paper*', async r => { const q = r.request(); const u = new URL(q.url()); const res = await callPaper(q.method(), u.search, q.method() === 'POST' ? JSON.parse(q.postData() || '{}') : null); r.fulfill({ status: res.status, headers: { 'content-type': 'application/json' }, body: await res.text() }); });
  // 瀏覽器直接讀寫的自選股（watchlist、settings.watch_groups）：用記憶體裡的假資料，才看得到「加到自選股」寫了什麼
  const CORS = { 'access-control-allow-origin': SITE, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS', 'access-control-expose-headers': 'content-range' };
  await ctx.route(/127\.0\.0\.1:\d+\/rest\/v1\/(watchlist|settings)/, async r => { const q = r.request(), u = new URL(q.url()), t = u.pathname.split('/').pop(), M = q.method();
    if (M === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    if (t === 'watchlist') { if (M === 'GET') { const g = u.searchParams.get('grp'); let R = WL.rows; if (g && g.startsWith('eq.')) R = R.filter(x => x.grp === g.slice(3)); return r.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(R) }); }
      if (M === 'POST') { const b = JSON.parse(q.postData()); for (const x of [].concat(b)) { if (WL.rows.some(y => y.grp === (x.grp || '自選股1') && y.code === x.code)) return r.fulfill({ status: 409, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code: '23505', message: 'duplicate key' }) }); }
        for (const x of [].concat(b)) WL.rows.push({ id: ++ID, grp: '自選股1', note: null, created_at: new Date().toISOString(), ...x }); WL.writes++; return r.fulfill({ status: 201, headers: CORS, body: '' }); } }
    if (t === 'settings') { if (M === 'GET') return r.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify([{ user_id: 'u1', watch_groups: WL.groups, capital: 1000000, cash: SETCASH, mentor: false }]) });
      if (M === 'POST') { const b = JSON.parse(q.postData()); if (b.watch_groups) WL.groups = b.watch_groups; if ('cash' in b) { SETCASH = b.cash; DB.settings[0].cash = b.cash; } WL.writes++; return r.fulfill({ status: 201, headers: CORS, body: '' }); } }
    return r.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: '[]' }); });
  const p = await ctx.newPage(); p.on('pageerror', e => errs.push(`[${WD}] pageerror ${e.message}`)); p.on('console', c => { if (c.type() === 'error' && !/favicon|Failed to load resource/.test(c.text())) errs.push(`[${WD}] ${c.text()}`); });
  return { p, ctx };
}
const waitPaper = async p => { await p.goto(`${SITE}/paper.html`); await p.waitForFunction(() => { const e = document.querySelector('#vttoday'); return e && !/計算中/.test(e.textContent); }, null, { timeout: 60000 }); await p.waitForTimeout(500); };
const txtHash = s => crypto.createHash('md5').update(s).digest('hex').slice(0, 10);

// ---------- 今日頁 ----------
for (const WD of [375, 1280]) { const { p, ctx } = await page(WD);
  await p.goto(`${SITE}/`); await p.waitForFunction(() => { const e = document.querySelector('#brief'); return e && /開盤的單|導師建議/.test(e.textContent); }, null, { timeout: 60000 }); await p.waitForTimeout(800);
  const t = (await p.$eval('#brief', e => e.innerText)).replace(/更新 \d\d:\d\d/, '更新 --:--');
  fs.writeFileSync(`${OUT}/today_${WD}.txt`, t); console.log(`TODAYTXT ${WD} ${txtHash(t)}`);
  await (await p.$('#brief')).screenshot({ path: `${OUT}/today_${WD}.png` }); await ctx.close(); }
if (ONLY === 'today') { ok(!errs.length, `沒有 JS 錯誤${errs.length ? '：' + errs.slice(0, 6).join(' / ') : ''}`); await b.close(); await m.close(); process.exit(fails ? 1 : 0); }

// ---------- 模擬頁 ----------
const SCN = [
  ['normal', '有賣有買', () => { plan.strat.mkt = { ...MK0 }; resetAcct(300000, BASE); }],
  ['stop120', '大盤跌破 120 日線 3%：全賣', () => { plan.strat.mkt = { ...MK0, stop120: true, above60: false }; resetAcct(300000, BASE); }],
  ['dip', '急跌買進', () => { plan.strat.mkt = { ...MK0, above60: false, dipBuy: true, dipExit: false, dipLine: 8000, dipList: CODES.slice(100, 110).map(c => ({ code: c, name: '測試' + c, close: m.plan.scan.find(z => z[0] === c)[4] })) }; resetAcct(300000, posOf(calm.slice(0, 1))); }],
  ['noplan', '算不出來（沒有計畫）', () => { plan.strat.mkt = { ...MK0 }; SC.noPlan = true; resetAcct(300000, BASE); }],
  ['empty', '沒有模擬持股', () => { plan.strat.mkt = { ...MK0 }; resetAcct(1000000, []); }],
];
if (ONLY === "watch" || ONLY === "price") SCN.length = 0;
for (const [k, lab, setup] of SCN) { console.log(`模擬頁：${lab}`); SC.noPlan = false; setup();
  for (const WD of [375, 1280]) { const { p, ctx } = await page(WD); await waitPaper(p);
    const t = await p.$eval('#vttoday', e => e.innerText);
    if (WD === 375) { fs.writeFileSync(`${OUT}/paper_${k}.txt`, t);
      ok(/不是針對你個人的投資建議/.test(t), '結尾保留「不是針對你個人的投資建議」');
      ok(!/賣一半/.test(t) && !/今天建議的操作/.test(t) && !/每一檔今天怎麼做/.test(t), '舊的「今天建議的操作」「賣一半」都不見了');
      if (k === 'normal') ok(/開盤賣/.test(t) && /開盤買/.test(t) && (await p.$$('#vttoday [data-fill][data-fs=sell]')).length >= 1 && (await p.$$('#vttoday [data-fill][data-fs=buy]')).length >= 1, `有賣、有買、都有「帶入下單」（賣 ${(await p.$$('#vttoday .ord [data-fs=sell]')).length}、買 ${(await p.$$('#vttoday .ord [data-fs=buy]')).length}）`);
      if (k === 'stop120') { ok(/大盤跌破 120 日線 3%，照規則突破持股全部賣出/.test(t) && (await p.$$('#vttoday .ord [data-fs=sell]')).length === BASE.length, '大盤全賣：模擬持股全部列進開盤賣');
        const mt = await p.$eval('#vttoday .mentor', e => e.innerText); fs.writeFileSync(`${OUT}/paper_stop120_mentor.txt`, mt);
        ok(!/：今天不用動/.test(mt) && !/^🟢/m.test(mt) && BASE.every(b => new RegExp(`🔴 ${b.name}：[^\n]*開盤賣`).test(mt)), '大盤全賣：導師建議每一檔都是 🔴「…開盤賣」，沒有「今天不用動」');
        ok(/📌 大盤跌破 120 日線 3%：突破持股全部出場/.test(mt) && /開盤：賣 \d+ 檔（[^）]*測試/.test(t), `大盤全賣：導師建議有大盤那一行、頂端一句話寫出股票名稱`); }
      if (k === 'dip') ok(/急跌買進/.test(t) && (await p.$$('#vttoday .ord [data-fs=buy]')).length >= 5, '急跌買進：列出成交值前 10 大、用模擬現金算股數');
      if (k === 'noplan') ok(/最新收盤計畫讀不到/.test(t) && /找不到最新的收盤計畫/.test(t), '計畫讀不到：寫出原因，個股賣點照常列');
      if (k === 'empty') ok(/還沒有模擬持股/.test(t) && /開盤買/.test(t), '沒有持股：照樣列出要買的'); }
    await (await p.$('#vttoday')).screenshot({ path: `${OUT}/paper_${k}_${WD}.png` });
    if (k === 'stop120') { const { p: q, ctx: c2 } = await page(WD); await q.goto(`${SITE}/`); await q.waitForFunction(() => { const e = document.querySelector('#brief .mentor'); return !!e; }, null, { timeout: 60000 }); await q.waitForTimeout(500);
      const bt = await q.$eval('#brief', e => e.innerText); if (WD === 375) fs.writeFileSync(`${OUT}/today_stop120.txt`, bt); const mt = await q.$eval('#brief .mentor', e => e.innerText);
      ok(/持股全部賣出/.test(bt) && !/：今天不用動/.test(mt) && !/^🟢/m.test(mt) && /📌 大盤跌破 120 日線 3%/.test(mt), `[今日頁 ${WD}] 大盤全賣：導師建議沒有「今天不用動」、有大盤那一行（${(mt.match(/已經列在上面的單（[^）]*）/) || [''])[0]}）`);
      await (await q.$('#brief')).screenshot({ path: `${OUT}/today_stop120_${WD}.png` }); await c2.close(); }
    await ctx.close(); } }
SC.noPlan = false;

// ---------- 大盤全賣＋急跌買進同時：轉成急跌持股（toDip）、參考（自己判斷的持股，refSell）、持股卡片標籤、改類別 ----------
console.log('大盤全賣＋急跌買進同時（轉成急跌持股、參考、持股卡片、改類別）');
{ const DL = [BASE[0].code, ...CODES.slice(100, 109)].map(c => ({ code: c, name: '測試' + c, close: m.plan.scan.find(z => z[0] === c) ? m.plan.scan.find(z => z[0] === c)[4] : series(c).at(-1).c }));
  const setup = () => { plan.strat.mkt = { ...MK0, stop120: true, above60: false, dipBuy: true, dipExit: false, dipLine: 8000, dipList: DL }; NOSEED = new Set([BASE[4].code]); resetAcct(300000, BASE); NOSEED = new Set(); };
  for (const WD of (ONLY ? [] : [375, 1280])) { setup(); const { p, ctx } = await page(WD); await waitPaper(p); await p.waitForTimeout(800);
    const t = await p.$eval('#vttoday', e => e.innerText); if (WD === 375) fs.writeFileSync(`${OUT}/paper_stop120dip.txt`, t);
    const toDip = BASE[0], ref = BASE[4];
    ok(/轉成急跌持股/.test(t) && (await p.$$(`#vttoday .ord [data-ord="${toDip.code}"][data-act=toDip]`)).length === 1 && !(await p.$(`#vttoday .ord [data-ord="${toDip.code}"][data-act=sell]`)) && !(await p.$(`#vttoday .ord [data-ord="${toDip.code}"][data-act=buy]`)), `[${WD}] ${toDip.name}：轉成急跌持股，不在賣、也不在買`);
    ok((await p.$$(`#vttoday .ord [data-ord="${ref.code}"][data-act=ref]`)).length === 1 && /參考（不是照規則買的持股）/.test(t), `[${WD}] ${ref.name}（自己判斷的持股）：列在「參考」區`);
    ok(/突破買點\s*\n?[^\n]*大盤濾網沒過（加權跌破 120 日線 3%）/.test(t) && /急跌買進 \d+ 檔/.test(t), `[${WD}] 開盤買分兩區：突破買點（濾網沒過）、急跌買進`);
    const hb = await p.$$eval('#vttoday .ord h4', a => { const h = a.find(e => /開盤買/.test(e.textContent)); const c = h && h.querySelector('.count'); return c ? parseInt(c.textContent) : 0; }), nd = (await p.$$('#vttoday .ord [data-act=buy]')).length; ok(hb === nd && hb > 0, `[${WD}] 「開盤買 ${hb} 檔」＝實際要買的 ${nd} 檔`);
    // 持股卡片：標籤以導師的結論為準（不會對持有中的股票出現買進標籤）
    await p.waitForFunction(() => document.querySelectorAll('#phold .phc .bsp').length >= 4, null, { timeout: 30000 }).catch(() => {});
    const tags = await p.$$eval('#phold .phc', a => a.map(e => [e.dataset.code, (e.querySelector('.bsp') || {}).textContent || '']));
    const tg = Object.fromEntries(tags); if (WD === 375) fs.writeFileSync(`${OUT}/paper_stop120dip_cards.txt`, tags.map(x => x.join(' ')).join('\n'));
    ok(!tags.some(([, x]) => /買/.test(x)) && /開盤賣/.test(tg[BASE[1].code] || '') && /轉成急跌持股/.test(tg[toDip.code] || '') && /參考/.test(tg[ref.code] || ''), `[${WD}] 持股卡片標籤：${tags.map(([c, x]) => c + ' ' + x).join('、')}`);
    await (await p.$('#vttoday')).screenshot({ path: `${OUT}/paper_stop120dip_${WD}.png` }); await (await p.$('#phold')).screenshot({ path: `${OUT}/paper_stop120dip_cards_${WD}.png` });
    // 一鍵照做：轉成急跌持股不在裡面、參考預設不勾；勾了才列進確認視窗
    const btn0 = await p.$eval('#vtOneClick', e => e.textContent);
    await p.click('#vtOneClick'); await p.waitForSelector('.vtmodal .ocl', { timeout: 30000 }); await nowMode(p); await p.waitForTimeout(300);
    let mt = await p.$eval('.vtmodal', e => e.innerText); fs.writeFileSync(`${OUT}/oneclick_todip_${WD}.txt`, mt); await (await p.$('.vtbox')).screenshot({ path: `${OUT}/oneclick_todip_${WD}.png` });
    ok(!mt.includes(toDip.name) && !mt.includes(ref.name) && /轉成急跌持股的不賣也不重買/.test(mt), `[${WD}] 一鍵照做確認視窗：沒有 ${toDip.name}（轉成急跌）、沒有 ${ref.name}（參考預設不勾）`);
    await p.click('.vtmodal [data-x="0"]'); await p.waitForTimeout(200);
    await p.click(`#vttoday [data-ocref="${ref.code}"]`); await p.waitForTimeout(400); const btn1 = await p.$eval('#vtOneClick', e => e.textContent);
    await p.click('#vtOneClick'); await p.waitForSelector('.vtmodal .ocl', { timeout: 30000 }); await nowMode(p); await p.waitForTimeout(300);
    mt = await p.$eval('.vtmodal', e => e.innerText); fs.writeFileSync(`${OUT}/oneclick_refsell_${WD}.txt`, mt); await (await p.$('.vtbox')).screenshot({ path: `${OUT}/oneclick_refsell_${WD}.png` });
    const n0 = +((btn0.match(/賣 (\d+) 筆/) || [])[1] || 0), n1 = +((btn1.match(/賣 (\d+) 筆/) || [])[1] || 0);
    ok(mt.includes(ref.name) && /參考（你勾的）/.test(mt) && n1 === n0 + 1 && !mt.includes(toDip.name), `[${WD}] 勾了 ${ref.name}：按鈕賣 ${n0} → ${n1} 筆，確認視窗列出「參考（你勾的）」`);
    await p.click('.vtmodal [data-x="0"]'); await p.waitForTimeout(200); ok(NEWO().length === 0, `[${WD}] 按取消：沒有下單`);
    // 改類別：把轉成急跌的那檔改成「自己判斷」→ 寫進買單備註、重新計算後變成參考
    if (WD === 375) { await p.click(`#vttoday [data-cls="${toDip.code}"]`); await p.waitForSelector('.vtmodal input[name=mcls]'); await (await p.$('.vtbox')).screenshot({ path: `${OUT}/class_modal_${WD}.png` });
      await p.click('.vtmodal input[value=own]'); await p.click('.vtmodal [data-x="1"]');
      await p.waitForFunction(c => !!document.querySelector(`#vttoday .ord [data-ord="${c}"][data-act=ref]`), toDip.code, { timeout: 60000 }).catch(() => {});
      const notes = DB.vt_orders.filter(o => o.code === toDip.code).map(o => o.note);
      ok(notes.length && notes.every(n => /〔分類:自己判斷〕/.test(n)) && !!(await p.$(`#vttoday .ord [data-ord="${toDip.code}"][data-act=ref]`)), `[${WD}] 改成「自己判斷」：買單備註 ${notes[0]}，重新計算後列在參考`);
      const mt2 = await p.$eval('#vttoday .mentor', e => e.innerText); ok(new RegExp(`${toDip.name}：[\\s\\S]*?你手動設定成「自己判斷」`).test(mt2), `[${WD}] 導師建議寫出「你手動設定成自己判斷」`); }
    await ctx.close(); }
  // 今日頁：同一個情境（真實持股，備註導師（突破新高）；第一檔在急跌名單）
  for (const WD of (ONLY ? [] : [375, 1280])) { setup(); const { p: q, ctx: c2 } = await page(WD); await q.goto(`${SITE}/`); await q.waitForFunction(() => !!document.querySelector('#brief .mentor'), null, { timeout: 60000 }); await q.waitForTimeout(600);
    const bt = await q.$eval('#brief', e => e.innerText); if (WD === 375) fs.writeFileSync(`${OUT}/today_stop120dip.txt`, bt);
    ok(/轉成急跌持股/.test(bt) && /急跌買進 \d+ 檔/.test(bt) && !(await q.$(`#brief .ord [data-ord="${BASE[0].code}"][data-act=sell]`)), `[今日頁 ${WD}] 轉成急跌持股、急跌買進分區`);
    await (await q.$('#brief')).screenshot({ path: `${OUT}/today_stop120dip_${WD}.png` }); await c2.close(); }
  plan.strat.mkt = { ...MK0 }; }

// ---------- 急跌觸發後第一個交易日：已經先買了 1 檔 → 補滿名單；第二天 → 不補（截圖 dipfill_*） ----------
console.log('急跌買進第一天補滿');
{ const DL = CODES.slice(100, 110).map(c => ({ code: c, name: '測試' + c, close: series(c).at(-1).c })), d0 = plan.d, prev = new Date(Date.parse(d0 + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10), prev2 = new Date(Date.parse(d0 + 'T00:00:00Z') - 2 * 864e5).toISOString().slice(0, 10), POS0 = DB.positions;
  const own = DL[0], pos1 = [{ code: own.code, name: own.name, shares: 1000, cost: Math.round(own.close * 1000), first_buy: d0 }];
  for (const [k, hist] of [['day1', [{ d: prev, dipBuy: false, dipExit: false, stop120: false, dipList: DL }, { d: d0, dipBuy: true, dipExit: false, stop120: false, dipList: DL }]],
    ['day2', [{ d: prev2, dipBuy: false, dipExit: false, stop120: false, dipList: DL }, { d: prev, dipBuy: true, dipExit: false, stop120: false, dipList: DL }, { d: d0, dipBuy: true, dipExit: false, stop120: false, dipList: DL }]]]) {
    plan.strat.mkt = { ...MK0, above60: false, dipBuy: true, dipExit: false, dipLine: 8000, dipList: DL }; SC.hist = hist; resetAcct(300000, pos1);
    DB.vt_orders.forEach(o => { o.note = '一鍵照導師建議（急跌買進）'; o.filled_d = d0; });
    DB.positions = [{ id: 1, user_id: 'u1', code: own.code, name: own.name, shares: 1000, buy_price: own.close, buy_date: d0, sell_date: null, note: '導師（急跌買進）' }];
    for (const WD of (ONLY ? [] : [375, 1280])) { const { p, ctx } = await page(WD); await waitPaper(p); await p.waitForTimeout(600);
      const t = await p.$eval('#vttoday', e => e.innerText); if (WD === 375) fs.writeFileSync(`${OUT}/dipfill_${k}.txt`, t);
      const nb = (await p.$$('#vttoday .ord [data-act=buy]')).length;
      if (k === 'day1') ok(/急跌買進第一天：補滿名單，已持有 1 檔/.test(t) && nb === 9 && !(await p.$(`#vttoday .ord [data-ord="${own.code}"][data-act=buy]`)), `[${WD}] 第一天：已持有 1 檔急跌持股，補 ${nb} 檔`);
      else ok(nb === 0 && /急跌期間（\d+\/\d+ 觸發）：已經有急跌持股，不再加買/.test(t), `[${WD}] 第二天：不補，寫出觸發日`);
      await (await p.$('#vttoday')).screenshot({ path: `${OUT}/dipfill_${k}_paper_${WD}.png` }); await ctx.close();
      const { p: q, ctx: c2 } = await page(WD); await q.goto(`${SITE}/`); await q.waitForFunction(() => !!document.querySelector('#brief .mentor'), null, { timeout: 60000 }); await q.waitForTimeout(500);
      const bt = await q.$eval('#brief', e => e.innerText); if (k === 'day1') ok(/急跌買進第一天：補滿名單，已持有 1 檔/.test(bt), `[今日頁 ${WD}] 第一天：補滿名單`);
      await (await q.$('#brief')).screenshot({ path: `${OUT}/dipfill_${k}_today_${WD}.png` }); await c2.close(); } }
  SC.hist = HIST0; plan.strat.mkt = { ...MK0 }; DB.positions = POS0; }

// ---------- 急跌期間第 2 天之後、空手：名單只供參考（模擬頁、今日頁；不能帶入下單、不在一鍵照做） ----------
console.log('急跌第 2 天之後（只供參考）');
{ const DL = CODES.slice(100, 110).map(c => ({ code: c, name: '測試' + c, close: series(c).at(-1).c })), d0 = plan.d, POS0 = DB.positions;
  SC.hist = [{ d: dayBefore(d0, 3), dipBuy: false, dipExit: false, stop120: false, above60: false, dipList: DL }, { d: dayBefore(d0, 2), dipBuy: true, dipExit: false, stop120: false, above60: false, dipList: DL }, { d: dayBefore(d0, 1), dipBuy: true, dipExit: false, stop120: false, above60: false, dipList: DL }];
  plan.strat.mkt = { ...MK0, above60: false, dipBuy: true, dipExit: false, dipLine: 8000, dipList: DL }; resetAcct(1000000, []); DB.positions = [];
  const want = `急跌買進只在 ${+dayBefore(d0, 1).slice(5, 7)}/${+dayBefore(d0, 1).slice(8, 10)}（觸發後第一天）開盤買；之後照回測不追買，名單只供參考`;
  for (const WD of [375, 1280]) { const { p, ctx } = await page(WD); await waitPaper(p); await p.waitForTimeout(600);
    const t = await p.$eval('#vttoday', e => e.innerText); if (WD === 375) fs.writeFileSync(`${OUT}/dipref_paper.txt`, t);
    ok(t.includes(want) && (await p.$$('#vttoday .ord [data-act=buy]')).length === 0 && (await p.$$('#vttoday .ord [data-fill][data-fs=buy]')).length === 0, `[模擬頁 ${WD}] 第 2 天之後：寫「${want}」，沒有買單、沒有帶入下單`);
    await (await p.$('#vttoday')).screenshot({ path: `${OUT}/dipref_paper_${WD}.png` }); await ctx.close();
    const { p: q, ctx: c2 } = await page(WD); await q.goto(`${SITE}/`); await q.waitForFunction(() => !!document.querySelector('#brief .mentor'), null, { timeout: 60000 }); await q.waitForTimeout(500);
    const bt = await q.$eval('#brief', e => e.innerText); if (WD === 375) fs.writeFileSync(`${OUT}/dipref_today.txt`, bt);
    ok(bt.includes(want) && (await q.$$('#brief .ord [data-act=buy]')).length === 0, `[今日頁 ${WD}] 第 2 天之後：同一句，沒有買單`);
    await (await q.$('#brief')).screenshot({ path: `${OUT}/dipref_today_${WD}.png` }); await c2.close(); }
  SC.hist = HIST0; plan.strat.mkt = { ...MK0 }; DB.positions = POS0; }

// ---------- 頁首「總資產」：帳戶現金沒填 → 「請填帳戶現金」＋快速輸入；填了 → 總資產（現金＋持股）、開盤的單股數跟著算 ----------
console.log('頁首總資產／帳戶現金');
for (const WD of [375, 1280]) { const keep = DB.settings[0].cash; SETCASH = null; DB.settings[0].cash = null; plan.strat.mkt = { ...MK0 };
  const { p, ctx } = await page(WD); await p.goto(`${SITE}/`); await p.waitForFunction(() => { const e = document.querySelector('#brief'); return e && /開盤的單|導師建議/.test(e.textContent); }, null, { timeout: 60000 }); await p.waitForTimeout(600);
  const h0 = await p.$eval('#capTxt', e => e.innerText), bar = await p.$('#cashBar'), b0 = await p.$eval('#brief', e => e.innerText);
  ok(/請填帳戶現金/.test(h0) && !!bar && /還沒填帳戶現金/.test(b0) && !/每檔約/.test(b0), `[${WD}] 沒填帳戶現金：頁首「${h0}」＋快速輸入、開盤的單不寫每檔金額`);
  await p.screenshot({ path: `${OUT}/cash_unset_${WD}.png`, clip: { x: 0, y: 0, width: WD, height: 420 } });
  await p.fill('#cashIn', '500000'); await p.click('#cashOk'); await p.waitForFunction(() => /總資產|萬/.test(document.querySelector('#capTxt').innerText) && !document.querySelector('#cashBar'), null, { timeout: 20000 });
  await p.waitForFunction(() => /每檔約/.test(document.querySelector('#brief').innerText), null, { timeout: 60000 }).catch(() => {}); await p.waitForTimeout(500);
  const h1 = await p.$eval('#capTxt', e => e.innerText), b1 = await p.$eval('#brief', e => e.innerText), hv = DB.positions.filter(x => !x.sell_date).length;
  ok(SETCASH === 500000 && /現金 50 萬＋持股/.test(h1) && /每檔約 [\d,]+ 元（現金＋持股 [\d,]+ 的 1\/10）/.test(b1), `[${WD}] 存了帳戶現金：寫進 settings.cash（${SETCASH}），頁首「${h1.replace(/\n/g, ' ')}」，開盤的單照（現金＋持股）÷ 10`);
  await p.screenshot({ path: `${OUT}/cash_set_${WD}.png`, clip: { x: 0, y: 0, width: WD, height: 420 } });
  await p.click('#capBtn'); await p.waitForSelector('#cashBar #cashIn'); const v = await p.$eval('#cashIn', e => e.value); ok(v === '500000', `[${WD}] 點頁首「總資產」就地打開帳戶現金（${v}），不換頁`);
  await p.screenshot({ path: `${OUT}/cash_edit_${WD}.png`, clip: { x: 0, y: 0, width: WD, height: 420 } }); await ctx.close(); SETCASH = 300000; DB.settings[0].cash = keep; }
ok(!errs.length, `到這裡（今日頁、模擬頁、急跌、頁首帳戶現金）沒有 JS 錯誤${errs.length ? '：' + errs.slice(0, 6).join(' / ') : ''}`);

// ---------- 帶入下單 ----------
console.log('帶入下單');
plan.strat.mkt = { ...MK0 }; resetAcct(300000, BASE);
for (const WD of (ONLY === "watch" || ONLY === "price" ? [] : [375, 1280])) { const { p, ctx } = await page(WD); await waitPaper(p);
  const sb = await p.$('#vttoday [data-fill][data-fs=sell]'); const want = await sb.evaluate(e => ({ code: e.dataset.fill, sh: +e.dataset.sh }));
  await sb.click(); await p.waitForTimeout(800);
  const T = await p.evaluate(() => ({ code: document.querySelector('#tcode').value, qty: +document.querySelector('#tqty').value, unit: document.querySelector('#tunit').value, note: document.querySelector('#tnote').value, side: (document.querySelector('.seg .on') || {}).dataset.side, sv: !document.querySelector('.sv') || document.querySelector('.sv').classList.contains('hidden') }));
  const expQty = want.sh % 1000 === 0 ? want.sh / 1000 : want.sh, expUnit = want.sh % 1000 === 0 ? 'lot' : 'share';
  ok(T.code === want.code && T.side === 'sell' && T.qty === expQty && T.unit === expUnit && /^照(開盤的單|導師建議)$/.test(T.note) && T.sv, `[${WD}] 帶入賣出 ${want.code} ${want.sh} 股 → 下單區 ${T.side} ${T.code} ${T.qty} ${T.unit}「${T.note}」，沒有打開 K 線圖`);
  ok(NEWO().length === 0, `[${WD}] 只帶入、沒有成交（委託 ${NEWO().length} 筆）`);
  if (WD === 375) await p.screenshot({ path: `${OUT}/fill_sell_${WD}.png` });
  const bb = await p.$('#vttoday .ord [data-fs=buy]'); const wb = await bb.evaluate(e => ({ code: e.dataset.fill, sh: +e.dataset.sh })); await bb.click(); await p.waitForTimeout(600);
  const T2 = await p.evaluate(() => ({ code: document.querySelector('#tcode').value, qty: +document.querySelector('#tqty').value, unit: document.querySelector('#tunit').value, note: document.querySelector('#tnote').value, side: (document.querySelector('.seg .on') || {}).dataset.side }));
  ok(T2.code === wb.code && T2.side === 'buy' && T2.qty === (wb.sh % 1000 === 0 ? wb.sh / 1000 : wb.sh) && T2.unit === (wb.sh % 1000 === 0 ? 'lot' : 'share') && T2.note === '照開盤的單', `[${WD}] 帶入買進 ${wb.code} ${wb.sh} 股 → ${T2.side} ${T2.code} ${T2.qty} ${T2.unit}「${T2.note}」`);
  await ctx.close(); }

// ---------- 一鍵照導師建議做 ----------
console.log('一鍵照導師建議做');
for (const WD of (ONLY === "watch" || ONLY === "price" ? [] : [375, 1280])) { plan.strat.mkt = { ...MK0 }; resetAcct(300000, BASE);
  const { p, ctx } = await page(WD); await waitPaper(p);
  // 讓單子裡第一檔要買的漲停、讓第二檔要賣的跌停：確認視窗要標「會跳過」
  const buys = await p.$$eval('#vttoday .ord [data-fs=buy]', a => a.map(e => e.dataset.fill)); const sells = await p.$$eval('#vttoday [data-fill][data-fs=sell]', a => a.map(e => e.dataset.fill));
  SC.up = new Set([buys[0]]); SC.dn = new Set(sells[1] ? [sells[1]] : []); const LUc = buys[0], LDc = sells[1] || null;
  await p.evaluate(() => OrdUI.pxReset()); // 網頁上那份報價快取（15 秒內確認視窗直接用）：情境換了價格，等同快取過期
  const cash0 = +DB.vt_accounts[0].cash, n0 = DB.vt_positions.filter(x => +x.shares > 0).length;
  await p.click('#vtOneClick'); await p.waitForSelector('.vtmodal .ocl', { timeout: 30000 }); await nowMode(p); await p.waitForTimeout(300);
  const mt = await p.$eval('.vtmodal', e => e.innerText);
  await (await p.$('.vtbox')).screenshot({ path: `${OUT}/oneclick_confirm_${WD}.png` });
  ok(/會跳過/.test(mt) && /漲停/.test(mt) && (!LDc || /跌停/.test(mt)), `[${WD}] 確認視窗標出漲停／跌停「會跳過」`);
  const live = (t => t.dow > 0 && t.dow < 6 && t.hm >= '09:00' && t.hm < '13:30')(clock.tpe()); // 盤中：確認視窗寫「盤中…馬上成交」；收盤後選了「現在成交」：寫「馬上成交，不是等明天開盤」
  ok((live ? /盤中，按「確認送出」就用[^。]*馬上成交/ : /馬上成交，不是等明天開盤/).test(mt) && /現金/.test(mt) && /持股檔數/.test(mt) && /賣出收回/.test(mt) && /買進花費/.test(mt), `[${WD}] 確認視窗寫成交方式、現金 X→Y、持股檔數 A→B`);
  const exp = mt.match(/現金\s*([\d,]+)\s*→\s*([\d,]+)/), expN = mt.match(/持股檔數\s*(\d+)\s*→\s*(\d+)/);
  // 取消：什麼都不變
  await p.click('.vtmodal [data-x="0"]'); await p.waitForTimeout(300);
  ok(NEWO().length === 0 && +DB.vt_accounts[0].cash === cash0, `[${WD}] 按取消：沒有下單、現金不變`);
  await p.click('#vtOneClick'); await p.waitForSelector('.vtmodal .ocl'); await nowMode(p); await p.waitForTimeout(200);
  await p.click('.vtmodal [data-x="1"]');
  const locked = await p.$eval('#vtOneClick', e => e.disabled).catch(() => null);
  await p.waitForFunction(() => /結果/.test((document.querySelector('.vtmodal h3') || {}).textContent || ''), null, { timeout: 60000 }); await p.waitForTimeout(300);
  await (await p.$('.vtbox')).screenshot({ path: `${OUT}/oneclick_result_${WD}.png` });
  const rt = await p.$eval('.vtmodal', e => e.innerText);
  const filled = NEWO().filter(o => o.status === 'filled'); const cash1 = +DB.vt_accounts[0].cash, n1 = DB.vt_positions.filter(x => +x.shares > 0).length;
  ok(locked === true, `[${WD}] 送出中按鈕鎖住`);
  ok(filled.length > 0 && filled.every(o => /^一鍵照導師建議/.test(o.note)), `[${WD}] 成交 ${filled.length} 筆，備註都是「一鍵照導師建議」`);
  ok(!filled.some(o => o.code === LUc && o.side === 'buy') && (!LDc || !filled.some(o => o.code === LDc && o.side === 'sell')), `[${WD}] 漲停、跌停那兩筆沒有送出`);
  const sellIdx = filled.filter(o => o.side === 'sell').map(o => DB.vt_orders.indexOf(o)), buyIdx = filled.filter(o => o.side === 'buy').map(o => DB.vt_orders.indexOf(o));
  ok(!sellIdx.length || !buyIdx.length || Math.max(...sellIdx) < Math.min(...buyIdx), `[${WD}] 先賣後買`);
  const e1 = exp ? +exp[2].replace(/,/g, '') : NaN; ok(Math.abs(e1 - cash1) <= 2 && expN && +expN[2] === n1, `[${WD}] 確認視窗預估的現金 ${exp && exp[2]}、檔數 ${expN && expN[2]} ＝ 實際 ${Math.round(cash1)}、${n1}（原本 ${cash0}、${n0}）`);
  ok(/成功 \d+ 筆、失敗 0 筆/.test(rt), `[${WD}] 結果視窗：${(rt.match(/成功 \d+ 筆、失敗 \d+ 筆/) || [''])[0]}`);
  await p.click('.vtmodal [data-x="1"]'); await p.waitForTimeout(1500);
  const again = await p.$eval('#vttoday', e => e.innerText).catch(() => '');
  if (await p.$('#vtOneClick')) { await p.click('#vtOneClick'); await p.waitForSelector('.vtmodal'); const t2 = await p.$eval('.vtmodal', e => e.innerText); ok(/已經照做過一次/.test(t2), `[${WD}] 同一份建議再按：提示已經照做過`); await p.click('.vtmodal [data-x="0"]').catch(() => p.click('.vtmodal [data-x="1"]')); }
  else ok(true, `[${WD}] 照做後沒有剩下要做的單`);
  await (await p.$('#vttoday')).screenshot({ path: `${OUT}/oneclick_after_${WD}.png` });
  SC.up = new Set(); SC.dn = new Set(); await ctx.close(); }

// ---------- 連動：賣 A 跌停 → 靠 A 的錢買的 B 改用實際現金重算；買 C 漲停 → C 的錢留在現金；送出前價格變了 → 結果裡說明 ----------
console.log('一鍵照做：跌停、漲停連動');
const prc = c => probe.pulse.cards.find(x => x.code === c).price, mid = c => prc(c) > 20 && prc(c) < 250;
// 賣點和成本有關（上面 probe 的成本是隨便填的）：用連動情境真正的持股方式（成本＝現價×0.95）再算一次，挑真的會賣的 2 檔、真的續抱的 2 檔
//   （假資料的走勢跟著執行日期變長，只靠第一次 probe 的話有時候只剩 1 檔要賣 → 買單不到 3 筆）
const chainPos = (c, sh) => ({ code: c, name: '測試' + c, shares: sh, cost: Math.round(prc(c) * sh * 0.95) });
resetAcct(20000, [...red.filter(mid).map(c => chainPos(c, 8000)), ...calm.filter(mid).map(c => chainPos(c, 1000))]); const probe2 = (await (await callPaper('GET', '?pulse=1')).json()).pulse.mentor.rows;
const act2 = c => (probe2.find(x => x.code === c) || {}).action;
const CHAIN = [...red.filter(mid).filter(c => act2(c) === 'sell').slice(0, 2).map(c => chainPos(c, 8000)), ...calm.filter(mid).filter(c => act2(c) === 'hold').slice(0, 2).map(c => chainPos(c, 1000))];
for (const WD of (ONLY === "watch" || ONLY === "price" ? [] : [375, 1280])) { plan.strat.mkt = { ...MK0 }; resetAcct(20000, CHAIN); await new Promise(r => setTimeout(r, 2500));
  const { p, ctx } = await page(WD); await waitPaper(p);
  const buys = await p.$$eval('#vttoday .ord [data-fs=buy]', a => a.map(e => ({ code: e.dataset.fill, sh: +e.dataset.sh }))); const sells = await p.$$eval('#vttoday [data-fill][data-fs=sell]', a => a.map(e => e.dataset.fill));
  ok(sells.length >= 1 && buys.length >= 3, `[${WD}] 連動情境的假資料：賣 ${sells.length} 筆（要 ≥1）、買 ${buys.length} 筆（要 ≥3）`); if (!(sells.length >= 1 && buys.length >= 3)) { await ctx.close(); continue; }
  const A = sells[0], C = buys[0], B = buys[1], D = buys[2]; SC.dn = new Set([A]); SC.up = new Set([C.code]); await new Promise(r => setTimeout(r, 2500)); await p.evaluate(() => OrdUI.pxReset());
  await p.click('#vtOneClick'); await p.waitForSelector('.vtmodal .ocl', { timeout: 30000 }); await nowMode(p); await p.waitForTimeout(300);
  const mt = await p.$eval('.vtmodal', e => e.innerText); fs.writeFileSync(`${OUT}/oneclick_chain_confirm_${WD}.txt`, mt); await (await p.$('.vtbox')).screenshot({ path: `${OUT}/oneclick_chain_confirm_${WD}.png` });
  ok(new RegExp(`測試${A}[\\s\\S]*跌停[\\s\\S]*賣不掉`).test(mt) && new RegExp(`測試${C.code}[\\s\\S]*漲停[\\s\\S]*買不到`).test(mt), `[${WD}] A ${A} 跌停會跳過、C ${C.code} 漲停會跳過`);
  ok(new RegExp(`因為 測試${A} 跌停賣不掉`).test(mt), `[${WD}] 靠 A 的錢買的那幾筆寫「因為 測試${A} 跌停賣不掉」（${(mt.match(/因為 [^\n]*/) || [''])[0].slice(0, 60)}）`);
  // 視窗打開後、按送出前：D 變成漲停 → 送出時要再檢查、結果裡說明
  SC.up = new Set([C.code, D.code]); await new Promise(r => setTimeout(r, 2500));
  await p.click('.vtmodal [data-x="1"]'); await p.waitForFunction(() => /結果/.test((document.querySelector('.vtmodal h3') || {}).textContent || ''), null, { timeout: 60000 }); await p.waitForTimeout(300);
  const rt = await p.$eval('.vtmodal', e => e.innerText); fs.writeFileSync(`${OUT}/oneclick_chain_result_${WD}.txt`, rt); await (await p.$('.vtbox')).screenshot({ path: `${OUT}/oneclick_chain_result_${WD}.png` });
  const filled = NEWO().filter(o => o.status === 'filled'), cash1 = +DB.vt_accounts[0].cash;
  ok(!filled.some(o => o.code === A) && !filled.some(o => o.code === C.code) && !filled.some(o => o.code === D.code), `[${WD}] A、C、D 都沒有成交（成交 ${filled.map(o => o.side + o.code + '×' + o.shares).join('、')}）`);
  ok(/送出時和確認視窗不一樣/.test(rt) && new RegExp(`測試${D.code}：送出時漲停`).test(rt), `[${WD}] 結果裡說明 D ${D.code} 送出時漲停、沒有送出`);
  const cC = C.sh * +(series(C.code).at(-1).c * 1.1).toFixed(2); ok(cash1 >= 0 && cash1 >= cC * 0.98 - 1, `[${WD}] 現金 ${Math.round(cash1)} ≥ C 原本要花的 ${Math.round(cC)}（漲停那筆的錢留在現金，沒拿去買別檔）`);
  const bo = filled.find(o => o.code === B.code); ok(!bo || bo.shares <= B.sh, `[${WD}] B ${B.code}：${bo ? `買 ${bo.shares} 股（原本 ${B.sh}）` : '跳過'}`);
  SC.up = new Set(); SC.dn = new Set(); await ctx.close(); }

// ---------- 每一筆買賣的現價（only=price；完整跑的時候開子程序跑，見檔頭）：盤中／收盤後、一檔漲停買單、一檔跌停賣單；今日頁、模擬頁 375／1280；375 不能整頁橫向捲動 ----------
if (ONLY === 'price') {
// 盤前（09:00 前盤前快報展開，裡面有持股功課表格）：375 不能整頁橫向捲動，表格在框內左右捲
{ const day = nextWeekday(plan.d); clock.set(`${day}T08:30`); m.clearEdge(); const { p, ctx } = await page(375);
  await p.goto(`${SITE}/`); await p.waitForSelector('#preBlock details', { state: 'attached', timeout: 60000 }); await p.evaluate(() => { for (let d = document.querySelector('#preBlock details'); d; d = d.parentElement && d.parentElement.closest('details')) d.open = true; }); /* 收合時不讀持股功課，點開才讀 */ await p.waitForSelector('#preBlock table', { timeout: 60000 }).catch(() => {}); await p.waitForTimeout(1500);
  const w = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, t: !!document.querySelector('#preBlock table'), pre: (document.querySelector('#preBlock') || {}).getBoundingClientRect().width, tbl: (document.querySelector('#preBlock .scroll') || {}).scrollWidth }));
  ok(w.t && w.sw <= w.cw + 1, `[today 盤前 375] 盤前快報有表格、沒有整頁橫向捲動（scrollWidth ${w.sw}、畫面 ${w.cw}、表格內容寬 ${w.tbl}、框寬 ${Math.round(w.pre)}）`);
  await (await p.$('#preBlock')).screenshot({ path: `${OUT}/premarket_375.png` }).catch(() => {}); await p.screenshot({ path: `${OUT}/premarket_375_full.png`, fullPage: true }); await ctx.close(); }
console.log('開盤的單：現價');
{ plan.strat.mkt = { ...MK0, stop120: true, above60: false }; resetAcct(300000, BASE); // 大盤全賣：持股全部列在開盤賣；買的列在「只供參考的名單」
  const { p: p0, ctx: c0 } = await page(1280); await waitPaper(p0);
  const LUc = (await p0.$$eval('#vttoday .ord [data-opx][data-ofs=buy]', a => a.map(e => e.dataset.opx)))[0], LDc = (await p0.$$eval('#vttoday .ord [data-fill][data-fs=sell]', a => a.map(e => e.dataset.fill)))[0]; await c0.close();
  SC.up = new Set([LUc]); SC.dn = new Set([LDc]); await new Promise(r => setTimeout(r, 16000)); // 伺服器 /api/quotes 的 15 秒快取過期
  const day = nextWeekday(plan.d); // 最後一個收盤計畫的下一個交易日（假資料只跳週末）；時間只往前撥：盤前 08:30（上面）→ 盤中 10:30 → 收盤後 15:00
  for (const [ph, hm] of [['live', '10:30'], ['close', '15:00']]) for (const WD of (ONLY === 'watch' ? [] : [375, 1280])) for (const [pg, url, sel] of [['today', `${SITE}/`, '#brief'], ['paper', `${SITE}/paper.html`, '#vttoday']]) {
    clock.set(`${day}T${hm}`); m.clearEdge(); const { p, ctx } = await page(WD); // 伺服器、瀏覽器一起撥到那個時間
    if (pg === 'paper') await waitPaper(p); else { await p.goto(url); await p.waitForFunction(() => { const e = document.querySelector('#brief'); return e && /開盤的單/.test(e.textContent); }, null, { timeout: 60000 }); }
    await p.waitForFunction(s => { const a = [...document.querySelectorAll(s + ' [data-opx]')]; return a.length && a.every(e => e.textContent.trim()); }, sel, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(1500);
    const cells = await p.$$eval(sel + ' [data-opx]', a => a.map(e => ({ code: e.dataset.opx, fs: e.dataset.ofs, t: e.textContent.trim(), ob: e.dataset.ob, px: (e.previousElementSibling || {}).textContent || '' })));
    // 收盤後：現價和單子上的收盤一樣（單子那一格已經寫「收盤 X」）網站刻意不重複，只留漲停／跌停標示（web/ordui.js pxCell 的 same）——這種算有現價
    const dup = c => ph === 'close' && c.ob != null && new RegExp(`收盤 ${(+c.ob).toLocaleString('en-US', { maximumFractionDigits: 2 }).replace(/\./g, '\\.')}(?![\\d.])`).test(c.px) && /^(|收盤(漲停|跌停))$/.test(c.t), full = cells.filter(c => !dup(c));
    const lu = cells.find(c => c.code === LUc && c.fs === 'buy'), ld = cells.find(c => c.code === LDc && c.fs === 'sell');
    const tag = `[${pg} ${ph} ${WD}]`;
    ok(cells.length > 0 && full.filter(c => c.t).length === full.length && full.length >= cells.length / 2, `${tag} 每一筆都有現價（${full.filter(c => c.t).length}/${full.length}${full.length < cells.length ? `，另 ${cells.length - full.length} 筆現價＝單子上的收盤、不重複寫` : ''}）：${(full[0] || {}).t}`);
    ok(full.every(c => /比(收盤|昨收) [+-]\d+\.\d\d%/.test(c.t)), `${tag} 都有「比收盤 ±x.xx%」`);
    if (ph === 'live') ok(lu && /現價/.test(lu.t) && /漲停買不到/.test(lu.t) && ld && /跌停賣不掉/.test(ld.t), `${tag} 漲停買單「${lu && lu.t}」、跌停賣單「${ld && ld.t}」`);
    else ok(lu && /今天收盤/.test(lu.t) && !/買不到/.test(lu.t) && ld && !/賣不掉/.test(ld.t), `${tag} 收盤後標「今天收盤」、不標買不到／賣不掉（${lu && lu.t}｜${ld && ld.t}）`);
    const tx = await p.$eval(sel, e => e.innerText); ok(!/不建議追/.test(tx) && /只供參考，不是不買的理由/.test(tx) && !/2\.5%～2\.9%/.test(tx), `${tag} 沒有追價門檻；買進名單下方有「只供參考」說明`);
    if (WD === 375) { const w = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, pre: (document.querySelector('#preBlock') || {}).scrollWidth || 0, wide0: [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(); return (r.width > 0 && (r.right + scrollX > innerWidth + 1 || r.left + scrollX < -1)) || (e.scrollWidth > innerWidth + 1 && getComputedStyle(e).overflowX === 'visible'); }).slice(-4).map(e => `${e.scrollWidth}:${e.tagName}${e.id ? '#' + e.id : ''}.${String(e.className).split(' ')[0]}←${e.parentElement.tagName}.${String(e.parentElement.className).split(' ')[0]}`).join(' ') }));
      ok(w.sw <= w.cw + 1, `${tag} 沒有整頁橫向捲動（scrollWidth ${w.sw}、畫面 ${w.cw}${w.pre ? `、盤前快報 ${w.pre}` : ''}${w.sw > w.cw + 1 ? '；撐寬的：' + w.wide0 : ''}）`); }
    await p.$$eval(sel + ' details.ordmore', a => a.forEach(d => d.open = true)); await p.waitForTimeout(200);
    await (await p.$(sel)).screenshot({ path: `${OUT}/price_${pg}_${ph}_${WD}.png` });
    if (pg === 'today' && WD === 375) await p.screenshot({ path: `${OUT}/price_today_${ph}_${WD}_full.png`, fullPage: true });
    await ctx.close(); }
  SC.up = new Set(); SC.dn = new Set(); plan.strat.mkt = { ...MK0 }; }
}
else if (!ONLY) { console.log('開盤的單：現價、盤前（子程序 only=price，時間從 08:00 往前撥）');
  const env = { ...process.env }; delete env.PERF_PORT; delete env.PERF_SB_PORT; delete env.PERF_NOW; // 子程序自己找空埠、自己撥時間
  await b.close(); // 子程序有自己的瀏覽器：先關掉這邊的，省記憶體（兩個 Chromium 同時開，機器小的時候頁面會被系統砍掉）
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), root, OUT, 'price'], { env, encoding: 'utf8', maxBuffer: 64 << 20 });
  process.stdout.write((r.stdout || '').split('\n').filter(l => /^\s+[✓✗]|^開盤的單|^盤前/.test(l)).join('\n') + '\n'); if (r.stderr && r.status) process.stdout.write(r.stderr);
  ok(r.status === 0, `「現價」子程序全部通過（結束碼 ${r.status}）`); b = await chromium.launch({ args: ['--ignore-certificate-errors'] }); }
if (ONLY === 'price') { ok(!errs.length, `沒有 JS 錯誤${errs.length ? '：' + errs.slice(0, 6).join(' / ') : ''}`); await b.close(); await m.close(); process.exit(fails ? 1 : 0); }

// ---------- 加到自選股（新分頁「導師 M/D」）：今日頁 375、模擬頁 1280 ----------
console.log('加到自選股');
for (const [WD, url, lab] of [[375, `${SITE}/`, '今日頁'], [1280, `${SITE}/paper.html`, '模擬頁']]) {
  resetWL(); plan.strat.mkt = { ...MK0 }; resetAcct(300000, BASE); const manual0 = JSON.stringify(WL.rows.filter(r => r.grp !== '自選股1' && !/^導師 /.test(r.grp)));
  const { p, ctx } = await page(WD); await p.goto(url); await p.waitForSelector('#ordWatch', { timeout: 60000 }); await p.waitForTimeout(500);
  await p.$eval('#ordWatch', e => e.click()); await p.waitForSelector('.vtmodal'); await p.waitForTimeout(200); const mt = await p.$eval('.vtmodal', e => e.innerText);
  await p.evaluate(() => window.scrollTo(0, scrollY)); await p.screenshot({ path: `${OUT}/watch_confirm_${WD}.png` });
  const name = (mt.match(/分頁：(導師 \d+\/\d+)/) || [])[1], nAdd = +((mt.match(/會新增 (\d+) 檔/) || [])[1] || 0);
  ok(!!name && nAdd > 0 && /買/.test(mt) && /賣/.test(mt) && /新開一個分頁/.test(mt), `[${lab}] 確認視窗：分頁「${name}」、新增 ${nAdd} 檔（標買／賣）`);
  ok(WL.writes === 0, `[${lab}] 還沒按確認：沒有寫入`);
  await p.$eval('.vtmodal [data-x="1"]', e => e.click()); await p.waitForFunction(() => /已加入|失敗/.test((document.querySelector('#ordWatchMsg') || {}).textContent || ''), null, { timeout: 20000 });
  const msg = await p.$eval('#ordWatchMsg', e => e.innerText); const got = WL.rows.filter(r => r.grp === name);
  ok(new RegExp(`已加入 ${nAdd} 檔`).test(msg) && /去看/.test(msg) && got.length === nAdd && WL.groups.at(-1) === name && WL.groups.slice(0, 2).join() === '自選股1,導師建議', `[${lab}] ${msg.trim()}；分頁順序 ${WL.groups.join('、')}`);
  ok(JSON.stringify(WL.rows.filter(r => r.grp !== '自選股1' && !/^導師 /.test(r.grp))) === manual0 && WL.rows.filter(r => r.grp === '自選股1').length === 6, `[${lab}] 手動的「導師建議」分頁、自選股1 都沒動`);
  if (WD === 375) await (await p.$('#brief')).screenshot({ path: `${OUT}/watch_done_${WD}.png` }); else await (await p.$('#vttoday')).screenshot({ path: `${OUT}/watch_done_${WD}.png` });
  // 同一天再按：不新開、只補沒有的（先刪一檔模擬「少一檔」）
  const gone = got[0].code; WL.rows = WL.rows.filter(r => !(r.grp === name && r.code === gone)); const g0 = WL.groups.length;
  await p.$eval('#ordWatch', e => e.click()); await p.waitForSelector('.vtmodal'); await p.waitForTimeout(200); const mt2 = await p.$eval('.vtmodal', e => e.innerText);
  ok(/已經有這個分頁，只補上還沒有的/.test(mt2) && /會新增 1 檔/.test(mt2) && new RegExp(`會略過的 ${nAdd - 1} 檔`).test(mt2), `[${lab}] 同一天再按：只補 1 檔、略過 ${nAdd - 1} 檔`);
  await p.$eval('.vtmodal [data-x="1"]', e => e.click()); await p.waitForFunction(() => /已加入 1 檔/.test((document.querySelector('#ordWatchMsg') || {}).textContent || ''), null, { timeout: 20000 });
  ok(WL.groups.length === g0 && WL.rows.filter(r => r.grp === name).length === nAdd, `[${lab}] 沒有新開分頁，分頁裡 ${nAdd} 檔`);
  // 去看：自選股頁切到新分頁
  await p.click('#ordWatchMsg a'); await p.waitForURL(/watch\.html/); await p.waitForTimeout(4000);
  const on = await p.$eval('.wgtabs button.on', e => e.innerText).catch(() => ''); const rows = await p.$$eval('.lrow[data-code], .buyc[data-code]', a => [...new Set(a.map(x => x.dataset.code))]).catch(() => []);
  ok(on.includes(name) && rows.length === nAdd, `[${lab}] 去看：自選股頁停在「${on.trim()}」、${rows.length} 檔`);
  await p.screenshot({ path: `${OUT}/watch_page_${WD}.png`, fullPage: false });
  await ctx.close(); }

ok(!errs.length, `沒有 JS 錯誤${errs.length ? '：' + errs.slice(0, 6).join(' / ') : ''}`);
await b.close(); await m.close(); console.log(fails ? `${fails} 項失敗` : '全部通過'); process.exit(fails ? 1 : 0);
