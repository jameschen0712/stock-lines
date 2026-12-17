// 模擬投資頁「開盤的單＋導師建議」、「帶入下單」、「一鍵照導師建議做」的畫面檢查（本機假網站＋假資料，不連外）
//   node tools/perf/papermentor.mjs <網站根目錄> [輸出資料夾=/tmp/papermentor] [only=today]
//   - 今日頁：截圖＋#brief 文字（新舊版比對用，印出 TODAYTXT 雜湊）
//   - 模擬頁：有賣有買、大盤全賣（stop120）、急跌買進、算不出來（沒有計畫）、沒有持股；375px／1280px
//   - 「帶入下單」實際點一次、「一鍵照導師建議做」確認視窗＋送出後結果，檢查現金和持股數字
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { startMock, SESSION_INIT, CODES, series, WATCH } from './mock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/papermentor', ONLY = process.argv[4] || '';
fs.mkdirSync(OUT, { recursive: true });
const m = await startMock({ root, net: { rtt: 5, bw: 1e9, lines: { cold: 10, hot: 5 }, sb: 5, sbBig: 5, stat: 1, api: 5 } });
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };

// ---------- 假資料庫（vt_*、positions、settings）：疊在 mock.mjs 的 fetch 上面 ----------
const DB = { vt_accounts: [], vt_positions: [], vt_orders: [], vt_equity: [], vt_admins: [], positions: [], settings: [] }; let ID = 100;
const SC = { noPlan: false, up: new Set(), dn: new Set() };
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
const callPaper = async (method, qs = '', body) => { const req = new Request('https://localhost:8443/api/paper' + qs, { method, headers: { Authorization: 'Bearer ' + 'x'.repeat(60), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return method === 'POST' ? PAPER.onRequestPost({ request: req, env: ENV }) : PAPER.onRequestGet({ request: req, env: ENV }); };

// ---------- 情境 ----------
const plan = m.plan, MK0 = JSON.parse(JSON.stringify(plan.strat.mkt));
// 假計畫沒有 strat.brk（買的候選名單）：補 15 檔（第 3 檔收盤漲停）
plan.strat.brk = CODES.slice(200, 215).map((c, i) => ({ code: c, name: '測試' + c, close: series(c).at(-1).c, val20: 1e9 - i, chg: i === 2 ? 0.099 : 0.03 }));
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const resetAcct = (cash, pos) => { DB.vt_accounts = [{ id: 1, user_id: 'u1', email: 'u@test', season: 1, start_cash: 1000000, cash, started_at: '2026-11-01T00:00:00Z', active: true, start_ix: 9000 }];
  DB.vt_positions = pos.map(p => ({ account_id: 1, user_id: 'u1', signal: 'none', first_buy: '2026-11-20', ...p })); DB.vt_orders = []; DB.vt_equity = []; };
// 找出假資料裡「月線跌破季線」的股票當賣點、沒有的當續抱（用伺服器真正的把脈算）
const pick = CODES.slice(0, 60).map((c, i) => ({ code: c, name: '測試' + c, shares: 1000 + (i % 3) * 500, cost: 50000 }));
resetAcct(300000, pick); const probe = await (await callPaper('GET', '?pulse=1')).json();
const red = probe.pulse.advice.items.filter(x => x.kind === 'brksell' && !x.pending).map(x => x.code);
const calm = probe.pulse.cards.filter(c => c.hold && !red.includes(c.code) && !probe.pulse.advice.items.some(x => x.code === c.code)).map(c => c.code);
console.log(`假資料：賣點 ${red.length} 檔、沒事 ${calm.length} 檔`);
const posOf = codes => codes.map((c, i) => { const card = probe.pulse.cards.find(x => x.code === c); const sh = i === 1 ? 1500 : 1000; return { code: c, name: card.name, shares: sh, cost: Math.round(card.price * sh * 0.95) }; });
const BASE = posOf([...red.slice(0, 2), ...calm.slice(0, 3)]);
DB.positions = BASE.map((p, i) => ({ id: i + 1, user_id: 'u1', code: p.code, name: p.name, shares: p.shares, buy_price: p.cost / p.shares, buy_date: '2026-11-20', sell_date: null, note: null }));
DB.settings = [{ user_id: 'u1', capital: 1000000, cash: 300000 }];

const b = await chromium.launch({ args: ['--ignore-certificate-errors'] });
const errs = [];
async function page(WD) {
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: WD, height: 900 }, isMobile: WD < 600, hasTouch: WD < 600, deviceScaleFactor: 1 });
  await ctx.addInitScript(SESSION_INIT);
  await ctx.route('**/api/paper*', async r => { const q = r.request(); const u = new URL(q.url()); const res = await callPaper(q.method(), u.search, q.method() === 'POST' ? JSON.parse(q.postData() || '{}') : null); r.fulfill({ status: res.status, headers: { 'content-type': 'application/json' }, body: await res.text() }); });
  // 瀏覽器直接讀寫的自選股（watchlist、settings.watch_groups）：用記憶體裡的假資料，才看得到「加到自選股」寫了什麼
  const CORS = { 'access-control-allow-origin': 'https://localhost:8443', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS', 'access-control-expose-headers': 'content-range' };
  await ctx.route(/127\.0\.0\.1:8444\/rest\/v1\/(watchlist|settings)/, async r => { const q = r.request(), u = new URL(q.url()), t = u.pathname.split('/').pop(), M = q.method();
    if (M === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    if (t === 'watchlist') { if (M === 'GET') { const g = u.searchParams.get('grp'); let R = WL.rows; if (g && g.startsWith('eq.')) R = R.filter(x => x.grp === g.slice(3)); return r.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(R) }); }
      if (M === 'POST') { const b = JSON.parse(q.postData()); for (const x of [].concat(b)) { if (WL.rows.some(y => y.grp === (x.grp || '自選股1') && y.code === x.code)) return r.fulfill({ status: 409, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code: '23505', message: 'duplicate key' }) }); }
        for (const x of [].concat(b)) WL.rows.push({ id: ++ID, grp: '自選股1', note: null, created_at: new Date().toISOString(), ...x }); WL.writes++; return r.fulfill({ status: 201, headers: CORS, body: '' }); } }
    if (t === 'settings') { if (M === 'GET') return r.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify([{ user_id: 'u1', watch_groups: WL.groups, capital: 1000000, cash: 300000 }]) });
      if (M === 'POST') { const b = JSON.parse(q.postData()); if (b.watch_groups) WL.groups = b.watch_groups; WL.writes++; return r.fulfill({ status: 201, headers: CORS, body: '' }); } }
    return r.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: '[]' }); });
  const p = await ctx.newPage(); p.on('pageerror', e => errs.push(`[${WD}] pageerror ${e.message}`)); p.on('console', c => { if (c.type() === 'error' && !/favicon|Failed to load resource/.test(c.text())) errs.push(`[${WD}] ${c.text()}`); });
  return { p, ctx };
}
const waitPaper = async p => { await p.goto('https://localhost:8443/paper.html'); await p.waitForFunction(() => { const e = document.querySelector('#vttoday'); return e && !/計算中/.test(e.textContent); }, null, { timeout: 60000 }); await p.waitForTimeout(500); };
const txtHash = s => crypto.createHash('md5').update(s).digest('hex').slice(0, 10);

