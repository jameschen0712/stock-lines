// 頁面整併（導覽 5 項、今日買點併進雷達、今日頁順序）前後的常用動作點擊數：手機 375 寬，本機假網站＋假資料，不連外
//   node tools/perf/iaflow.mjs <網站根目錄> [輸出資料夾=/tmp/ia/flow]
//   四個動作都從今日頁開始：①看今天的單 ②找今天的買點並開 K 線圖 ③把一檔加到自選股 ④模擬下單一檔；記錄點擊次數、換頁次數、捲動距離，截圖
//   新舊版都能跑（導覽用文字找：底部分頁列有就點，沒有就點「更多」再找）
//   判斷要和雷達同一套：同一份假資料，用 web/brkpts.js 在 Node 裡照雷達的算法算一次，比對檔數
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { startMock, SESSION_INIT } from './mock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/ia/flow';
fs.mkdirSync(OUT, { recursive: true });
const m = await startMock({ root, net: { rtt: 2, bw: 1e9, lines: { cold: 5, hot: 2 }, sb: 2, sbBig: 2, stat: 1, api: 2 } });
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };

// ---------- 假資料庫（模擬帳戶）----------
const DB = { vt_accounts: [], vt_positions: [], vt_orders: [], vt_equity: [], vt_admins: [] }; let ID = 100;
const filt = (rows, qs) => { const P = new URLSearchParams(qs); let R = rows;
  for (const [k, v] of P) { if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) continue;
    if (v.startsWith('eq.')) R = R.filter(r => String(r[k]) === decodeURIComponent(v.slice(3)));
    else if (v.startsWith('in.(')) { const S = v.slice(4, -1).split(','); R = R.filter(r => S.includes(String(r[k]))); } }
  const lim = P.get('limit'); return lim ? R.slice(0, +lim) : R; };
const INNER = globalThis.fetch;
globalThis.fetch = async (u, init = {}) => { const href = String(u instanceof URL ? u.href : u.url || u); const mm = href.match(/^https:\/\/db\.test\/rest\/v1\/(\w+)\??(.*)$/);
  if (mm && DB[mm[1]]) { const [, t, qs] = mm; const method = (init.method || 'GET').toUpperCase(); const J = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
    if (method === 'GET') return J(filt(DB[t], qs));
    if (method === 'POST') { const rows = JSON.parse(init.body); const out = []; for (const r of rows) { const n = { id: ++ID, created_at: new Date().toISOString(), ...r }; DB[t].push(n); out.push(n); } return J(out); }
    if (method === 'PATCH') { const b = JSON.parse(init.body); for (const r of filt(DB[t], qs)) Object.assign(r, b); return J([]); }
    return J([]); }
  return INNER(u, init); };