// ---------- 今日頁 ----------
for (const WD of [375, 1280]) { const { p, ctx } = await page(WD);
  await p.goto('https://localhost:8443/'); await p.waitForFunction(() => { const e = document.querySelector('#brief'); return e && /開盤的單|導師建議/.test(e.textContent); }, null, { timeout: 60000 }); await p.waitForTimeout(800);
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
      if (k === 'stop120') { ok(/大盤跌破 120 日線 3%，照規則持股全部賣出/.test(t) && (await p.$$('#vttoday .ord [data-fs=sell]')).length === BASE.length, '大盤全賣：模擬持股全部列進開盤賣');
        const mt = await p.$eval('#vttoday .mentor', e => e.innerText); fs.writeFileSync(`${OUT}/paper_stop120_mentor.txt`, mt);
        ok(!/：今天不用動/.test(mt) && !/^🟢/m.test(mt) && BASE.every(b => new RegExp(`${b.name}：[^\n]*開盤賣（`).test(mt)), '大盤全賣：導師建議每一檔都是 🔴「開盤賣（原因）」，沒有「今天不用動」');
        ok(/已經列在上面的單（[^）]*開盤賣：[^）]*(測試|…等)/.test(mt), `大盤全賣：摘要那一行寫出股票名稱（${(mt.match(/已經列在上面的單（[^）]*）/) || [''])[0]}）`); }
      if (k === 'dip') ok(/急跌買進/.test(t) && (await p.$$('#vttoday .ord [data-fs=buy]')).length >= 5, '急跌買進：列出成交值前 10 大、用模擬現金算股數');
      if (k === 'noplan') ok(/開盤的單暫時算不出來/.test(t) && /找不到最新的收盤計畫/.test(t), '算不出來：顯示原因');
      if (k === 'empty') ok(/還沒有模擬持股/.test(t) && /開盤買/.test(t), '沒有持股：照樣列出要買的'); }
    await (await p.$('#vttoday')).screenshot({ path: `${OUT}/paper_${k}_${WD}.png` });
    if (k === 'stop120') { const { p: q, ctx: c2 } = await page(WD); await q.goto('https://localhost:8443/'); await q.waitForFunction(() => { const e = document.querySelector('#brief .mentor'); return !!e; }, null, { timeout: 60000 }); await q.waitForTimeout(500);
      const bt = await q.$eval('#brief', e => e.innerText); if (WD === 375) fs.writeFileSync(`${OUT}/today_stop120.txt`, bt); const mt = await q.$eval('#brief .mentor', e => e.innerText);
      ok(/持股全部賣出/.test(bt) && !/：今天不用動/.test(mt) && !/^🟢/m.test(mt) && /已經列在上面的單（[^）]*開盤賣：/.test(mt), `[今日頁 ${WD}] 大盤全賣：導師建議沒有「今天不用動」、摘要寫出名稱（${(mt.match(/已經列在上面的單（[^）]*）/) || [''])[0]}）`);
      await (await q.$('#brief')).screenshot({ path: `${OUT}/today_stop120_${WD}.png` }); await c2.close(); }
    await ctx.close(); } }
SC.noPlan = false;

// ---------- 帶入下單 ----------
console.log('帶入下單');
plan.strat.mkt = { ...MK0 }; resetAcct(300000, BASE);
for (const WD of (ONLY === "watch" || ONLY === "price" ? [] : [375, 1280])) { const { p, ctx } = await page(WD); await waitPaper(p);
  const sb = await p.$('#vttoday [data-fill][data-fs=sell]'); const want = await sb.evaluate(e => ({ code: e.dataset.fill, sh: +e.dataset.sh }));
  await sb.click(); await p.waitForTimeout(800);
  const T = await p.evaluate(() => ({ code: document.querySelector('#tcode').value, qty: +document.querySelector('#tqty').value, unit: document.querySelector('#tunit').value, note: document.querySelector('#tnote').value, side: (document.querySelector('.seg .on') || {}).dataset.side, sv: !document.querySelector('.sv') || document.querySelector('.sv').classList.contains('hidden') }));
  const expQty = want.sh % 1000 === 0 ? want.sh / 1000 : want.sh, expUnit = want.sh % 1000 === 0 ? 'lot' : 'share';
  ok(T.code === want.code && T.side === 'sell' && T.qty === expQty && T.unit === expUnit && /^照(開盤的單|導師建議)$/.test(T.note) && T.sv, `[${WD}] 帶入賣出 ${want.code} ${want.sh} 股 → 下單區 ${T.side} ${T.code} ${T.qty} ${T.unit}「${T.note}」，沒有打開 K 線圖`);
  ok(DB.vt_orders.length === 0, `[${WD}] 只帶入、沒有成交（委託 ${DB.vt_orders.length} 筆）`);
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
  await p.click('#vtOneClick'); await p.waitForSelector('.vtmodal .ocl', { timeout: 30000 }); await p.waitForTimeout(300);
  const mt = await p.$eval('.vtmodal', e => e.innerText);
  await (await p.$('.vtbox')).screenshot({ path: `${OUT}/oneclick_confirm_${WD}.png` });
  ok(/會跳過/.test(mt) && /漲停/.test(mt) && (!LDc || /跌停/.test(mt)), `[${WD}] 確認視窗標出漲停／跌停「會跳過」`);
  ok(/馬上成交，不是等明天開盤/.test(mt) && /現金/.test(mt) && /持股檔數/.test(mt) && /賣出收回/.test(mt) && /買進花費/.test(mt), `[${WD}] 確認視窗寫成交方式、現金 X→Y、持股檔數 A→B`);
  const exp = mt.match(/現金\s*([\d,]+)\s*→\s*([\d,]+)/), expN = mt.match(/持股檔數\s*(\d+)\s*→\s*(\d+)/);
  // 取消：什麼都不變
  await p.click('.vtmodal [data-x="0"]'); await p.waitForTimeout(300);
  ok(DB.vt_orders.length === 0 && +DB.vt_accounts[0].cash === cash0, `[${WD}] 按取消：沒有下單、現金不變`);
  await p.click('#vtOneClick'); await p.waitForSelector('.vtmodal .ocl'); await p.waitForTimeout(200);
  await p.click('.vtmodal [data-x="1"]');
  const locked = await p.$eval('#vtOneClick', e => e.disabled).catch(() => null);
  await p.waitForFunction(() => /結果/.test((document.querySelector('.vtmodal h3') || {}).textContent || ''), null, { timeout: 60000 }); await p.waitForTimeout(300);
  await (await p.$('.vtbox')).screenshot({ path: `${OUT}/oneclick_result_${WD}.png` });
  const rt = await p.$eval('.vtmodal', e => e.innerText);
  const filled = DB.vt_orders.filter(o => o.status === 'filled'); const cash1 = +DB.vt_accounts[0].cash, n1 = DB.vt_positions.filter(x => +x.shares > 0).length;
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
const CHAIN = [...red.filter(mid).slice(0, 2).map(c => ({ code: c, name: '測試' + c, shares: 8000, cost: Math.round(prc(c) * 8000 * 0.95) })), ...calm.filter(mid).slice(0, 2).map(c => ({ code: c, name: '測試' + c, shares: 1000, cost: Math.round(prc(c) * 1000 * 0.95) }))];
for (const WD of (ONLY === "watch" || ONLY === "price" ? [] : [375, 1280])) { plan.strat.mkt = { ...MK0 }; resetAcct(20000, CHAIN); await new Promise(r => setTimeout(r, 2500));
  const { p, ctx } = await page(WD); await waitPaper(p);
  const buys = await p.$$eval('#vttoday .ord [data-fs=buy]', a => a.map(e => ({ code: e.dataset.fill, sh: +e.dataset.sh }))); const sells = await p.$$eval('#vttoday [data-fill][data-fs=sell]', a => a.map(e => e.dataset.fill));
  const A = sells[0], C = buys[0], B = buys[1], D = buys[2]; SC.dn = new Set([A]); SC.up = new Set([C.code]); await new Promise(r => setTimeout(r, 2500)); await p.evaluate(() => OrdUI.pxReset());
  await p.click('#vtOneClick'); await p.waitForSelector('.vtmodal .ocl', { timeout: 30000 }); await p.waitForTimeout(300);
  const mt = await p.$eval('.vtmodal', e => e.innerText); fs.writeFileSync(`${OUT}/oneclick_chain_confirm_${WD}.txt`, mt); await (await p.$('.vtbox')).screenshot({ path: `${OUT}/oneclick_chain_confirm_${WD}.png` });
  ok(new RegExp(`測試${A}[\\s\\S]*跌停[\\s\\S]*賣不掉`).test(mt) && new RegExp(`測試${C.code}[\\s\\S]*漲停[\\s\\S]*買不到`).test(mt), `[${WD}] A ${A} 跌停會跳過、C ${C.code} 漲停會跳過`);
  ok(new RegExp(`因為 測試${A} 跌停賣不掉`).test(mt), `[${WD}] 靠 A 的錢買的那幾筆寫「因為 測試${A} 跌停賣不掉」（${(mt.match(/因為 [^\n]*/) || [''])[0].slice(0, 60)}）`);
  // 視窗打開後、按送出前：D 變成漲停 → 送出時要再檢查、結果裡說明
  SC.up = new Set([C.code, D.code]); await new Promise(r => setTimeout(r, 2500));
  await p.click('.vtmodal [data-x="1"]'); await p.waitForFunction(() => /結果/.test((document.querySelector('.vtmodal h3') || {}).textContent || ''), null, { timeout: 60000 }); await p.waitForTimeout(300);
  const rt = await p.$eval('.vtmodal', e => e.innerText); fs.writeFileSync(`${OUT}/oneclick_chain_result_${WD}.txt`, rt); await (await p.$('.vtbox')).screenshot({ path: `${OUT}/oneclick_chain_result_${WD}.png` });
  const filled = DB.vt_orders.filter(o => o.status === 'filled'), cash1 = +DB.vt_accounts[0].cash;
  ok(!filled.some(o => o.code === A) && !filled.some(o => o.code === C.code) && !filled.some(o => o.code === D.code), `[${WD}] A、C、D 都沒有成交（成交 ${filled.map(o => o.side + o.code + '×' + o.shares).join('、')}）`);
  ok(/送出時和確認視窗不一樣/.test(rt) && new RegExp(`測試${D.code}：送出時漲停`).test(rt), `[${WD}] 結果裡說明 D ${D.code} 送出時漲停、沒有送出`);
  const cC = C.sh * +(series(C.code).at(-1).c * 1.1).toFixed(2); ok(cash1 >= 0 && cash1 >= cC * 0.98 - 1, `[${WD}] 現金 ${Math.round(cash1)} ≥ C 原本要花的 ${Math.round(cC)}（漲停那筆的錢留在現金，沒拿去買別檔）`);
  const bo = filled.find(o => o.code === B.code); ok(!bo || bo.shares <= B.sh, `[${WD}] B ${B.code}：${bo ? `買 ${bo.shares} 股（原本 ${B.sh}）` : '跳過'}`);
  SC.up = new Set(); SC.dn = new Set(); await ctx.close(); }

// ---------- 每一筆買賣的現價：盤中／收盤後、一檔漲停買單、一檔跌停賣單；今日頁、模擬頁 375／1280；375 不能整頁橫向捲動 ----------
console.log('開盤的單：現價');
{ plan.strat.mkt = { ...MK0, stop120: true, above60: false }; resetAcct(300000, BASE); // 大盤全賣：持股全部列在開盤賣；買的列在「只供參考的名單」
  const { p: p0, ctx: c0 } = await page(1280); await waitPaper(p0);
  const LUc = (await p0.$$eval('#vttoday .ord [data-opx][data-ofs=buy]', a => a.map(e => e.dataset.opx)))[0], LDc = (await p0.$$eval('#vttoday .ord [data-fill][data-fs=sell]', a => a.map(e => e.dataset.fill)))[0]; await c0.close();
  SC.up = new Set([LUc]); SC.dn = new Set([LDc]); await new Promise(r => setTimeout(r, 16000)); // 伺服器 /api/quotes 的 15 秒快取過期
  const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  for (const [ph, hm] of [['live', '10:30'], ['close', '15:00']]) for (const WD of (ONLY === 'watch' ? [] : [375, 1280])) for (const [pg, url, sel] of [['today', 'https://localhost:8443/', '#brief'], ['paper', 'https://localhost:8443/paper.html', '#vttoday']]) {
    const { p, ctx } = await page(WD); await p.clock.setFixedTime(new Date(`${day}T${hm}:00+08:00`));
    if (pg === 'paper') await waitPaper(p); else { await p.goto(url); await p.waitForFunction(() => { const e = document.querySelector('#brief'); return e && /開盤的單/.test(e.textContent); }, null, { timeout: 60000 }); }
    await p.waitForFunction(s => { const a = [...document.querySelectorAll(s + ' [data-opx]')]; return a.length && a.every(e => e.textContent.trim()); }, sel, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(1500);
    const cells = await p.$$eval(sel + ' [data-opx]', a => a.map(e => ({ code: e.dataset.opx, fs: e.dataset.ofs, t: e.textContent.trim() })));
    const lu = cells.find(c => c.code === LUc && c.fs === 'buy'), ld = cells.find(c => c.code === LDc && c.fs === 'sell');
    const tag = `[${pg} ${ph} ${WD}]`;
    ok(cells.length > 0 && cells.filter(c => c.t).length === cells.length, `${tag} 每一筆都有現價（${cells.filter(c => c.t).length}/${cells.length}）：${(cells[0] || {}).t}`);
    ok(cells.every(c => /比(收盤|昨收) [+-]\d+\.\d\d%/.test(c.t)), `${tag} 都有「比收盤 ±x.xx%」`);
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
// 盤前（09:00 前盤前快報展開，裡面有持股功課表格）：375 不能整頁橫向捲動，表格在框內左右捲
{ const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); const { p, ctx } = await page(375); await p.clock.setFixedTime(new Date(`${day}T08:30:00+08:00`));
  await p.goto('https://localhost:8443/'); await p.waitForSelector('#preBlock table', { timeout: 60000 }).catch(() => {}); await p.waitForTimeout(1500);
  const w = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, t: !!document.querySelector('#preBlock table'), pre: (document.querySelector('#preBlock') || {}).getBoundingClientRect().width, tbl: (document.querySelector('#preBlock .scroll') || {}).scrollWidth }));
  ok(w.t && w.sw <= w.cw + 1, `[today 盤前 375] 盤前快報有表格、沒有整頁橫向捲動（scrollWidth ${w.sw}、畫面 ${w.cw}、表格內容寬 ${w.tbl}、框寬 ${Math.round(w.pre)}）`);
  await (await p.$('#preBlock')).screenshot({ path: `${OUT}/premarket_375.png` }).catch(() => {}); await p.screenshot({ path: `${OUT}/premarket_375_full.png`, fullPage: true }); await ctx.close(); }
if (ONLY === 'price') { ok(!errs.length, `沒有 JS 錯誤${errs.length ? '：' + errs.slice(0, 6).join(' / ') : ''}`); await b.close(); await m.close(); process.exit(fails ? 1 : 0); }

// ---------- 加到自選股（新分頁「導師 M/D」）：今日頁 375、模擬頁 1280 ----------
console.log('加到自選股');
for (const [WD, url, lab] of [[375, 'https://localhost:8443/', '今日頁'], [1280, 'https://localhost:8443/paper.html', '模擬頁']]) {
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