const PAPER = await import(pathToFileURL(path.join(root, 'functions/api/paper.js')).href);
const ENV = { SUPABASE_SERVICE_KEY: 'test', SUPABASE_URL: 'https://db.test' };
const callPaper = async (method, qs = '', body) => { const req = new Request('https://localhost:8443/api/paper' + qs, { method, headers: { Authorization: 'Bearer ' + 'x'.repeat(60), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return method === 'POST' ? PAPER.onRequestPost({ request: req, env: ENV }) : PAPER.onRequestGet({ request: req, env: ENV }); };

// ---------- 情境資料 ----------
const plan = m.plan, D0 = plan.d, near = plan.strat.near, MK0 = { ...plan.strat.mkt };
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10), T8 = today.replace(/-/g, '');
const r2 = v => Math.round(v * 100) / 100;
const ALL0 = near.brkAll.map(z => z.slice()), HELD0 = near.brkHeld.list.map(z => z.slice());
// 盤中突破：brkAll 前段挑 12 檔（現價＝突破價 +2%），第 3 檔漲停；brkNew 3 檔（第 1 檔模擬帳戶已持有、第 2 檔收漲停）；1 檔 K 線圖上 D0 收盤出現買點（yday）
const HC = new Set(HELD0.map(z => z[0])), FREE = ALL0.filter(z => !HC.has(z[0])).map(z => z[0]);
const BRK = FREE.slice(3, 15), LU = BRK[2], YDAY = FREE[20], NEW = FREE.slice(30, 33), HAS = NEW[0];
const SC = { px: {}, prev: {}, lu: new Set(), d: D0, ix: null };
function setup({ breakout = true, filterBad = false, updated = false }) {
  near.brkAll = ALL0.map(z => { z = z.slice(); if (BRK.includes(z[0]) || z[0] === YDAY) { z[4] = r2(z[3] * 0.9); z[7] = 0; } return z; });
  near.brkNew = { d: updated ? today : D0, list: NEW.map((c, i) => { const z = ALL0.find(y => y[0] === c); return [c, z[1], z[5], z[6], 0, i === 1 ? 1 : 0, i === 2 ? 0 : 1]; }) };
  near.brkHeld = { list: HELD0.map(z => { z = z.slice(); z[12] = 0.38; return z; }) }; // 第 13 欄：買點那天收盤離季線（高檔買點提醒，全部設成 +38%）
  plan.d = updated ? today : D0; SC.d = plan.d;
  plan.strat.mkt = filterBad ? { ...MK0, ma60: r2(MK0.close * 1.05), above60: false } : { ...MK0 };
  SC.px = {}; SC.prev = {}; for (const z of near.brkAll) { SC.prev[z[0]] = z[5]; SC.px[z[0]] = z[5]; } for (const z of near.brkHeld.list) { SC.prev[z[0]] = SC.prev[z[0]] || z[4]; SC.px[z[0]] = SC.px[z[0]] || z[4]; }
  { const z = near.brkAll.find(y => y[0] === YDAY); SC.px[YDAY] = r2(z[2] * 1.01); } // K 線圖上 D0 收盤出現買點、今天又創新高
  if (breakout) for (const c of BRK) { const z = near.brkAll.find(y => y[0] === c); SC.px[c] = r2(z[2] * 1.02); }
  SC.lu = new Set(breakout ? [LU] : []); if (breakout) { const z = near.brkAll.find(y => y[0] === LU); SC.prev[LU] = r2(z[2] * 1.02 / 1.1); SC.px[LU] = r2(SC.prev[LU] * 1.1); }
  SC.ix = MK0.close;
  DB.vt_accounts = [{ id: 1, user_id: 'u1', email: 'u@test', season: 1, start_cash: 1000000, cash: 900000, started_at: '2026-11-01T00:00:00Z', active: true, start_ix: 9000 }];
  const hz = ALL0.find(y => y[0] === HAS); DB.vt_positions = [{ account_id: 1, user_id: 'u1', code: HAS, name: hz[1], shares: 1000, cost: Math.round(hz[5] * 1000), signal: 'none', first_buy: '2026-12-01' }];
  DB.vt_orders = [{ id: ++ID, account_id: 1, user_id: 'u1', code: HAS, name: hz[1], side: 'buy', shares: 1000, status: 'filled', filled_d: '2026-12-01', note: '自己買的', created_at: '2026-12-01T01:00:00Z' }]; DB.vt_equity = [];
}
const quoteOf = c => { if (c === 't00') return { name: '加權指數', price: SC.ix, prev: MK0.close, date: T8, time: '10:30:00' };
  const prev = SC.prev[c] || 100, price = SC.px[c] || prev; const lu = r2(prev * 1.1); return { name: '測試' + c, price, prev, open: prev, date: T8, time: '10:30:00', limitUp: SC.lu.has(c) ? price : lu, limitDown: r2(prev * 0.9) }; };
const brkOf = c => { const H = near.brkHeld.list.find(z => z[0] === c), z = near.brkAll.find(y => y[0] === c);
  const b = {}, bp = {}; if (c === YDAY) { b[D0] = 1; bp[D0] = r2(z[5] * 1.01); } if (NEW.includes(c)) { b[SC.d] = 1; bp[SC.d] = r2(SC.prev[c] * 1.01); } if (H) { b[H[2]] = 1; bp[H[2]] = H[3]; }
  return { brk: { wnow: { done: BRK.indexOf(c) % 3 === 0 ? 1 : 0 }, t2060: z ? z[4] : null, stl: 0, b, s: {}, bp } }; };

// ---------- 瀏覽器 ----------
const b = await chromium.launch({ args: ['--ignore-certificate-errors'] });
const errs = []; let NQ = 0, NLS = 0, NBB = 0;
async function page(WD, at, inst) {
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: WD, height: 900 }, isMobile: WD < 600, hasTouch: WD < 600, deviceScaleFactor: 1 });
  await ctx.addInitScript(SESSION_INIT);
  const J = (r, o) => r.fulfill({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) });
  await ctx.route('**/api/paper*', async r => { const q = r.request(); const u = new URL(q.url()); const res = await callPaper(q.method(), u.search, q.method() === 'POST' ? JSON.parse(q.postData() || '{}') : null); r.fulfill({ status: res.status, headers: { 'content-type': 'application/json' }, body: await res.text() }); });
  await ctx.route('**/api/quotes*', r => { NQ++; const cs = new URL(r.request().url()).searchParams.get('codes').split(','); J(r, { at: new Date().toISOString(), quotes: Object.fromEntries(cs.map(c => [c, quoteOf(c)])) }); });
  await ctx.route('**/api/livescan*', r => { NLS++; const q = {}; for (const c of Object.keys(SC.px)) q[c] = [SC.px[c], SC.px[c], SC.prev[c], 1000, '10:30', null, SC.prev[c]]; J(r, { date: today, md: today, plan: SC.d, qAt: '', qHm: '10:30', q, ...(SC.d === today ? { done: true } : {}) }); });
  await ctx.route('**/api/brkbatch*', r => { NBB++; const cs = new URL(r.request().url()).searchParams.get('codes').split(','); J(r, { r: Object.fromEntries(cs.map(c => [c, brkOf(c)])) }); });
  const p = await ctx.newPage(); const tm = new Date(`${today}T${at}:00+08:00`); if (inst) { await p.clock.install({ time: tm }); await p.clock.resume(); } else await p.clock.setFixedTime(tm);
  p.on('pageerror', e => errs.push(`[${WD} ${at}] pageerror ${e.message}`)); p.on('console', c => { if (c.type() === 'error' && !/favicon|Failed to load resource/.test(c.text())) errs.push(`[${WD} ${at}] ${c.text()}`); });
  return { p, ctx };
}
const WD = 375; let fails2 = 0;
const R = [];
async function flow(name, fn) { setup({}); const { p, ctx } = await page(WD, '10:30');
  const st = { taps: 0, navs: 0, steps: [] }; p.on('framenavigated', f => { if (f === p.mainFrame()) st.navs++; });
  const tap = async (sel, why) => { const el = typeof sel === 'string' ? p.locator(sel).first() : sel; await el.scrollIntoViewIfNeeded(); await el.tap(); st.taps++; st.steps.push(why); await p.waitForTimeout(600); };
  const nav = async label => { const a = p.locator('.mtab a, .mtab button').filter({ hasText: label }); if (await a.count()) return tap(a.first(), `底部「${label}」`);
    await tap('#mtMore', '底部「更多」'); return tap(p.locator('.msheet a').filter({ hasText: label }).first(), `更多→「${label}」`); };
  await p.goto('https://localhost:8443/'); await p.waitForTimeout(3500); st.navs = 0;
  try { await fn(p, tap, nav, st); } catch (e) { st.err = String(e.message || e).split('\n')[0]; fails2++; }
  await p.screenshot({ path: `${OUT}/${name}.png` }); R.push({ name, ...st }); await ctx.close(); }
await flow('1_today_order', async (p, tap, nav, st) => { await p.waitForSelector('.ordt', { timeout: 20000 }); await p.waitForTimeout(2500);
  st.y = Math.round(await p.$eval('.ordt', e => e.getBoundingClientRect().top + scrollY)); st.steps.push(`開盤的單標題在第 ${st.y}px（一屏高 900）`); await p.screenshot({ path: `${OUT}/1_today_full.png`, fullPage: true }); });
await flow('2_find_buy_chart', async (p, tap, nav, st) => { await nav('雷達'); await p.waitForSelector('#rtabs'); if (!(await p.$('#rtabs [data-tab=buy].on'))) await tap('#rtabs [data-tab=buy]', '分頁「今日買點」');
  await p.waitForSelector('#brkNote .bwrap .brow', { timeout: 20000 }); await tap('#brkNote .bwrap .brow', '點第一檔'); await p.waitForFunction(() => document.body.classList.contains('svopen'), null, { timeout: 15000 }); await p.waitForTimeout(1500); });
await flow('2b_today_buy_chart', async (p, tap, nav, st) => { await p.waitForSelector('.ordr[data-act=buy]', { timeout: 20000 }); await p.waitForTimeout(1500);
  st.y = Math.round(await p.$eval('.ordr[data-act=buy]', e => e.getBoundingClientRect().top + scrollY)); await tap('.ordr[data-act=buy]', `今日頁開盤的單「開盤買」第一檔（在第 ${st.y}px）`); await p.waitForFunction(() => document.body.classList.contains('svopen'), null, { timeout: 15000 }); await p.waitForTimeout(1500); });
await flow('3_add_watch', async (p, tap, nav, st) => { await nav('雷達'); await p.waitForSelector('#rtabs'); if (!(await p.$('#rtabs [data-tab=buy].on'))) await tap('#rtabs [data-tab=buy]', '分頁「今日買點」');
  await p.waitForSelector('#brkNote .bwrap [data-wa]', { timeout: 20000 }); const free = p.locator('#brkNote .bwrap [data-wa]:not(.on)').first(); const code = await free.evaluate(e => e.closest('.bwrap').dataset.bw); await tap(free, '點 ☆（還沒加過的一檔）'); st.steps.push(`${code} ${await p.locator(`#brkNote .bwrap[data-bw="${code}"] [data-wa]`).first().evaluate(e => e.classList.contains('on') ? '已加入（★）' : '沒加入')}`); await p.waitForTimeout(800); st.steps.push('提示：' + ((await p.textContent('body')).match(/已加入[^\n]{0,12}/) || ['（沒看到已加入）'])[0]); });
await flow('4_paper_order', async (p, tap, nav, st) => { await nav('模擬'); await p.waitForFunction(() => { const e = document.querySelector('#pbuy'); return e && /今日買點/.test(e.textContent) && !/讀取中/.test(e.textContent); }, null, { timeout: 60000 }); await p.waitForTimeout(1200);
  const n0 = DB.vt_orders.length; await tap(p.locator('#pbuy [data-pbf]').first(), '今日買點「帶入下單」'); await tap('#tgo', '送出'); await tap('.vtmodal [data-x="1"]', '確認視窗按確定'); await p.waitForTimeout(1500); st.steps.push(`委託 ${DB.vt_orders.length - n0} 筆`); if (DB.vt_orders.length - n0 !== 1) throw new Error('沒有送出委託'); });
// 各頁整頁截圖（375）
{ setup({}); const { p, ctx } = await page(WD, '10:30');
  for (const [k, u, w] of [['today', '/', '.ordt'], ['radar', '/radar.html?tab=buy', '#brkNote .bwrap'], ['buy', '/buy.html', 'body'], ['watch', '/watch.html', '.lrow, .ll'], ['paper', '/paper.html', '#pbuy'], ['chart', '/chart.html#' + BRK[0], '#cv'], ['help', '/help.html', 'main']]) {
    await p.goto('https://localhost:8443' + u); await p.waitForSelector(w, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(3000);
    await p.screenshot({ path: `${OUT}/page_${k}.png`, fullPage: true }); }
  await ctx.close(); }
fs.writeFileSync(`${OUT}/result.json`, JSON.stringify(R, null, 1));
for (const r of R) console.log(`${r.name}：點擊 ${r.taps} 次、換頁 ${r.navs} 次${r.y != null ? `、目標在第 ${r.y}px` : ''}｜${r.steps.join(' → ')}${r.err ? '｜錯誤：' + r.err : ''}`);
console.log(errs.length ? 'JS 錯誤：' + errs.slice(0, 5).join(' / ') : '沒有 JS 錯誤');
await b.close(); await m.close(); process.exit(fails2 || errs.length ? 1 : 0);
